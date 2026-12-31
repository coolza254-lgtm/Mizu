import { advise } from './advisor';
import { bottleFraction, targetWeightAfter } from './intake';
import { computePlan, fracAt, IntakeLite, PlanSettings } from './planner';
import { clockOf, DAY, fmtTime, HOUR, inClockRange, MIN } from './time';
import type { Bottle, HourEngagement, ReminderLevel, Settings } from './types';

export type ReminderItem = {
  at: number;
  title: string;
  body: string;
  /** suggested amount, used by the "ดื่มแล้ว" action */
  ml: number;
  kind: 'nudge' | 'morning';
};

type LevelParams = { threshold: number; maxGap: number; repeats: number[]; afterDrink: number; slot: number };

export const LEVELS: Record<ReminderLevel, LevelParams> = {
  light: { threshold: 260, maxGap: 150 * MIN, repeats: [60 * MIN, 90 * MIN, 120 * MIN], afterDrink: 40 * MIN, slot: 90 },
  normal: { threshold: 180, maxGap: 100 * MIN, repeats: [40 * MIN, 60 * MIN, 90 * MIN], afterDrink: 25 * MIN, slot: 60 },
  strong: { threshold: 120, maxGap: 70 * MIN, repeats: [30 * MIN, 45 * MIN, 60 * MIN], afterDrink: 20 * MIN, slot: 45 },
};

const MAX_PER_DAY = 12;
const STEP = 5 * MIN;

export type ReminderInput = {
  now: number;
  settings: PlanSettings & Partial<Pick<Settings, 'bodyWeight'>> & Pick<Settings, 'reminderLevel' | 'quietOn' | 'quietStartMin' | 'quietEndMin'>;
  goal: number;
  tomorrowGoal: number;
  intakes: IntakeLite[];
  profile?: number[] | null;
  bottle: Bottle | null;
  engagement?: HourEngagement;
};

/** Less nagging in hours where reminders are usually ignored. */
export function engagementFactor(e: HourEngagement | undefined, hour: number): number {
  const h = e?.[hour];
  if (!h) return 1;
  const r = (h.responded + 1) / (h.sent + 2);
  if (h.sent >= 4 && r < 0.25) return 1.6;
  if (h.sent >= 4 && r > 0.6) return 0.85;
  return 1;
}

function skipQuiet(t: number, s: ReminderInput['settings']): number {
  if (!s.quietOn) return t;
  const m = clockOf(t);
  if (!inClockRange(m, s.quietStartMin, s.quietEndMin)) return t;
  let delta = s.quietEndMin - m;
  if (delta <= 0) delta += 1440;
  return t + delta * MIN;
}

function pick<T>(arr: T[], seed: number): T {
  return arr[Math.abs(Math.floor(seed)) % arr.length];
}

function describe(
  inp: ReminderInput,
  at: number,
  drunk: number,
  goal: number,
  lastDrink: number | null,
  seed: number,
  intakes: IntakeLite[],
): ReminderItem | null {
  const plan = computePlan({
    now: at,
    settings: inp.settings,
    goal,
    intakes,
    profile: inp.profile,
    slotMinutes: LEVELS[inp.settings.reminderLevel].slot,
  });
  if (plan.remaining <= 0 || !plan.next) return null;
  const advice = advise({ now: at, plan, intakes, bodyWeight: inp.settings.bodyWeight ?? 60 });
  if (advice.ml <= 0) return null; // too soon after drinking, or too late in the evening
  const ml = advice.ml;
  const deficit = -plan.diff;
  const sinceH = lastDrink ? (at - lastDrink) / HOUR : null;

  let title: string;
  if (deficit > 400) title = pick([`ตามหลังแผนอยู่ ${Math.round(deficit / 10) * 10} ml`, 'ช้ากว่าแผนนิดนึง ค่อยๆ ไล่กันนะ'], seed);
  else if (sinceH !== null && sinceH >= 1.5) title = pick([`ไม่ได้จิบน้ำมา ${sinceH.toFixed(1)} ชม. แล้ว`, 'คอแห้งแล้วหรือยัง?'], seed);
  else title = pick(['ได้เวลาจิบน้ำแล้ว 💧', 'พักแป๊บ จิบน้ำกัน 💧', 'น้ำรออยู่นะ 💧', 'จิบนิดนึงน้า 💧'], seed);

  let body = `ตอนนี้ควรดื่ม ${ml} ml`;
  if (inp.bottle) {
    const w = targetWeightAfter(inp.bottle, ml);
    if (w !== null) {
      const frac = bottleFraction(inp.bottle, ml);
      body += ` · ชั่งแล้วควรเหลือ ~${w} g${frac ? ` (${frac})` : ''}`;
    } else body += ' · น้ำในกระบอกใกล้หมด เติมก่อนนะ';
  }
  body += ` · วันนี้ ${drunk}/${goal} ml`;
  return { at, title, body, ml, kind: 'nudge' };
}

/** Build the chain of nudges for one logical day assuming the user does not drink further. */
function dayChain(inp: ReminderInput, startAt: number, goal: number, intakes: IntakeLite[]): ReminderItem[] {
  const lv = LEVELS[inp.settings.reminderLevel];
  const base = computePlan({ now: startAt, settings: inp.settings, goal, intakes, profile: inp.profile, slotMinutes: lv.slot });
  if (base.remaining <= 0) return [];
  const { win, curve } = base;
  const drunk = base.drunk;
  const last = base.lastDrinkAt;
  const out: ReminderItem[] = [];

  let t = Math.max(startAt + MIN, win.wake + 10 * MIN);
  if (last) t = Math.max(t, last + lv.afterDrink);
  if (base.tooFast) t = Math.max(t, startAt + HOUR);

  // first nudge: when the plan gets ahead of actual by threshold, or the gap since last drink gets long
  const gapFrom = last ?? win.wake;
  let first: number | null = null;
  for (let x = t; x <= win.drinkEnd; x += STEP) {
    const expected = goal * fracAt(curve, x);
    if (expected - drunk >= lv.threshold || x - gapFrom >= lv.maxGap) {
      first = x;
      break;
    }
  }
  if (first === null) return [];

  let at = skipQuiet(first, inp.settings);
  let k = 0;
  while (at <= win.drinkEnd && out.length < MAX_PER_DAY) {
    const item = describe(inp, at, drunk, goal, last, at / MIN + k, intakes);
    if (item) out.push(item);
    const gap = lv.repeats[Math.min(k, lv.repeats.length - 1)] * engagementFactor(inp.engagement, new Date(at).getHours());
    at = skipQuiet(at + gap, inp.settings);
    k++;
  }
  return out;
}

/** All reminders to schedule now: the rest of today, plus tomorrow in case the app isn't opened. */
export function planReminders(inp: ReminderInput): ReminderItem[] {
  const items: ReminderItem[] = [];
  const todayPlan = computePlan({ now: inp.now, settings: inp.settings, goal: inp.goal, intakes: inp.intakes });
  items.push(...dayChain(inp, inp.now, inp.goal, inp.intakes));

  // tomorrow: morning hello + a default chain
  const tomorrowRef = todayPlan.win.dayStart + DAY + HOUR; // inside tomorrow's logical day
  const tPlan = computePlan({ now: tomorrowRef, settings: inp.settings, goal: inp.tomorrowGoal, intakes: [] });
  const tw = tPlan.win;
  const morningAt = tw.wake + 5 * MIN;
  if (morningAt > inp.now) {
    items.push({
      at: morningAt,
      title: 'อรุณสวัสดิ์ ☀️',
      body: `เป้าวันนี้ ${inp.tomorrowGoal} ml · เริ่มด้วยน้ำ 1 แก้วหลังตื่นนะ`,
      ml: 250,
      kind: 'morning',
    });
    const chain = dayChain({ ...inp, now: tw.wake }, tw.wake, inp.tomorrowGoal, []).filter((r) => r.at > morningAt + 20 * MIN);
    items.push(...chain);
  }
  return items.filter((r) => r.at > inp.now).sort((a, b) => a.at - b.at);
}

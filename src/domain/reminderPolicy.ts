import { advise } from './advisor';
import { targetWeightAfter } from './intake';
import { computePlan, fracAt, IntakeLite, PlanSettings } from './planner';
import { clockOf, DAY, HOUR, inClockRange, MIN } from './time';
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
  light: { threshold: 220, maxGap: 140 * MIN, repeats: [75 * MIN, 90 * MIN, 120 * MIN], afterDrink: 35 * MIN, slot: 90 },
  normal: { threshold: 160, maxGap: 105 * MIN, repeats: [60 * MIN, 75 * MIN, 90 * MIN], afterDrink: 30 * MIN, slot: 60 },
  strong: { threshold: 120, maxGap: 75 * MIN, repeats: [45 * MIN, 60 * MIN, 75 * MIN], afterDrink: 25 * MIN, slot: 45 },
};

const MAX_PER_DAY = 10;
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

function describe(
  inp: ReminderInput,
  at: number,
  drunk: number,
  goal: number,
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
  if (advice.ml <= 0) return null;

  const ml = advice.ml;
  const deficit = Math.max(0, Math.round(-plan.diff / 10) * 10);

  // Simple & direct: tell the user immediately how much to drink right now and how far behind they are
  const title = deficit >= 100
    ? `ควรดื่ม ${ml} ml ตอนนี้ (ตามหลังเป้า ${deficit} ml)`
    : `ควรดื่ม ${ml} ml ตอนนี้`;

  let body = `วันนี้ ${Math.round(drunk).toLocaleString('en-US')} / ${Math.round(goal).toLocaleString('en-US')} ml`;
  if (inp.bottle) {
    const w = targetWeightAfter(inp.bottle, ml);
    if (w !== null) {
      body += ` · ชั่งแล้วควรเหลือ ~${w} g`;
    } else {
      body += ' · น้ำในกระบอกใกล้หมด เติมน้ำก่อนนะ';
    }
  }
  return { at, title, body, ml, kind: 'nudge' };
}

/** Build the deficit-driven chain of nudges for one logical day. */
function dayChain(inp: ReminderInput, startAt: number, goal: number, intakes: IntakeLite[]): ReminderItem[] {
  const lv = LEVELS[inp.settings.reminderLevel] ?? LEVELS.normal;
  const base = computePlan({ now: startAt, settings: inp.settings, goal, intakes, profile: inp.profile, slotMinutes: lv.slot });
  if (base.remaining <= 0) return [];
  const { win, curve } = base;
  const drunk = base.drunk;
  const last = base.lastDrinkAt;
  const out: ReminderItem[] = [];

  let t = Math.max(startAt + MIN, win.wake + 15 * MIN);
  if (last) t = Math.max(t, last + lv.afterDrink);
  if (base.tooFast) t = Math.max(t, startAt + HOUR);

  // Only trigger once actual intake falls behind expected pace by `threshold`
  let first: number | null = null;
  for (let x = t; x <= win.drinkEnd; x += STEP) {
    const expected = goal * fracAt(curve, x);
    if (expected - drunk >= lv.threshold) {
      first = x;
      break;
    }
  }
  if (first === null) return [];

  let at = skipQuiet(first, inp.settings);
  let k = 0;
  while (at <= win.drinkEnd && out.length < MAX_PER_DAY) {
    const item = describe(inp, at, drunk, goal, intakes);
    if (item) out.push(item);
    const gap = lv.repeats[Math.min(k, lv.repeats.length - 1)] * engagementFactor(inp.engagement, new Date(at).getHours());
    at = skipQuiet(at + gap, inp.settings);
    k++;
  }
  return out;
}

/** All reminders to schedule now: deficit-based reminders for today + tomorrow morning start. */
export function planReminders(inp: ReminderInput): ReminderItem[] {
  const items: ReminderItem[] = [];
  const todayPlan = computePlan({ now: inp.now, settings: inp.settings, goal: inp.goal, intakes: inp.intakes });
  items.push(...dayChain(inp, inp.now, inp.goal, inp.intakes));

  const tomorrowRef = todayPlan.win.dayStart + DAY + HOUR;
  const tPlan = computePlan({ now: tomorrowRef, settings: inp.settings, goal: inp.tomorrowGoal, intakes: [] });
  const tw = tPlan.win;
  const morningAt = tw.wake + 5 * MIN;
  if (morningAt > inp.now) {
    items.push({
      at: morningAt,
      title: 'เริ่มวันใหม่ · ควรดื่ม 250 ml',
      body: `เป้าวันนี้ ${Math.round(inp.tomorrowGoal).toLocaleString('en-US')} ml`,
      ml: 250,
      kind: 'morning',
    });
    const chain = dayChain({ ...inp, now: tw.wake }, tw.wake, inp.tomorrowGoal, []).filter((r) => r.at > morningAt + 20 * MIN);
    items.push(...chain);
  }
  return items.filter((r) => r.at > inp.now).sort((a, b) => a.at - b.at);
}

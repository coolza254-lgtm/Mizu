import { fracAt, type IntakeLite, type Plan } from './planner';
import { fmtTime, HOUR, MIN } from './time';
import { clearTime, KIDNEY_ML_PER_HOUR, projectLoad, STOMACH_COMFORT_ML, STOMACH_SETTLE_ML, waterLoad } from './waterLoad';

/**
 * "How much should I drink right now?"
 *
 * Follows the day's plan, but never beyond what is comfortable for the time of day or safe in a short period.
 * Healthy kidneys clear roughly 0.8–1 L of water per hour; drinking faster than that for hours is what leads to
 * water intoxication (hyponatremia), so the rolling limits stay below it.
 */
export type Phase = 'night' | 'wakeup' | 'morning' | 'day' | 'evening' | 'winddown';

export type AdviceLevel = 'drink' | 'sip' | 'wait' | 'stop' | 'done';

export type Advice = {
  level: AdviceLevel;
  /** suggested amount right now (0 = none) */
  ml: number;
  title: string;
  reason: string;
  phase: Phase;
  /** when to drink again, if not now */
  nextAt: number | null;
  /** drunk in the last 60 minutes, and the most that is advised */
  hourUsed: number;
  hourMax: number;
  /** water drunk recently that the body is still handling (stomach + waiting for the kidneys) */
  load: number;
  stomach: number;
  /** when that load is expected to be gone */
  clearAt: number | null;
  /** what can still be reached comfortably today */
  safeTotal: number;
  reachable: boolean;
};

/** Most in one go, and most per hour, by time of day. */
const LIMITS: Record<Phase, { sitting: number; hourly: number }> = {
  night: { sitting: 100, hourly: 100 },
  wakeup: { sitting: 400, hourly: 650 },
  morning: { sitting: 350, hourly: 600 },
  day: { sitting: 300, hourly: 500 },
  evening: { sitting: 200, hourly: 300 },
  winddown: { sitting: 120, hourly: 150 },
};
/** Most over the whole wind-down before bed. */
const WINDDOWN_TOTAL = 250;
/** Rolling three-hour ceiling, whatever the goal. */
export const MAX_3H = 1600;
const MIN_USEFUL = 80;
const r10 = (n: number) => Math.round(n / 10) * 10;
const f10 = (n: number) => Math.floor(n / 10) * 10;

export function phaseAt(t: number, win: Plan['win']): Phase {
  if (t < win.wake || t >= win.sleep) return 'night';
  if (t >= win.drinkEnd) return 'winddown';
  if (t >= win.drinkEnd - 2.5 * HOUR) return 'evening';
  if (t < win.wake + 1.5 * HOUR) return 'wakeup';
  if (t < win.wake + 5 * HOUR) return 'morning';
  return 'day';
}

/** Absolute hourly ceiling: scaled to body size, never above 800 ml. */
export function hourCeiling(bodyWeight: number): number {
  return r10(Math.min(800, Math.max(450, bodyWeight * 12)));
}

/** Ceiling for the whole day. A goal set higher than this is the user's own choice and is respected. */
export function dayCeiling(bodyWeight: number, goal: number): number {
  return Math.max(goal, Math.min(5000, bodyWeight * 60));
}

/** Amount that can still be drunk today at a comfortable pace. */
function comfortableRest(now: number, win: Plan['win']): number {
  let sum = 0;
  const step = 15 * MIN;
  for (let t = Math.max(now, win.wake); t < win.drinkEnd; t += step) {
    sum += LIMITS[phaseAt(t, win)].hourly * 0.8 * (Math.min(step, win.drinkEnd - t) / HOUR);
  }
  return sum + (now < win.sleep ? WINDDOWN_TOTAL / 2 : 0);
}

export function advise(input: { now: number; plan: Plan; intakes: IntakeLite[]; bodyWeight: number }): Advice {
  const { now, plan, bodyWeight } = input;
  const { win, curve, goal } = plan;
  const phase = phaseAt(now, win);
  const lim = LIMITS[phase];
  const past = input.intakes.filter((i) => i.at <= now);
  const sumSince = (from: number) => past.reduce((a, i) => (i.at > from ? a + i.ml : a), 0);

  const ceiling = hourCeiling(bodyWeight);
  const hourUsed = Math.round(sumSince(now - HOUR));
  const hourMax = Math.min(lim.hourly, ceiling);
  const used3h = sumSince(now - 3 * HOUR);
  const load = waterLoad(past, now);
  const safeTotal = Math.min(goal, r10(plan.drunk + comfortableRest(now, win)));
  const base = { phase, hourUsed, hourMax, safeTotal, reachable: safeTotal >= goal * 0.97, load: load.total, stomach: load.stomach, clearAt: load.total > 10 ? clearTime(past, now) : null };

  /** Earliest time the rolling limits allow another `need` ml. */
  const freeAt = (need: number): number => {
    const hit = projectLoad(past, now, 210, (t, l) => {
      if (t < now + 5 * MIN) return false;
      const h = past.reduce((a, i) => (i.at > t - HOUR ? a + i.ml : a), 0);
      const h3 = past.reduce((a, i) => (i.at > t - 3 * HOUR ? a + i.ml : a), 0);
      const cap = Math.min(LIMITS[phaseAt(t, win)].hourly, ceiling);
      return h + need <= cap && h3 + need <= MAX_3H && l.stomach < STOMACH_SETTLE_ML && l.total + need <= cap;
    });
    return hit === null ? now + 3.5 * HOUR : Math.ceil(hit / (5 * MIN)) * 5 * MIN;
  };
  /** A wait that would run into bedtime becomes "enough for today". */
  const waiting = (at: number, title: string, reason: string, level: AdviceLevel = 'wait'): Advice => ({
    ...base,
    level,
    ml: 0,
    title,
    reason,
    nextAt: at < win.sleep ? at : null,
  });

  // ---- safety first ----
  if (hourUsed >= ceiling || used3h >= MAX_3H || load.total >= ceiling || plan.drunk >= dayCeiling(bodyWeight, goal) + 500) {
    const why =
      load.total >= ceiling
        ? `ร่างกายยังมีน้ำที่รอขับออกราว ${load.total} ml (ไตขับได้ราว ${KIDNEY_ML_PER_HOUR} ml/ชม.)`
        : hourUsed >= ceiling
        ? `ชั่วโมงที่ผ่านมาดื่มไป ${hourUsed} ml`
        : used3h >= MAX_3H
          ? `3 ชั่วโมงที่ผ่านมาดื่มไป ${Math.round(used3h)} ml`
          : `วันนี้ดื่มไป ${Math.round(plan.drunk)} ml`;
    const over = hourUsed < ceiling && used3h < MAX_3H && load.total < ceiling;
    return waiting(
      over ? win.sleep : freeAt(MIN_USEFUL),
      'พักก่อน อย่าเพิ่งดื่มเพิ่ม',
      `${why} เร็วหรือมากกว่าที่ไตขับออกทัน เสี่ยงโซเดียมในเลือดต่ำ หากปวดหัว คลื่นไส้ หรือสับสน ให้รีบพบแพทย์`,
      'stop',
    );
  }

  if (plan.remaining <= 0) return { ...base, level: 'done', ml: 0, title: 'ครบเป้าแล้ว', reason: 'ดื่มเพิ่มเฉพาะเมื่อกระหาย', nextAt: null };

  if (phase === 'night') {
    if (now < win.wake)
      return waiting(win.wake, 'ยังไม่ถึงเวลาดื่ม', `เริ่มดื่มหลังตื่น ${fmtTime(win.wake)} ถ้ากระหายจิบได้ไม่เกิน ${lim.sitting} ml`);
    return { ...base, level: 'wait', ml: 0, title: 'พักผ่อน ไม่ต้องดื่มชดเชย', reason: `ถ้ากระหายจิบได้ไม่เกิน ${lim.sitting} ml จะได้ไม่ต้องตื่นมาเข้าห้องน้ำ`, nextAt: null };
  }

  if (phase === 'winddown') {
    const room = WINDDOWN_TOTAL - sumSince(win.drinkEnd);
    const ml = f10(Math.min(lim.sitting, hourMax - hourUsed, room, plan.remaining));
    if (ml < 50 || load.stomach >= 80)
      return { ...base, level: 'wait', ml: 0, title: 'พอแล้วสำหรับคืนนี้', reason: 'ใกล้เวลานอน ดื่มเพิ่มจะทำให้ปัสสาวะบ่อยตอนกลางคืน ที่เหลือไม่ต้องฝืน', nextAt: null };
    return { ...base, level: 'sip', ml, title: 'จิบเบาๆ ก่อนนอน', reason: `ใกล้เวลานอน จำกัดไว้ไม่เกิน ${ml} ml จะได้ไม่ต้องตื่นมาเข้าห้องน้ำ`, nextAt: null };
  }

  // ---- what the plan wants within the next 45 minutes ----
  const ahead = Math.min(now + 45 * MIN, win.drinkEnd);
  const want = goal * fracAt(curve, ahead) - plan.drunk;
  if (want < MIN_USEFUL && plan.remaining > MIN_USEFUL) {
    let t = now;
    while (t < win.drinkEnd && goal * fracAt(curve, t) - plan.drunk < 120) t += 5 * MIN;
    return waiting(t, 'ยังไม่ต้องดื่ม', plan.diff > 0 ? 'ดื่มนำแผนอยู่ ปล่อยให้ร่างกายดูดซึมก่อน' : 'เพิ่งดื่มไปพอดีกับแผนแล้ว');
  }

  // a glass a few minutes ago: let it settle
  if (load.stomach >= STOMACH_SETTLE_ML)
    return waiting(freeAt(MIN_USEFUL), 'เพิ่งดื่มไป พักสักครู่', `น้ำที่เพิ่งดื่มยังอยู่ในกระเพาะราว ${load.stomach} ml รอให้ดูดซึมก่อน (ลดลงครึ่งหนึ่งทุก ~13 นาที)`);

  const room = Math.min(hourMax - hourUsed, MAX_3H - used3h, hourMax - load.total, STOMACH_COMFORT_ML - load.stomach);
  const wanted = Math.min(want, plan.remaining);
  const ml = f10(Math.min(wanted, lim.sitting, room));
  if (ml < Math.min(50, wanted))
    return waiting(
      freeAt(MIN_USEFUL),
      'พักสักครู่',
      load.total > hourUsed - 50 ? `ร่างกายยังจัดการน้ำที่ดื่มไปอยู่ราว ${load.total} ml ให้ไตขับออกก่อนค่อยดื่มต่อ` : `ชั่วโมงนี้ดื่มไป ${hourUsed} จาก ${hourMax} ml ที่แนะนำสำหรับช่วงนี้`,
    );

  const capped = ml < f10(wanted) - 20;
  const reason = !base.reachable
    ? `วันนี้ดื่มได้อย่างปลอดภัยราว ${safeTotal.toLocaleString('en-US')} ml ไม่ต้องเร่งให้ครบเป้า`
    : phase === 'wakeup'
      ? 'หลังตื่นร่างกายขาดน้ำ ช่วงนี้ดื่มได้มาก แต่ค่อยๆ ดื่มใน 10–15 นาที'
      : phase === 'evening'
        ? 'ใกล้ค่ำแล้ว ลดปริมาณต่อครั้งลง จะได้ไม่ปัสสาวะบ่อยตอนกลางคืน'
        : capped
          ? 'ช้ากว่าแผนอยู่ แต่ทยอยไล่ทัน ไม่ดื่มรวดเดียว'
          : phase === 'morning'
            ? 'ช่วงเช้าดื่มได้มากกว่าช่วงอื่น ทยอยจิบ'
            : 'ทยอยจิบ ไม่ต้องดื่มรวดเดียว';
  return { ...base, level: ml <= 120 ? 'sip' : 'drink', ml: Math.max(10, ml), title: 'ตอนนี้ควรดื่ม', reason, nextAt: null };
}

/**
 * Follow the advice from `now` until bedtime and return what would be drunk when.
 * Used to check that the advice actually leads to the goal.
 */
export function simulate(now: number, until: number, bodyWeight: number, intakes: IntakeLite[], planAt: (t: number, intakes: IntakeLite[]) => Plan, stepMin = 20): IntakeLite[] {
  const all = [...intakes];
  const out: IntakeLite[] = [];
  for (let t = now; t < until; t += stepMin * MIN) {
    const a = advise({ now: t, plan: planAt(t, all), intakes: all, bodyWeight });
    if (a.ml > 0) {
      const d = { at: t, ml: a.ml };
      all.push(d);
      out.push(d);
    }
  }
  return out;
}

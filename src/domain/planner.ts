import { dayWindow, DayWindow, HOUR, MIN } from './time';
import type { Settings } from './types';
import { waterLoad } from './waterLoad';

/** Above this in a rolling hour we gently warn (kidneys handle ~0.8–1 L/h). */
export const TOO_FAST_ML_PER_HOUR = 800;
/** Unprocessed water (stomach + waiting for the kidneys) above which drinking counts as too fast. */
export const TOO_FAST_LOAD_ML = 600;
/** Comfortable sustained rate used for "can I still make it?" projection. */
export const COMFORT_ML_PER_HOUR = 450;
/** Never suggest more than this in one go. */
export const MAX_SIP_ML = 350;
const BUCKET = 15 * MIN;

export type IntakeLite = { at: number; ml: number };
export type PlanSettings = Pick<Settings, 'wakeMin' | 'sleepMin' | 'dayStartHour'>;

export type Curve = { win: DayWindow; starts: number[]; cum: number[] };

/**
 * Ideal cumulative-intake curve across the waking day.
 * Front-loaded (more in the morning, tapering toward bedtime) plus a wake-up glass.
 * When a personal 24h profile is given, it's blended in so the plan follows real habits.
 */
export function makeCurve(now: number, s: PlanSettings, profile?: number[] | null): Curve {
  const win = dayWindow(now, s);
  const starts: number[] = [];
  const weights: number[] = [];
  const n = Math.max(1, Math.round((win.drinkEnd - win.wake) / BUCKET));
  for (let i = 0; i < n; i++) {
    const t = win.wake + i * BUCKET;
    const x = n === 1 ? 0 : i / (n - 1);
    let w = 1.3 - 0.6 * x;
    if (i < 2) w += 1.2; // wake-up glass
    starts.push(t);
    weights.push(w);
  }
  if (profile && profile.length === 24) {
    const hourShare = starts.map((t) => profile[new Date(t).getHours()] ?? 0);
    const meanP = hourShare.reduce((a, b) => a + b, 0) / n;
    const meanI = weights.reduce((a, b) => a + b, 0) / n;
    if (meanP > 0) {
      for (let i = 0; i < n; i++) {
        weights[i] = 0.65 * (weights[i] / meanI) + 0.35 * (hourShare[i] / meanP);
      }
    }
  }
  const total = weights.reduce((a, b) => a + b, 0);
  const cum: number[] = [];
  let acc = 0;
  for (const w of weights) {
    acc += w / total;
    cum.push(acc);
  }
  cum[cum.length - 1] = 1;
  return { win, starts, cum };
}

/** Fraction of the daily goal that should be done by time t (0..1). */
export function fracAt(c: Curve, t: number): number {
  if (t <= c.win.wake) return 0;
  if (t >= c.win.drinkEnd) return 1;
  const i = Math.min(c.starts.length - 1, Math.floor((t - c.win.wake) / BUCKET));
  const prev = i === 0 ? 0 : c.cum[i - 1];
  const part = Math.min(1, (t - c.starts[i]) / BUCKET);
  return prev + (c.cum[i] - prev) * part;
}

export type PlanStatus = 'before' | 'behind' | 'ontrack' | 'ahead' | 'done' | 'late' | 'night';
export type Slot = { by: number; ml: number };

export type Plan = {
  goal: number;
  drunk: number;
  remaining: number;
  pct: number;
  expectedNow: number;
  diff: number;
  status: PlanStatus;
  recent60: number;
  tooFast: boolean;
  lastDrinkAt: number | null;
  slots: Slot[];
  next: Slot | null;
  projected: number;
  projectedPct: number;
  win: DayWindow;
  curve: Curve;
};

export type PlanInput = {
  now: number;
  settings: PlanSettings;
  goal: number;
  /** intakes of the current logical day (others are ignored safely) */
  intakes: IntakeLite[];
  profile?: number[] | null;
  slotMinutes?: number;
};

const r10 = (n: number) => Math.round(n / 10) * 10;

export function onTrackThreshold(goal: number) {
  return Math.max(150, goal * 0.06);
}

export function computePlan(input: PlanInput): Plan {
  const { now, settings, goal } = input;
  const slotMs = (input.slotMinutes ?? 60) * MIN;
  const curve = makeCurve(now, settings, input.profile);
  const win = curve.win;
  const today = input.intakes.filter((i) => i.at >= win.dayStart && i.at <= now);
  const drunk = today.reduce((a, i) => a + i.ml, 0);
  const remaining = Math.max(0, goal - drunk);
  const expectedNow = Math.round(goal * fracAt(curve, now));
  const diff = drunk - expectedNow;
  const recent60 = today.filter((i) => i.at > now - HOUR).reduce((a, i) => a + i.ml, 0);
  // fast drinking = the body still has a lot to handle, not just a big total in the last 60 minutes
  const tooFast = recent60 > TOO_FAST_ML_PER_HOUR || waterLoad(today, now).total > TOO_FAST_LOAD_ML;
  const lastDrinkAt = today.length ? Math.max(...today.map((i) => i.at)) : null;

  let status: PlanStatus;
  const thr = onTrackThreshold(goal);
  if (remaining <= 0) status = 'done';
  else if (now < win.wake) status = 'before';
  else if (now >= win.sleep) status = 'night';
  else if (now >= win.drinkEnd) status = 'late';
  else if (diff < -thr) status = 'behind';
  else if (diff > thr) status = 'ahead';
  else status = 'ontrack';

  // Remaining plan: spread what's left over the rest of the curve's shape,
  // so a deficit is caught up gradually instead of chugging it all at once.
  const slots: Slot[] = [];
  if (remaining > 0 && now < win.drinkEnd) {
    let from = Math.max(now, win.wake);
    if (tooFast) from = Math.max(from, now + 45 * MIN);
    from = Math.min(from, win.drinkEnd);
    const f0 = fracAt(curve, Math.max(now, win.wake));
    const span = 1 - f0;
    const target = (t: number) =>
      span <= 0 ? remaining : (remaining * (fracAt(curve, t) - f0)) / span;
    let carry = 0;
    let prevT = Math.max(now, win.wake);
    let prevTarget = 0;
    // first slot ends at the next round slot boundary after `from` (min 30 min away)
    let t = Math.max(from + 30 * MIN, Math.ceil((from + 1) / slotMs) * slotMs);
    while (prevT < win.drinkEnd) {
      t = Math.min(t, win.drinkEnd);
      const tg = target(t);
      let ml = tg - prevTarget + carry;
      prevTarget = tg;
      if (ml < 80 && t < win.drinkEnd) {
        carry = ml;
      } else {
        carry = 0;
        slots.push({ by: t, ml: Math.max(10, r10(ml)) });
      }
      prevT = t;
      t += slotMs;
    }
    // fix rounding so slots sum to remaining
    const sum = slots.reduce((a, s) => a + s.ml, 0);
    if (slots.length) slots[slots.length - 1].ml = Math.max(10, slots[slots.length - 1].ml + (remaining - sum));
  }

  let next: Slot | null = slots[0] ?? null;
  if (next) next = { ...next, ml: Math.min(MAX_SIP_ML, Math.max(next.ml, Math.min(150, remaining))) };
  if (!next && status === 'late') next = { by: win.sleep, ml: Math.min(remaining, 250) };

  const hoursLeft = Math.max(0, (win.drinkEnd - Math.max(now, win.wake)) / HOUR);
  const projected = Math.min(goal, Math.round(drunk + Math.min(remaining, hoursLeft * COMFORT_ML_PER_HOUR)));

  return {
    goal,
    drunk,
    remaining,
    pct: goal > 0 ? drunk / goal : 0,
    expectedNow,
    diff,
    status,
    recent60,
    tooFast,
    lastDrinkAt,
    slots,
    next,
    projected,
    projectedPct: goal > 0 ? projected / goal : 1,
    win,
    curve,
  };
}

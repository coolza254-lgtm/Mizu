import { DAY, logicalDayKey, logicalDayStart } from './time';
import type { IntakeLite } from './planner';

/** ml per clock hour within one logical day (index = clock hour). */
export function hourlyTotals(intakes: IntakeLite[], dayStart: number): number[] {
  const out = new Array(24).fill(0);
  const end = dayStart + DAY;
  for (const i of intakes) {
    if (i.at >= dayStart && i.at < end) out[new Date(i.at).getHours()] += i.ml;
  }
  return out;
}

/** ml per logical day key. */
export function dailyTotals(intakes: IntakeLite[], dayStartHour: number): Map<string, number> {
  const m = new Map<string, number>();
  for (const i of intakes) {
    const k = logicalDayKey(i.at, dayStartHour);
    m.set(k, (m.get(k) ?? 0) + i.ml);
  }
  return m;
}

/** Logical day keys for the n days ending at (and including) the day of `now`, oldest first. */
export function lastNDays(now: number, n: number, dayStartHour: number): { key: string; start: number }[] {
  const today = logicalDayStart(now, dayStartHour);
  const out: { key: string; start: number }[] = [];
  for (let k = n - 1; k >= 0; k--) {
    // step by calendar day (DST-safe enough via Date)
    const d = new Date(today);
    d.setDate(d.getDate() - k);
    out.push({ key: logicalDayKey(d.getTime() + 1, dayStartHour), start: d.getTime() });
  }
  return out;
}

/** Consecutive days reaching the goal, counting back from today (today counts only if reached). */
export function streak(
  now: number,
  totals: Map<string, number>,
  goalFor: (key: string) => number,
  dayStartHour: number,
): number {
  const days = lastNDays(now, 366, dayStartHour).reverse();
  let s = 0;
  for (let idx = 0; idx < days.length; idx++) {
    const { key } = days[idx];
    const ok = (totals.get(key) ?? 0) >= goalFor(key);
    if (ok) s++;
    else if (idx === 0) continue; // today not finished yet — don't break the streak
    else break;
  }
  return s;
}

/**
 * Personal hourly drinking profile (share of daily intake per clock hour), from recent days.
 * Returns null until there are at least `minDays` days with data.
 */
export function personalProfile(intakes: IntakeLite[], now: number, dayStartHour: number, days = 14, minDays = 7): number[] | null {
  const from = logicalDayStart(now, dayStartHour) - days * DAY;
  const todayStart = logicalDayStart(now, dayStartHour);
  const recent = intakes.filter((i) => i.at >= from && i.at < todayStart);
  const dayKeys = new Set(recent.map((i) => logicalDayKey(i.at, dayStartHour)));
  if (dayKeys.size < minDays) return null;
  const h = new Array(24).fill(0);
  let total = 0;
  for (const i of recent) {
    h[new Date(i.at).getHours()] += i.ml;
    total += i.ml;
  }
  if (total <= 0) return null;
  return h.map((v) => v / total);
}

export function peakHour(hours: number[]): number | null {
  let best = -1;
  let idx: number | null = null;
  hours.forEach((v, i) => {
    if (v > best && v > 0) {
      best = v;
      idx = i;
    }
  });
  return idx;
}

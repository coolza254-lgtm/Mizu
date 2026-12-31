export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

const pad = (n: number) => String(n).padStart(2, '0');

/** Local calendar date key of a timestamp. */
export function dateKey(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Start (ms) of the logical day containing t. A logical day starts at dayStartHour. */
export function logicalDayStart(t: number, dayStartHour: number): number {
  const d = new Date(t);
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate(), dayStartHour, 0, 0, 0);
  if (start.getTime() > t) start.setDate(start.getDate() - 1);
  return start.getTime();
}

/** Logical day key (YYYY-MM-DD of the day it started on). */
export function logicalDayKey(t: number, dayStartHour: number): string {
  return dateKey(logicalDayStart(t, dayStartHour));
}

/** Calendar midnight of the logical day. */
function logicalMidnight(dayStart: number): number {
  const d = new Date(dayStart);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Clock time (minutes since midnight) on the logical day → absolute ms. */
export function atClock(dayStart: number, minutes: number, dayStartHour: number): number {
  const mid = new Date(logicalMidnight(dayStart));
  let m = minutes;
  if (m < dayStartHour * 60) m += 24 * 60; // e.g. 01:00 belongs to the end of the logical day
  mid.setMinutes(m);
  return mid.getTime();
}

export type DayWindow = { dayStart: number; wake: number; sleep: number; drinkEnd: number };

/** Minutes before sleep at which drinking should be done (avoid bathroom trips at night). */
export const WIND_DOWN_MIN = 90;

export function dayWindow(t: number, s: { wakeMin: number; sleepMin: number; dayStartHour: number }): DayWindow {
  const dayStart = logicalDayStart(t, s.dayStartHour);
  const wake = atClock(dayStart, s.wakeMin, s.dayStartHour);
  let sleep = atClock(dayStart, s.sleepMin, s.dayStartHour);
  if (sleep <= wake) sleep += DAY;
  const drinkEnd = Math.max(wake + HOUR, sleep - WIND_DOWN_MIN * MIN);
  return { dayStart, wake, sleep, drinkEnd };
}

export function fmtTime(t: number): string {
  const d = new Date(t);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fmtClock(minutes: number): string {
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}

/** Is clock minute m inside [start,end) (handles ranges crossing midnight)? */
export function inClockRange(m: number, start: number, end: number): boolean {
  if (start === end) return false;
  return start < end ? m >= start && m < end : m >= start || m < end;
}

export function clockOf(t: number): number {
  const d = new Date(t);
  return d.getHours() * 60 + d.getMinutes();
}

import type { Settings } from './types';

export const round50 = (n: number) => Math.round(n / 50) * 50;

export function autoGoal(bodyWeight: number, mlPerKg: number): number {
  return Math.min(5000, Math.max(1000, round50(bodyWeight * mlPerKg)));
}

/** Goal for a day; `extra` is a one-tap per-day boost (exercise/hot day). */
export function computeGoal(s: Pick<Settings, 'goalMode' | 'goalMl' | 'bodyWeight' | 'mlPerKg'>, extra = 0): number {
  const base = s.goalMode === 'manual' ? s.goalMl : autoGoal(s.bodyWeight, s.mlPerKg);
  return Math.max(500, base + extra);
}

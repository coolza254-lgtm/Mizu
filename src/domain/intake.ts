import type { Bottle } from './types';

/** Scale noise tolerance (g). Differences smaller than this are ignored. */
export const NOISE_G = 5;
/** Heavier by more than this → the bottle was probably topped up. */
export const REFILL_G = 20;
/** Single drink larger than this asks for confirmation (likely a typo). */
export const BIG_DRINK_ML = 1000;

export type WeighResult =
  | { kind: 'drink'; ml: number; remaining: number; big: boolean }
  | { kind: 'nochange' }
  | { kind: 'refill'; added: number }
  | { kind: 'belowTare' }
  | { kind: 'invalid' };

/** Reference weight to compare against: last known weight, or the remembered full weight. */
export function referenceWeight(b: Bottle): number {
  return b.current ?? b.full;
}

export function remainingMl(b: Pick<Bottle, 'tare'>, weight: number): number {
  return Math.max(0, Math.round(weight - b.tare));
}

export function capacityMl(b: Pick<Bottle, 'tare' | 'full'>): number {
  return Math.max(0, Math.round(b.full - b.tare));
}

/** Evaluate a weighing of bottle b showing `weight` grams. 1 g of water = 1 ml. */
export function evaluateWeighing(b: Bottle, weight: number): WeighResult {
  if (!Number.isFinite(weight) || weight <= 0) return { kind: 'invalid' };
  if (weight < b.tare - 10) return { kind: 'belowTare' };
  const ref = referenceWeight(b);
  const diff = ref - weight;
  if (diff < -REFILL_G) return { kind: 'refill', added: Math.round(-diff) };
  if (Math.abs(diff) <= NOISE_G || diff < 0) return { kind: 'nochange' };
  const ml = Math.round(diff);
  return { kind: 'drink', ml, remaining: remainingMl(b, Math.max(weight, b.tare)), big: ml > BIG_DRINK_ML };
}

export type FillResult =
  | { kind: 'ok'; added: number | null; total: number; overFull: boolean }
  | { kind: 'lighter'; prev: number }
  | { kind: 'belowTare' }
  | { kind: 'invalid' };

/**
 * A (possibly partial) refill: the whole bottle is weighed after topping up.
 * `added` compares with the last known weight (null if unknown); `total` is the water now inside.
 */
export function evaluateFill(b: Bottle, weight: number): FillResult {
  if (!Number.isFinite(weight) || weight <= 0) return { kind: 'invalid' };
  if (weight < b.tare - 10) return { kind: 'belowTare' };
  const prev = b.current;
  if (prev !== null && weight < prev - NOISE_G) return { kind: 'lighter', prev: Math.round(prev) };
  return {
    kind: 'ok',
    added: prev === null ? null : Math.max(0, Math.round(weight - prev)),
    total: remainingMl(b, weight),
    overFull: weight > b.full + NOISE_G,
  };
}

/** Weight the bottle should show after drinking `ml` more. null if the bottle can't hold that much now. */
export function targetWeightAfter(b: Bottle, ml: number): number | null {
  const ref = referenceWeight(b);
  const target = Math.round(ref - ml);
  return target >= b.tare ? target : null;
}

/** How full the bottle is, 0..1. Unknown weight counts as empty. */
export function fillFraction(b: Pick<Bottle, 'tare' | 'full'>, weight: number | null): number {
  const cap = capacityMl(b);
  if (weight === null || cap <= 0) return 0;
  return Math.min(1, remainingMl(b, weight) / cap);
}

/** When the water in the bottle runs out if the plan is followed. null = it lasts for the rest of the plan. */
export function lastsUntil(slots: { by: number; ml: number }[], waterMl: number, now: number): number | null {
  let left = waterMl;
  let from = now;
  for (const s of slots) {
    if (s.ml > left) return Math.round(from + (s.by - from) * (left / s.ml));
    left -= s.ml;
    from = s.by;
  }
  return null;
}

/** How many more full bottles are needed to reach the goal, after finishing what's in the bottle. */
export function refillsNeeded(goalLeft: number, waterMl: number, capacity: number): number {
  if (capacity <= 0) return 0;
  return Math.max(0, Math.ceil((goalLeft - waterMl) / capacity));
}

/** Human description of an amount relative to the bottle ("ครึ่งกระบอก"). */
export function bottleFraction(b: Pick<Bottle, 'tare' | 'full'>, ml: number): string | null {
  const cap = capacityMl(b);
  if (cap <= 0) return null;
  const f = ml / cap;
  if (f >= 0.95) return 'ทั้งกระบอก';
  if (f >= 0.7) return 'ราว 3/4 กระบอก';
  if (f >= 0.45) return 'ราวครึ่งกระบอก';
  if (f >= 0.2) return 'ราว 1/4 กระบอก';
  return null;
}

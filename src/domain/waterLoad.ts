import { MIN } from './time';

/**
 * How much recently drunk water the body is still handling.
 *
 * Two compartments, simulated minute by minute so nothing is "forgotten" at a hard window edge:
 *  1. Stomach — plain water empties exponentially; half-emptying time ≈ 13 min for 250 ml
 *     (ultrasound study, PubMed 15370684).
 *  2. Absorbed excess — removed by the kidneys at a limited rate. Peak free-water clearance in healthy
 *     adults is ≈ 11 ml/min ≈ 670 ml/h, reached only after ~2 h of loading (PubMed 11732457); drinking
 *     faster than ~750 ml/h overwhelms it (StatPearls, hyponatremia). We use a conservative 500 ml/h.
 */
export const GASTRIC_HALF_MIN = 13;
export const KIDNEY_ML_PER_HOUR = 500;
/** More than this in the stomach at once is uncomfortable. */
export const STOMACH_COMFORT_ML = 500;
/** Let the last drink leave the stomach before the next one. */
export const STOMACH_SETTLE_ML = 150;

const K = Math.LN2 / GASTRIC_HALF_MIN; // per minute
const CLEAR_PER_MIN = KIDNEY_ML_PER_HOUR / 60;
/** Older intakes are fully processed (8 h × 500 ml/h = 4 L). */
const HORIZON = 8 * 60 * MIN;

export type Load = {
  /** still in the stomach */
  stomach: number;
  /** absorbed, waiting for the kidneys */
  body: number;
  /** stomach + body: water not yet handled */
  total: number;
};

type IntakeLite = { at: number; ml: number };

function step(s: { g: number; b: number }) {
  const out = s.g * (1 - Math.exp(-K));
  s.g -= out;
  s.b = Math.max(0, s.b + out - CLEAR_PER_MIN);
}

/** Load at time t from intakes before it. */
export function waterLoad(intakes: IntakeLite[], t: number): Load {
  const list = intakes.filter((i) => i.at <= t && i.at > t - HORIZON).sort((a, b) => a.at - b.at);
  const s = { g: 0, b: 0 };
  if (list.length) {
    let cur = list[0].at;
    let idx = 0;
    while (cur <= t) {
      while (idx < list.length && list[idx].at <= cur) s.g += list[idx++].ml;
      if (cur + MIN > t) break;
      step(s);
      cur += MIN;
    }
    while (idx < list.length) s.g += list[idx++].ml; // same-minute intakes
  }
  const stomach = Math.round(s.g);
  const body = Math.round(s.b);
  return { stomach, body, total: stomach + body };
}

/** Load at future times, assuming nothing more is drunk. `fn` returns true to stop. */
export function projectLoad(intakes: IntakeLite[], from: number, maxMin: number, fn: (t: number, l: Load) => boolean): number | null {
  const l0 = waterLoad(intakes, from);
  const s = { g: l0.stomach, b: l0.body };
  for (let m = 0; m <= maxMin; m++) {
    const t = from + m * MIN;
    const l = { stomach: Math.round(s.g), body: Math.round(s.b), total: Math.round(s.g + s.b) };
    if (fn(t, l)) return t;
    step(s);
  }
  return null;
}

/** When the body will have finished handling what was drunk (load ≈ 0). */
export function clearTime(intakes: IntakeLite[], now: number): number {
  return projectLoad(intakes, now, 8 * 60, (_, l) => l.total <= 10) ?? now + HORIZON;
}

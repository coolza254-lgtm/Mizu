/**
 * Shape of the Nitori AW-530 stainless bottle, in centimetres (7.3 × 7.3 × 19 cm, 0.53 L).
 * All parts are solids of revolution around the y axis, so each is an (r, y) outline.
 */
/** Weight and capacity are measured on the real bottle (catalogue says 240 g / 530 ml). */
export const SPEC = {
  model: 'Nitori AW-530',
  colorName: 'สีขาว',
  capacityMl: 500,
  weightG: 235,
  sizeLabel: '7.3 × 19 cm',
};

export type Pt = { r: number; y: number };

const arc = (cr: number, cy: number, rad: number, from: number, to: number, n: number): Pt[] =>
  Array.from({ length: n + 1 }, (_, i) => {
    const a = ((from + ((to - from) * i) / n) * Math.PI) / 180;
    return { r: cr + rad * Math.cos(a), y: cy + rad * Math.sin(a) };
  });

/** Cubic Bézier in (r, y). */
const bez = (a: Pt, b: Pt, c: Pt, d: Pt, n: number): Pt[] =>
  Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    const u = 1 - t;
    const f = (p: 'r' | 'y') => u * u * u * a[p] + 3 * u * u * t * b[p] + 3 * u * t * t * c[p] + t * t * t * d[p];
    return { r: f('r'), y: f('y') };
  });

export const BODY: Pt[] = [
  { r: 0, y: 0 },
  { r: 3.0, y: 0 },
  ...arc(3.05, 0.6, 0.6, -90, 0, 10),
  { r: 3.65, y: 4 },
  { r: 3.65, y: 9 },
  ...bez({ r: 3.65, y: 13.0 }, { r: 3.65, y: 14.0 }, { r: 3.18, y: 14.6 }, { r: 3.03, y: 15.25 }, 20),
  ...arc(2.98, 15.55, 0.22, -70, 90, 10),
  { r: 2.6, y: 15.77 },
];

export const LID: Pt[] = [
  { r: 2.6, y: 15.72 },
  { r: 2.82, y: 15.74 },
  { r: 2.82, y: 15.9 },
  ...arc(2.88, 16.06, 0.12, -90, 0, 6),
  { r: 3.0, y: 17 },
  ...arc(2.8, 18.02, 0.2, 0, 90, 8),
  { r: 2.56, y: 18.22 },
  { r: 2.5, y: 18.3 },
  { r: 2.5, y: 18.6 },
  ...arc(2.36, 18.86, 0.14, 0, 90, 8),
  { r: 2.1, y: 18.98 },
  { r: 0, y: 18.95 },
];

// ---------- inside ----------
export const INNER_FLOOR = 0.5;
export const INNER_R = 3.3;

/** Inner wall radius at height y. Mirrored by `innerR` in the shader. */
export function innerR(y: number): number {
  const ss = (a: number, b: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const foot = Math.min(1, Math.max(0, 1 - (y - INNER_FLOOR) / 0.7));
  return INNER_R - 0.65 * ss(13.0, 15.3, y) - 0.7 * (1 - Math.sqrt(1 - foot * foot));
}

const STEPS = 160;
/** Fill line: just below the shoulder, so the surface stays visible in the window when full. */
const TOP = 13.75;
const CUM: number[] = (() => {
  const out = [0];
  const dy = (TOP - INNER_FLOOR) / STEPS;
  for (let i = 0; i < STEPS; i++) {
    const r = innerR(INNER_FLOOR + (i + 0.5) * dy);
    out.push(out[i] + r * r * dy);
  }
  const total = out[STEPS];
  return out.map((v) => v / total);
})();

/** Fill fraction by volume (0..1) → water surface height, following the real shape of the bottle. */
export function fillHeight(frac: number): number {
  const f = Math.min(1, Math.max(0, frac));
  let lo = 0;
  let hi = STEPS;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (CUM[m] <= f) lo = m;
    else hi = m;
  }
  const t = (f - CUM[lo]) / Math.max(1e-9, CUM[hi] - CUM[lo]);
  return INNER_FLOOR + ((lo + t) * (TOP - INNER_FLOOR)) / STEPS;
}

// ---------- camera (shared by the renderer and the on-screen level marker) ----------
export const CAM = { dist: 62, pitch: 0.12, target: 10.55, half: 12.1 };

/** Vertical position (0 = top, 1 = bottom) of a point at height y, z towards the viewer. */
export function projectY(y: number, z = 0): number {
  const c = Math.cos(CAM.pitch);
  const s = Math.sin(CAM.pitch);
  const dy = y - CAM.target;
  const up = dy * c - z * s;
  const depth = CAM.dist - (dy * s + z * c);
  return 0.5 - 0.5 * (up / depth) * (CAM.dist / CAM.half);
}

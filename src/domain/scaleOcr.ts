/**
 * Pure parsing and stability tracking for digital scale LCD readings (7-segment OCR).
 */

export type ScaleRange = {
  min: number;
  max: number;
};

/** Common 7-segment OCR misreads mapped back to ASCII digits. */
const DIGIT_MAP: Record<string, string> = {
  O: '0',
  o: '0',
  D: '0',
  Q: '0',
  I: '1',
  i: '1',
  l: '1',
  L: '1',
  '|': '1',
  '!': '1',
  Z: '2',
  z: '2',
  S: '5',
  s: '5',
  G: '6',
  b: '6',
  B: '8',
  g: '9',
  q: '9',
};

const UNIT_WORDS = /^(g|gr|oz|ml|lb|lbs|kg|unit|tare|pcs)$/i;

/**
 * Normalizes a single token that looks like a 7-segment number.
 * Returns null if the token is a word/unit or cannot be converted to a finite number.
 */
function tokenToNumber(token: string): number | null {
  const cleaned = token.replace(/[,]+/g, '').trim();
  if (!cleaned || UNIT_WORDS.test(cleaned)) return null;

  // Strip a trailing standalone unit letter only if preceded by digits (e.g. "574g")
  const stripped = cleaned.replace(/([0-9])(g|oz|ml)$/i, '$1');

  // Must contain at least one real digit so random words like "UNIT" or "LOGO" never match.
  if (!/[0-9]/.test(stripped)) return null;

  let out = '';
  let dotCount = 0;
  for (const ch of stripped) {
    if (ch >= '0' && ch <= '9') {
      out += ch;
    } else if (ch === '.') {
      dotCount += 1;
      if (dotCount > 1) return null;
      out += '.';
    } else if (ch in DIGIT_MAP) {
      out += DIGIT_MAP[ch];
    } else {
      return null;
    }
  }

  if (!out || out === '.') return null;
  const num = Number(out);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num);
}

/**
 * Extracts all plausible integer gram readings from raw OCR text within `range`.
 * Returns the best candidate, or null if nothing valid is found.
 */
export function parseScaleReading(rawText: string, range: ScaleRange): number | null {
  if (!rawText) return null;

  // Join digits separated by a single space (e.g. "5 7 4" or "57 4") on the same line
  // before splitting, while keeping separate lines distinct.
  const lines = rawText.split(/\r?\n/);
  const candidates: number[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // 1. Try compacting digit-only spaces within the line (e.g., "5 74 g" -> "574")
    const withoutUnits = line.replace(/\b(oz|g|gr|ml|lb|lbs|kg|unit|tare|pcs)\b/gi, ' ');
    const compact = withoutUnits.replace(/\s+/g, '');
    if (compact) {
      const compactNum = tokenToNumber(compact);
      if (compactNum !== null && compactNum >= range.min && compactNum <= range.max) {
        candidates.push(compactNum);
      }
    }

    // 2. Also inspect individual whitespace-delimited tokens
    const tokens = line.split(/\s+/);
    for (const tok of tokens) {
      const num = tokenToNumber(tok);
      if (num !== null && num >= range.min && num <= range.max) {
        candidates.push(num);
      }
    }
  }

  if (candidates.length === 0) return null;

  // Prefer the candidate with the most digits (avoids picking a fragment like "74" over "574").
  candidates.sort((a, b) => String(b).length - String(a).length);
  return candidates[0];
}

export type StabilityState = {
  /** Non-null only once the reading has reached `required` matching frames. */
  stable: number | null;
  /** The current leading candidate number being accumulated. */
  candidate: number | null;
  /** How many frames in the active window agree with `candidate`. */
  count: number;
  /** Target count needed to lock in. */
  required: number;
};

export type StabilityTracker = {
  push: (value: number | null, now?: number) => StabilityState;
  reset: () => void;
};

/**
 * Sliding-window majority tracker that locks onto a scale reading only after
 * seeing the exact same integer `required` times within `windowSize` recent readings.
 */
export function createStabilityTracker(opts?: {
  required?: number;
  windowSize?: number;
  maxGapMs?: number;
}): StabilityTracker {
  const required = opts?.required ?? 3;
  const windowSize = opts?.windowSize ?? 5;
  const maxGapMs = opts?.maxGapMs ?? 700;

  let history: number[] = [];
  let lastValidAt = 0;

  return {
    push(value: number | null, now: number = Date.now()): StabilityState {
      if (value === null) {
        if (lastValidAt > 0 && now - lastValidAt > maxGapMs) {
          history = [];
          lastValidAt = 0;
        }
        const top = getTopCandidate(history);
        return { stable: null, candidate: top.value, count: top.count, required };
      }

      if (lastValidAt > 0 && now - lastValidAt > maxGapMs) {
        history = [];
      }
      lastValidAt = now;
      history.push(value);
      if (history.length > windowSize) {
        history.shift();
      }

      const top = getTopCandidate(history);
      return {
        stable: top.count >= required ? top.value : null,
        candidate: top.value,
        count: top.count,
        required,
      };
    },
    reset() {
      history = [];
      lastValidAt = 0;
    },
  };
}

function getTopCandidate(history: number[]): { value: number | null; count: number } {
  if (history.length === 0) return { value: null, count: 0 };
  const counts = new Map<number, number>();
  let bestVal = history[history.length - 1];
  let bestCount = 0;
  for (const v of history) {
    const c = (counts.get(v) ?? 0) + 1;
    counts.set(v, c);
    if (c >= bestCount) {
      bestCount = c;
      bestVal = v;
    }
  }
  return { value: bestVal, count: bestCount };
}

/**
 * Default plausible gram range for a given bottle.
 */
export function scaleRangeForBottle(bottle: { tare: number; full: number } | null | undefined): ScaleRange {
  if (!bottle) return { min: 10, max: 5000 };
  const min = Math.max(0, Math.floor(bottle.tare - 10));
  const max = Math.ceil(Math.max(bottle.full + 150, bottle.tare + 200));
  return { min, max };
}

export type ScaleSource = '7seg' | 'mlkit';

export type DualStabilityState = StabilityState & {
  /** True when the lock happened via instant agreement between 7-seg and ML Kit. */
  crossConfirmed: boolean;
  /** Latest valid reading from the dedicated 7-segment decoder. */
  last7Seg: number | null;
  /** Latest valid reading from ML Kit OCR. */
  lastMlKit: number | null;
};

export type DualEngineTracker = {
  push: (
    source: ScaleSource,
    value: number | null,
    confidence?: number,
    now?: number
  ) => DualStabilityState;
  reset: () => void;
};

/**
 * Dual-engine consensus tracker fusing a fast dedicated 7-segment decoder with ML Kit OCR.
 * - Cross-engine agreement locks INSTANTLY (~100ms) with high precision.
 * - Either engine alone can still lock after `required` agreeing frames.
 */
export function createDualEngineTracker(opts?: {
  required?: number;
  windowSize?: number;
  maxGapMs?: number;
  min7SegConfidence?: number;
}): DualEngineTracker {
  const required = opts?.required ?? 3;
  const windowSize = opts?.windowSize ?? 5;
  const maxGapMs = opts?.maxGapMs ?? 650;
  const min7SegConfidence = opts?.min7SegConfidence ?? 0.62;

  const segTracker = createStabilityTracker({ required, windowSize, maxGapMs });
  const mlTracker = createStabilityTracker({ required, windowSize, maxGapMs });

  let last7Seg: { value: number; at: number } | null = null;
  let lastMlKit: { value: number; at: number } | null = null;

  return {
    push(source: ScaleSource, value: number | null, confidence = 1, now = Date.now()): DualStabilityState {
      // Expire stale cross-engine memories
      if (last7Seg && now - last7Seg.at > maxGapMs) last7Seg = null;
      if (lastMlKit && now - lastMlKit.at > maxGapMs) lastMlKit = null;

      // Gate noisy low-confidence 7-seg guesses
      const accepted =
        value !== null && (source !== '7seg' || confidence >= min7SegConfidence) ? value : null;

      if (source === '7seg') {
        if (accepted !== null) last7Seg = { value: accepted, at: now };
        const st = segTracker.push(accepted, now);

        // Instant lock if 7-seg agrees with recent ML Kit reading!
        if (accepted !== null && lastMlKit && lastMlKit.value === accepted) {
          return {
            stable: accepted,
            candidate: accepted,
            count: required,
            required,
            crossConfirmed: true,
            last7Seg: last7Seg?.value ?? null,
            lastMlKit: lastMlKit.value,
          };
        }

        if (st.stable !== null) {
          return {
            ...st,
            crossConfirmed: false,
            last7Seg: last7Seg?.value ?? null,
            lastMlKit: lastMlKit?.value ?? null,
          };
        }

        // Surface whichever engine currently has the strongest progress
        return {
          ...st,
          crossConfirmed: false,
          last7Seg: last7Seg?.value ?? null,
          lastMlKit: lastMlKit?.value ?? null,
        };
      }

      // ML Kit path
      if (accepted !== null) lastMlKit = { value: accepted, at: now };
      const st = mlTracker.push(accepted, now);

      if (accepted !== null && last7Seg && last7Seg.value === accepted) {
        return {
          stable: accepted,
          candidate: accepted,
          count: required,
          required,
          crossConfirmed: true,
          last7Seg: last7Seg.value,
          lastMlKit: lastMlKit?.value ?? null,
        };
      }

      return {
        ...st,
        crossConfirmed: false,
        last7Seg: last7Seg?.value ?? null,
        lastMlKit: lastMlKit?.value ?? null,
      };
    },
    reset() {
      segTracker.reset();
      mlTracker.reset();
      last7Seg = null;
      lastMlKit = null;
    },
  };
}

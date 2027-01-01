/**
 * Pure parsing and stability tracking for digital scale LCD readings (7-segment + dual ML Kit OCR).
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
 * Normalizes comma usage before parsing:
 * - "574,5" or "120,00" (1-2 trailing digits) is treated as a decimal point (common OCR misread of '.').
 * - "1,250" (3 trailing digits) is treated as a thousands separator.
 */
function normalizeCommas(s: string): string {
  return s
    .replace(/([0-9]),([0-9]{1,2})(?![0-9])/g, '$1.$2')
    .replace(/([0-9]),([0-9]{3})(?![0-9])/g, '$1$2')
    .replace(/,+/g, '');
}

/**
 * Normalizes a single token that looks like a 7-segment number.
 * Returns null if the token is negative, a word/unit, or cannot be converted to a finite number.
 */
function tokenToNumber(token: string): number | null {
  const trimmed = token.trim();
  if (!trimmed || trimmed.startsWith('-') || trimmed.startsWith('−')) return null;

  // Strip stray leading/trailing glare punctuation (e.g. "574°", "574:", "•574") while preserving decimal dot
  const depunct = trimmed.replace(/^[^0-9a-zA-Z|.!]+|[^0-9a-zA-Z|.!]+$/g, '');
  const cleaned = normalizeCommas(depunct);
  if (!cleaned || UNIT_WORDS.test(cleaned)) return null;

  // Strip a trailing standalone unit letter only if preceded by digits/dot (e.g. "574g", "574.5g")
  const stripped = cleaned.replace(/([0-9.])(g|gr|oz|ml|lb|lbs|kg)$/i, '$1');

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
 * Rejects negative readings (e.g. "-574" or "- 15") and returns the best candidate, or null.
 */
export function parseScaleReading(rawText: string, range: ScaleRange): number | null {
  if (!rawText) return null;

  const lines = rawText.split(/\r?\n/);
  const candidates: number[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Reject negative readings on this line (e.g. "-574", "- 574 g")
    if (/^[-−]\s*[0-9OolI|SZbBgq]/.test(line)) continue;

    // 1. Try compacting digit-only spaces within the line (e.g., "5 74 g" -> "574")
    const withoutUnits = line.replace(/\b(oz|g|gr|ml|lb|lbs|kg|unit|tare|pcs)\b/gi, ' ');
    const compact = withoutUnits.replace(/\s+/g, '');
    if (compact) {
      const compactNum = tokenToNumber(compact);
      if (compactNum !== null && compactNum >= range.min && compactNum <= range.max) {
        candidates.push(compactNum);
      }
    }

    // 2. Also inspect individual whitespace-delimited tokens (skipping any token right after standalone "-")
    const tokens = line.split(/\s+/);
    for (let i = 0; i < tokens.length; i++) {
      if (i > 0 && (tokens[i - 1] === '-' || tokens[i - 1] === '−')) continue;
      const num = tokenToNumber(tokens[i]);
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

export type ScaleSource = '7seg' | 'mlkit' | 'mlkit_raw';

export type DualStabilityState = StabilityState & {
  /** True when the lock happened via cross-agreement between any two independent engines. */
  crossConfirmed: boolean;
  /** Latest valid reading from the dedicated 7-segment decoder. */
  last7Seg: number | null;
  /** Latest valid reading from ML Kit OCR (cropped or raw). */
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

type TimedVote = {
  value: number;
  conf: number;
  at: number;
};

function summarizeVotes(votes: TimedVote[]): {
  value: number | null;
  count: number;
  meanConf: number;
  firstAt: number;
  lastAt: number;
} {
  if (votes.length === 0) {
    return { value: null, count: 0, meanConf: 0, firstAt: 0, lastAt: 0 };
  }
  const agg = new Map<number, { count: number; sumConf: number; firstAt: number; lastAt: number }>();
  let bestVal = votes[votes.length - 1].value;
  let bestCount = 0;

  for (const v of votes) {
    const cur = agg.get(v.value);
    if (cur) {
      cur.count += 1;
      cur.sumConf += v.conf;
      cur.lastAt = v.at;
      if (cur.count >= bestCount) {
        bestCount = cur.count;
        bestVal = v.value;
      }
    } else {
      agg.set(v.value, { count: 1, sumConf: v.conf, firstAt: v.at, lastAt: v.at });
      if (1 >= bestCount) {
        bestCount = 1;
        bestVal = v.value;
      }
    }
  }

  const top = agg.get(bestVal)!;
  return {
    value: bestVal,
    count: top.count,
    meanConf: top.sumConf / top.count,
    firstAt: top.firstAt,
    lastAt: top.lastAt,
  };
}

/**
 * Conflict-aware, weighted 3-engine consensus tracker fusing:
 *  1. `7seg`      — dedicated geometric 7-segment decoder
 *  2. `mlkit`     — cropped enhanced/stroke-closed ML Kit OCR
 *  3. `mlkit_raw` — independent full-viewfinder raw camera ML Kit OCR
 *
 * - Agreement between ANY TWO independent engines locks ultra-fast (after `minSettleMs`).
 * - Active conflict guard: `7seg` never overrides an actively disagreeing neural OCR engine.
 * - Single neural OCR engine locks quickly (`mlRequired` frames) when no other engine contradicts it.
 */
export function createDualEngineTracker(opts?: {
  required?: number;
  mlRequired?: number;
  windowSize?: number;
  maxGapMs?: number;
  min7SegConfidence?: number;
  minSingle7SegConfidence?: number;
  minSettleMs?: number;
}): DualEngineTracker {
  const required = opts?.required ?? 3;
  const mlRequired = opts?.mlRequired ?? Math.max(2, Math.min(required, 3));
  const windowSize = opts?.windowSize ?? 6;
  const maxGapMs = opts?.maxGapMs ?? 800;
  const min7SegConfidence = opts?.min7SegConfidence ?? 0.62;
  const minSingle7SegConfidence = opts?.minSingle7SegConfidence ?? Math.max(min7SegConfidence + 0.08, 0.78);
  const minSettleMs = opts?.minSettleMs ?? 0;

  let segVotes: TimedVote[] = [];
  let mlVotes: TimedVote[] = [];
  let rawVotes: TimedVote[] = [];

  const prune = (votes: TimedVote[], now: number): TimedVote[] =>
    votes.filter((v) => now - v.at <= maxGapMs);

  const earliestMatchingAt = (val: number): number => {
    let earliest = Number.POSITIVE_INFINITY;
    for (const v of segVotes) if (v.value === val && v.at < earliest) earliest = v.at;
    for (const v of mlVotes) if (v.value === val && v.at < earliest) earliest = v.at;
    for (const v of rawVotes) if (v.value === val && v.at < earliest) earliest = v.at;
    return earliest;
  };

  return {
    push(source: ScaleSource, value: number | null, confidence = 1, now = Date.now()): DualStabilityState {
      segVotes = prune(segVotes, now);
      mlVotes = prune(mlVotes, now);
      rawVotes = prune(rawVotes, now);

      const accepted =
        value !== null && (source !== '7seg' || confidence >= min7SegConfidence) ? value : null;

      if (accepted !== null) {
        const entry = { value: accepted, conf: confidence, at: now };
        if (source === '7seg') {
          segVotes.push(entry);
          if (segVotes.length > windowSize) segVotes.shift();
        } else if (source === 'mlkit') {
          mlVotes.push(entry);
          if (mlVotes.length > windowSize) mlVotes.shift();
        } else {
          rawVotes.push(entry);
          if (rawVotes.length > windowSize) rawVotes.shift();
        }
      }

      const last7 = segVotes.length > 0 ? segVotes[segVotes.length - 1] : null;
      const lastCrop = mlVotes.length > 0 ? mlVotes[mlVotes.length - 1] : null;
      const lastRaw = rawVotes.length > 0 ? rawVotes[rawVotes.length - 1] : null;
      const latestMl =
        lastCrop && lastRaw
          ? lastCrop.at >= lastRaw.at
            ? lastCrop
            : lastRaw
          : lastCrop ?? lastRaw;

      const segTop = summarizeVotes(segVotes);
      const mlTop = summarizeVotes(mlVotes);
      const rawTop = summarizeVotes(rawVotes);

      // 1. Cross-engine agreement: ANY TWO independent engines' latest active readings match!
      if (accepted !== null) {
        let agreeingEngines = 0;
        if (last7 !== null && last7.value === accepted) agreeingEngines++;
        if (lastCrop !== null && lastCrop.value === accepted) agreeingEngines++;
        if (lastRaw !== null && lastRaw.value === accepted) agreeingEngines++;

        if (agreeingEngines >= 2) {
          const spanMs = now - earliestMatchingAt(accepted);
          if (spanMs >= minSettleMs) {
            return {
              stable: accepted,
              candidate: accepted,
              count: required,
              required,
              crossConfirmed: true,
              last7Seg: last7?.value ?? null,
              lastMlKit: latestMl?.value ?? null,
            };
          }
          return {
            stable: null,
            candidate: accepted,
            count: Math.max(1, required - 1),
            required,
            crossConfirmed: false,
            last7Seg: last7?.value ?? null,
            lastMlKit: latestMl?.value ?? null,
          };
        }
      }

      // Check active conflicts
      const neuralDisagreesWith7Seg =
        last7 !== null &&
        ((lastCrop !== null && lastCrop.value !== last7.value) ||
          (lastRaw !== null && lastRaw.value !== last7.value));
      const anyDisagreesWithAccepted =
        accepted !== null &&
        ((last7 !== null && last7.value !== accepted) ||
          (lastCrop !== null && lastCrop.value !== accepted) ||
          (lastRaw !== null && lastRaw.value !== accepted));

      // 2. Single neural OCR engine lock (fast when uncontradicted; +1 extra read during conflict)
      if ((source === 'mlkit' || source === 'mlkit_raw') && accepted !== null) {
        const top = source === 'mlkit' ? mlTop : rawTop;
        if (top.value === accepted) {
          const needed = anyDisagreesWithAccepted ? mlRequired + 1 : mlRequired;
          const spanMs = top.lastAt - top.firstAt;
          if (top.count >= needed && spanMs >= minSettleMs) {
            return {
              stable: accepted,
              candidate: accepted,
              count: required,
              required,
              crossConfirmed: false,
              last7Seg: last7?.value ?? null,
              lastMlKit: latestMl?.value ?? null,
            };
          }
        }
      }

      // 3. Single-engine 7-seg lock (ONLY when neither neural OCR engine contradicts it, and confidence is high!)
      if (source === '7seg' && accepted !== null && !neuralDisagreesWith7Seg && segTop.value === accepted) {
        const spanMs = segTop.lastAt - segTop.firstAt;
        if (segTop.count >= required && segTop.meanConf >= minSingle7SegConfidence && spanMs >= minSettleMs) {
          return {
            stable: accepted,
            candidate: accepted,
            count: required,
            required,
            crossConfirmed: false,
            last7Seg: last7?.value ?? null,
            lastMlKit: latestMl?.value ?? null,
          };
        }
      }

      // 4. Flicker-free leading candidate & normalized progress
      const mlFrac = mlTop.count > 0 ? mlTop.count / mlRequired : 0;
      const rawFrac = rawTop.count > 0 ? rawTop.count / mlRequired : 0;
      const segFrac = segTop.count > 0 ? segTop.count / required : 0;

      let candidate: number | null = null;
      let displayCount = 0;

      if (mlTop.value !== null && mlFrac >= rawFrac && mlFrac >= segFrac) {
        candidate = mlTop.value;
        displayCount = Math.min(required - 1, Math.max(1, Math.round(mlFrac * required)));
      } else if (rawTop.value !== null && rawFrac >= segFrac) {
        candidate = rawTop.value;
        displayCount = Math.min(required - 1, Math.max(1, Math.round(rawFrac * required)));
      } else if (segTop.value !== null) {
        candidate = segTop.value;
        displayCount = Math.min(required - 1, segTop.count);
      }

      return {
        stable: null,
        candidate,
        count: displayCount,
        required,
        crossConfirmed: false,
        last7Seg: last7?.value ?? null,
        lastMlKit: latestMl?.value ?? null,
      };
    },
    reset() {
      segVotes = [];
      mlVotes = [];
      rawVotes = [];
    },
  };
}

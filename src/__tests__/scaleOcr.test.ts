import {
  createDualEngineTracker,
  createStabilityTracker,
  parseScaleReading,
  scaleRangeForBottle,
} from '../domain/scaleOcr';

describe('parseScaleReading', () => {
  const range = { min: 150, max: 1200 };

  it('parses clean LCD readings and ignores unit labels', () => {
    expect(parseScaleReading('574', range)).toBe(574);
    expect(parseScaleReading('574 g', range)).toBe(574);
    expect(parseScaleReading('574g\noz', range)).toBe(574);
    expect(parseScaleReading('g\n574\noz', range)).toBe(574);
  });

  it('joins spaced digits on the same line', () => {
    expect(parseScaleReading('5 7 4', range)).toBe(574);
    expect(parseScaleReading('57 4 g', range)).toBe(574);
  });

  it('corrects common 7-segment OCR confusions when digits are present', () => {
    expect(parseScaleReading('57O', range)).toBe(570);
    expect(parseScaleReading('S74', range)).toBe(574);
    expect(parseScaleReading('l000', range)).toBe(1000);
    expect(parseScaleReading('5B4', range)).toBe(584);
  });

  it('rejects pure words, negative numbers, and out-of-range noise', () => {
    expect(parseScaleReading('UNIT TARE', range)).toBeNull();
    expect(parseScaleReading('Simplus', range)).toBeNull();
    expect(parseScaleReading('74', range)).toBeNull();
    expect(parseScaleReading('5741', range)).toBeNull();
    expect(parseScaleReading('0', range)).toBeNull();
    expect(parseScaleReading('-574', range)).toBeNull();
    expect(parseScaleReading('- 574 g', range)).toBeNull();
    expect(parseScaleReading('−574', range)).toBeNull();
  });

  it('rounds decimals and handles comma decimal vs thousands separator', () => {
    expect(parseScaleReading('574.2', range)).toBe(574);
    expect(parseScaleReading('574.8 g', range)).toBe(575);
    expect(parseScaleReading('574,2', range)).toBe(574);
    expect(parseScaleReading('574,8 g', range)).toBe(575);
    expect(parseScaleReading('1,150 g', range)).toBe(1150);
  });

  it('prefers the longest valid number when multiple appear', () => {
    expect(parseScaleReading('57\n574\ng', { min: 10, max: 1200 })).toBe(574);
  });
});

describe('createStabilityTracker', () => {
  it('locks in after required matching readings in the window', () => {
    const tracker = createStabilityTracker({ required: 3, windowSize: 5, maxGapMs: 700 });
    expect(tracker.push(574, 100)).toEqual({ stable: null, candidate: 574, count: 1, required: 3 });
    expect(tracker.push(575, 200)).toEqual({ stable: null, candidate: 575, count: 1, required: 3 });
    expect(tracker.push(574, 300)).toEqual({ stable: null, candidate: 574, count: 2, required: 3 });
    expect(tracker.push(574, 400)).toEqual({ stable: 574, candidate: 574, count: 3, required: 3 });
  });

  it('resets after a long gap with no readings', () => {
    const tracker = createStabilityTracker({ required: 3, windowSize: 5, maxGapMs: 500 });
    tracker.push(574, 100);
    tracker.push(574, 200);
    expect(tracker.push(574, 1000)).toEqual({ stable: null, candidate: 574, count: 1, required: 3 });
  });
});

describe('scaleRangeForBottle', () => {
  it('derives plausible range from bottle tare and full weights', () => {
    expect(scaleRangeForBottle({ tare: 280, full: 780 })).toEqual({ min: 270, max: 930 });
    expect(scaleRangeForBottle(null)).toEqual({ min: 10, max: 5000 });
  });
});

describe('createDualEngineTracker', () => {
  it('locks immediately when 7-seg and ML Kit agree on the same value', () => {
    const tracker = createDualEngineTracker({ required: 3, maxGapMs: 650, min7SegConfidence: 0.62 });
    const first = tracker.push('7seg', 574, 0.9, 100);
    expect(first.stable).toBeNull();
    const second = tracker.push('mlkit', 574, 0.85, 220);
    expect(second.stable).toBe(574);
    expect(second.crossConfirmed).toBe(true);
  });

  it('ignores low-confidence 7-seg guesses so ML Kit can lock cleanly', () => {
    const tracker = createDualEngineTracker({ required: 2, maxGapMs: 650, min7SegConfidence: 0.62 });
    const bad = tracker.push('7seg', 324, 0.44, 100);
    expect(bad.candidate).toBeNull();
    expect(tracker.push('mlkit', 424, 0.85, 200).stable).toBeNull();
    const locked = tracker.push('mlkit', 424, 0.85, 320);
    expect(locked.stable).toBe(424);
    expect(locked.crossConfirmed).toBe(false);
  });

  it('blocks 7-seg from locking a misread when ML Kit actively disagrees', () => {
    const tracker = createDualEngineTracker({
      required: 4,
      mlRequired: 3,
      maxGapMs: 750,
      min7SegConfidence: 0.7,
      minSingle7SegConfidence: 0.8,
      minSettleMs: 120,
    });

    // ML Kit sees real value 574; fast 7-seg spams systematic misread 514
    expect(tracker.push('mlkit', 574, 0.9, 100).stable).toBeNull();
    expect(tracker.push('7seg', 514, 0.88, 130).stable).toBeNull();
    expect(tracker.push('7seg', 514, 0.88, 160).stable).toBeNull();
    expect(tracker.push('7seg', 514, 0.88, 190).stable).toBeNull();
    expect(tracker.push('7seg', 514, 0.88, 220).stable).toBeNull();
    expect(tracker.push('7seg', 514, 0.88, 260).stable).toBeNull();

    // ML Kit confirms 574 consistently (mlRequired + 1 = 4 reads during conflict) and wins accurately!
    expect(tracker.push('mlkit', 574, 0.9, 270).stable).toBeNull();
    expect(tracker.push('mlkit', 574, 0.9, 320).stable).toBeNull();
    const locked = tracker.push('mlkit', 574, 0.9, 370);
    expect(locked.stable).toBe(574);
  });

  it('waits for minSettleMs before cross-locking a transient settling weight', () => {
    const tracker = createDualEngineTracker({
      required: 4,
      mlRequired: 3,
      minSettleMs: 120,
      min7SegConfidence: 0.7,
    });

    // Both engines briefly see 512 while scale is rising -> too soon (< 120ms)
    expect(tracker.push('7seg', 512, 0.9, 100).stable).toBeNull();
    expect(tracker.push('mlkit', 512, 0.9, 140).stable).toBeNull();

    // Scale settles on 574 -> locks once 120ms elapsed on 574
    expect(tracker.push('7seg', 574, 0.92, 200).stable).toBeNull();
    expect(tracker.push('mlkit', 574, 0.9, 260).stable).toBeNull();
    const locked = tracker.push('7seg', 574, 0.94, 330);
    expect(locked.stable).toBe(574);
    expect(locked.crossConfirmed).toBe(true);
  });

  it('requires high confidence for 7-seg alone to lock without ML Kit', () => {
    const tracker = createDualEngineTracker({
      required: 3,
      min7SegConfidence: 0.7,
      minSingle7SegConfidence: 0.82,
      minSettleMs: 100,
    });

    // Medium confidence (0.74) does NOT single-lock on its own
    expect(tracker.push('7seg', 574, 0.74, 100).stable).toBeNull();
    expect(tracker.push('7seg', 574, 0.74, 160).stable).toBeNull();
    expect(tracker.push('7seg', 574, 0.74, 240).stable).toBeNull();

    // High confidence (>= 0.82) locks cleanly when ML Kit is absent
    tracker.reset();
    expect(tracker.push('7seg', 574, 0.9, 100).stable).toBeNull();
    expect(tracker.push('7seg', 574, 0.92, 160).stable).toBeNull();
    const locked = tracker.push('7seg', 574, 0.91, 220);
    expect(locked.stable).toBe(574);
    expect(locked.crossConfirmed).toBe(false);
  });

  it('cross-locks fast when cropped ML Kit and raw full-frame ML Kit agree even if 7-seg disagrees', () => {
    const tracker = createDualEngineTracker({
      required: 3,
      mlRequired: 2,
      minSettleMs: 85,
      min7SegConfidence: 0.7,
    });

    expect(tracker.push('7seg', 514, 0.85, 100).stable).toBeNull();
    expect(tracker.push('mlkit_raw', 574, 0.92, 120).stable).toBeNull();
    // 90ms later cropped ML Kit confirms 574 -> instant cross-lock!
    const locked = tracker.push('mlkit', 574, 0.92, 210);
    expect(locked.stable).toBe(574);
    expect(locked.crossConfirmed).toBe(true);
  });

  it('strips stray glare punctuation around scale numbers', () => {
    const range = { min: 150, max: 1200 };
    expect(parseScaleReading('574°', range)).toBe(574);
    expect(parseScaleReading('•574:', range)).toBe(574);
  });
});

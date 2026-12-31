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

  it('rejects pure words and out-of-range noise', () => {
    expect(parseScaleReading('UNIT TARE', range)).toBeNull();
    expect(parseScaleReading('Simplus', range)).toBeNull();
    expect(parseScaleReading('74', range)).toBeNull();
    expect(parseScaleReading('5741', range)).toBeNull();
    expect(parseScaleReading('0', range)).toBeNull();
  });

  it('rounds decimals cleanly', () => {
    expect(parseScaleReading('574.2', range)).toBe(574);
    expect(parseScaleReading('574.8 g', range)).toBe(575);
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
});

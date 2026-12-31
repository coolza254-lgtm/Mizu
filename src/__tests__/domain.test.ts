import { evaluateFill, evaluateWeighing, fillFraction, lastsUntil, refillsNeeded, targetWeightAfter, bottleFraction } from '../domain/intake';
import { fillHeight, innerR, INNER_FLOOR, projectY } from '../bottle3d/profile';
import { autoGoal, computeGoal } from '../domain/goal';
import { computePlan, makeCurve, fracAt, TOO_FAST_ML_PER_HOUR } from '../domain/planner';
import { planReminders, engagementFactor } from '../domain/reminderPolicy';
import { logicalDayKey, dayWindow, HOUR, MIN } from '../domain/time';
import { streak, dailyTotals, personalProfile, hourlyTotals } from '../domain/stats';
import { DEFAULT_SETTINGS, Bottle } from '../domain/types';

const S = { ...DEFAULT_SETTINGS, wakeMin: 7 * 60, sleepMin: 23 * 60, dayStartHour: 4 };
const at = (h: number, m = 0, dayOffset = 0) => new Date(2026, 10, 19 + dayOffset, h, m).getTime();
const bottle: Bottle = { id: 1, name: 'b', color: '#0af', tare: 200, full: 950, current: 950, archived: 0, sort: 0 };

describe('intake', () => {
  test('drink computed from previous weight', () => {
    const r = evaluateWeighing(bottle, 720);
    expect(r).toEqual({ kind: 'drink', ml: 230, remaining: 520, big: false });
  });
  test('uses full weight when current unknown', () => {
    const r = evaluateWeighing({ ...bottle, current: null }, 900);
    expect(r.kind === 'drink' && r.ml).toBe(50);
  });
  test('scale noise is ignored', () => {
    expect(evaluateWeighing(bottle, 947).kind).toBe('nochange');
    expect(evaluateWeighing(bottle, 960).kind).toBe('nochange');
  });
  test('heavier → refill', () => {
    expect(evaluateWeighing({ ...bottle, current: 500 }, 900)).toEqual({ kind: 'refill', added: 400 });
  });
  test('below tare → typo', () => {
    expect(evaluateWeighing(bottle, 50).kind).toBe('belowTare');
  });
  test('big drink flagged', () => {
    const r = evaluateWeighing({ ...bottle, full: 2500, current: 2500 }, 300);
    expect(r.kind === 'drink' && r.big).toBe(true);
  });
  test('target weight & fraction', () => {
    expect(targetWeightAfter(bottle, 250)).toBe(700);
    expect(targetWeightAfter({ ...bottle, current: 300 }, 250)).toBeNull();
    expect(bottleFraction(bottle, 375)).toBe('ราวครึ่งกระบอก');
  });
});

describe('partial refill', () => {
  const half = { ...bottle, current: 420 }; // 220 ml left
  test('added = new weight − last weight', () => {
    expect(evaluateFill(half, 800)).toEqual({ kind: 'ok', added: 380, total: 600, overFull: false });
  });
  test('topping up to full', () => {
    expect(evaluateFill(half, 950)).toEqual({ kind: 'ok', added: 530, total: 750, overFull: false });
  });
  test('heavier than remembered full is flagged', () => {
    const r = evaluateFill(half, 1000);
    expect(r.kind === 'ok' && r.overFull).toBe(true);
  });
  test('lighter than before is rejected (that was drinking, not filling)', () => {
    expect(evaluateFill(half, 300)).toEqual({ kind: 'lighter', prev: 420 });
    expect(evaluateFill(half, 417).kind).toBe('ok'); // scale noise
  });
  test('unknown last weight → added unknown', () => {
    expect(evaluateFill({ ...bottle, current: null }, 700)).toEqual({ kind: 'ok', added: null, total: 500, overFull: false });
  });
  test('below empty bottle', () => {
    expect(evaluateFill(half, 100).kind).toBe('belowTare');
  });
});

describe('goal', () => {
  test('auto from body weight, rounded to 50', () => {
    expect(autoGoal(62, 33)).toBe(2050);
    expect(computeGoal({ goalMode: 'auto', goalMl: 0, bodyWeight: 60, mlPerKg: 33 }, 500)).toBe(2500);
    expect(computeGoal({ goalMode: 'manual', goalMl: 2400, bodyWeight: 60, mlPerKg: 33 })).toBe(2400);
  });
});

describe('time', () => {
  test('logical day starts at dayStartHour', () => {
    expect(logicalDayKey(at(2), 4)).toBe('2026-11-18');
    expect(logicalDayKey(at(5), 4)).toBe('2026-11-19');
  });
  test('sleep after midnight', () => {
    const w = dayWindow(at(10), { wakeMin: 9 * 60, sleepMin: 60, dayStartHour: 4 });
    expect(w.sleep).toBe(at(1, 0, 1));
    expect(w.drinkEnd).toBe(at(23, 30));
  });
});

describe('planner', () => {
  test('curve is monotonic, front-loaded, ends at 1', () => {
    const c = makeCurve(at(12), S);
    expect(fracAt(c, at(6))).toBe(0);
    expect(fracAt(c, at(21, 30))).toBe(1);
    let prev = 0;
    for (let t = at(7); t <= at(21, 30); t += 15 * MIN) {
      const f = fracAt(c, t);
      expect(f).toBeGreaterThanOrEqual(prev);
      prev = f;
    }
    // halfway through the window, more than half should be done
    expect(fracAt(c, at(14, 15))).toBeGreaterThan(0.55);
  });

  test('status behind / ontrack / ahead / done', () => {
    const base = { now: at(14), settings: S, goal: 2000 };
    const exp = computePlan({ ...base, intakes: [] }).expectedNow;
    expect(computePlan({ ...base, intakes: [] }).status).toBe('behind');
    expect(computePlan({ ...base, intakes: [{ at: at(13), ml: exp }] }).status).toBe('ontrack');
    expect(computePlan({ ...base, intakes: [{ at: at(9), ml: exp + 500 }] }).status).toBe('ahead');
    expect(computePlan({ ...base, intakes: [{ at: at(9), ml: 2000 }] }).status).toBe('done');
  });

  test('slots sum to remaining and catch up gradually', () => {
    const p = computePlan({ now: at(15), settings: S, goal: 2400, intakes: [{ at: at(8), ml: 400 }] });
    const sum = p.slots.reduce((a, s) => a + s.ml, 0);
    expect(sum).toBe(p.remaining);
    expect(p.next!.ml).toBeLessThanOrEqual(350);
    expect(p.slots[p.slots.length - 1].by).toBe(p.win.drinkEnd);
    expect(p.projectedPct).toBeLessThanOrEqual(1);
  });

  test('too fast detection delays the next slot', () => {
    const now = at(10);
    const p = computePlan({ now, settings: S, goal: 2000, intakes: [{ at: now - 30 * MIN, ml: TOO_FAST_ML_PER_HOUR + 100 }] });
    expect(p.tooFast).toBe(true);
    expect(p.next!.by).toBeGreaterThanOrEqual(now + 45 * MIN);
  });

  test('before wake and late evening', () => {
    expect(computePlan({ now: at(5), settings: S, goal: 2000, intakes: [] }).status).toBe('before');
    const late = computePlan({ now: at(22, 30), settings: S, goal: 2000, intakes: [{ at: at(9), ml: 1500 }] });
    expect(late.status).toBe('late');
    expect(late.next!.ml).toBeLessThanOrEqual(250);
  });

  test('after bedtime → night, no suggestion', () => {
    const p = computePlan({ now: at(0, 10, 1), settings: S, goal: 2000, intakes: [{ at: at(9), ml: 800 }] });
    expect(p.status).toBe('night');
    expect(p.next).toBeNull();
    expect(p.drunk).toBe(800); // still counts toward the logical day (day starts 04:00)
  });

  test('yesterday intakes are not counted', () => {
    const p = computePlan({ now: at(9), settings: S, goal: 2000, intakes: [{ at: at(20, 0, -1), ml: 1000 }] });
    expect(p.drunk).toBe(0);
  });
});

describe('reminders', () => {
  const settings = { ...S, reminderLevel: 'normal' as const, quietOn: false };
  const base = { settings, goal: 2000, tomorrowGoal: 2000, bottle, profile: null };

  test('chain is in the future, in waking hours, ordered', () => {
    const now = at(9);
    const r = planReminders({ ...base, now, intakes: [{ at: at(8, 30), ml: 300 }] });
    expect(r.length).toBeGreaterThan(3);
    r.forEach((x, i) => {
      expect(x.at).toBeGreaterThan(now);
      if (i) expect(x.at).toBeGreaterThanOrEqual(r[i - 1].at);
      const h = new Date(x.at).getHours();
      expect(h >= 7 && h < 22).toBe(true);
    });
    expect(r.some((x) => x.kind === 'morning')).toBe(true);
    expect(r[0].body).toContain('ชั่งแล้วควรเหลือ');
  });

  test('no reminder right after drinking', () => {
    const now = at(11);
    const r = planReminders({ ...base, now, intakes: [{ at: now - MIN, ml: 300 }, { at: at(8), ml: 400 }] });
    expect(r[0].at).toBeGreaterThanOrEqual(now - MIN + 25 * MIN);
  });

  test('goal reached → only tomorrow', () => {
    const now = at(15);
    const r = planReminders({ ...base, now, intakes: [{ at: at(14), ml: 2000 }] });
    const tomorrowStart = at(4, 0, 1);
    expect(r.every((x) => x.at > tomorrowStart)).toBe(true);
  });

  test('quiet hours respected', () => {
    const now = at(9);
    const r = planReminders({
      ...base,
      settings: { ...settings, quietOn: true, quietStartMin: 12 * 60, quietEndMin: 14 * 60 },
      now,
      intakes: [],
    });
    r.forEach((x) => {
      const h = new Date(x.at).getHours();
      expect(h >= 12 && h < 14).toBe(false);
    });
  });

  test('too fast pushes first reminder ≥1h', () => {
    const now = at(10);
    const r = planReminders({ ...base, now, intakes: [{ at: now - 10 * MIN, ml: 900 }] });
    expect(r[0].at).toBeGreaterThanOrEqual(now + HOUR);
  });

  test('ignored hours get less frequent', () => {
    expect(engagementFactor({ 10: { sent: 6, responded: 0 } }, 10)).toBeGreaterThan(1);
    expect(engagementFactor({ 10: { sent: 6, responded: 6 } }, 10)).toBeLessThan(1);
    expect(engagementFactor(undefined, 10)).toBe(1);
  });
});

describe('stats', () => {
  test('streak counts back, ignoring unfinished today', () => {
    const intakes = [
      { at: at(10, 0, -1), ml: 2000 },
      { at: at(10, 0, -2), ml: 2100 },
      { at: at(10, 0, -3), ml: 500 },
      { at: at(10), ml: 300 },
    ];
    const totals = dailyTotals(intakes, 4);
    expect(streak(at(12), totals, () => 2000, 4)).toBe(2);
  });
  test('hourly totals', () => {
    const h = hourlyTotals([{ at: at(9, 10), ml: 100 }, { at: at(9, 50), ml: 50 }], at(4));
    expect(h[9]).toBe(150);
  });
  test('profile needs 7 days', () => {
    const few = [1, 2, 3].map((d) => ({ at: at(10, 0, -d), ml: 500 }));
    expect(personalProfile(few, at(12), 4)).toBeNull();
    const many = [1, 2, 3, 4, 5, 6, 7, 8].map((d) => ({ at: at(10, 0, -d), ml: 500 }));
    const p = personalProfile(many, at(12), 4)!;
    expect(p[10]).toBeCloseTo(1);
  });
});

describe('water left in the bottle', () => {
  test('fill fraction is clamped and unknown weight is empty', () => {
    expect(fillFraction(bottle, 575)).toBeCloseTo(0.5);
    expect(fillFraction(bottle, 1200)).toBe(1);
    expect(fillFraction(bottle, 150)).toBe(0);
    expect(fillFraction(bottle, null)).toBe(0);
  });
  test('lastsUntil interpolates inside the slot where the water runs out', () => {
    const slots = [{ by: 100, ml: 200 }, { by: 200, ml: 200 }];
    expect(lastsUntil(slots, 300, 0)).toBe(150);
    expect(lastsUntil(slots, 400, 0)).toBeNull();
    expect(lastsUntil(slots, 0, 0)).toBe(0);
  });
  test('refills needed', () => {
    expect(refillsNeeded(1500, 400, 530)).toBe(3);
    expect(refillsNeeded(300, 400, 530)).toBe(0);
    expect(refillsNeeded(300, 0, 0)).toBe(0);
  });
  test('water height follows the bottle volume', () => {
    expect(fillHeight(0)).toBeCloseTo(INNER_FLOOR);
    let prev = -1;
    for (let f = 0; f <= 1; f += 0.05) {
      const h = fillHeight(f);
      expect(h).toBeGreaterThan(prev);
      prev = h;
    }
    // the modelled inside holds roughly what the real bottle does (0.53 L)
    let v = 0;
    for (let y = INNER_FLOOR; y < 13.75; y += 0.01) v += Math.PI * innerR(y) ** 2 * 0.01;
    expect(v).toBeGreaterThan(440);
    expect(v).toBeLessThan(580);
    expect(projectY(15)).toBeLessThan(projectY(2));
  });
});

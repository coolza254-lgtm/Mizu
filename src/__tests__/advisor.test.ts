import { advise, dayCeiling, hourCeiling, MAX_3H, phaseAt, simulate } from '../domain/advisor';
import { computePlan, type IntakeLite } from '../domain/planner';
import { HOUR, MIN } from '../domain/time';

const settings = { wakeMin: 7 * 60, sleepMin: 23 * 60, dayStartHour: 4 };
const at = (h: number, m = 0) => new Date(2026, 10, 29, h, m).getTime();
const planAt = (goal: number) => (t: number, intakes: IntakeLite[]) => computePlan({ now: t, settings, goal, intakes });
const go = (t: number, intakes: IntakeLite[] = [], goal = 2500, bodyWeight = 75) => advise({ now: t, plan: planAt(goal)(t, intakes), intakes, bodyWeight });

describe('advisor', () => {
  test('phases follow wake and sleep times', () => {
    const win = planAt(2000)(at(12), []).win;
    expect(phaseAt(at(5), win)).toBe('night');
    expect(phaseAt(at(7, 30), win)).toBe('wakeup');
    expect(phaseAt(at(10), win)).toBe('morning');
    expect(phaseAt(at(15), win)).toBe('day');
    expect(phaseAt(at(20), win)).toBe('evening');
    expect(phaseAt(at(22), win)).toBe('winddown');
    expect(phaseAt(at(23, 30), win)).toBe('night');
  });

  test('more in the morning than at night, even when far behind', () => {
    const morning = go(at(7, 15)).ml;
    const evening = go(at(20)).ml;
    const bed = go(at(22)).ml;
    expect(morning).toBeGreaterThanOrEqual(250);
    expect(evening).toBeLessThanOrEqual(200);
    expect(bed).toBeLessThanOrEqual(120);
    expect(go(at(23, 30)).ml).toBe(0);
    expect(go(at(5)).ml).toBe(0);
  });

  test('stops after drinking too much in an hour and says when to resume', () => {
    const a = go(at(9), [{ at: at(8, 30), ml: 500 }, { at: at(8, 50), ml: 400 }]);
    expect(a.level).toBe('stop');
    expect(a.ml).toBe(0);
    expect(a.nextAt).toBeGreaterThan(at(9));
  });

  test('stops on the rolling three-hour limit', () => {
    const heavy = [0, 40, 80, 120].map((m) => ({ at: at(8, m), ml: 420 }));
    expect(go(at(10, 45), heavy, 4000).level).toBe('stop');
  });

  test('a glass just now means wait', () => {
    const a = go(at(13), [{ at: at(12, 55), ml: 300 }]);
    expect(a.ml).toBe(0);
    expect(a.nextAt).toBeGreaterThanOrEqual(at(13, 15) - 5 * MIN);
  });

  test('ahead of plan: not yet, with a next time', () => {
    const a = go(at(9), [{ at: at(7, 10), ml: 600 }, { at: at(7, 50), ml: 600 }]);
    expect(a.level).toBe('wait');
    expect(a.nextAt).toBeGreaterThan(at(9));
  });

  test('a late start is told the goal is not worth forcing', () => {
    const a = go(at(20));
    expect(a.reachable).toBe(false);
    expect(a.safeTotal).toBeLessThan(2500);
  });

  test('goal reached', () => {
    const drinks = [8, 10, 12, 14, 16].map((h) => ({ at: at(h), ml: 500 }));
    expect(go(at(18), drinks).level).toBe('done');
  });

  test('ceilings', () => {
    expect(hourCeiling(40)).toBe(480);
    expect(hourCeiling(120)).toBe(800);
    expect(dayCeiling(60, 2000)).toBe(3600);
  });

  test.each([1500, 2000, 2500, 3200])('following the advice reaches a %i ml goal within every limit', (goal) => {
    const drinks = simulate(at(7), at(23), 75, [], planAt(goal));
    const total = drinks.reduce((a, d) => a + d.ml, 0);
    expect(total).toBeGreaterThanOrEqual(goal * 0.97);
    expect(total).toBeLessThanOrEqual(goal + 50);
    for (const d of drinks) {
      const h = drinks.filter((x) => x.at > d.at - HOUR && x.at <= d.at).reduce((a, x) => a + x.ml, 0);
      const h3 = drinks.filter((x) => x.at > d.at - 3 * HOUR && x.at <= d.at).reduce((a, x) => a + x.ml, 0);
      expect(h).toBeLessThanOrEqual(hourCeiling(75));
      expect(h3).toBeLessThanOrEqual(MAX_3H);
    }
    const late = drinks.filter((d) => d.at >= at(21, 30)).reduce((a, d) => a + d.ml, 0);
    expect(late).toBeLessThanOrEqual(250);
  });
});

import { advise } from '../domain/advisor';
import { computePlan, type IntakeLite } from '../domain/planner';
import { MIN } from '../domain/time';
import { clearTime, GASTRIC_HALF_MIN, waterLoad } from '../domain/waterLoad';

const settings = { wakeMin: 7 * 60, sleepMin: 23 * 60, dayStartHour: 4 };
const at = (h: number, m = 0) => new Date(2026, 11, 3, h, m).getTime();
const go = (t: number, intakes: IntakeLite[], goal = 2500) =>
  advise({ now: t, plan: computePlan({ now: t, settings, goal, intakes }), intakes, bodyWeight: 70 });

describe('water load model', () => {
  test('stomach halves every ~13 minutes', () => {
    const l = waterLoad([{ at: at(10), ml: 400 }], at(10) + GASTRIC_HALF_MIN * MIN);
    expect(l.stomach).toBeGreaterThan(180);
    expect(l.stomach).toBeLessThan(220);
    // nothing is lost: what left the stomach is now in the body (minus what the kidneys cleared)
    expect(l.total).toBeLessThanOrEqual(400);
    expect(l.total).toBeGreaterThan(250);
  });

  test('a big drink is still remembered after an hour (no hard window edge)', () => {
    const l = waterLoad([{ at: at(10), ml: 900 }], at(11, 1));
    expect(l.total).toBeGreaterThan(300);
  });

  test('load is gone after the kidneys had time', () => {
    const intakes = [{ at: at(10), ml: 600 }];
    expect(waterLoad(intakes, at(13)).total).toBe(0);
    const done = clearTime(intakes, at(10));
    expect(done).toBeGreaterThan(at(11));
    expect(done).toBeLessThan(at(12, 30));
  });

  test('small sips spread out never build up', () => {
    const sips = Array.from({ length: 8 }, (_, i) => ({ at: at(9) + i * 30 * MIN, ml: 150 }));
    expect(waterLoad(sips, at(13)).total).toBeLessThan(300);
  });
});

describe('advisor uses the load', () => {
  test('61 minutes after 900 ml the advice still holds back', () => {
    const a = go(at(11, 1), [{ at: at(10), ml: 900 }]);
    expect(a.ml).toBeLessThanOrEqual(200);
    expect(a.load).toBeGreaterThan(300);
  });

  test('a glass just drunk: wait until it has left the stomach', () => {
    const a = go(at(14, 5), [{ at: at(14), ml: 300 }]);
    expect(a.ml).toBe(0);
    expect(a.stomach).toBeGreaterThan(150);
    expect(a.nextAt).toBeGreaterThan(at(14, 10));
    expect(a.nextAt).toBeLessThan(at(14, 45));
  });

  test('says when the body will be done', () => {
    const a = go(at(10, 30), [{ at: at(10), ml: 500 }]);
    expect(a.clearAt).not.toBeNull();
    expect(a.clearAt!).toBeGreaterThan(at(10, 30));
  });
});

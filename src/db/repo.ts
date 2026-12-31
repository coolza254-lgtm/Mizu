import { db, TABLES } from './db';
import { SPEC } from '../bottle3d/profile';
import { capacityMl, evaluateWeighing, NOISE_G } from '../domain/intake';
import { logicalDayKey } from '../domain/time';
import { DEFAULT_SETTINGS, type Bottle, type HourEngagement, type Intake, type Reading, type Settings } from '../domain/types';

// ---------- key/value ----------
export function kvGet<T>(key: string, fallback: T): T {
  const r = db().getFirstSync<{ value: string }>('SELECT value FROM kv WHERE key = ?', key);
  if (!r) return fallback;
  try {
    return JSON.parse(r.value) as T;
  } catch {
    return fallback;
  }
}
export function kvSet(key: string, value: unknown) {
  db().runSync('INSERT INTO kv(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value));
}

// ---------- settings ----------
export function getSettings(): Settings {
  return { ...DEFAULT_SETTINGS, ...kvGet<Partial<Settings>>('settings', {}) };
}
export function saveSettings(patch: Partial<Settings>): Settings {
  const s = { ...getSettings(), ...patch };
  kvSet('settings', s);
  return s;
}

export function getDayExtra(day: string): number {
  return kvGet<number>(`extra:${day}`, 0);
}
export function setDayExtra(day: string, ml: number) {
  kvSet(`extra:${day}`, ml);
}

export function getEngagement(): HourEngagement {
  return kvGet<HourEngagement>('engagement', {});
}
export function setEngagement(e: HourEngagement) {
  kvSet('engagement', e);
}

// ---------- daily goal snapshots ----------
export function snapshotGoal(day: string, goal: number) {
  db().runSync('INSERT INTO daily_goals(day, goal) VALUES(?, ?) ON CONFLICT(day) DO UPDATE SET goal = excluded.goal', day, goal);
}
export function goalSnapshots(): Map<string, number> {
  const rows = db().getAllSync<{ day: string; goal: number }>('SELECT day, goal FROM daily_goals');
  return new Map(rows.map((r) => [r.day, r.goal]));
}

// ---------- bottles ----------
export function listBottles(includeArchived = false): Bottle[] {
  return db().getAllSync<Bottle>(
    `SELECT * FROM bottles ${includeArchived ? '' : 'WHERE archived = 0'} ORDER BY sort, id`,
  );
}
export function getBottle(id: number): Bottle | null {
  return db().getFirstSync<Bottle>('SELECT * FROM bottles WHERE id = ?', id);
}
export function addBottle(b: { name: string; color: string; tare: number; full: number }): number {
  const r = db().runSync(
    'INSERT INTO bottles(name, color, tare, full, current, sort) VALUES(?, ?, ?, ?, ?, (SELECT COALESCE(MAX(sort),0)+1 FROM bottles))',
    b.name,
    b.color,
    b.tare,
    b.full,
    b.full,
  );
  return r.lastInsertRowId;
}
export function updateBottle(id: number, patch: Partial<Omit<Bottle, 'id'>>) {
  const keys = Object.keys(patch) as (keyof typeof patch)[];
  if (!keys.length) return;
  const sql = `UPDATE bottles SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`;
  db().runSync(sql, ...keys.map((k) => patch[k] as any), id);
}
/**
 * One-time setup: the app uses a single bottle whose weights are known. A saved bottle of about the same size is
 * reused (keeping its current weight and history); otherwise a new one is added and older bottles stay as they are.
 */
export function ensureBottle() {
  const s = getSettings();
  if (s.bottleReady) return;
  const draft = { name: SPEC.model, color: '#FFFFFF', tare: SPEC.weightG, full: SPEC.weightG + SPEC.capacityMl };
  const all = listBottles();
  const chosen = all.find((b) => b.id === s.lastBottleId) ?? all[0];
  db().withTransactionSync(() => {
    let id: number;
    if (chosen && Math.abs(capacityMl(chosen) - SPEC.capacityMl) <= 90) {
      id = chosen.id;
      updateBottle(id, draft);
    } else {
      id = addBottle(draft);
      updateBottle(id, { current: null }); // not weighed yet
    }
    saveSettings({ lastBottleId: id, bottleReady: true });
  });
}
export function archiveBottle(id: number) {
  updateBottle(id, { archived: 1 });
}

// ---------- actions ----------
function insertReading(bottleId: number, kind: Reading['kind'], prevWeight: number | null, weight: number, at: number): number {
  return db().runSync('INSERT INTO readings(bottleId, kind, prevWeight, weight, at) VALUES(?, ?, ?, ?, ?)', bottleId, kind, prevWeight, weight, at)
    .lastInsertRowId;
}

export type ActionRef = { type: 'reading' | 'intake'; id: number };

/**
 * A weighing heavier than the remembered full weight means the bottle holds more than we thought:
 * learn it as the new maximum. The old value is kept so undo can restore it.
 */
function learnMax(bottleId: number, oldFull: number, weight: number, readingId: number): boolean {
  if (weight <= oldFull + NOISE_G) return false;
  kvSet(`fullBefore:${readingId}`, oldFull);
  updateBottle(bottleId, { full: Math.round(weight) });
  return true;
}

/** Refill a bottle. Water left in it is NOT counted as drunk. */
export function fillBottle(bottleId: number, weight?: number, rememberAsFull = false, at = Date.now()): ActionRef {
  const b = getBottle(bottleId);
  if (!b) throw new Error('bottle not found');
  const w = weight ?? b.full;
  let id = 0;
  db().withTransactionSync(() => {
    id = insertReading(bottleId, 'fill', b.current, w, at);
    updateBottle(bottleId, rememberAsFull ? { current: w, full: w } : { current: w });
    if (!rememberAsFull) learnMax(bottleId, b.full, w, id);
  });
  return { type: 'reading', id };
}

export type WeighOutcome =
  | { kind: 'drink'; ml: number; ref: ActionRef; intakeId: number }
  | { kind: 'refill'; ref: ActionRef }
  | { kind: 'nochange'; ref: ActionRef }
  | { kind: 'error'; reason: 'belowTare' | 'invalid' };

export function weighBottle(bottleId: number, weight: number, at = Date.now()): WeighOutcome {
  const b = getBottle(bottleId);
  if (!b) return { kind: 'error', reason: 'invalid' };
  // first weighing ever: just a starting point, nothing to compare with
  const ev = b.current === null && weight >= b.tare - 10 ? ({ kind: 'nochange' } as const) : evaluateWeighing(b, weight);
  if (ev.kind === 'belowTare' || ev.kind === 'invalid') return { kind: 'error', reason: ev.kind };
  if (ev.kind === 'refill') return { kind: 'refill', ref: fillBottle(bottleId, weight, false, at) };
  let out!: WeighOutcome;
  db().withTransactionSync(() => {
    const rid = insertReading(bottleId, 'weigh', b.current, weight, at);
    if (b.current === null) updateBottle(bottleId, { current: weight });
    // tiny differences are scale noise: keep the old weight so several small sips still add up
    if (ev.kind === 'drink') {
      updateBottle(bottleId, { current: weight });
      const iid = db().runSync('INSERT INTO intakes(at, ml, source, readingId, bottleId) VALUES(?, ?, ?, ?, ?)', at, ev.ml, 'bottle', rid, bottleId)
        .lastInsertRowId;
      out = { kind: 'drink', ml: ev.ml, ref: { type: 'reading', id: rid }, intakeId: iid };
    } else {
      // heavier than the remembered full (e.g. topped up a little past "full"): correct the level and learn the max
      if (learnMax(bottleId, b.full, weight, rid)) updateBottle(bottleId, { current: weight });
      out = { kind: 'nochange', ref: { type: 'reading', id: rid } };
    }
  });
  return out;
}

/** Water was poured away: the weight drops but nothing is counted as drunk. */
export function pourOut(bottleId: number, weight: number, at = Date.now()): ActionRef {
  const b = getBottle(bottleId);
  if (!b) throw new Error('bottle not found');
  let id = 0;
  db().withTransactionSync(() => {
    id = insertReading(bottleId, 'pour', b.current, weight, at);
    updateBottle(bottleId, { current: weight });
  });
  return { type: 'reading', id };
}

export function quickAdd(ml: number, at = Date.now()): ActionRef {
  const id = db().runSync('INSERT INTO intakes(at, ml, source, readingId, bottleId) VALUES(?, ?, ?, NULL, NULL)', at, Math.round(ml), 'quick')
    .lastInsertRowId;
  return { type: 'intake', id };
}

/** Undo an action. Restores the bottle weight if it was the latest reading of that bottle. */
export function undo(ref: ActionRef) {
  const d = db();
  d.withTransactionSync(() => {
    if (ref.type === 'intake') {
      const it = d.getFirstSync<Intake>('SELECT * FROM intakes WHERE id = ?', ref.id);
      if (!it) return;
      if (it.readingId) return undoReading(it.readingId);
      d.runSync('DELETE FROM intakes WHERE id = ?', ref.id);
      return;
    }
    undoReading(ref.id);
  });
}

function undoReading(readingId: number) {
  const d = db();
  const r = d.getFirstSync<Reading>('SELECT * FROM readings WHERE id = ?', readingId);
  if (!r) return;
  const latest = d.getFirstSync<{ id: number }>('SELECT id FROM readings WHERE bottleId = ? ORDER BY at DESC, id DESC LIMIT 1', r.bottleId);
  d.runSync('DELETE FROM intakes WHERE readingId = ?', readingId);
  d.runSync('DELETE FROM readings WHERE id = ?', readingId);
  if (latest?.id === readingId) updateBottle(r.bottleId, { current: r.prevWeight });
  const fullBefore = kvGet<number | null>(`fullBefore:${readingId}`, null);
  if (fullBefore !== null) {
    updateBottle(r.bottleId, { full: fullBefore });
    d.runSync('DELETE FROM kv WHERE key = ?', `fullBefore:${readingId}`);
  }
}

/** Delete one history entry (same as undo, works for old entries too). */
export function deleteIntake(id: number) {
  undo({ type: 'intake', id });
}
export function editIntakeMl(id: number, ml: number) {
  db().runSync('UPDATE intakes SET ml = ? WHERE id = ?', Math.max(0, Math.round(ml)), id);
}

// ---------- queries ----------
export function intakesBetween(from: number, to: number): Intake[] {
  return db().getAllSync<Intake>('SELECT * FROM intakes WHERE at >= ? AND at < ? ORDER BY at', from, to);
}
export function readingFor(id: number): Reading | null {
  return db().getFirstSync<Reading>('SELECT * FROM readings WHERE id = ?', id);
}
export function readingsBetween(from: number, to: number): Reading[] {
  return db().getAllSync<Reading>('SELECT * FROM readings WHERE at >= ? AND at < ? ORDER BY at', from, to);
}
export function bottleSummary(bottleId: number): { drunk: number; fills: number; lastFillAt: number | null } {
  const d = db();
  const drunk = d.getFirstSync<{ s: number | null }>('SELECT SUM(ml) AS s FROM intakes WHERE bottleId = ?', bottleId)?.s ?? 0;
  const f = d.getFirstSync<{ n: number; t: number | null }>("SELECT COUNT(*) AS n, MAX(at) AS t FROM readings WHERE bottleId = ? AND kind = 'fill'", bottleId);
  return { drunk, fills: f?.n ?? 0, lastFillAt: f?.t ?? null };
}
export function firstIntakeAt(): number | null {
  return db().getFirstSync<{ at: number | null }>('SELECT MIN(at) as at FROM intakes')?.at ?? null;
}

// ---------- backup ----------
export function exportAll(): Record<string, unknown[]> & { version: number; exportedAt: number } {
  const out: any = { version: 1, exportedAt: Date.now() };
  for (const t of TABLES) out[t] = db().getAllSync(`SELECT * FROM ${t}`);
  return out;
}

/** Forget everything that was drunk or weighed. Settings and the bottle itself stay; its weight becomes unknown. */
export function clearHistory() {
  const d = db();
  d.withTransactionSync(() => {
    d.runSync('DELETE FROM intakes');
    d.runSync('DELETE FROM readings');
    d.runSync('DELETE FROM daily_goals');
    d.runSync("DELETE FROM kv WHERE key LIKE 'extra:%' OR key IN ('engagement', 'sentLog', 'nextReminder', 'snoozeUntil')");
    const active = getSettings().lastBottleId;
    d.runSync('UPDATE bottles SET archived = 1 WHERE id IS NOT ?', active);
    d.runSync('UPDATE bottles SET current = NULL');
  });
}

export function importAll(data: any) {
  if (!data || data.version !== 1) throw new Error('ไฟล์ไม่ถูกต้อง');
  const d = db();
  d.withTransactionSync(() => {
    for (const t of TABLES) {
      const rows: Record<string, unknown>[] = Array.isArray(data[t]) ? data[t] : [];
      d.runSync(`DELETE FROM ${t}`);
      for (const row of rows) {
        const cols = Object.keys(row);
        if (!cols.length) continue;
        d.runSync(
          `INSERT INTO ${t}(${cols.join(',')}) VALUES(${cols.map(() => '?').join(',')})`,
          ...cols.map((c) => row[c] as any),
        );
      }
    }
  });
  ensureBottle(); // the backup may come from an older version
}

export const todayKey = (s: Settings, t = Date.now()) => logicalDayKey(t, s.dayStartHour);

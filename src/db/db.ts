import * as SQLite from 'expo-sqlite';

let _db: SQLite.SQLiteDatabase | null = null;

const MIGRATIONS: string[] = [
  `
  CREATE TABLE IF NOT EXISTS bottles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    tare REAL NOT NULL,
    full REAL NOT NULL,
    current REAL,
    archived INTEGER NOT NULL DEFAULT 0,
    sort INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS readings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bottleId INTEGER NOT NULL,
    kind TEXT NOT NULL,
    prevWeight REAL,
    weight REAL NOT NULL,
    at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_readings_bottle ON readings(bottleId, at);
  CREATE TABLE IF NOT EXISTS intakes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    ml REAL NOT NULL,
    source TEXT NOT NULL,
    readingId INTEGER,
    bottleId INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_intakes_at ON intakes(at);
  CREATE TABLE IF NOT EXISTS daily_goals (
    day TEXT PRIMARY KEY,
    goal REAL NOT NULL
  );
  CREATE TABLE IF NOT EXISTS kv (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
];

export function db(): SQLite.SQLiteDatabase {
  if (_db) return _db;
  const d = SQLite.openDatabaseSync('mizu.db');
  d.execSync('PRAGMA journal_mode = WAL;');
  const row = d.getFirstSync<{ user_version: number }>('PRAGMA user_version');
  let v = row?.user_version ?? 0;
  while (v < MIGRATIONS.length) {
    d.withTransactionSync(() => {
      d.execSync(MIGRATIONS[v]);
      d.execSync(`PRAGMA user_version = ${v + 1}`);
    });
    v++;
  }
  _db = d;
  return d;
}

export const TABLES = ['bottles', 'readings', 'intakes', 'daily_goals', 'kv'] as const;

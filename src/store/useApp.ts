import { create } from 'zustand';
import * as repo from '../db/repo';
import { advise } from '../domain/advisor';
import { computeGoal } from '../domain/goal';
import { computePlan, TOO_FAST_LOAD_ML, TOO_FAST_ML_PER_HOUR } from '../domain/planner';
import { waterLoad } from '../domain/waterLoad';
import { personalProfile } from '../domain/stats';
import { DAY, HOUR, logicalDayStart } from '../domain/time';
import { DEFAULT_SETTINGS, type Bottle, type Intake, type Settings } from '../domain/types';
import { LEVELS } from '../domain/reminderPolicy';

export type FxType = 'drink' | 'fill' | 'goal' | 'undo' | 'dizzy' | 'tap';
export type FxEvent = { seq: number; type: FxType; ml?: number };

export type LastAction = { ref: repo.ActionRef; label: string; at: number } | null;

type State = {
  ready: boolean;
  settings: Settings;
  bottles: Bottle[];
  today: Intake[];
  extraToday: number;
  goal: number;
  profile: number[] | null;
  fx: FxEvent;
  lastAction: LastAction;
  dataVersion: number;
};

type Actions = {
  init: () => void;
  refresh: () => void;
  setSettings: (patch: Partial<Settings>) => void;
  selectBottle: (id: number) => void;
  fill: (bottleId: number, weight?: number, remember?: boolean) => void;
  weigh: (bottleId: number, weight: number) => repo.WeighOutcome;
  pour: (bottleId: number, weight: number) => void;
  quick: (ml: number, at?: number) => void;
  undoLast: () => void;
  clearLastAction: () => void;
  deleteEntry: (id: number) => void;
  editEntry: (id: number, ml: number) => void;
  setBoost: (ml: number) => void;
  emit: (type: FxType, ml?: number) => void;
};

/** set by services/notifications to avoid an import cycle */
let rescheduleHook: (() => void) | null = null;
export function setRescheduleHook(fn: () => void) {
  rescheduleHook = fn;
}
const reschedule = () => {
  try {
    rescheduleHook?.();
  } catch (e) {
    console.warn('reschedule failed', e);
  }
};

export const useApp = create<State & Actions>((set, get) => ({
  ready: false,
  settings: DEFAULT_SETTINGS,
  bottles: [],
  today: [],
  extraToday: 0,
  goal: 2000,
  profile: null,
  fx: { seq: 0, type: 'tap' },
  lastAction: null,
  dataVersion: 0,

  init: () => {
    repo.ensureBottle();
    get().refresh();
    set({ ready: true });
  },

  refresh: () => {
    const settings = repo.getSettings();
    const now = Date.now();
    const dayStart = logicalDayStart(now, settings.dayStartHour);
    const today = repo.intakesBetween(dayStart, dayStart + DAY);
    const key = repo.todayKey(settings, now);
    const extraToday = repo.getDayExtra(key);
    const goal = computeGoal(settings, extraToday);
    repo.snapshotGoal(key, goal);
    const history = repo.intakesBetween(dayStart - 15 * DAY, dayStart);
    const profile = personalProfile(history, now, settings.dayStartHour);
    const bottles = repo.listBottles();
    set({ settings, today, extraToday, goal, profile, bottles, dataVersion: get().dataVersion + 1 });
  },

  setSettings: (patch) => {
    repo.saveSettings(patch);
    if (Object.keys(patch).every((k) => k === 'xray')) return set({ settings: repo.getSettings() }); // display only
    get().refresh();
    reschedule();
  },

  selectBottle: (id) => {
    repo.saveSettings({ lastBottleId: id });
    get().refresh();
    reschedule();
  },

  emit: (type, ml) => set({ fx: { seq: get().fx.seq + 1, type, ml } }),

  fill: (bottleId, weight, remember) => {
    const prev = get().bottles.find((b) => b.id === bottleId)?.current ?? null;
    const ref = repo.fillBottle(bottleId, weight, remember);
    repo.saveSettings({ lastBottleId: bottleId });
    const after = repo.getBottle(bottleId)?.current ?? null;
    const added = prev !== null && after !== null ? Math.max(0, Math.round(after - prev)) : null;
    set({ lastAction: { ref, label: added !== null ? `เติมน้ำ +${added} ml` : 'เติมน้ำแล้ว', at: Date.now() } });
    get().refresh();
    get().emit('fill');
    reschedule();
  },

  weigh: (bottleId, weight) => {
    const before = get().today.reduce((a, i) => a + i.ml, 0);
    const first = get().bottles.find((b) => b.id === bottleId)?.current === null;
    const out = repo.weighBottle(bottleId, weight);
    if (out.kind === 'error') return out;
    repo.saveSettings({ lastBottleId: bottleId });
    const label = out.kind === 'drink' ? `ดื่มไป ${out.ml} ml` : out.kind === 'refill' ? 'บันทึกเป็นการเติมน้ำ' : first ? 'บันทึกน้ำหนักเริ่มต้นแล้ว' : 'น้ำหนักเท่าเดิม';
    set({ lastAction: { ref: out.ref, label, at: Date.now() } });
    get().refresh();
    if (out.kind === 'drink') afterDrink(before, out.ml);
    else if (out.kind === 'refill') get().emit('fill');
    reschedule();
    return out;
  },

  pour: (bottleId, weight) => {
    const ref = repo.pourOut(bottleId, weight);
    set({ lastAction: { ref, label: 'เททิ้งแล้ว ไม่นับเป็นการดื่ม', at: Date.now() } });
    get().refresh();
    reschedule();
  },

  quick: (ml, at) => {
    const before = get().today.reduce((a, i) => a + i.ml, 0);
    const ref = repo.quickAdd(ml, at);
    set({ lastAction: { ref, label: `+${Math.round(ml)} ml`, at: Date.now() } });
    get().refresh();
    afterDrink(before, ml);
    reschedule();
  },

  undoLast: () => {
    const la = get().lastAction;
    if (!la) return;
    repo.undo(la.ref);
    set({ lastAction: null });
    get().refresh();
    get().emit('undo');
    reschedule();
  },

  clearLastAction: () => set({ lastAction: null }),

  deleteEntry: (id) => {
    repo.deleteIntake(id);
    get().refresh();
    reschedule();
  },

  editEntry: (id, ml) => {
    repo.editIntakeMl(id, ml);
    get().refresh();
    reschedule();
  },

  setBoost: (ml) => {
    const s = get().settings;
    repo.setDayExtra(repo.todayKey(s), ml);
    get().refresh();
    reschedule();
  },
}));

function afterDrink(before: number, ml: number) {
  const st = useApp.getState();
  const now = Date.now();
  const recent = st.today.filter((i) => i.at > now - HOUR).reduce((a, i) => a + i.ml, 0);
  if (before < st.goal && before + ml >= st.goal) {
    st.emit('drink', ml);
    setTimeout(() => useApp.getState().emit('goal'), 900);
  } else if (recent > TOO_FAST_ML_PER_HOUR || waterLoad(st.today, now).total > TOO_FAST_LOAD_ML) {
    st.emit('drink', ml);
    setTimeout(() => useApp.getState().emit('dizzy'), 900);
  } else st.emit('drink', ml);
}

/** Helpers for screens */
export function currentBottle(s: State): Bottle | null {
  return s.bottles.find((b) => b.id === s.settings.lastBottleId) ?? s.bottles[0] ?? null;
}

export function adviceNow(s: State, plan: ReturnType<typeof todayPlan>, now = Date.now()) {
  return advise({ now, plan, intakes: s.today, bodyWeight: s.settings.bodyWeight });
}

export function todayPlan(s: State, now = Date.now()) {
  return computePlan({
    now,
    settings: s.settings,
    goal: s.goal,
    intakes: s.today,
    profile: s.profile,
    slotMinutes: LEVELS[s.settings.reminderLevel]?.slot ?? 60,
  });
}

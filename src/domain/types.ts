export type Bottle = {
  id: number;
  name: string;
  color: string;
  /** empty bottle weight (g) */
  tare: number;
  /** remembered full weight (g) */
  full: number;
  /** last known weight on the scale (g); null = unknown/empty */
  current: number | null;
  archived: number;
  sort: number;
};

export type ReadingKind = 'fill' | 'weigh' | 'pour';

/** Every action that changes a bottle's weight. Used for history + undo. */
export type Reading = {
  id: number;
  bottleId: number;
  kind: ReadingKind;
  prevWeight: number | null;
  weight: number;
  at: number;
};

export type IntakeSource = 'bottle' | 'quick';

export type Intake = {
  id: number;
  at: number;
  ml: number;
  source: IntakeSource;
  readingId: number | null;
  bottleId: number | null;
};

export type ReminderLevel = 'light' | 'normal' | 'strong';

export type Settings = {
  onboarded: boolean;
  bodyWeight: number;
  goalMode: 'auto' | 'manual';
  goalMl: number;
  mlPerKg: number;
  /** minutes since midnight */
  wakeMin: number;
  sleepMin: number;
  /** hour at which a new logical day starts */
  dayStartHour: number;
  reminderLevel: ReminderLevel;
  remindersOn: boolean;
  quietOn: boolean;
  quietStartMin: number;
  quietEndMin: number;
  lastBottleId: number | null;
  /** the bottle in use has been set up as the Nitori AW-530 */
  bottleReady: boolean;
  /** show the water through the bottle wall */
  xray: boolean;
  reduceMotion: boolean;
  debugFastReminders: boolean;
};

export const DEFAULT_SETTINGS: Settings = {
  onboarded: false,
  bodyWeight: 60,
  goalMode: 'auto',
  goalMl: 2000,
  mlPerKg: 33,
  wakeMin: 7 * 60,
  sleepMin: 23 * 60,
  dayStartHour: 4,
  reminderLevel: 'normal',
  remindersOn: true,
  quietOn: false,
  quietStartMin: 12 * 60,
  quietEndMin: 13 * 60,
  lastBottleId: null,
  bottleReady: false,
  xray: true,
  reduceMotion: false,
  debugFastReminders: false,
};

/** Per-hour engagement with reminders, used to adapt reminder frequency. */
export type HourEngagement = Record<number, { sent: number; responded: number }>;

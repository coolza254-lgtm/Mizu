import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import * as repo from '../db/repo';
import { computeGoal } from '../domain/goal';
import { planReminders, type ReminderItem } from '../domain/reminderPolicy';
import { personalProfile } from '../domain/stats';
import { DAY, logicalDayKey, logicalDayStart, MIN } from '../domain/time';

export const CHANNEL = 'reminders';
export const CATEGORY = 'nudge';
export const ACTION_WEIGH = 'weigh';
export const ACTION_DRANK = 'drank';
export const ACTION_SNOOZE = 'snooze';
const SNOOZE_MIN = 15;
const RESPONSE_WINDOW = 25 * MIN;

let configured = false;

export async function configureNotifications() {
  if (configured) return;
  configured = true;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldPlaySound: true,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(CHANNEL, {
      name: 'เตือนดื่มน้ำ',
      // eslint-disable-next-line import/namespace -- exported type-safely, the rule can't see it
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 180, 120, 180],
      lightColor: '#196A62',
      sound: 'default',
    });
  }
  await Notifications.setNotificationCategoryAsync(CATEGORY, [
    { identifier: ACTION_DRANK, buttonTitle: 'ดื่มแล้ว ✓', options: { opensAppToForeground: false } },
    { identifier: ACTION_WEIGH, buttonTitle: 'สแกนตาชั่ง', options: { opensAppToForeground: true } },
    { identifier: ACTION_SNOOZE, buttonTitle: `เลื่อน ${SNOOZE_MIN} นาที`, options: { opensAppToForeground: false } },
  ]);
}

export async function ensurePermission(): Promise<boolean> {
  await configureNotifications();
  const cur = await Notifications.getPermissionsAsync();
  if (cur.granted) return true;
  const req = await Notifications.requestPermissionsAsync();
  return req.granted;
}

/** Update per-hour engagement from reminders that have fired. */
function trackEngagement(now: number) {
  const log = repo.kvGet<number[]>('sentLog', []);
  const eng = repo.getEngagement();
  const keep: number[] = [];
  let changed = false;
  for (const t of log) {
    if (t > now) continue; // was cancelled before firing
    if (t > now - RESPONSE_WINDOW) {
      keep.push(t);
      continue;
    }
    const h = new Date(t).getHours();
    const e = (eng[h] ??= { sent: 0, responded: 0 });
    e.sent++;
    if (repo.intakesBetween(t, t + RESPONSE_WINDOW).length > 0) e.responded++;
    // slowly forget old behaviour
    if (e.sent > 30) {
      e.sent = Math.round(e.sent * 0.8);
      e.responded = Math.round(e.responded * 0.8);
    }
    changed = true;
  }
  if (changed) repo.setEngagement(eng);
  return keep;
}

function buildItems(now: number): ReminderItem[] {
  const s = repo.getSettings();
  const dayStart = logicalDayStart(now, s.dayStartHour);
  const intakes = repo.intakesBetween(dayStart, dayStart + DAY);
  const goal = computeGoal(s, repo.getDayExtra(logicalDayKey(now, s.dayStartHour)));
  const tomorrowGoal = computeGoal(s, 0);
  const history = repo.intakesBetween(dayStart - 15 * DAY, dayStart);
  const profile = personalProfile(history, now, s.dayStartHour);
  const bottle = (s.lastBottleId ? repo.getBottle(s.lastBottleId) : null) ?? repo.listBottles()[0] ?? null;
  let items = planReminders({
    now,
    settings: s,
    goal,
    tomorrowGoal,
    intakes,
    profile,
    bottle,
    engagement: repo.getEngagement(),
  });
  const snoozeUntil = repo.kvGet<number>('snoozeUntil', 0);
  if (snoozeUntil > now) {
    const firstAfter = items.find((i) => i.at >= snoozeUntil && i.kind === 'nudge');
    items = items.filter((i) => i.at >= snoozeUntil + 10 * MIN || i.kind === 'morning');
    if (firstAfter) items.unshift({ ...firstAfter, at: snoozeUntil });
  }
  if (s.debugFastReminders) {
    items = items.slice(0, 3).map((it, i) => ({ ...it, at: now + (i + 1) * 20_000 }));
  }
  return items.sort((a, b) => a.at - b.at);
}

let chain: Promise<void> = Promise.resolve();

/** Cancel everything and schedule the smart chain again. Safe to call often. */
export function rescheduleAll(): Promise<void> {
  chain = chain.then(doReschedule).catch((e) => console.warn('reschedule', e));
  return chain;
}

async function doReschedule() {
  await configureNotifications();
  const now = Date.now();
  const keep = trackEngagement(now);
  await Notifications.cancelAllScheduledNotificationsAsync();
  const s = repo.getSettings();
  if (!s.remindersOn || !s.onboarded) {
    repo.kvSet('sentLog', keep);
    repo.kvSet('nextReminder', null);
    return;
  }
  const perm = await Notifications.getPermissionsAsync();
  if (!perm.granted) return;
  const items = buildItems(now);
  for (const it of items) {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: it.title,
        body: it.body,
        data: { ml: it.ml, kind: it.kind },
        categoryIdentifier: it.kind === 'nudge' ? CATEGORY : undefined,
        sound: 'default',
        color: '#196A62',
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(it.at), channelId: CHANNEL },
    });
  }
  repo.kvSet('sentLog', [...keep, ...items.filter((i) => i.kind === 'nudge').map((i) => i.at)]);
  repo.kvSet('nextReminder', items.find((i) => i.kind === 'nudge') ?? null);
}

export function getNextReminder(): ReminderItem | null {
  return repo.kvGet<ReminderItem | null>('nextReminder', null);
}

/** Handle a notification action. Returns 'open-weigh' when the UI should open the weigh screen. */
export async function handleAction(
  actionId: string | undefined,
  data: Record<string, any> | undefined,
  notificationId: string | undefined,
): Promise<'open-weigh' | 'open-home' | 'done'> {
  // de-duplicate: on Android the listener and the background task may both run
  const key = `${notificationId}:${actionId}`;
  const handled = repo.kvGet<string[]>('handledActions', []);
  if (notificationId && handled.includes(key)) return actionId === ACTION_WEIGH ? 'open-weigh' : 'done';
  if (notificationId) repo.kvSet('handledActions', [...handled.slice(-30), key]);

  if (actionId === ACTION_DRANK) {
    const ml = Number(data?.ml) || 200;
    repo.quickAdd(ml);
    repo.kvSet('snoozeUntil', 0);
    if (notificationId) await Notifications.dismissNotificationAsync(notificationId).catch(() => {});
    await rescheduleAll();
    return 'done';
  }
  if (actionId === ACTION_SNOOZE) {
    repo.kvSet('snoozeUntil', Date.now() + SNOOZE_MIN * MIN);
    if (notificationId) await Notifications.dismissNotificationAsync(notificationId).catch(() => {});
    await rescheduleAll();
    return 'done';
  }
  if (actionId === ACTION_WEIGH) return 'open-weigh';
  return 'open-home';
}

export async function sendTestNotification() {
  await ensurePermission();
  await Notifications.scheduleNotificationAsync({
    content: {
      title: 'ควรดื่ม 200 ml ตอนนี้',
      body: 'ทดสอบแจ้งเตือน Mizu · แตะเพื่อสแกนตาชั่งหรือกดดื่มแล้ว',
      data: { ml: 200, kind: 'nudge' },
      categoryIdentifier: CATEGORY,
      color: '#196A62',
    },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 5, channelId: CHANNEL },
  });
}

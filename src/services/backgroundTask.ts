import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { handleAction } from './notifications';

export const BG_NOTIFICATION_TASK = 'mizu-notification-action';

/**
 * Runs when a notification action button is pressed while the app is killed (Android).
 * Must be defined at module scope before the app renders.
 */
TaskManager.defineTask(BG_NOTIFICATION_TASK, async ({ data, error }) => {
  if (error) return;
  try {
    const d: any = data ?? {};
    const actionId: string | undefined = d.actionIdentifier ?? d.response?.actionIdentifier;
    const notif = d.notification ?? d.response?.notification;
    const content = notif?.request?.content;
    const payload = content?.data ?? d.data;
    const id: string | undefined = notif?.request?.identifier ?? d.identifier;
    if (actionId) await handleAction(actionId, typeof payload === 'string' ? JSON.parse(payload) : payload, id);
  } catch (e) {
    console.warn('bg task', e);
  }
});

Notifications.registerTaskAsync(BG_NOTIFICATION_TASK).catch(() => {});

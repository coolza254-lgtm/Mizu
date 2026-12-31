import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as repo from '../db/repo';
import { dateKey } from '../domain/time';

export async function exportBackup() {
  const data = repo.exportAll();
  const file = new File(Paths.cache, `mizu-backup-${dateKey(Date.now())}.json`);
  if (file.exists) file.delete();
  file.create();
  file.write(JSON.stringify(data));
  await Sharing.shareAsync(file.uri, { mimeType: 'application/json', dialogTitle: 'สำรองข้อมูล' });
}

/** Safety copy kept inside the app, written just before the history is cleared. */
const beforeClear = () => new File(Paths.document, 'before-clear.json');

export const canUndoClear = () => beforeClear().exists;

export function clearHistoryWithBackup() {
  const file = beforeClear();
  if (file.exists) file.delete();
  file.create();
  file.write(JSON.stringify(repo.exportAll()));
  repo.clearHistory();
}

export async function undoClear() {
  repo.importAll(JSON.parse(await beforeClear().text()));
}

/** Returns true when data was restored. */
export async function importBackup(): Promise<boolean> {
  const res = await DocumentPicker.getDocumentAsync({ type: ['application/json', '*/*'], copyToCacheDirectory: true });
  if (res.canceled || !res.assets?.[0]) return false;
  const text = await new File(res.assets[0].uri).text();
  repo.importAll(JSON.parse(text));
  return true;
}

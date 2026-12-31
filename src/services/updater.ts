import Constants from 'expo-constants';
import { Linking, NativeEventEmitter, NativeModules, Platform } from 'react-native';

export const GITHUB_REPO = 'coolza254-lgtm/Mizu';
const LATEST_RELEASE_API = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;

export type UpdateAvailable = {
  status: 'available';
  current: string;
  latest: string;
  notes: string;
  downloadUrl: string;
  fileName: string;
  sizeBytes: number;
  isApk: boolean;
};

export type UpdateInfo =
  | { status: 'up-to-date'; current: string; latest: string }
  | UpdateAvailable
  | { status: 'error'; current: string; message: string };

export type NativeUpdateProgress = {
  status: 'downloading' | 'downloaded' | 'needs_permission' | 'installing' | 'cancelled' | 'error';
  downloaded: number;
  total: number;
  progress: number;
  message?: string;
};

type NativeUpdaterSpec = {
  canInstallPackages: () => Promise<boolean>;
  openInstallPermissionSettings: () => Promise<boolean>;
  downloadAndInstall: (url: string, fileName: string) => Promise<string>;
  installPending: () => Promise<string>;
  cancelDownload: () => void;
  cleanupCache: () => Promise<boolean>;
};

const nativeUpdater: NativeUpdaterSpec | null =
  Platform.OS === 'android' && NativeModules.MizuInAppUpdater ? NativeModules.MizuInAppUpdater : null;

export function isInAppUpdaterAvailable(): boolean {
  return nativeUpdater !== null;
}

export function getCurrentVersion(): string {
  return Constants.expoConfig?.version ?? '1.0.0';
}

function parseSemver(v: string): number[] {
  return v
    .trim()
    .replace(/^v/i, '')
    .split('.')
    .map((part) => {
      const m = part.match(/^\d+/);
      return m ? Number(m[0]) : 0;
    });
}

/** Returns > 0 if `a > b`, < 0 if `a < b`, 0 if equal. */
export function compareVersions(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da !== db) return da - db;
  }
  return 0;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(1)} MB`;
}

export async function checkForUpdates(): Promise<UpdateInfo> {
  const current = getCurrentVersion();
  try {
    const res = await fetch(LATEST_RELEASE_API, {
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (res.status === 404) {
      return { status: 'up-to-date', current, latest: current };
    }
    if (!res.ok) {
      return { status: 'error', current, message: `GitHub API ตอบกลับ ${res.status}` };
    }
    const data = await res.json();
    const rawTag = String(data?.tag_name ?? '');
    const latest = rawTag.replace(/^v/i, '');
    if (!latest || compareVersions(latest, current) <= 0) {
      return { status: 'up-to-date', current, latest: latest || current };
    }
    const assets: { name?: string; browser_download_url?: string; size?: number }[] = Array.isArray(data?.assets)
      ? data.assets
      : [];
    const apk = assets.find((a) => typeof a.name === 'string' && a.name.toLowerCase().endsWith('.apk'));
    const downloadUrl =
      apk?.browser_download_url || String(data?.html_url ?? `https://github.com/${GITHUB_REPO}/releases/latest`);
    return {
      status: 'available',
      current,
      latest,
      notes: String(data?.body ?? '').trim(),
      downloadUrl,
      fileName: apk?.name || `Mizu-v${latest}.apk`,
      sizeBytes: typeof apk?.size === 'number' ? apk.size : 0,
      isApk: Boolean(apk?.browser_download_url),
    };
  } catch (e) {
    return { status: 'error', current, message: e instanceof Error ? e.message : String(e) };
  }
}

export function subscribeUpdateProgress(cb: (ev: NativeUpdateProgress) => void): () => void {
  if (!nativeUpdater) return () => {};
  const emitter = new NativeEventEmitter(NativeModules.MizuInAppUpdater);
  const sub = emitter.addListener('MizuUpdateProgress', (ev) => cb(ev as NativeUpdateProgress));
  return () => sub.remove();
}

export async function downloadAndInstallApk(url: string, fileName: string): Promise<string> {
  if (!nativeUpdater) throw new Error('ยังไม่รองรับการอัปเดตในแอปบนเวอร์ชันนี้');
  return nativeUpdater.downloadAndInstall(url, fileName);
}

export async function installPendingApk(): Promise<string> {
  if (!nativeUpdater) return 'no_file';
  return nativeUpdater.installPending();
}

export async function openInstallPermissionSettings(): Promise<boolean> {
  if (!nativeUpdater) return false;
  return nativeUpdater.openInstallPermissionSettings();
}

export function cancelApkDownload(): void {
  nativeUpdater?.cancelDownload();
}

export function cleanupUpdateCache(): void {
  nativeUpdater?.cleanupCache().catch(() => {});
}

export async function openUpdateDownload(url: string): Promise<void> {
  await Linking.openURL(url);
}

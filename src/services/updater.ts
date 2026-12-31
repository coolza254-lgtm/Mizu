import Constants from 'expo-constants';
import { Linking } from 'react-native';

export const GITHUB_REPO = 'coolza254-lgtm/Mizu';
const LATEST_RELEASE_API = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;

export type UpdateInfo =
  | { status: 'up-to-date'; current: string; latest: string }
  | {
      status: 'available';
      current: string;
      latest: string;
      notes: string;
      downloadUrl: string;
      isApk: boolean;
    }
  | { status: 'error'; current: string; message: string };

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
    const assets: Array<{ name?: string; browser_download_url?: string }> = Array.isArray(data?.assets)
      ? data.assets
      : [];
    const apk = assets.find((a) => typeof a.name === 'string' && a.name.toLowerCase().endsWith('.apk'));
    const downloadUrl = apk?.browser_download_url || String(data?.html_url ?? `https://github.com/${GITHUB_REPO}/releases/latest`);
    return {
      status: 'available',
      current,
      latest,
      notes: String(data?.body ?? '').trim(),
      downloadUrl,
      isApk: Boolean(apk?.browser_download_url),
    };
  } catch (e) {
    return { status: 'error', current, message: e instanceof Error ? e.message : String(e) };
  }
}

export async function openUpdateDownload(url: string): Promise<void> {
  await Linking.openURL(url);
}

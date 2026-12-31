import { create } from 'zustand';
import {
  cancelApkDownload,
  checkForUpdates,
  cleanupUpdateCache,
  downloadAndInstallApk,
  installPendingApk,
  isInAppUpdaterAvailable,
  openInstallPermissionSettings,
  openUpdateDownload,
  subscribeUpdateProgress,
  type UpdateAvailable,
  type UpdateInfo,
} from './updater';

export type UpdatePhase = 'idle' | 'downloading' | 'needs_permission' | 'installing' | 'error';

type UpdateState = {
  available: UpdateAvailable | null;
  modalOpen: boolean;
  dismissed: boolean;
  checking: boolean;
  phase: UpdatePhase;
  progress: number;
  downloaded: number;
  total: number;
  errorMsg: string | null;
  checkQuietly: () => Promise<void>;
  checkManually: () => Promise<UpdateInfo>;
  openModal: () => void;
  closeModal: () => void;
  dismissBanner: () => void;
  startUpdate: () => Promise<void>;
  requestPermissionAndResume: () => Promise<void>;
  resumeAfterPermission: () => Promise<void>;
  cancelDownload: () => void;
};

let unsubProgress: (() => void) | null = null;
let checkedOnLaunch = false;

export const useUpdateStore = create<UpdateState>((set, get) => ({
  available: null,
  modalOpen: false,
  dismissed: false,
  checking: false,
  phase: 'idle',
  progress: 0,
  downloaded: 0,
  total: 0,
  errorMsg: null,

  async checkQuietly() {
    if (checkedOnLaunch) return;
    checkedOnLaunch = true;
    cleanupUpdateCache();
    const info = await checkForUpdates();
    if (info.status === 'available') {
      set({ available: info, dismissed: false });
    }
  },

  async checkManually() {
    if (get().checking) {
      const av = get().available;
      if (av) return av;
    }
    set({ checking: true });
    const info = await checkForUpdates();
    set({ checking: false });
    if (info.status === 'available') {
      set({ available: info, modalOpen: true, dismissed: false, phase: 'idle', errorMsg: null });
    }
    return info;
  },

  openModal() {
    if (get().available) set({ modalOpen: true, errorMsg: null });
  },

  closeModal() {
    if (get().phase === 'downloading') return;
    set({ modalOpen: false });
  },

  dismissBanner() {
    set({ dismissed: true });
  },

  async startUpdate() {
    const info = get().available;
    if (!info) return;

    // Fallback to browser link if running on an older build or non-Android
    if (!isInAppUpdaterAvailable() || !info.isApk) {
      await openUpdateDownload(info.downloadUrl);
      set({ modalOpen: false });
      return;
    }

    if (unsubProgress) {
      unsubProgress();
      unsubProgress = null;
    }

    set({
      phase: 'downloading',
      progress: 0,
      downloaded: 0,
      total: info.sizeBytes || 0,
      errorMsg: null,
    });

    unsubProgress = subscribeUpdateProgress((ev) => {
      if (ev.status === 'downloading') {
        set({
          phase: 'downloading',
          progress: ev.progress,
          downloaded: ev.downloaded,
          total: ev.total > 0 ? ev.total : info.sizeBytes || 0,
        });
      } else if (ev.status === 'needs_permission') {
        set({ phase: 'needs_permission', progress: 1 });
      } else if (ev.status === 'installing') {
        set({ phase: 'installing', progress: 1 });
      } else if (ev.status === 'cancelled') {
        set({ phase: 'idle', progress: 0 });
      } else if (ev.status === 'error') {
        set({ phase: 'error', errorMsg: ev.message ?? 'ดาวน์โหลดไม่สำเร็จ' });
      }
    });

    try {
      const result = await downloadAndInstallApk(info.downloadUrl, info.fileName);
      if (result === 'needs_permission') {
        set({ phase: 'needs_permission', progress: 1 });
      } else if (result === 'installing') {
        set({ phase: 'installing', progress: 1 });
      } else if (result === 'cancelled') {
        set({ phase: 'idle', progress: 0 });
      }
    } catch (e) {
      set({
        phase: 'error',
        errorMsg: e instanceof Error ? e.message : 'ดาวน์โหลดไม่สำเร็จ',
      });
    } finally {
      if (unsubProgress) {
        unsubProgress();
        unsubProgress = null;
      }
    }
  },

  async requestPermissionAndResume() {
    try {
      await openInstallPermissionSettings();
    } catch (e) {
      set({ phase: 'error', errorMsg: e instanceof Error ? e.message : 'เปิดหน้าตั้งค่าไม่สำเร็จ' });
    }
  },

  async resumeAfterPermission() {
    if (get().phase !== 'needs_permission') return;
    try {
      const res = await installPendingApk();
      if (res === 'installing') {
        set({ phase: 'installing', progress: 1 });
      }
    } catch (e) {
      set({ phase: 'error', errorMsg: e instanceof Error ? e.message : 'เปิดหน้าติดตั้งไม่สำเร็จ' });
    }
  },

  cancelDownload() {
    cancelApkDownload();
    if (unsubProgress) {
      unsubProgress();
      unsubProgress = null;
    }
    set({ phase: 'idle', progress: 0 });
  },
}));

import { NativeModules, Platform } from 'react-native';

export type QuickScanState = {
  powerCameraEnabled: boolean;
  launcherAliasEnabled: boolean;
  canPinShortcut: boolean;
  canRequestTile: boolean;
};

type NativeQuickScan = {
  getState(): Promise<QuickScanState>;
  setPowerCameraEnabled(enabled: boolean): Promise<boolean>;
  setLauncherAliasEnabled(enabled: boolean): Promise<boolean>;
  pinHomeShortcut(): Promise<boolean>;
  requestQuickSettingsTile(): Promise<'added' | 'already_added' | 'declined' | 'manual'>;
  openPowerButtonSettings(): Promise<boolean>;
};

const nativeMod: NativeQuickScan | null =
  Platform.OS === 'android' ? ((NativeModules.MizuQuickScan as NativeQuickScan | undefined) ?? null) : null;

export function isQuickScanShortcutSupported(): boolean {
  return nativeMod !== null;
}

export async function getQuickScanState(): Promise<QuickScanState> {
  if (!nativeMod) {
    return {
      powerCameraEnabled: false,
      launcherAliasEnabled: false,
      canPinShortcut: false,
      canRequestTile: false,
    };
  }
  return nativeMod.getState();
}

export async function setPowerCameraShortcut(enabled: boolean): Promise<boolean> {
  if (!nativeMod) return false;
  return nativeMod.setPowerCameraEnabled(enabled);
}

export async function setLauncherScanShortcut(enabled: boolean): Promise<boolean> {
  if (!nativeMod) return false;
  return nativeMod.setLauncherAliasEnabled(enabled);
}

export async function pinHomeScanShortcut(): Promise<boolean> {
  if (!nativeMod) return false;
  return nativeMod.pinHomeShortcut();
}

export async function requestQuickSettingsScanTile(): Promise<'added' | 'already_added' | 'declined' | 'manual'> {
  if (!nativeMod) return 'manual';
  return nativeMod.requestQuickSettingsTile();
}

export async function openDeviceButtonSettings(): Promise<boolean> {
  if (!nativeMod) return false;
  return nativeMod.openPowerButtonSettings();
}

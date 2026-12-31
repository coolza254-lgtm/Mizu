import { Platform, requireNativeComponent, UIManager, type NativeSyntheticEvent, type ViewProps } from 'react-native';
import type { ScaleSource } from '../../domain/scaleOcr';

export type ScaleBox = {
  x: number;
  y: number;
  w: number;
  h: number;
};

export type ScaleTextEvent = NativeSyntheticEvent<{
  text: string;
  source?: ScaleSource;
  confidence?: number;
  box?: ScaleBox;
}>;

export interface NativeScaleScannerProps extends ViewProps {
  active?: boolean;
  torch?: boolean;
  zoom?: number;
  roiWidth?: number;
  roiHeight?: number;
  roiCenterY?: number;
  onScaleText?: (event: ScaleTextEvent) => void;
}

const VIEW_NAME = 'MizuScaleScanner';

export function isNativeScaleScannerAvailable(): boolean {
  if (Platform.OS !== 'android') return false;
  try {
    return UIManager.getViewManagerConfig(VIEW_NAME) != null;
  } catch {
    return false;
  }
}

export const NativeScaleScanner = isNativeScaleScannerAvailable()
  ? requireNativeComponent<NativeScaleScannerProps>(VIEW_NAME)
  : null;

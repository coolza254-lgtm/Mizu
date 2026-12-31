import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PermissionsAndroid, Platform, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { evaluateFill, evaluateWeighing } from '../domain/intake';
import { createDualEngineTracker, parseScaleReading, scaleRangeForBottle, type ScaleSource } from '../domain/scaleOcr';
import { currentBottle, useApp } from '../store/useApp';
import { PrimaryButton } from '../ui/components/Bits';
import { IconBolt, IconClose } from '../ui/components/Icons';
import { Jelly } from '../ui/components/Jelly';
import {
  isNativeScaleScannerAvailable,
  NativeScaleScanner,
  type ScaleBox,
  type ScaleTextEvent,
} from '../ui/components/NativeScaleScanner';
import { Txt } from '../ui/components/Txt';
import { C, F, R } from '../ui/theme';

const REQUIRED_FRAMES = 4;
const ZOOM_OPTIONS = [1.0, 1.5, 2.0, 2.5] as const;
const BOX_SPRING = { damping: 18, stiffness: 240, mass: 0.7 };
const CORNER_SIZE = 22;
const CORNER_RADIUS = 10;

export default function ScanScale() {
  const p = useLocalSearchParams<{ mode?: 'weigh' | 'fill'; bottleId?: string }>();
  const mode = p.mode ?? 'weigh';
  const insets = useSafeAreaInsets();
  const st = useApp();
  const bottle = st.bottles.find((b) => b.id === Number(p.bottleId)) ?? currentBottle(st);
  const range = useMemo(() => scaleRangeForBottle(bottle), [bottle]);

  const [permission, setPermission] = useState<'checking' | 'granted' | 'denied'>('checking');
  const [torch, setTorch] = useState(false);
  const [zoom, setZoom] = useState<number>(1.5);
  const [viewSize, setViewSize] = useState({ w: 0, h: 0 });
  const [liveValue, setLiveValue] = useState<number | null>(null);
  const [progress, setProgress] = useState(0);
  const [lockedValue, setLockedValue] = useState<number | null>(null);
  const [savedLabel, setSavedLabel] = useState<string | null>(null);
  const [crossLocked, setCrossLocked] = useState(false);
  const [engineInfo, setEngineInfo] = useState<{ seg: number | null; segConf: number; ml: number | null }>({
    seg: null,
    segConf: 0,
    ml: null,
  });

  // Animated tracking box state (runs on UI thread via Reanimated)
  const boxX = useSharedValue(0);
  const boxY = useSharedValue(0);
  const boxW = useSharedValue(0);
  const boxH = useSharedValue(0);
  const boxOpacity = useSharedValue(0);
  const boxScale = useSharedValue(1);
  const hasShownBoxRef = useRef(false);

  const trackerRef = useRef(
    createDualEngineTracker({
      required: REQUIRED_FRAMES,
      mlRequired: 3,
      windowSize: 6,
      maxGapMs: 750,
      min7SegConfidence: 0.7,
      minSingle7SegConfidence: 0.8,
      minSettleMs: 120,
    })
  );
  const finishedRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const closeToWeigh = useCallback(
    (scanned?: number) => {
      if (scanned !== undefined) {
        router.replace({
          pathname: '/weigh',
          params: {
            mode,
            ...(bottle ? { bottleId: String(bottle.id) } : {}),
            initial: String(scanned),
          },
        });
      } else if (router.canGoBack()) {
        router.back();
      } else {
        router.replace({ pathname: '/weigh', params: { mode, ...(bottle ? { bottleId: String(bottle.id) } : {}) } });
      }
    },
    [mode, bottle]
  );

  const requestPerm = useCallback(async () => {
    if (Platform.OS !== 'android') {
      setPermission('denied');
      return;
    }
    try {
      const granted = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.CAMERA);
      if (granted) {
        setPermission('granted');
        return;
      }
      const res = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CAMERA, {
        title: 'ขอสิทธิ์ใช้กล้อง',
        message: 'ใช้กล้องเพื่อสแกนตัวเลขบนตาชั่งและบันทึกลง Mizu อัตโนมัติ',
        buttonPositive: 'อนุญาต',
        buttonNegative: 'ยกเลิก',
      });
      setPermission(res === PermissionsAndroid.RESULTS.GRANTED ? 'granted' : 'denied');
    } catch {
      setPermission('denied');
    }
  }, []);

  useEffect(() => {
    requestPerm();
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    };
  }, [requestPerm]);

  const animateToBox = useCallback(
    (box: ScaleBox) => {
      if (viewSize.w <= 0 || viewSize.h <= 0) return;
      const padX = 16;
      const padY = 12;
      const rawX = box.x * viewSize.w - padX;
      const rawY = box.y * viewSize.h - padY;
      const rawW = Math.max(88, box.w * viewSize.w + padX * 2);
      const rawH = Math.max(52, box.h * viewSize.h + padY * 2);

      const x = Math.max(8, Math.min(viewSize.w - rawW - 8, rawX));
      const y = Math.max(80, Math.min(viewSize.h - rawH - 120, rawY));

      if (!hasShownBoxRef.current) {
        hasShownBoxRef.current = true;
        boxX.value = x;
        boxY.value = y;
        boxW.value = rawW;
        boxH.value = rawH;
        boxScale.value = 1.12;
        boxScale.value = withSpring(1, BOX_SPRING);
      } else {
        boxX.value = withSpring(x, BOX_SPRING);
        boxY.value = withSpring(y, BOX_SPRING);
        boxW.value = withSpring(rawW, BOX_SPRING);
        boxH.value = withSpring(rawH, BOX_SPRING);
      }
      boxOpacity.value = withTiming(1, { duration: 120 });

      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      hideTimerRef.current = setTimeout(() => {
        if (!finishedRef.current) {
          boxOpacity.value = withTiming(0, { duration: 240 });
          hasShownBoxRef.current = false;
        }
      }, 550);
    },
    [viewSize, boxX, boxY, boxW, boxH, boxScale, boxOpacity]
  );

  const handleLockAndSave = useCallback(
    (val: number, wasCross: boolean) => {
      finishedRef.current = true;
      setLockedValue(val);
      setCrossLocked(wasCross);
      setProgress(REQUIRED_FRAMES);
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);

      // Subtle satisfying lock pop
      boxScale.value = withSequence(
        withSpring(1.07, { damping: 14, stiffness: 320 }),
        withSpring(1, { damping: 16, stiffness: 260 })
      );
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});

      if (!bottle) {
        timerRef.current = setTimeout(() => closeToWeigh(val), 280);
        return;
      }

      if (mode === 'weigh') {
        const res = evaluateWeighing(bottle, val);
        const isFirst = bottle.current === null && val >= bottle.tare - 10;
        if (isFirst) {
          st.weigh(bottle.id, val);
          setSavedLabel(`เริ่มนับที่ ${Math.max(0, val - bottle.tare)} ml`);
          timerRef.current = setTimeout(() => router.replace('/'), 500);
          return;
        }
        if (res.kind === 'belowTare' || (res.kind === 'drink' && res.big)) {
          // Safety guard: suspicious reading -> let user review in weigh screen!
          timerRef.current = setTimeout(() => closeToWeigh(val), 240);
          return;
        }
        st.weigh(bottle.id, val);
        if (res.kind === 'drink') setSavedLabel(`บันทึกแล้ว · ดื่มไป ${res.ml} ml`);
        else if (res.kind === 'refill') setSavedLabel(`บันทึกแล้ว · เติม +${res.added} ml`);
        else setSavedLabel(`บันทึกแล้ว · ${val} g`);
        timerRef.current = setTimeout(() => router.replace('/'), 500);
        return;
      }

      // Fill mode
      const fill = evaluateFill(bottle, val);
      if (fill.kind !== 'ok') {
        timerRef.current = setTimeout(() => closeToWeigh(val), 240);
        return;
      }
      st.fill(bottle.id, val);
      setSavedLabel(fill.added === null ? `บันทึกแล้ว · ${fill.total} ml` : `บันทึกแล้ว · เติม +${fill.added} ml`);
      timerRef.current = setTimeout(() => router.replace('/'), 500);
    },
    [bottle, mode, st, closeToWeigh, boxScale]
  );

  const handleScaleText = useCallback(
    (e: ScaleTextEvent) => {
      if (finishedRef.current) return;
      const { text: raw, box } = e.nativeEvent;
      const source: ScaleSource = e.nativeEvent.source === '7seg' ? '7seg' : 'mlkit';
      const conf = typeof e.nativeEvent.confidence === 'number' ? e.nativeEvent.confidence : 1;
      const parsed = parseScaleReading(raw, range);

      if (parsed !== null && box && (source !== '7seg' || conf >= 0.7)) {
        animateToBox(box);
      }

      const state = trackerRef.current.push(source, parsed, conf);
      setLiveValue(state.candidate);
      setProgress(state.count);
      if (source === '7seg' && parsed !== null) {
        const pct = Math.round(conf * 100);
        setEngineInfo((prev) =>
          prev.seg === parsed && Math.round(prev.segConf * 100) === pct
            ? prev
            : { ...prev, seg: parsed, segConf: conf }
        );
      } else if (source === 'mlkit' && parsed !== null) {
        setEngineInfo((prev) => (prev.ml === parsed ? prev : { ...prev, ml: parsed }));
      }

      if (state.stable !== null) {
        handleLockAndSave(state.stable, state.crossConfirmed);
      }
    },
    [range, animateToBox, handleLockAndSave]
  );

  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setViewSize({ w: width, h: height });
  }, []);

  const trackingStyle = useAnimatedStyle(() => ({
    position: 'absolute',
    left: boxX.value,
    top: boxY.value,
    width: boxW.value,
    height: boxH.value,
    opacity: boxOpacity.value,
    transform: [{ scale: boxScale.value }],
  }));

  const scannerAvailable = isNativeScaleScannerAvailable() && NativeScaleScanner !== null;
  const isLocked = lockedValue !== null;
  const scanAccent = '#5EEAD4';
  const accent = isLocked ? '#34D399' : scanAccent;
  const cornerThickness = isLocked ? 4 : 3;

  return (
    <View style={{ flex: 1, backgroundColor: '#000' }} onLayout={onLayout}>
      {scannerAvailable && permission === 'granted' && NativeScaleScanner && (
        <NativeScaleScanner
          style={StyleSheet.absoluteFill}
          active={!isLocked}
          torch={torch}
          zoom={zoom}
          roiWidth={1.0}
          roiHeight={0.86}
          roiCenterY={0.5}
          onScaleText={handleScaleText}
        />
      )}

      {/* Dynamic animated focus brackets (appears smoothly only when a number is found!) */}
      <Animated.View pointerEvents="none" style={trackingStyle}>
        {/* Soft inner glow tint */}
        <View
          style={[
            StyleSheet.absoluteFill,
            {
              borderRadius: CORNER_RADIUS,
              backgroundColor: isLocked ? 'rgba(52,211,153,0.20)' : 'rgba(94,234,212,0.12)',
            },
          ]}
        />
        {/* 4 sleek L-corner brackets */}
        <View
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: CORNER_SIZE,
            height: CORNER_SIZE,
            borderTopWidth: cornerThickness,
            borderLeftWidth: cornerThickness,
            borderColor: accent,
            borderTopLeftRadius: CORNER_RADIUS,
          }}
        />
        <View
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            width: CORNER_SIZE,
            height: CORNER_SIZE,
            borderTopWidth: cornerThickness,
            borderRightWidth: cornerThickness,
            borderColor: accent,
            borderTopRightRadius: CORNER_RADIUS,
          }}
        />
        <View
          style={{
            position: 'absolute',
            bottom: 0,
            left: 0,
            width: CORNER_SIZE,
            height: CORNER_SIZE,
            borderBottomWidth: cornerThickness,
            borderLeftWidth: cornerThickness,
            borderColor: accent,
            borderBottomLeftRadius: CORNER_RADIUS,
          }}
        />
        <View
          style={{
            position: 'absolute',
            bottom: 0,
            right: 0,
            width: CORNER_SIZE,
            height: CORNER_SIZE,
            borderBottomWidth: cornerThickness,
            borderRightWidth: cornerThickness,
            borderColor: accent,
            borderBottomRightRadius: CORNER_RADIUS,
          }}
        />

        {/* Floating number pill right above the detected digits */}
        <View
          style={{
            position: 'absolute',
            top: -38,
            alignSelf: 'center',
            paddingHorizontal: 14,
            paddingVertical: 5,
            borderRadius: R.pill,
            backgroundColor: isLocked ? 'rgba(67,211,168,0.92)' : 'rgba(7,18,36,0.82)',
            borderWidth: 1,
            borderColor: accent,
          }}
        >
          <Txt style={{ fontFamily: F.num, fontSize: 16, color: isLocked ? '#041E17' : '#fff' }}>
            {lockedValue ?? liveValue ?? '...'} g
          </Txt>
        </View>
      </Animated.View>

      {/* Top controls */}
      <View
        style={{
          position: 'absolute',
          top: insets.top + 12,
          left: 20,
          right: 20,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <View>
          <Txt v="title" style={{ color: '#fff', fontSize: 18, textShadowColor: 'rgba(0,0,0,0.45)', textShadowRadius: 8, textShadowOffset: { width: 0, height: 1 } }}>
            สแกนตาชั่ง
          </Txt>
          <Txt v="sub" style={{ color: 'rgba(255,255,255,0.82)', fontSize: 12, textShadowColor: 'rgba(0,0,0,0.45)', textShadowRadius: 6, textShadowOffset: { width: 0, height: 1 } }}>
            ส่องให้เห็นตัวเลข · บันทึกอัตโนมัติ
          </Txt>
        </View>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {scannerAvailable && permission === 'granted' && (
            <Jelly
              onPress={() => setTorch((t) => !t)}
              style={{
                width: 44,
                height: 44,
                borderRadius: 22,
                backgroundColor: torch ? C.primary : 'rgba(7,18,36,0.55)',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <IconBolt size={20} color="#fff" filled={torch} />
            </Jelly>
          )}
          <Jelly
            onPress={() => closeToWeigh()}
            style={{
              width: 44,
              height: 44,
              borderRadius: 22,
              backgroundColor: 'rgba(7,18,36,0.55)',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <IconClose color="#fff" />
          </Jelly>
        </View>
      </View>

      {/* Bottom status / zoom / fallback */}
      <View
        style={{
          position: 'absolute',
          bottom: insets.bottom + 28,
          left: 24,
          right: 24,
          alignItems: 'center',
          gap: 10,
        }}
      >
        {!scannerAvailable ? (
          <View style={{ alignItems: 'center', gap: 12, backgroundColor: C.surface, padding: 20, borderRadius: R.lg, width: '100%' }}>
            <Txt style={{ fontFamily: F.semi, fontSize: 16, textAlign: 'center' }}>ยังไม่พร้อมใช้งานสแกนกล้องในเวอร์ชันนี้</Txt>
            <PrimaryButton label="กลับไปกรอกเลข" onPress={() => closeToWeigh()} />
          </View>
        ) : permission === 'denied' ? (
          <View style={{ alignItems: 'center', gap: 12, backgroundColor: C.surface, padding: 20, borderRadius: R.lg, width: '100%' }}>
            <Txt style={{ fontFamily: F.semi, fontSize: 16, textAlign: 'center' }}>ต้องอนุญาตให้ใช้กล้องก่อนสแกน</Txt>
            <PrimaryButton label="อนุญาตใช้กล้อง" onPress={requestPerm} />
            <Jelly onPress={() => closeToWeigh()} style={{ paddingVertical: 8 }}>
              <Txt v="sub" style={{ color: C.primary }}>
                กลับไปกรอกเลขเอง
              </Txt>
            </Jelly>
          </View>
        ) : savedLabel ? (
          <View
            style={{
              paddingHorizontal: 22,
              paddingVertical: 12,
              borderRadius: R.pill,
              backgroundColor: 'rgba(67,211,168,0.92)',
            }}
          >
            <Txt style={{ fontFamily: F.semi, fontSize: 15, color: '#041E17' }}>
              {savedLabel} {crossLocked ? '✓✓' : '✓'}
            </Txt>
          </View>
        ) : (
          <>
            {/* Quick zoom chips */}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View
                style={{
                  flexDirection: 'row',
                  backgroundColor: 'rgba(7,18,36,0.62)',
                  borderRadius: R.pill,
                  padding: 4,
                  gap: 2,
                  borderWidth: 1,
                  borderColor: 'rgba(255,255,255,0.14)',
                }}
              >
                {ZOOM_OPTIONS.map((z) => {
                  const active = zoom === z;
                  return (
                    <Jelly
                      key={z}
                      onPress={() => setZoom(z)}
                      style={{
                        paddingHorizontal: 12,
                        paddingVertical: 5,
                        borderRadius: R.pill,
                        backgroundColor: active ? scanAccent : 'transparent',
                      }}
                    >
                      <Txt style={{ fontFamily: F.num, fontSize: 12, color: active ? '#06201D' : 'rgba(255,255,255,0.88)' }}>
                        {z === 1 ? '1×' : `${z}×`}
                      </Txt>
                    </Jelly>
                  );
                })}
              </View>
              <Jelly
                onPress={() => closeToWeigh()}
                style={{
                  paddingHorizontal: 14,
                  paddingVertical: 8,
                  borderRadius: R.pill,
                  backgroundColor: 'rgba(15,24,22,0.72)',
                  borderWidth: 1,
                  borderColor: 'rgba(255,255,255,0.16)',
                }}
              >
                <Txt style={{ fontFamily: F.semi, fontSize: 12, color: '#fff' }}>กรอกเอง</Txt>
              </Jelly>
            </View>

            {/* Stability dots */}
            <View style={{ flexDirection: 'row', gap: 7, alignItems: 'center' }}>
              {Array.from({ length: REQUIRED_FRAMES }).map((_, i) => (
                <View
                  key={i}
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: 4,
                    backgroundColor: i < progress ? accent : 'rgba(255,255,255,0.32)',
                  }}
                />
              ))}
            </View>

            <Txt style={{ fontFamily: F.semi, fontSize: 12, color: 'rgba(255,255,255,0.82)' }}>
              {liveValue !== null ? `พบ ${liveValue} g · กำลังยืนยันความแม่นยำ` : 'กำลังมองหาหน้าจอตาชั่ง...'}
            </Txt>

            {(engineInfo.seg !== null || engineInfo.ml !== null) && (
              <Txt style={{ fontFamily: F.num, fontSize: 11, color: 'rgba(255,255,255,0.52)' }}>
                7-seg: {engineInfo.seg !== null ? `${engineInfo.seg} (${Math.round(engineInfo.segConf * 100)}%)` : '-'} · OCR:{' '}
                {engineInfo.ml !== null ? engineInfo.ml : '-'}
              </Txt>
            )}
          </>
        )}
      </View>
    </View>
  );
}

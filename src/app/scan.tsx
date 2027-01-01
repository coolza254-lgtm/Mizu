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

const REQUIRED_FRAMES = 3;
const BOX_SPRING = { damping: 18, stiffness: 260, mass: 0.65 };
const CORNER_SIZE = 22;
const CORNER_RADIUS = 10;

export default function ScanScale() {
  const p = useLocalSearchParams<{ mode?: 'weigh' | 'fill'; bottleId?: string; t?: string }>();
  const mode = p.mode ?? 'weigh';
  const insets = useSafeAreaInsets();
  const st = useApp();
  const bottle = st.bottles.find((b) => b.id === Number(p.bottleId)) ?? currentBottle(st);
  const range = useMemo(() => scaleRangeForBottle(bottle), [bottle]);

  const [permission, setPermission] = useState<'checking' | 'granted' | 'denied'>('checking');
  const [torch, setTorch] = useState(false);
  const [viewSize, setViewSize] = useState({ w: 0, h: 0 });
  const [liveValue, setLiveValue] = useState<number | null>(null);
  const [progress, setProgress] = useState(0);
  const [lockedValue, setLockedValue] = useState<number | null>(null);
  const [savedLabel, setSavedLabel] = useState<string | null>(null);

  // Smooth UI-thread corner tracking box (appears ONLY when numbers are detected)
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
      mlRequired: 2,
      windowSize: 6,
      maxGapMs: 850,
      min7SegConfidence: 0.7,
      minSingle7SegConfidence: 0.82,
      minSettleMs: 85,
    })
  );
  const finishedRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Reset scan state cleanly when re-launched via quick shortcut (`mizu://scan?t=...`)
  useEffect(() => {
    if (!p.t) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    finishedRef.current = false;
    hasShownBoxRef.current = false;
    trackerRef.current.reset();
    setLockedValue(null);
    setSavedLabel(null);
    setLiveValue(null);
    setProgress(0);
    boxOpacity.value = 0;
  }, [p.t, boxOpacity]);

  const closeToHome = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/');
    }
  }, []);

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
        boxScale.value = 1.1;
        boxScale.value = withSpring(1, BOX_SPRING);
      } else {
        boxX.value = withSpring(x, BOX_SPRING);
        boxY.value = withSpring(y, BOX_SPRING);
        boxW.value = withSpring(rawW, BOX_SPRING);
        boxH.value = withSpring(rawH, BOX_SPRING);
      }
      boxOpacity.value = withTiming(1, { duration: 100 });

      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      hideTimerRef.current = setTimeout(() => {
        if (!finishedRef.current) {
          boxOpacity.value = withTiming(0, { duration: 220 });
          hasShownBoxRef.current = false;
        }
      }, 600);
    },
    [viewSize, boxX, boxY, boxW, boxH, boxScale, boxOpacity]
  );

  const handleLockAndSave = useCallback(
    (val: number) => {
      finishedRef.current = true;
      setLockedValue(val);
      setProgress(REQUIRED_FRAMES);
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);

      boxScale.value = withSequence(
        withSpring(1.07, { damping: 14, stiffness: 320 }),
        withSpring(1, { damping: 16, stiffness: 260 })
      );
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});

      if (!bottle) {
        timerRef.current = setTimeout(() => closeToWeigh(val), 220);
        return;
      }

      if (mode === 'weigh') {
        const res = evaluateWeighing(bottle, val);
        const isFirst = bottle.current === null && val >= bottle.tare - 10;
        if (isFirst) {
          st.weigh(bottle.id, val);
          setSavedLabel(`เริ่มนับที่ ${Math.max(0, val - bottle.tare)} ml`);
          timerRef.current = setTimeout(() => router.replace('/'), 380);
          return;
        }
        if (res.kind === 'belowTare' || (res.kind === 'drink' && res.big)) {
          timerRef.current = setTimeout(() => closeToWeigh(val), 220);
          return;
        }
        st.weigh(bottle.id, val);
        if (res.kind === 'drink') setSavedLabel(`บันทึกแล้ว · ดื่มไป ${res.ml} ml`);
        else if (res.kind === 'refill') setSavedLabel(`บันทึกแล้ว · เติม +${res.added} ml`);
        else setSavedLabel(`บันทึกแล้ว · ${val} g`);
        timerRef.current = setTimeout(() => router.replace('/'), 380);
        return;
      }

      const fill = evaluateFill(bottle, val);
      if (fill.kind !== 'ok') {
        timerRef.current = setTimeout(() => closeToWeigh(val), 220);
        return;
      }
      st.fill(bottle.id, val);
      setSavedLabel(fill.added === null ? `บันทึกแล้ว · ${fill.total} ml` : `บันทึกแล้ว · เติม +${fill.added} ml`);
      timerRef.current = setTimeout(() => router.replace('/'), 380);
    },
    [bottle, mode, st, closeToWeigh, boxScale]
  );

  const handleScaleText = useCallback(
    (e: ScaleTextEvent) => {
      if (finishedRef.current) return;
      const { text: raw, box } = e.nativeEvent;
      const rawSrc = e.nativeEvent.source;
      const source: ScaleSource =
        rawSrc === '7seg' ? '7seg' : rawSrc === 'mlkit_raw' ? 'mlkit_raw' : 'mlkit';
      const conf = typeof e.nativeEvent.confidence === 'number' ? e.nativeEvent.confidence : 1;
      const parsed = parseScaleReading(raw, range);

      if (parsed !== null && box && (source !== '7seg' || conf >= 0.7)) {
        animateToBox(box);
      }

      const state = trackerRef.current.push(source, parsed, conf);
      setLiveValue(state.candidate);
      setProgress(state.count);

      if (state.stable !== null) {
        handleLockAndSave(state.stable);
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
  const accent = isLocked ? '#34D399' : '#5EEAD4';
  const cornerThickness = isLocked ? 4 : 3;
  const progressPct = Math.min(100, Math.round((progress / REQUIRED_FRAMES) * 100));

  return (
    <View style={{ flex: 1, backgroundColor: '#000' }} onLayout={onLayout}>
      {scannerAvailable && permission === 'granted' && NativeScaleScanner && (
        <NativeScaleScanner
          style={StyleSheet.absoluteFill}
          active={!isLocked}
          torch={torch}
          zoom={1.65}
          roiWidth={1.0}
          roiHeight={0.88}
          roiCenterY={0.5}
          onScaleText={handleScaleText}
        />
      )}

      {/* Dynamic corner brackets (clean viewfinder until digits appear!) */}
      <Animated.View pointerEvents="none" style={trackingStyle}>
        <View
          style={[
            StyleSheet.absoluteFill,
            {
              borderRadius: CORNER_RADIUS,
              backgroundColor: isLocked ? 'rgba(52,211,153,0.22)' : 'rgba(94,234,212,0.12)',
            },
          ]}
        />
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

        {/* Floating gram pill right above detected digits */}
        <View
          style={{
            position: 'absolute',
            top: -38,
            alignSelf: 'center',
            paddingHorizontal: 14,
            paddingVertical: 4,
            borderRadius: R.pill,
            backgroundColor: isLocked ? '#34D399' : 'rgba(12,20,18,0.82)',
            borderWidth: 1,
            borderColor: accent,
          }}
        >
          <Txt style={{ fontFamily: F.num, fontSize: 16, color: isLocked ? '#042017' : '#fff' }}>
            {lockedValue ?? liveValue ?? '...'} g
          </Txt>
        </View>
      </Animated.View>

      {/* Ultra-clean Top Bar: just title, torch, close */}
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
        <Txt
          style={{
            fontFamily: F.title,
            color: '#fff',
            fontSize: 18,
            textShadowColor: 'rgba(0,0,0,0.45)',
            textShadowRadius: 8,
            textShadowOffset: { width: 0, height: 1 },
          }}
        >
          สแกนตาชั่ง
        </Txt>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {scannerAvailable && permission === 'granted' && (
            <Jelly
              onPress={() => setTorch((t) => !t)}
              style={{
                width: 42,
                height: 42,
                borderRadius: 21,
                backgroundColor: torch ? '#5EEAD4' : 'rgba(12,20,18,0.52)',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <IconBolt size={19} color={torch ? '#06201D' : '#fff'} filled={torch} />
            </Jelly>
          )}
          <Jelly
            onPress={closeToHome}
            style={{
              width: 42,
              height: 42,
              borderRadius: 21,
              backgroundColor: 'rgba(12,20,18,0.52)',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <IconClose color="#fff" />
          </Jelly>
        </View>
      </View>

      {/* Ultra-clean Bottom Status (ZERO zoom buttons, ZERO debug clutter!) */}
      <View
        style={{
          position: 'absolute',
          bottom: insets.bottom + 28,
          left: 24,
          right: 24,
          alignItems: 'center',
          gap: 12,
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
              backgroundColor: '#34D399',
            }}
          >
            <Txt style={{ fontFamily: F.title, fontSize: 15, color: '#042017' }}>{savedLabel} ✓</Txt>
          </View>
        ) : (
          <>
            <View
              style={{
                paddingHorizontal: 18,
                paddingVertical: 10,
                borderRadius: R.pill,
                backgroundColor: 'rgba(12,20,18,0.68)',
                borderWidth: 1,
                borderColor: liveValue !== null ? 'rgba(94,234,212,0.55)' : 'rgba(255,255,255,0.14)',
                alignItems: 'center',
                gap: 6,
                minWidth: 210,
              }}
            >
              <Txt style={{ fontFamily: F.semi, fontSize: 13.5, color: '#fff' }}>
                {liveValue !== null ? `พบ ${liveValue} g · กำลังยืนยัน` : 'ส่องไปที่ตัวเลขบนตาชั่ง'}
              </Txt>
              {liveValue !== null && (
                <View style={{ width: 120, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.2)', overflow: 'hidden' }}>
                  <View style={{ width: `${Math.max(18, progressPct)}%`, height: '100%', borderRadius: 2, backgroundColor: accent }} />
                </View>
              )}
            </View>

            <Jelly onPress={() => closeToWeigh()} style={{ paddingHorizontal: 14, paddingVertical: 6 }}>
              <Txt style={{ fontFamily: F.semi, fontSize: 12.5, color: 'rgba(255,255,255,0.68)' }}>กรอกเลขเอง</Txt>
            </Jelly>
          </>
        )}
      </View>
    </View>
  );
}

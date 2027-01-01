import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';
import { Bottle3D } from '../../bottle3d/Bottle3D';
import { SPEC } from '../../bottle3d/profile';
import { capacityMl, fillFraction, remainingMl, targetWeightAfter } from '../../domain/intake';
import { adviceNow, currentBottle, todayPlan, useApp } from '../../store/useApp';
import { useUpdateStore } from '../../services/updateStore';
import { UndoBar } from '../../ui/components/Bits';
import { CountText } from '../../ui/components/CountText';
import { IconCamera, IconClose, IconFill, IconScale } from '../../ui/components/Icons';
import { Jelly } from '../../ui/components/Jelly';
import { LevelMarker } from '../../ui/components/LevelMarker';
import { isNativeScaleScannerAvailable } from '../../ui/components/NativeScaleScanner';
import { Screen } from '../../ui/components/Screen';
import { Txt } from '../../ui/components/Txt';
import { C, card, F, R } from '../../ui/theme';
import { useScrolling } from '../../ui/useScrolling';

const TH_DAYS = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const fmt = (n: number) => Math.round(n).toLocaleString('en-US');

export default function Home() {
  const st = useApp();
  const scroll = useScrolling();
  const { width, height: winH } = useWindowDimensions();
  const [now, setNow] = useState(Date.now());
  const updateAvailable = useUpdateStore((u) => u.available);
  const updateDismissed = useUpdateStore((u) => u.dismissed);
  const openUpdateModal = useUpdateStore((u) => u.openModal);
  const dismissUpdateBanner = useUpdateStore((u) => u.dismissBanner);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => setNow(Date.now()), [st.dataVersion]);

  const plan = useMemo(() => todayPlan(st, now), [st.dataVersion, now, st.goal]);
  const bottle = currentBottle(st);
  const d = new Date(now);
  const boostOn = st.extraToday > 0;
  const canScan = isNativeScaleScannerAvailable();

  const status = (() => {
    switch (plan.status) {
      case 'done':
        return { label: 'ครบเป้า', color: C.mint, bg: C.mintSoft };
      case 'behind':
        return { label: `ขาด ${Math.round(-plan.diff / 10) * 10} ml`, color: C.sun, bg: C.sunSoft };
      case 'ahead':
        return { label: 'นำแผน', color: C.mint, bg: C.mintSoft };
      case 'before':
      case 'night':
      case 'late':
        return { label: 'พักผ่อน', color: C.sub, bg: C.soft };
      default:
        return { label: 'ตามแผน', color: C.primary, bg: C.primarySoft };
    }
  })();

  const cap = bottle ? capacityMl(bottle) : SPEC.capacityMl;
  const water = bottle && bottle.current !== null ? remainingMl(bottle, bottle.current) : 0;
  const level = bottle ? fillFraction(bottle, bottle.current) : 0.6;
  const advice = useMemo(() => adviceNow(st, plan, now), [plan, now]);
  const targetW = bottle && bottle.current !== null && advice.ml > 0 ? targetWeightAfter(bottle, advice.ml) : null;
  const low = !!bottle && bottle.current !== null && level < 0.15;

  const dayPct = Math.min(1, Math.max(0, plan.pct));
  const pacePct = plan.goal > 0 ? Math.min(1, Math.max(0, plan.expectedNow / plan.goal)) : 0;
  const heroH = Math.max(270, Math.min(370, winH * 0.39));

  const focalPill = (() => {
    if (!bottle || bottle.current === null) return null;
    if (low) return { text: 'ใกล้หมด · เติมน้ำ', tone: 'warn' as const };
    if (plan.status === 'done') return { text: 'ครบเป้าวันนี้แล้ว', tone: 'done' as const };
    if (advice.ml > 0) {
      return {
        text: targetW !== null ? `ควรดื่ม ~${advice.ml} ml · เหลือ ~${targetW} g` : `ควรดื่ม ~${advice.ml} ml`,
        tone: 'default' as const,
      };
    }
    return null;
  })();

  return (
    <Screen>
      <ScrollView {...scroll.handlers} contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {/* ---------- Optional Quiet In-App Update Strip ---------- */}
        {updateAvailable && !updateDismissed && (
          <View style={styles.updateWrap}>
            <Jelly onPress={openUpdateModal} style={styles.updatePill} haptic="light">
              <View style={styles.updateDot} />
              <Txt style={styles.updateText}>อัปเดต v{updateAvailable.latest} พร้อมติดตั้ง</Txt>
            </Jelly>
            <Jelly onPress={dismissUpdateBanner} style={styles.updateClose} haptic="light">
              <IconClose size={14} color={C.sub} />
            </Jelly>
          </View>
        )}

        {/* ---------- 1. Quiet Editorial Date & Status ---------- */}
        <View style={styles.topRow}>
          <Txt style={styles.dateText}>
            {TH_DAYS[d.getDay()]} {d.getDate()} {TH_MONTHS[d.getMonth()]}
          </Txt>
          <View style={[styles.statusPill, { backgroundColor: status.bg }]}>
            <View style={[styles.statusDot, { backgroundColor: status.color }]} />
            <Txt style={[styles.statusLabel, { color: status.color }]}>{status.label}</Txt>
          </View>
        </View>

        {/* ---------- 2. Hero Daily Progress Card ---------- */}
        <View style={styles.progressCard}>
          <View style={styles.progressHead}>
            <View style={styles.progressNumRow}>
              <CountText value={Math.round(plan.drunk)} style={styles.heroNum} />
              <Txt style={styles.heroGoal}> / {fmt(plan.goal)} ml</Txt>
            </View>
            <Txt style={[styles.heroPct, { color: plan.status === 'done' ? C.mint : C.primary }]}>
              {Math.round(plan.pct * 100)}%
            </Txt>
          </View>

          <View style={styles.paceTrack}>
            <View
              style={[
                styles.paceFill,
                {
                  width: `${Math.round(dayPct * 100)}%`,
                  backgroundColor: plan.status === 'done' ? C.mint : C.primary,
                },
              ]}
            />
            {pacePct > 0.03 && pacePct < 0.97 && (
              <View style={[styles.paceMarker, { left: `${Math.round(pacePct * 100)}%` }]} />
            )}
          </View>

          {boostOn && <Txt style={styles.boostTag}>+{st.extraToday} ml เป้าพิเศษวันนี้</Txt>}
        </View>

        {/* ---------- 3. Centered 3D Bottle Sanctuary ---------- */}
        <View style={[styles.bottleStage, { height: heroH }]}>
          <Svg width={width} height={heroH} style={StyleSheet.absoluteFill}>
            <Defs>
              <RadialGradient id="warmHalo" cx={width / 2} cy={heroH * 0.54} r={heroH * 0.46} gradientUnits="userSpaceOnUse">
                <Stop offset="0" stopColor="#2E8B84" stopOpacity={0.12} />
                <Stop offset="1" stopColor="#2E8B84" stopOpacity={0} />
              </RadialGradient>
            </Defs>
            <Rect x={0} y={0} width={width} height={heroH} fill="url(#warmHalo)" />
          </Svg>
          <Bottle3D
            scrolling={scroll.scrolling}
            level={level}
            width={width}
            height={heroH}
            xray={st.settings.xray}
            reduceMotion={st.settings.reduceMotion}
            onTap={() => st.setSettings({ xray: !st.settings.xray })}
          />
          <LevelMarker
            level={level}
            capacity={cap}
            centerX={width / 2}
            height={heroH}
            visible={!!bottle && st.settings.xray}
            target={bottle && targetW !== null ? fillFraction(bottle, targetW) : null}
          />
        </View>

        {/* Minimal Bottle Telemetry (Zero Clutter) */}
        <View style={styles.bottleCaption}>
          {bottle && bottle.current !== null ? (
            <View style={styles.bottleStatLine}>
              <Txt style={[styles.bottleAmount, { color: low ? C.sun : C.text }]}>{fmt(water)} ml</Txt>
              <Txt style={styles.bottleLabel}>ในกระบอก</Txt>
            </View>
          ) : (
            <Txt style={styles.bottleLabel}>ชั่งครั้งแรกเพื่อเริ่มนับ</Txt>
          )}

          {focalPill && (
            <View
              style={[
                styles.adviceChip,
                focalPill.tone === 'warn' && { backgroundColor: C.sunSoft },
                focalPill.tone === 'done' && { backgroundColor: C.mintSoft },
              ]}
            >
              <Txt
                style={[
                  styles.adviceText,
                  focalPill.tone === 'warn' && { color: C.sun },
                  focalPill.tone === 'done' && { color: C.mint },
                ]}
              >
                {focalPill.text}
              </Txt>
            </View>
          )}
        </View>

        {/* ---------- 4. Clean 4-Action Thumb Dock ---------- */}
        <View style={styles.dock}>
          {bottle && (
            <Jelly
              haptic="medium"
              depth={0.96}
              onPress={() =>
                router.push({
                  pathname: canScan ? '/scan' : '/weigh',
                  params: { mode: 'weigh', bottleId: String(bottle.id) },
                })
              }
              style={styles.primaryBtn}
            >
              {canScan ? <IconCamera size={20} color={C.white} /> : <IconScale size={20} color={C.white} />}
              <Txt style={styles.primaryBtnText}>{canScan ? 'สแกนตาชั่ง' : 'ชั่งกระบอก'}</Txt>
            </Jelly>
          )}

          <View style={styles.secondaryBar}>
            {bottle && (
              <>
                <View style={{ flex: 1 }}>
                  <Jelly
                    haptic="light"
                    depth={0.95}
                    onPress={() => router.push({ pathname: '/weigh', params: { mode: 'weigh', bottleId: String(bottle.id) } })}
                    style={styles.secondaryBtn}
                  >
                    <IconScale size={15} color={C.sub} />
                    <Txt style={styles.secondaryText}>กรอกเลข</Txt>
                  </Jelly>
                </View>
                <View style={styles.secondarySep} />
                <View style={{ flex: 1 }}>
                  <Jelly haptic="medium" depth={0.95} onPress={() => st.fill(bottle.id)} style={styles.secondaryBtn}>
                    <IconFill size={15} color={C.mint} />
                    <Txt style={[styles.secondaryText, { color: C.mint }]}>เติมเต็ม</Txt>
                  </Jelly>
                </View>
                <View style={styles.secondarySep} />
              </>
            )}
            <View style={{ flex: 1 }}>
              <Jelly haptic="light" depth={0.95} onPress={() => st.quick(250)} style={styles.secondaryBtn}>
                <Txt style={styles.secondaryText}>+250 ml</Txt>
              </Jelly>
            </View>
          </View>
        </View>
      </ScrollView>

      <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
        {st.lastAction && <UndoBar label={st.lastAction.label} onUndo={st.undoLast} onHide={st.clearLastAction} />}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  scroll: {
    paddingBottom: 26,
  },
  updateWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 22,
    paddingTop: 10,
    gap: 8,
  },
  updatePill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 13,
    height: 36,
    borderRadius: R.pill,
    backgroundColor: C.primarySoft,
  },
  updateDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: C.primary,
  },
  updateText: {
    fontFamily: F.semi,
    fontSize: 12.5,
    color: C.primary,
  },
  updateClose: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: C.soft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 22,
    paddingTop: 12,
  },
  dateText: {
    fontFamily: F.semi,
    fontSize: 14,
    color: C.sub,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 4,
    borderRadius: R.pill,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusLabel: {
    fontFamily: F.semi,
    fontSize: 12,
  },
  progressCard: {
    ...card,
    marginHorizontal: 22,
    marginTop: 12,
    paddingHorizontal: 18,
    paddingVertical: 15,
    borderRadius: R.lg,
    gap: 10,
  },
  progressHead: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
  },
  progressNumRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  heroNum: {
    fontSize: 38,
    lineHeight: 44,
    color: C.text,
    letterSpacing: -0.6,
  },
  heroGoal: {
    fontFamily: F.body,
    fontSize: 14.5,
    color: C.sub,
  },
  heroPct: {
    fontFamily: F.num,
    fontSize: 17,
  },
  paceTrack: {
    height: 7,
    borderRadius: R.pill,
    backgroundColor: C.soft,
    overflow: 'hidden',
    position: 'relative',
  },
  paceFill: {
    height: '100%',
    borderRadius: R.pill,
  },
  paceMarker: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 2,
    backgroundColor: C.text,
    opacity: 0.4,
  },
  boostTag: {
    fontFamily: F.semi,
    fontSize: 11.5,
    color: C.sun,
  },
  bottleStage: {
    marginTop: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottleCaption: {
    alignItems: 'center',
    paddingHorizontal: 22,
    gap: 8,
    marginTop: -2,
  },
  bottleStatLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
  },
  bottleAmount: {
    fontFamily: F.num,
    fontSize: 20,
  },
  bottleLabel: {
    fontFamily: F.body,
    fontSize: 13.5,
    color: C.sub,
  },
  adviceChip: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: R.pill,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.line,
  },
  adviceText: {
    fontFamily: F.semi,
    fontSize: 12.5,
    color: C.text,
  },
  dock: {
    paddingHorizontal: 22,
    marginTop: 20,
    gap: 10,
  },
  primaryBtn: {
    height: 54,
    borderRadius: R.md,
    backgroundColor: C.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
    shadowColor: '#196A62',
    shadowOpacity: 0.2,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 4,
  },
  primaryBtnText: {
    color: C.white,
    fontFamily: F.title,
    fontSize: 16.5,
  },
  secondaryBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.surface,
    borderRadius: R.md,
    borderWidth: 1,
    borderColor: C.line,
    height: 46,
  },
  secondaryBtn: {
    height: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  secondarySep: {
    width: StyleSheet.hairlineWidth,
    height: 20,
    backgroundColor: C.line,
  },
  secondaryText: {
    fontFamily: F.semi,
    fontSize: 13.5,
    color: C.text,
  },
});

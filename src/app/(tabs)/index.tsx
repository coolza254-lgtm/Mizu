import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';
import { Bottle3D } from '../../bottle3d/Bottle3D';
import { SPEC } from '../../bottle3d/profile';
import { capacityMl, fillFraction, lastsUntil, refillsNeeded, remainingMl, targetWeightAfter } from '../../domain/intake';
import { fmtClock, fmtTime } from '../../domain/time';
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
import { C, F, R } from '../../ui/theme';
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
        return { label: 'ถึงเป้าแล้ว', color: C.mint, bg: C.mintSoft };
      case 'behind':
        return { label: `ช้ากว่าแผน ${Math.round(-plan.diff / 10) * 10} ml`, color: C.sun, bg: C.sunSoft };
      case 'ahead':
        return { label: 'นำหน้าแผน', color: C.mint, bg: C.mintSoft };
      case 'before':
        return { label: 'ยังไม่ถึงเวลาตื่น', color: C.sub, bg: C.soft };
      case 'night':
        return { label: 'ได้เวลานอนแล้ว', color: C.sub, bg: C.soft };
      case 'late':
        return { label: 'ใกล้เวลานอน', color: C.sub, bg: C.soft };
      default:
        return { label: 'ตามแผน', color: C.primary, bg: C.primarySoft };
    }
  })();

  const cap = bottle ? capacityMl(bottle) : SPEC.capacityMl;
  const water = bottle && bottle.current !== null ? remainingMl(bottle, bottle.current) : 0;
  const level = bottle ? fillFraction(bottle, bottle.current) : 0.6;
  const advice = useMemo(() => adviceNow(st, plan, now), [plan, now]);
  const targetW = bottle && bottle.current !== null && advice.ml > 0 ? targetWeightAfter(bottle, advice.ml) : null;
  const runsOut = bottle ? lastsUntil(plan.slots, water, now) : null;
  const planning = plan.status !== 'night' && plan.status !== 'done';
  const refills = bottle && planning ? refillsNeeded(plan.remaining, water, cap) : 0;
  const low = !!bottle && bottle.current !== null && level < 0.15;

  const dayPct = Math.min(1, Math.max(0, plan.pct));
  const pacePct = plan.goal > 0 ? Math.min(1, Math.max(0, plan.expectedNow / plan.goal)) : 0;
  const heroH = Math.max(250, Math.min(340, winH * 0.35));

  const bottleWhisper = (() => {
    if (!bottle || bottle.current === null) return 'ชั่งครั้งแรกเพื่อเริ่มนับ';
    if (low) return 'ใกล้หมดแล้ว · เตรียมเติมน้ำ';
    if (plan.status === 'night') return 'พร้อมสำหรับพรุ่งนี้';
    if (plan.status === 'done' || plan.slots.length === 0) return 'พอสำหรับวันนี้แล้ว';
    if (runsOut) return `พอถึง ~${fmtTime(runsOut)}${refills > 0 ? ` · เติมอีก ${refills} ครั้ง` : ''}`;
    return 'พอถึงเข้านอน';
  })();

  const adviceSummary = (() => {
    if (!bottle || bottle.current === null) return null;
    if (advice.ml <= 0) return advice.title;
    return targetW !== null ? `ควรดื่ม ~${advice.ml} ml · ชั่งให้เหลือ ${targetW} g` : `ควรดื่ม ~${advice.ml} ml`;
  })();

  return (
    <Screen>
      <ScrollView {...scroll.handlers} contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {/* ---------- Optional Quiet In-App Update Strip ---------- */}
        {updateAvailable && !updateDismissed && (
          <View style={styles.updateWrap}>
            <Jelly onPress={openUpdateModal} style={styles.updatePill} haptic="light">
              <View style={styles.updateDot} />
              <Txt style={styles.updateText}>มีอัปเดต v{updateAvailable.latest} · แตะเพื่ออัปเดตในแอป</Txt>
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

        {/* ---------- 2. Hero Daily Progress + Horizon Pace Bar ---------- */}
        <View style={styles.progressSection}>
          <View style={styles.progressHead}>
            <View style={styles.progressNumRow}>
              <CountText value={Math.round(plan.drunk)} style={styles.heroNum} />
              <Txt style={styles.heroGoal}> / {fmt(plan.goal)} ml</Txt>
            </View>
            <Txt style={[styles.heroPct, { color: plan.status === 'done' ? C.mint : C.primary }]}>
              {Math.round(plan.pct * 100)}%
            </Txt>
          </View>

          {/* Sleek full-width horizon bar with live schedule pace tick */}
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

          <View style={styles.progressMetaRow}>
            <Txt style={styles.progressMeta}>
              {plan.status === 'night' || plan.status === 'before'
                ? `เริ่มวันใหม่ ${fmtClock(st.settings.wakeMin)}`
                : plan.remaining > 0
                  ? `เหลืออีก ${fmt(plan.remaining)} ml`
                  : 'ครบเป้าวันนี้แล้ว'}
            </Txt>
            {boostOn && <Txt style={[styles.progressMeta, { color: C.sun }]}>+{st.extraToday} ml เพิ่มพิเศษ</Txt>}
          </View>
        </View>

        {/* ---------- 3. Centered 3D Bottle Sanctuary ---------- */}
        <View style={[styles.bottleStage, { height: heroH }]}>
          <Svg width={width} height={heroH} style={StyleSheet.absoluteFill}>
            <Defs>
              <RadialGradient id="warmHalo" cx={width / 2} cy={heroH * 0.54} r={heroH * 0.48} gradientUnits="userSpaceOnUse">
                <Stop offset="0" stopColor="#3A9BA5" stopOpacity={0.13} />
                <Stop offset="1" stopColor="#3A9BA5" stopOpacity={0} />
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

        {/* Centered Bottle Telemetry + Next-Sip Whisper */}
        <View style={styles.bottleCaption}>
          {bottle && (
            <View style={styles.bottleStatLine}>
              <Txt style={styles.bottleLabel}>เหลือในกระบอก</Txt>
              <Txt style={[styles.bottleAmount, { color: low ? C.sun : C.text }]}>{fmt(water)} ml</Txt>
              <Txt style={styles.bottlePct}>({Math.round(level * 100)}%)</Txt>
            </View>
          )}
          <Txt style={styles.bottleWhisper}>{bottleWhisper}</Txt>
          {adviceSummary && (
            <View style={styles.adviceChip}>
              <Txt style={styles.adviceText}>{adviceSummary}</Txt>
            </View>
          )}
        </View>

        {/* ---------- 4. Single Unmistakable Thumb Action Dock ---------- */}
        <View style={styles.dock}>
          {bottle && (
            <>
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

              {/* Quiet inline text-icon row (zero heavy button clutter) */}
              <View style={styles.inlineRow}>
                <View style={{ flex: 1 }}>
                  <Jelly
                    haptic="light"
                    depth={0.95}
                    onPress={() => router.push({ pathname: '/weigh', params: { mode: 'weigh', bottleId: String(bottle.id) } })}
                    style={styles.inlineBtn}
                  >
                    <IconScale size={15} color={C.sub} />
                    <Txt style={styles.inlineText}>กรอกเลข</Txt>
                  </Jelly>
                </View>
                <View style={styles.inlineSep} />
                <View style={{ flex: 1 }}>
                  <Jelly
                    haptic="medium"
                    depth={0.95}
                    onPress={() => st.fill(bottle.id)}
                    style={styles.inlineBtn}
                  >
                    <IconFill size={15} color={C.mint} />
                    <Txt style={[styles.inlineText, { color: C.mint }]}>เติมเต็ม</Txt>
                  </Jelly>
                </View>
                <View style={styles.inlineSep} />
                <View style={{ flex: 1 }}>
                  <Jelly
                    haptic="light"
                    depth={0.95}
                    onPress={() =>
                      router.push({
                        pathname: canScan ? '/scan' : '/weigh',
                        params: { mode: 'fill', bottleId: String(bottle.id) },
                      })
                    }
                    style={styles.inlineBtn}
                  >
                    {canScan ? <IconCamera size={15} color={C.sub} /> : <IconFill size={15} color={C.sub} />}
                    <Txt style={styles.inlineText}>{canScan ? 'สแกนเติม' : 'เติมน้ำ'}</Txt>
                  </Jelly>
                </View>
              </View>
            </>
          )}

          {/* Hairline + Quiet Quick-Log Strip */}
          <View style={styles.hairline} />
          <View style={styles.quickRow}>
            <Jelly haptic="light" depth={0.94} onPress={() => st.quick(150)} style={styles.quickPill}>
              <Txt style={styles.quickText}>+150</Txt>
            </Jelly>
            <Jelly haptic="light" depth={0.94} onPress={() => st.quick(250)} style={styles.quickPill}>
              <Txt style={styles.quickText}>+250</Txt>
            </Jelly>
            <Jelly
              haptic="light"
              depth={0.94}
              onPress={() => router.push({ pathname: '/weigh', params: { mode: 'quick' } })}
              style={styles.quickPill}
            >
              <Txt style={styles.quickText}>ดื่มที่อื่น</Txt>
            </Jelly>
            <Jelly
              haptic="light"
              depth={0.94}
              onPress={() => st.setBoost(boostOn ? 0 : 500)}
              style={[styles.quickPill, boostOn && styles.quickPillActive]}
            >
              <Txt style={[styles.quickText, boostOn && { color: C.sun }]}>
                {boostOn ? `+${st.extraToday}` : 'ร้อน/ออกกำลัง'}
              </Txt>
            </Jelly>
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
    paddingBottom: 24,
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
    paddingTop: 10,
  },
  dateText: {
    fontFamily: F.semi,
    fontSize: 13.5,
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
  progressSection: {
    paddingHorizontal: 22,
    paddingTop: 14,
    gap: 8,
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
    fontSize: 40,
    lineHeight: 46,
    color: C.text,
    letterSpacing: -0.6,
  },
  heroGoal: {
    fontFamily: F.body,
    fontSize: 15,
    color: C.sub,
  },
  heroPct: {
    fontFamily: F.num,
    fontSize: 18,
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
    opacity: 0.45,
  },
  progressMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  progressMeta: {
    fontFamily: F.body,
    fontSize: 12.5,
    color: C.sub,
  },
  bottleStage: {
    marginTop: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottleCaption: {
    alignItems: 'center',
    paddingHorizontal: 22,
    gap: 4,
    marginTop: -4,
  },
  bottleStatLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
  },
  bottleLabel: {
    fontFamily: F.body,
    fontSize: 13.5,
    color: C.sub,
  },
  bottleAmount: {
    fontFamily: F.num,
    fontSize: 17,
  },
  bottlePct: {
    fontFamily: F.numMed,
    fontSize: 13,
    color: C.sub,
  },
  bottleWhisper: {
    fontFamily: F.body,
    fontSize: 12.5,
    color: C.sub,
  },
  adviceChip: {
    marginTop: 6,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: R.pill,
    backgroundColor: C.soft,
  },
  adviceText: {
    fontFamily: F.semi,
    fontSize: 12.5,
    color: C.text,
  },
  dock: {
    paddingHorizontal: 22,
    marginTop: 16,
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
  },
  primaryBtnText: {
    color: C.white,
    fontFamily: F.title,
    fontSize: 16.5,
  },
  inlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.surface,
    borderRadius: R.md,
    borderWidth: 1,
    borderColor: C.line,
    height: 44,
  },
  inlineBtn: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  inlineSep: {
    width: StyleSheet.hairlineWidth,
    height: 20,
    backgroundColor: C.line,
  },
  inlineText: {
    fontFamily: F.semi,
    fontSize: 13,
    color: C.text,
  },
  hairline: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: C.line,
    marginTop: 4,
  },
  quickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  quickPill: {
    flex: 1,
    height: 34,
    borderRadius: R.pill,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.surface,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  quickPillActive: {
    borderColor: 'rgba(198,122,40,0.45)',
    backgroundColor: C.sunSoft,
  },
  quickText: {
    fontFamily: F.semi,
    fontSize: 12,
    color: C.sub,
  },
});

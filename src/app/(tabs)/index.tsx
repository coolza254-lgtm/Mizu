import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';
import { Bottle3D } from '../../bottle3d/Bottle3D';
import { SPEC } from '../../bottle3d/profile';
import { capacityMl, fillFraction, lastsUntil, refillsNeeded, remainingMl, targetWeightAfter } from '../../domain/intake';
import { fmtClock, fmtTime } from '../../domain/time';
import { adviceNow, currentBottle, todayPlan, useApp } from '../../store/useApp';
import { UndoBar } from '../../ui/components/Bits';
import { CountText } from '../../ui/components/CountText';
import { IconCamera, IconFill, IconScale } from '../../ui/components/Icons';
import { Jelly } from '../../ui/components/Jelly';
import { LevelMarker } from '../../ui/components/LevelMarker';
import { isNativeScaleScannerAvailable } from '../../ui/components/NativeScaleScanner';
import { ProgressRing } from '../../ui/components/ProgressRing';
import { Screen } from '../../ui/components/Screen';
import { Txt } from '../../ui/components/Txt';
import { C, F, R } from '../../ui/theme';
import { useScrolling } from '../../ui/useScrolling';

const TH_DAYS = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const fmt = (n: number) => Math.round(n).toLocaleString('en-US');

export default function Home() {
  const st = useApp();
  const scroll = useScrolling();
  const { width, height: winH } = useWindowDimensions();
  const [now, setNow] = useState(Date.now());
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
        return { label: 'ถึงเป้าแล้ว', color: C.mint };
      case 'behind':
        return { label: `ช้ากว่าแผน ${Math.round(-plan.diff / 10) * 10} ml`, color: C.sun };
      case 'ahead':
        return { label: 'นำหน้าแผน', color: C.mint };
      case 'before':
        return { label: 'ยังไม่ถึงเวลาตื่น', color: C.sub };
      case 'night':
        return { label: 'ได้เวลานอนแล้ว', color: C.sub };
      case 'late':
        return { label: 'ใกล้เวลานอน', color: C.sub };
      default:
        return { label: 'ตามแผน', color: C.primaryDark };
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

  const heroH = Math.max(300, Math.min(410, winH * 0.42));
  const bottleX = width * 0.35;

  const hint = (() => {
    if (bottle?.current === null) return 'ชั่งครั้งแรกเพื่อเริ่มนับ';
    if (low) return 'ใกล้หมดแล้ว';
    if (plan.status === 'night') return 'พร้อมสำหรับพรุ่งนี้';
    if (plan.status === 'done' || plan.slots.length === 0) return 'พอสำหรับวันนี้';
    if (runsOut) return `พอถึง ~${fmtTime(runsOut)}`;
    return 'พอถึงเข้านอน';
  })();

  const adviceSummary = (() => {
    if (!bottle || bottle.current === null) return null;
    if (advice.ml <= 0) return advice.title;
    return targetW !== null ? `ควรดื่ม ~${advice.ml} ml · ชั่งให้เหลือ ${targetW} g` : `ควรดื่ม ~${advice.ml} ml`;
  })();

  return (
    <Screen>
      <ScrollView {...scroll.handlers} contentContainerStyle={{ paddingBottom: 32 }} showsVerticalScrollIndicator={false}>
        {/* ---------- Minimal Header ---------- */}
        <View style={styles.header}>
          <View>
            <Txt style={styles.dateTitle}>วันนี้</Txt>
            <Txt style={styles.dateSub}>
              {TH_DAYS[d.getDay()]} {d.getDate()} {TH_MONTHS[d.getMonth()]}
            </Txt>
          </View>
          <View style={styles.statusRow}>
            <View style={[styles.statusDot, { backgroundColor: status.color }]} />
            <Txt style={[styles.statusText, { color: status.color }]}>{status.label}</Txt>
          </View>
        </View>

        {/* ---------- 3D Bottle Hero ---------- */}
        <View style={{ height: heroH }}>
          <Svg width={width} height={heroH + 40} style={{ position: 'absolute', top: -20 }}>
            <Defs>
              <RadialGradient id="halo" cx={bottleX} cy={heroH * 0.52} r={heroH * 0.46} gradientUnits="userSpaceOnUse">
                <Stop offset="0" stopColor="#6BB6FF" stopOpacity={0.14} />
                <Stop offset="1" stopColor="#6BB6FF" stopOpacity={0} />
              </RadialGradient>
            </Defs>
            <Rect x={0} y={0} width={width} height={heroH + 40} fill="url(#halo)" />
          </Svg>
          <Bottle3D
            scrolling={scroll.scrolling}
            level={level}
            width={width}
            height={heroH}
            shiftX={bottleX - width / 2}
            xray={st.settings.xray}
            reduceMotion={st.settings.reduceMotion}
            onTap={() => st.setSettings({ xray: !st.settings.xray })}
          />
          <LevelMarker
            level={level}
            capacity={cap}
            centerX={bottleX}
            height={heroH}
            visible={!!bottle && st.settings.xray}
            target={bottle && targetW !== null ? fillFraction(bottle, targetW) : null}
          />

          <View pointerEvents="none" style={{ position: 'absolute', right: 24, top: heroH * 0.24, width: width * 0.36, alignItems: 'flex-end' }}>
            <Txt style={styles.heroEyebrow}>เหลือในกระบอก</Txt>
            <View style={{ flexDirection: 'row', alignItems: 'baseline', marginTop: 2 }}>
              {bottle ? (
                <CountText value={water} style={{ fontSize: 52, lineHeight: 60, color: low ? C.sun : C.text }} />
              ) : (
                <Txt style={{ fontFamily: F.num, fontSize: 52, lineHeight: 60, color: C.text }}>–</Txt>
              )}
              <Txt style={styles.heroUnit}>ml</Txt>
            </View>
            {bottle && (
              <>
                <Txt style={[styles.heroPct, { color: low ? C.sun : C.sub }]}>{Math.round(level * 100)}%</Txt>
                <Txt style={styles.heroHint}>{hint}</Txt>
                {refills > 0 && <Txt style={styles.heroHintSub}>เติมอีก {refills} ครั้ง</Txt>}
              </>
            )}
          </View>
        </View>

        {/* ---------- Content Stack ---------- */}
        <View style={{ paddingHorizontal: 22, gap: 18 }}>
          {/* Quiet 1-line advice */}
          {adviceSummary && (
            <View style={styles.adviceLine}>
              <Txt style={styles.adviceText}>{adviceSummary}</Txt>
            </View>
          )}

          {/* Primary + Quiet Secondary Actions */}
          {bottle && (
            <View style={{ gap: 10 }}>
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
                {canScan ? <IconCamera size={20} color="#061220" /> : <IconScale size={20} color="#061220" />}
                <Txt style={styles.primaryBtnText}>{canScan ? 'สแกนตาชั่ง' : 'ชั่งกระบอก'}</Txt>
              </Jelly>

              <View style={styles.secondaryRow}>
                <View style={{ flex: 1 }}>
                  <Jelly
                    haptic="light"
                    depth={0.95}
                    onPress={() => router.push({ pathname: '/weigh', params: { mode: 'weigh', bottleId: String(bottle.id) } })}
                    style={styles.secondaryBtn}
                  >
                    <IconScale size={16} color={C.sub} />
                    <Txt style={styles.secondaryText}>กรอกเลข</Txt>
                  </Jelly>
                </View>
                <View style={{ flex: 1 }}>
                  <Jelly
                    haptic="medium"
                    depth={0.95}
                    onPress={() => st.fill(bottle.id)}
                    style={styles.secondaryBtn}
                  >
                    <IconFill size={16} color={C.mint} />
                    <Txt style={styles.secondaryText}>เติมเต็ม</Txt>
                  </Jelly>
                </View>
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
                    style={styles.secondaryBtn}
                  >
                    {canScan ? <IconCamera size={16} color={C.sub} /> : <IconFill size={16} color={C.sub} />}
                    <Txt style={styles.secondaryText}>{canScan ? 'สแกนเติม' : 'เติมน้ำ'}</Txt>
                  </Jelly>
                </View>
              </View>
            </View>
          )}

          {/* Hairline-separated Today Summary (no bulky card!) */}
          <View style={styles.divider} />
          <View style={styles.todayRow}>
            <ProgressRing size={56} stroke={5.5} pct={plan.pct} planPct={plan.goal ? plan.expectedNow / plan.goal : 0}>
              <Txt style={{ fontFamily: F.num, fontSize: 13, color: C.text }}>
                {Math.round(plan.pct * 100)}
                <Txt style={{ fontFamily: F.body, fontSize: 9, color: C.sub }}>%</Txt>
              </Txt>
            </ProgressRing>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
                <CountText value={Math.round(plan.drunk)} style={{ fontSize: 22, lineHeight: 28, color: C.text }} />
                <Txt style={styles.goalSub}> / {fmt(plan.goal)} ml</Txt>
              </View>
              <Txt style={styles.goalHint}>
                {plan.status === 'night' || plan.status === 'before'
                  ? `เริ่มวันใหม่ ${fmtClock(st.settings.wakeMin)}`
                  : plan.remaining > 0
                    ? `เหลืออีก ${fmt(plan.remaining)} ml`
                    : 'ครบเป้าวันนี้แล้ว'}
              </Txt>
            </View>
          </View>

          {/* Quiet monochrome quick-log links */}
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
                {boostOn ? `+${st.extraToday} ml` : 'ร้อน/ออกกำลัง'}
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
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 22,
    paddingTop: 12,
  },
  dateTitle: {
    fontFamily: F.title,
    fontSize: 22,
    color: C.text,
    lineHeight: 28,
  },
  dateSub: {
    fontFamily: F.body,
    fontSize: 12.5,
    color: C.sub,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusText: {
    fontFamily: F.semi,
    fontSize: 12.5,
  },
  heroEyebrow: {
    fontFamily: F.body,
    fontSize: 12,
    color: C.sub,
  },
  heroUnit: {
    fontFamily: F.body,
    fontSize: 14,
    color: C.sub,
    marginLeft: 5,
  },
  heroPct: {
    fontFamily: F.num,
    fontSize: 15,
    marginTop: 2,
  },
  heroHint: {
    fontFamily: F.body,
    fontSize: 12,
    color: C.sub,
    textAlign: 'right',
    marginTop: 10,
  },
  heroHintSub: {
    fontFamily: F.body,
    fontSize: 11.5,
    color: C.faint,
    textAlign: 'right',
    marginTop: 2,
  },
  adviceLine: {
    alignItems: 'center',
  },
  adviceText: {
    fontFamily: F.semi,
    fontSize: 13.5,
    color: C.sub,
    textAlign: 'center',
  },
  primaryBtn: {
    height: 54,
    borderRadius: R.md,
    backgroundColor: C.text,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryBtnText: {
    color: '#061220',
    fontFamily: F.title,
    fontSize: 16,
  },
  secondaryRow: {
    flexDirection: 'row',
    gap: 8,
  },
  secondaryBtn: {
    height: 44,
    borderRadius: R.sm,
    backgroundColor: '#111C2B',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.09)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  secondaryText: {
    fontFamily: F.semi,
    fontSize: 13,
    color: C.text,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  todayRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  goalSub: {
    fontFamily: F.body,
    fontSize: 14,
    color: C.sub,
  },
  goalHint: {
    fontFamily: F.body,
    fontSize: 12.5,
    color: C.sub,
    marginTop: 1,
  },
  quickRow: {
    flexDirection: 'row',
    gap: 8,
  },
  quickPill: {
    paddingHorizontal: 12,
    height: 32,
    borderRadius: R.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.11)',
    backgroundColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickPillActive: {
    borderColor: 'rgba(242,184,87,0.45)',
    backgroundColor: 'rgba(242,184,87,0.10)',
  },
  quickText: {
    fontFamily: F.semi,
    fontSize: 12,
    color: C.sub,
  },
});

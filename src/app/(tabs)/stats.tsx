import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Alert, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import Svg, { Line, Rect, Text as SvgText } from 'react-native-svg';
import * as repo from '../../db/repo';
import { computeGoal } from '../../domain/goal';
import { fracAt, makeCurve } from '../../domain/planner';
import { dailyTotals, hourlyTotals, lastNDays, streak } from '../../domain/stats';
import { DAY, fmtTime, logicalDayKey, logicalDayStart } from '../../domain/time';
import type { Intake } from '../../domain/types';
import { useApp } from '../../store/useApp';
import { Card, Segmented } from '../../ui/components/Bits';
import { IconChevron } from '../../ui/components/Icons';
import { Jelly } from '../../ui/components/Jelly';
import { Screen } from '../../ui/components/Screen';
import { Txt } from '../../ui/components/Txt';
import { C, card, F, R } from '../../ui/theme';

type Range = 'day' | 'week' | 'month';
const TH_DOW = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];

function KpiStrip({ items }: { items: { label: string; value: string; unit?: string }[] }) {
  return (
    <View style={styles.kpiStrip}>
      {items.map((it, idx) => (
        <View key={it.label} style={[styles.kpiCell, idx > 0 && styles.kpiBorder]}>
          <Txt style={styles.kpiLabel}>{it.label}</Txt>
          <View style={styles.kpiValRow}>
            <Txt style={styles.kpiValue}>{it.value}</Txt>
            {it.unit ? <Txt style={styles.kpiUnit}>{it.unit}</Txt> : null}
          </View>
        </View>
      ))}
    </View>
  );
}

export default function Stats() {
  const st = useApp();
  const { width } = useWindowDimensions();
  const [range, setRange] = useState<Range>('day');
  const [offset, setOffset] = useState(0);
  const s = st.settings;
  const now = Date.now();
  const chartW = width - 72;

  const data = useMemo(() => {
    const todayStart = logicalDayStart(now, s.dayStartHour);
    const from = todayStart - 31 * DAY;
    const intakes = repo.intakesBetween(from, todayStart + DAY);
    const goals = repo.goalSnapshots();
    const defaultGoal = computeGoal(s);
    const goalFor = (k: string) => goals.get(k) ?? defaultGoal;
    return { intakes, goals, goalFor, totals: dailyTotals(intakes, s.dayStartHour), todayStart };
  }, [st.dataVersion]);

  const bottleName = (id: number | null) => st.bottles.find((b) => b.id === id)?.name ?? '';

  // ---------- day ----------
  const dayStart = data.todayStart - offset * DAY;
  const dayKey = logicalDayKey(dayStart + 1, s.dayStartHour);
  const dayIntakes = data.intakes.filter((i) => i.at >= dayStart && i.at < dayStart + DAY);
  const dayTotal = dayIntakes.reduce((a, i) => a + i.ml, 0);
  const dayGoal = offset === 0 ? st.goal : data.goalFor(dayKey);
  const hours = hourlyTotals(dayIntakes, dayStart);
  const curve = makeCurve(dayStart + 6 * 3600_000, s);
  const planHours = hours.map((_, h) => {
    const d0 = new Date(dayStart);
    d0.setHours(h, 0, 0, 0);
    let t0 = d0.getTime();
    if (t0 < dayStart) t0 += DAY;
    return Math.round(dayGoal * (fracAt(curve, t0 + 3600_000) - fracAt(curve, t0)));
  });
  const hourOrder = Array.from({ length: 24 }, (_, i) => (s.dayStartHour + i) % 24);

  const onEntry = (it: Intake) => {
    Alert.alert(`${fmtTime(it.at)} · ${it.ml} ml`, it.source === 'bottle' ? bottleName(it.bottleId) || 'กระบอก' : 'ดื่มจากที่อื่น', [
      { text: 'ยกเลิก', style: 'cancel' },
      { text: 'แก้ไข', onPress: () => router.push({ pathname: '/weigh', params: { mode: 'edit', editId: String(it.id), initial: String(it.ml) } }) },
      { text: 'ลบ', style: 'destructive', onPress: () => st.deleteEntry(it.id) },
    ]);
  };

  // ---------- week / month ----------
  const n = range === 'week' ? 7 : 30;
  const days = lastNDays(now, n, s.dayStartHour).map((d) => ({ ...d, total: data.totals.get(d.key) ?? 0, goal: d.key === repo.todayKey(s) ? st.goal : data.goalFor(d.key) }));
  const withData = days.filter((d) => d.total > 0);
  const avg = withData.length ? Math.round(withData.reduce((a, d) => a + d.total, 0) / withData.length) : 0;
  const hit = days.filter((d) => d.total >= d.goal).length;
  const strk = streak(now, data.totals, (k) => (k === repo.todayKey(s) ? st.goal : data.goalFor(k)), s.dayStartHour);
  const maxDay = Math.max(...days.map((d) => Math.max(d.total, d.goal)), 1);

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <Txt v="title">สถิติ</Txt>
        <Segmented<Range>
          value={range}
          onChange={setRange}
          options={[
            { value: 'day', label: 'วัน' },
            { value: 'week', label: '7 วัน' },
            { value: 'month', label: '30 วัน' },
          ]}
        />

        {range === 'day' ? (
          <>
            <View style={styles.dayNav}>
              <Jelly onPress={() => setOffset((o) => Math.min(30, o + 1))} style={styles.dayNavBtn}>
                <IconChevron dir="left" color={C.primaryDark} />
              </Jelly>
              <Txt v="h2">{offset === 0 ? 'วันนี้' : offset === 1 ? 'เมื่อวาน' : dayKey}</Txt>
              <Jelly onPress={() => setOffset((o) => Math.max(0, o - 1))} disabled={offset === 0} style={styles.dayNavBtn}>
                <IconChevron color={offset === 0 ? C.faint : C.primaryDark} />
              </Jelly>
            </View>

            <KpiStrip
              items={[
                { label: 'ดื่มแล้ว', value: dayTotal.toLocaleString('en-US'), unit: 'ml' },
                { label: 'สำเร็จ', value: `${Math.round((dayTotal / Math.max(1, dayGoal)) * 100)}`, unit: '%' },
                { label: 'จำนวนครั้ง', value: String(dayIntakes.length) },
              ]}
            />

            <Card>
              <View style={styles.chartHead}>
                <Txt v="sub">รายชั่วโมง</Txt>
                <View style={styles.legendRow}>
                  <View style={[styles.legendDot, { backgroundColor: C.primary }]} />
                  <Txt v="small">จริง</Txt>
                  <View style={[styles.legendDot, { backgroundColor: C.faint, marginLeft: 8 }]} />
                  <Txt v="small">แผน</Txt>
                </View>
              </View>
              <HourChart hours={hourOrder.map((h) => hours[h])} plan={hourOrder.map((h) => planHours[h])} labels={hourOrder} width={chartW} />
            </Card>

            <Card style={{ paddingVertical: 4 }}>
              {dayIntakes.length === 0 ? (
                <Txt v="sub" style={{ paddingVertical: 16, textAlign: 'center' }}>
                  ยังไม่มีบันทึก
                </Txt>
              ) : (
                [...dayIntakes].reverse().map((it, idx) => {
                  const rd = it.readingId ? repo.readingFor(it.readingId) : null;
                  return (
                    <Jelly key={it.id} depth={0.97} onPress={() => onEntry(it)}>
                      <View style={[styles.logRow, idx > 0 && styles.logBorder]}>
                        <Txt style={styles.logTime}>{fmtTime(it.at)}</Txt>
                        <View style={[styles.logDot, { backgroundColor: it.source === 'bottle' ? C.primary : C.sun }]} />
                        <View style={{ flex: 1 }}>
                          <Txt style={{ fontFamily: F.semi, fontSize: 14 }}>
                            {it.source === 'bottle' ? bottleName(it.bottleId) || 'กระบอก' : 'แก้วนอกกระบอก'}
                          </Txt>
                          {rd && rd.prevWeight !== null && (
                            <Txt v="small">
                              {Math.round(rd.prevWeight)} → {Math.round(rd.weight)} g
                            </Txt>
                          )}
                        </View>
                        <Txt v="num">{it.ml} ml</Txt>
                      </View>
                    </Jelly>
                  );
                })
              )}
            </Card>
          </>
        ) : (
          <>
            <KpiStrip
              items={[
                { label: 'เฉลี่ย/วัน', value: avg.toLocaleString('en-US'), unit: 'ml' },
                { label: 'ถึงเป้า', value: `${hit}/${n}`, unit: 'วัน' },
                { label: 'ต่อเนื่อง', value: String(strk), unit: 'วัน' },
              ]}
            />

            <Card>
              <DayBars days={days} max={maxDay} width={chartW} labelEvery={range === 'week' ? 1 : 5} />
            </Card>

            {range === 'month' && (
              <Card>
                <Txt v="sub" style={{ marginBottom: 10 }}>
                  ปฏิทิน 30 วัน
                </Txt>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {days.map((d) => {
                    const p = Math.min(1, d.total / Math.max(1, d.goal));
                    return (
                      <View
                        key={d.key}
                        style={{
                          width: (chartW - 6 * 6) / 7,
                          aspectRatio: 1,
                          borderRadius: 10,
                          backgroundColor: p >= 1 ? C.primary : p > 0 ? `rgba(25,106,98,${0.14 + p * 0.5})` : C.soft,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <Txt style={{ fontFamily: F.numMed, fontSize: 12, color: p >= 0.72 ? C.white : C.sub }}>{Number(d.key.slice(8))}</Txt>
                      </View>
                    );
                  })}
                </View>
              </Card>
            )}
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

function HourChart({ hours, plan, labels, width }: { hours: number[]; plan: number[]; labels: number[]; width: number }) {
  const h = 140;
  const max = Math.max(100, ...hours, ...plan);
  const bw = width / 24;
  return (
    <Svg width={width} height={h + 18}>
      {hours.map((v, i) => {
        const ph = (plan[i] / max) * h;
        return <Rect key={`p${i}`} x={i * bw + 1} y={h - ph} width={bw - 2} height={ph} rx={3} fill={C.faint} opacity={0.4} />;
      })}
      {hours.map((v, i) => {
        const vh = (v / max) * h;
        return vh > 0 ? <Rect key={`v${i}`} x={i * bw + bw * 0.2} y={h - vh} width={bw * 0.6} height={vh} rx={3} fill={C.primary} /> : null;
      })}
      {labels.map((l, i) =>
        i % 3 === 0 ? (
          <SvgText key={i} x={i * bw + bw / 2} y={h + 14} fontSize={10} fill={C.sub} textAnchor="middle">
            {String(l).padStart(2, '0')}
          </SvgText>
        ) : null,
      )}
    </Svg>
  );
}

function DayBars({ days, max, width, labelEvery }: { days: { key: string; total: number; goal: number; start: number }[]; max: number; width: number; labelEvery: number }) {
  const h = 150;
  const bw = width / days.length;
  return (
    <Svg width={width} height={h + 20}>
      {days.map((d, i) => {
        const vh = (d.total / max) * h;
        const ok = d.total >= d.goal;
        return (
          <Rect key={d.key} x={i * bw + bw * 0.15} y={h - vh} width={bw * 0.7} height={Math.max(vh, 2)} rx={Math.min(6, bw * 0.3)} fill={ok ? C.mint : C.primary} opacity={d.total ? 1 : 0.25} />
        );
      })}
      {days.map((d, i) => {
        const gy = h - (d.goal / max) * h;
        return <Line key={`g${i}`} x1={i * bw} x2={(i + 1) * bw} y1={gy} y2={gy} stroke={C.sun} strokeWidth={2} strokeDasharray="4 3" />;
      })}
      {days.map((d, i) =>
        i % labelEvery === 0 || i === days.length - 1 ? (
          <SvgText key={`l${i}`} x={i * bw + bw / 2} y={h + 15} fontSize={10} fill={C.sub} textAnchor="middle">
            {labelEvery === 1 ? TH_DOW[new Date(d.start).getDay()] : Number(d.key.slice(8))}
          </SvgText>
        ) : null,
      )}
    </Svg>
  );
}

const styles = StyleSheet.create({
  scroll: {
    padding: 20,
    gap: 14,
    paddingBottom: 40,
  },
  dayNav: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  dayNavBtn: {
    padding: 8,
  },
  kpiStrip: {
    ...card,
    borderRadius: R.lg,
    flexDirection: 'row',
    paddingVertical: 14,
  },
  kpiCell: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  kpiBorder: {
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: C.line,
  },
  kpiLabel: {
    fontFamily: F.body,
    fontSize: 12,
    color: C.sub,
  },
  kpiValRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 3,
  },
  kpiValue: {
    fontFamily: F.num,
    fontSize: 21,
    color: C.text,
  },
  kpiUnit: {
    fontFamily: F.body,
    fontSize: 12,
    color: C.sub,
  },
  chartHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legendDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  logRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    gap: 12,
  },
  logBorder: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.line,
  },
  logTime: {
    fontFamily: F.numMed,
    color: C.sub,
    width: 48,
  },
  logDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
});

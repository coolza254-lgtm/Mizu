import { router } from 'expo-router';
import { useMemo } from 'react';
import { ScrollView, useWindowDimensions, View } from 'react-native';
import { Bottle3D } from '../../bottle3d/Bottle3D';
import { SPEC } from '../../bottle3d/profile';
import * as repo from '../../db/repo';
import { capacityMl, fillFraction, remainingMl } from '../../domain/intake';
import { DAY, fmtTime, logicalDayStart } from '../../domain/time';
import type { ReadingKind } from '../../domain/types';
import { currentBottle, useApp } from '../../store/useApp';
import { Card, Divider, PrimaryButton, Segmented } from '../../ui/components/Bits';
import { LevelMarker } from '../../ui/components/LevelMarker';
import { Screen } from '../../ui/components/Screen';
import { useScrolling } from '../../ui/useScrolling';
import { Txt } from '../../ui/components/Txt';
import { C, F } from '../../ui/theme';

const KIND: Record<ReadingKind, { label: string; color: string }> = {
  fill: { label: 'เติมน้ำ', color: C.mint },
  weigh: { label: 'ชั่งกระบอก', color: C.primary },
  pour: { label: 'เททิ้ง', color: C.sun },
};

function Spec({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 11 }}>
      <Txt style={{ color: C.sub }}>{label}</Txt>
      <Txt style={{ fontFamily: F.numMed }}>{value}</Txt>
    </View>
  );
}

export default function BottleScreen() {
  const st = useApp();
  const scroll = useScrolling();
  const { width } = useWindowDimensions();
  const b = currentBottle(st);
  const heroH = 400;

  const info = useMemo(() => {
    if (!b) return null;
    const day = logicalDayStart(Date.now(), st.settings.dayStartHour);
    return {
      sum: repo.bottleSummary(b.id),
      log: repo
        .readingsBetween(day, day + DAY)
        .filter((r) => r.bottleId === b.id)
        .reverse(),
    };
  }, [st.dataVersion, b?.id]);

  const level = b ? fillFraction(b, b.current) : 0;
  const cap = b ? capacityMl(b) : SPEC.capacityMl;

  return (
    <Screen>
      <ScrollView {...scroll.handlers} contentContainerStyle={{ paddingBottom: 40 }} showsVerticalScrollIndicator={false}>
        <View style={{ paddingHorizontal: 20, paddingTop: 10 }}>
          <Txt v="title">{SPEC.model}</Txt>
          <Txt v="sub">
            {SPEC.colorName} · {SPEC.sizeLabel}
          </Txt>
        </View>
        <View style={{ height: heroH }}>
          <Bottle3D scrolling={scroll.scrolling} level={level} width={width} height={heroH} xray={st.settings.xray} reduceMotion={st.settings.reduceMotion} onTap={() => st.setSettings({ xray: !st.settings.xray })} />
          <LevelMarker level={level} capacity={cap} centerX={width / 2} height={heroH} visible={!!b && st.settings.xray} />
        </View>
        <View style={{ paddingHorizontal: 20, gap: 14 }}>
          <Segmented
            value={st.settings.xray ? 'water' : 'solid'}
            onChange={(v) => st.setSettings({ xray: v === 'water' })}
            options={[
              { value: 'water', label: 'เห็นน้ำข้างใน' },
              { value: 'solid', label: 'กระบอกจริง' },
            ]}
          />
          {b && info ? (
            <>
              <Card style={{ paddingVertical: 5 }}>
                <Spec label="เหลือตอนนี้" value={b.current === null ? 'ไม่ทราบ' : `${remainingMl(b, b.current)} / ${cap} ml`} />
                <Divider />
                <Spec label="น้ำหนักล่าสุด" value={b.current === null ? '–' : `${Math.round(b.current)} g`} />
                <Divider />
                <Spec label="กระบอกเปล่า" value={`${b.tare} g`} />
                <Divider />
                <Spec label="เติมเต็ม" value={`${b.full} g`} />
                <Divider />
                <Spec label="เติมน้ำล่าสุด" value={info.sum.lastFillAt ? `${new Date(info.sum.lastFillAt).toLocaleDateString('th-TH', { day: 'numeric', month: 'short' })} ${fmtTime(info.sum.lastFillAt)}` : '–'} />
                <Divider />
                <Spec label="ดื่มจากกระบอกนี้รวม" value={`${(info.sum.drunk / 1000).toFixed(1)} ลิตร · เติม ${info.sum.fills} ครั้ง`} />
              </Card>
              <PrimaryButton
                label="ชั่งตั้งค่ากระบอกใหม่"
                color={C.soft}
                textColor={C.primary}
                onPress={() => router.push({ pathname: '/bottle-edit', params: { id: String(b.id) } })}
              />
              <Txt v="sub" style={{ marginTop: 4 }}>
                บันทึกวันนี้
              </Txt>
              <Card style={{ paddingVertical: 4 }}>
                {info.log.length === 0 ? (
                  <Txt v="sub" style={{ textAlign: 'center', paddingVertical: 14 }}>
                    ยังไม่ได้ชั่งหรือเติมน้ำวันนี้
                  </Txt>
                ) : (
                  info.log.map((r, i) => (
                    <View key={r.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, borderTopWidth: i ? 1 : 0, borderColor: C.line }}>
                      <Txt style={{ fontFamily: F.numMed, color: C.sub, width: 48 }}>{fmtTime(r.at)}</Txt>
                      <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: KIND[r.kind].color }} />
                      <Txt style={{ flex: 1 }}>{KIND[r.kind].label}</Txt>
                      <Txt style={{ fontFamily: F.numMed, color: C.sub }}>
                        {r.prevWeight === null ? '' : `${Math.round(r.prevWeight)} → `}
                        {Math.round(r.weight)} g
                      </Txt>
                    </View>
                  ))
                )}
              </Card>
            </>
          ) : (
            <PrimaryButton label="ตั้งค่ากระบอก" onPress={() => router.push('/bottle-edit')} />
          )}
        </View>
      </ScrollView>
    </Screen>
  );
}

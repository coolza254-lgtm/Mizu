import { useEffect, useState } from 'react';
import { Alert, Linking, ScrollView, View } from 'react-native';
import { autoGoal } from '../../domain/goal';
import type { ReminderItem } from '../../domain/reminderPolicy';
import { fmtClock, fmtTime } from '../../domain/time';
import { canUndoClear, clearHistoryWithBackup, exportBackup, importBackup, undoClear } from '../../services/backup';
import { ensurePermission, getNextReminder, rescheduleAll, sendTestNotification } from '../../services/notifications';
import { getCurrentVersion } from '../../services/updater';
import { useUpdateStore } from '../../services/updateStore';
import { useApp } from '../../store/useApp';
import { Card, Chip, Divider, Row, Segmented, Stepper, Toggle } from '../../ui/components/Bits';
import { Screen } from '../../ui/components/Screen';
import { Txt } from '../../ui/components/Txt';

const clock = (m: number) => fmtClock(m);

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: 6 }}>
      <Txt v="sub" style={{ marginLeft: 4 }}>
        {title}
      </Txt>
      <Card style={{ paddingVertical: 4 }}>{children}</Card>
    </View>
  );
}

export default function SettingsScreen() {
  const st = useApp();
  const s = st.settings;
  const set = st.setSettings;
  const [next, setNext] = useState<ReminderItem | null>(null);
  const checkingUpdate = useUpdateStore((u) => u.checking);
  const checkManually = useUpdateStore((u) => u.checkManually);

  useEffect(() => {
    const t = setTimeout(() => setNext(getNextReminder()), 600);
    return () => clearTimeout(t);
  }, [st.dataVersion]);

  const handleCheckUpdate = async () => {
    if (checkingUpdate) return;
    const info = await checkManually();
    if (info.status === 'up-to-date') {
      Alert.alert('เป็นเวอร์ชันล่าสุดแล้ว', `Mizu v${info.current}`);
    } else if (info.status === 'error') {
      Alert.alert('ตรวจหาอัปเดตไม่สำเร็จ', info.message);
    }
  };

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 18, paddingBottom: 40 }} showsVerticalScrollIndicator={false}>
        <Txt v="title">ตั้งค่า</Txt>

        <Section title="เป้าหมาย">
          <Row label="น้ำหนักตัว" right={<Stepper value={s.bodyWeight} onChange={(v) => set({ bodyWeight: v })} min={25} max={200} format={(n) => `${n} kg`} />} />
          <Divider />
          <View style={{ paddingVertical: 10 }}>
            <Segmented
              value={s.goalMode}
              onChange={(v) => set({ goalMode: v, goalMl: v === 'manual' ? st.goal : s.goalMl })}
              options={[
                { value: 'auto', label: 'คำนวณอัตโนมัติ' },
                { value: 'manual', label: 'กำหนดเอง' },
              ]}
            />
          </View>
          {s.goalMode === 'auto' ? (
            <Row
              label={`เป้า ${autoGoal(s.bodyWeight, s.mlPerKg).toLocaleString('en-US')} ml`}
              sub="ml / kg"
              right={<Stepper value={s.mlPerKg} onChange={(v) => set({ mlPerKg: v })} min={20} max={50} />}
            />
          ) : (
            <Row label="เป้าต่อวัน (ml)" right={<Stepper value={s.goalMl} step={50} onChange={(v) => set({ goalMl: v })} min={500} max={6000} format={(n) => `${n}`} />} />
          )}
        </Section>

        <Section title="เวลาประจำวัน">
          <Row label="ตื่นนอน" right={<Stepper value={s.wakeMin} step={15} onChange={(v) => set({ wakeMin: (v + 1440) % 1440 })} format={clock} />} />
          <Divider />
          <Row label="เข้านอน" right={<Stepper value={s.sleepMin} step={15} onChange={(v) => set({ sleepMin: (v + 1440) % 1440 })} format={clock} />} />
        </Section>

        <Section title="แจ้งเตือน">
          <Row
            label="เตือนเมื่อดื่มไม่ถึงเป้า"
            sub={next && s.remindersOn ? `ถัดไป ${fmtTime(next.at)} · ${next.title}` : 'บอกปริมาณที่ควรดื่ม ณ เวลานั้น'}
            right={
              <Toggle
                value={s.remindersOn}
                onChange={async (v) => {
                  if (v && !(await ensurePermission())) {
                    Alert.alert('ยังไม่ได้อนุญาตแจ้งเตือน', 'เปิดสิทธิ์แจ้งเตือนของ Mizu ในการตั้งค่าเครื่อง', [
                      { text: 'เปิดตั้งค่า', onPress: () => Linking.openSettings() },
                      { text: 'ปิด' },
                    ]);
                    return;
                  }
                  set({ remindersOn: v, reminderLevel: 'normal', quietOn: false });
                }}
              />
            }
          />
          {s.remindersOn && (
            <>
              <Divider />
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 10 }}>
                <Chip small label="ทดสอบแจ้งเตือน" onPress={() => sendTestNotification()} />
              </View>
            </>
          )}
        </Section>

        <Section title="แอปและข้อมูล">
          <Row label="มองเห็นน้ำในกระบอก" right={<Toggle value={s.xray} onChange={(v) => set({ xray: v })} />} />
          <Divider />
          <Row
            label={checkingUpdate ? 'กำลังตรวจหาอัปเดต...' : 'อัปเดตแอป'}
            sub={`v${getCurrentVersion()}`}
            onPress={handleCheckUpdate}
          />
          <Divider />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 12 }}>
            <Chip small label="สำรองข้อมูล" onPress={() => exportBackup().catch((e) => Alert.alert('สำรองไม่สำเร็จ', String(e)))} />
            <Chip
              small
              label="กู้คืนข้อมูล"
              onPress={() =>
                Alert.alert('กู้คืนข้อมูล?', 'ข้อมูลปัจจุบันจะถูกแทนที่ด้วยไฟล์สำรอง', [
                  { text: 'ยกเลิก', style: 'cancel' },
                  {
                    text: 'เลือกไฟล์',
                    onPress: async () => {
                      try {
                        if (await importBackup()) {
                          st.refresh();
                          rescheduleAll();
                          Alert.alert('กู้คืนเรียบร้อย');
                        }
                      } catch (e) {
                        Alert.alert('กู้คืนไม่สำเร็จ', String(e));
                      }
                    },
                  },
                ])
              }
            />
            <Chip
              small
              label="ล้างประวัติ"
              onPress={() =>
                Alert.alert('ล้างประวัติทั้งหมด?', 'สถิติและการดื่มทั้งหมดจะถูกล้าง (กู้คืนได้ 1 ครั้ง)', [
                  { text: 'ยกเลิก', style: 'cancel' },
                  {
                    text: 'ล้าง',
                    style: 'destructive',
                    onPress: () => {
                      try {
                        clearHistoryWithBackup();
                      } catch (e) {
                        Alert.alert('ล้างไม่สำเร็จ', String(e));
                        return;
                      }
                      st.clearLastAction();
                      st.refresh();
                      rescheduleAll();
                    },
                  },
                ])
              }
            />
            {canUndoClear() && (
              <Chip
                small
                label="กู้คืนที่ล้าง"
                onPress={() =>
                  Alert.alert('กู้ประวัติก่อนล้าง?', 'ข้อมูลตั้งแต่ล้างครั้งล่าสุดจะถูกแทนที่', [
                    { text: 'ยกเลิก', style: 'cancel' },
                    {
                      text: 'กู้คืน',
                      onPress: () =>
                        undoClear()
                          .then(() => {
                            st.refresh();
                            rescheduleAll();
                          })
                          .catch((e) => Alert.alert('กู้คืนไม่สำเร็จ', String(e))),
                    },
                  ])
                }
              />
            )}
          </View>
        </Section>
      </ScrollView>
    </Screen>
  );
}

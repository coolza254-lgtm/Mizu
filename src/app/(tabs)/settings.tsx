import { useEffect, useState } from 'react';
import { Alert, Linking, ScrollView, View } from 'react-native';
import { autoGoal } from '../../domain/goal';
import type { ReminderItem } from '../../domain/reminderPolicy';
import { fmtClock, fmtTime } from '../../domain/time';
import type { ReminderLevel } from '../../domain/types';
import { canUndoClear, clearHistoryWithBackup, exportBackup, importBackup, undoClear } from '../../services/backup';
import { ensurePermission, getNextReminder, rescheduleAll, sendTestNotification } from '../../services/notifications';
import { checkForUpdates, getCurrentVersion, openUpdateDownload } from '../../services/updater';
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
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setNext(getNextReminder()), 600);
    return () => clearTimeout(t);
  }, [st.dataVersion]);

  const handleCheckUpdate = async () => {
    if (checkingUpdate) return;
    setCheckingUpdate(true);
    const info = await checkForUpdates();
    setCheckingUpdate(false);
    if (info.status === 'available') {
      Alert.alert(
        `พบเวอร์ชันใหม่ v${info.latest}`,
        info.notes ? `${info.notes}\n\nเวอร์ชันปัจจุบัน: v${info.current}` : `เวอร์ชันปัจจุบัน: v${info.current}\nแตะดาวน์โหลดเพื่อติดตั้งทับของเดิมได้เลย`,
        [
          { text: 'ไว้ทีหลัง', style: 'cancel' },
          {
            text: info.isApk ? 'ดาวน์โหลด APK' : 'เปิดหน้า Release',
            onPress: () => openUpdateDownload(info.downloadUrl).catch((e) => Alert.alert('เปิดลิงก์ไม่สำเร็จ', String(e))),
          },
        ]
      );
    } else if (info.status === 'up-to-date') {
      Alert.alert('เป็นเวอร์ชันล่าสุดแล้ว', `Mizu v${info.current}`);
    } else {
      Alert.alert('ตรวจหาอัปเดตไม่สำเร็จ', info.message);
    }
  };

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 18, paddingBottom: 40 }}>
        <Txt v="title">ตั้งค่า</Txt>

        <Section title="เป้าหมาย">
          <Row label="น้ำหนักตัว" right={<Stepper value={s.bodyWeight} onChange={(v) => set({ bodyWeight: v })} min={25} max={200} format={(n) => `${n} kg`} />} />
          <Divider />
          <View style={{ paddingVertical: 12 }}>
            <Segmented
              value={s.goalMode}
              onChange={(v) => set({ goalMode: v, goalMl: v === 'manual' ? st.goal : s.goalMl })}
              options={[
                { value: 'auto', label: 'คำนวณให้' },
                { value: 'manual', label: 'กำหนดเอง' },
              ]}
            />
          </View>
          {s.goalMode === 'auto' ? (
            <Row
              label={`เป้า ${autoGoal(s.bodyWeight, s.mlPerKg).toLocaleString('en-US')} ml/วัน`}
              sub="ml ต่อน้ำหนักตัว 1 kg (ทั่วไป 30–35)"
              right={<Stepper value={s.mlPerKg} onChange={(v) => set({ mlPerKg: v })} min={20} max={50} />}
            />
          ) : (
            <Row label="เป้าต่อวัน" right={<Stepper value={s.goalMl} step={50} onChange={(v) => set({ goalMl: v })} min={500} max={6000} format={(n) => `${n}`} />} />
          )}
        </Section>

        <Section title="เวลาในแต่ละวัน">
          <Row label="ตื่นนอน" right={<Stepper value={s.wakeMin} step={15} onChange={(v) => set({ wakeMin: (v + 1440) % 1440 })} format={clock} />} />
          <Divider />
          <Row label="เข้านอน" sub="แผนจะให้ดื่มเสร็จก่อนนอน 1.5 ชม." right={<Stepper value={s.sleepMin} step={15} onChange={(v) => set({ sleepMin: (v + 1440) % 1440 })} format={clock} />} />
          <Divider />
          <Row label="เริ่มวันใหม่ตอน" sub="สำหรับคนนอนดึก" right={<Stepper value={s.dayStartHour} onChange={(v) => set({ dayStartHour: v })} min={0} max={6} format={(n) => `${String(n).padStart(2, '0')}:00`} />} />
        </Section>

        <Section title="แจ้งเตือนอัจฉริยะ">
          <Row
            label="เปิดแจ้งเตือน"
            sub={next && s.remindersOn ? `ครั้งถัดไป ${fmtTime(next.at)} · ${next.title}` : undefined}
            right={
              <Toggle
                value={s.remindersOn}
                onChange={async (v) => {
                  if (v && !(await ensurePermission())) {
                    Alert.alert('ยังไม่ได้อนุญาตแจ้งเตือน', 'เปิดสิทธิ์แจ้งเตือนของแอพในการตั้งค่าเครื่อง', [{ text: 'เปิดตั้งค่า', onPress: () => Linking.openSettings() }, { text: 'ปิด' }]);
                    return;
                  }
                  set({ remindersOn: v });
                }}
              />
            }
          />
          <Divider />
          <View style={{ paddingVertical: 12, gap: 8 }}>
            <Txt>ความถี่</Txt>
            <Segmented<ReminderLevel>
              value={s.reminderLevel}
              onChange={(v) => set({ reminderLevel: v })}
              options={[
                { value: 'light', label: 'เบาๆ' },
                { value: 'normal', label: 'ปกติ' },
                { value: 'strong', label: 'เข้มข้น' },
              ]}
            />
            <Txt v="small">แอพจะเตือนเมื่อดื่มช้ากว่าแผน หรือไม่ได้ดื่มนานเกินไป และเลื่อนการเตือนออกเองถ้าเพิ่งดื่ม · ช่วงไหนที่มักไม่สนใจแจ้งเตือน จะเตือนห่างขึ้นเอง</Txt>
          </View>
          <Divider />
          <Row label="ช่วงห้ามรบกวน" sub="เช่น เวลาประชุม" right={<Toggle value={s.quietOn} onChange={(v) => set({ quietOn: v })} />} />
          {s.quietOn && (
            <>
              <Row label="เริ่ม" right={<Stepper value={s.quietStartMin} step={15} onChange={(v) => set({ quietStartMin: (v + 1440) % 1440 })} format={clock} />} />
              <Row label="ถึง" right={<Stepper value={s.quietEndMin} step={15} onChange={(v) => set({ quietEndMin: (v + 1440) % 1440 })} format={clock} />} />
            </>
          )}
          <Divider />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 12 }}>
            <Chip small label="ทดสอบแจ้งเตือน (5 วิ)" onPress={() => sendTestNotification()} />
            <Chip small label="ตั้งค่าแบตเตอรี่" onPress={() => Linking.openSettings()} />
          </View>
          <Txt v="small" style={{ paddingBottom: 12 }}>
            ถ้าแจ้งเตือนมาไม่ตรงเวลา ให้ตั้งแบตเตอรี่ของแอพเป็น “ไม่จำกัด” (Samsung: แบตเตอรี่ → ไม่จำกัด)
          </Txt>
        </Section>

        <Txt v="small" style={{ marginHorizontal: 4 }}>
          คำแนะนำปริมาณน้ำเป็นแนวทางทั่วไปสำหรับผู้ใหญ่สุขภาพดี หากมีโรคไต โรคหัวใจ ตั้งครรภ์ หรือใช้ยาขับปัสสาวะ ให้ยึดตามแพทย์
        </Txt>

        <Section title="อื่นๆ">
          <Row label="มองเห็นน้ำในกระบอก" sub="ปิดเพื่อแสดงกระบอกทึบเหมือนของจริง" right={<Toggle value={s.xray} onChange={(v) => set({ xray: v })} />} />
          <Divider />
          <Row label="ลดการเคลื่อนไหว" right={<Toggle value={s.reduceMotion} onChange={(v) => set({ reduceMotion: v })} />} />
          <Divider />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 12 }}>
            <Chip
              small
              label="ล้างประวัติ เริ่มใหม่"
              onPress={() =>
                Alert.alert('ล้างประวัติทั้งหมด?', 'สถิติ การดื่ม และการชั่งทั้งหมดจะหายไป การตั้งค่ายังอยู่ แอพเก็บสำเนาไว้ให้กู้คืนได้ 1 ชุด', [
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
                label="กู้ประวัติก่อนล้าง"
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
          </View>
          <Divider />
          <Row label="โหมดทดสอบแจ้งเตือนเร็ว" sub="ส่งแจ้งเตือน 3 ครั้งทุก 20 วินาที (สำหรับทดสอบ)" right={<Toggle value={s.debugFastReminders} onChange={(v) => set({ debugFastReminders: v })} />} />
          <Divider />
          <Row
            label={checkingUpdate ? 'กำลังตรวจหาอัปเดต...' : 'ตรวจหาอัปเดต'}
            sub={`เวอร์ชันปัจจุบัน v${getCurrentVersion()} · GitHub Releases`}
            onPress={handleCheckUpdate}
          />
        </Section>
      </ScrollView>
    </Screen>
  );
}

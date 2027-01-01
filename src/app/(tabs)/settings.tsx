import { useEffect, useState } from 'react';
import { Alert, Linking, ScrollView, View } from 'react-native';
import { autoGoal } from '../../domain/goal';
import type { ReminderItem } from '../../domain/reminderPolicy';
import { fmtClock, fmtTime } from '../../domain/time';
import { canUndoClear, clearHistoryWithBackup, exportBackup, importBackup, undoClear } from '../../services/backup';
import { ensurePermission, getNextReminder, rescheduleAll, sendTestNotification } from '../../services/notifications';
import {
  getQuickScanState,
  isQuickScanShortcutSupported,
  openDeviceButtonSettings,
  pinHomeScanShortcut,
  requestQuickSettingsScanTile,
  setLauncherScanShortcut,
  setPowerCameraShortcut,
  type QuickScanState,
} from '../../services/quickScan';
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
  const shortcutsSupported = isQuickScanShortcutSupported();
  const [quickScan, setQuickScan] = useState<QuickScanState>({
    powerCameraEnabled: false,
    launcherAliasEnabled: false,
    canPinShortcut: false,
    canRequestTile: false,
  });

  useEffect(() => {
    const t = setTimeout(() => setNext(getNextReminder()), 600);
    return () => clearTimeout(t);
  }, [st.dataVersion]);

  useEffect(() => {
    if (!shortcutsSupported) return;
    getQuickScanState()
      .then(setQuickScan)
      .catch(() => {});
  }, [shortcutsSupported]);

  const handleTogglePowerCamera = async (v: boolean) => {
    try {
      const enabled = await setPowerCameraShortcut(v);
      setQuickScan((prev) => ({ ...prev, powerCameraEnabled: enabled }));
      if (enabled) {
        Alert.alert(
          'เปิดทางลัดปุ่ม Power แล้ว',
          'ลองกดปุ่ม Power 2 ที แล้วเลือก "Mizu สแกน" → ตลอดไป เพื่อเปิดหน้าสแกนได้ทันที'
        );
      }
    } catch {
      Alert.alert('ตั้งค่าไม่สำเร็จ');
    }
  };

  const handleToggleLauncherAlias = async (v: boolean) => {
    try {
      const enabled = await setLauncherScanShortcut(v);
      setQuickScan((prev) => ({ ...prev, launcherAliasEnabled: enabled }));
      if (enabled) {
        Alert.alert(
          'เปิดไอคอน "สแกนตาชั่ง" แล้ว',
          'ไปที่ ตั้งค่าเครื่อง → ปุ่มข้าง / ปุ่ม Power (กด 2 ครั้ง) → เปิดแอป → เลือก "สแกนตาชั่ง"',
          [
            { text: 'ปิด', style: 'cancel' },
            { text: 'เปิดตั้งค่าปุ่มเครื่อง', onPress: () => openDeviceButtonSettings().catch(() => {}) },
          ]
        );
      }
    } catch {
      Alert.alert('ตั้งค่าไม่สำเร็จ');
    }
  };

  const handlePinHome = async () => {
    const ok = await pinHomeScanShortcut().catch(() => false);
    if (!ok) {
      Alert.alert('ปักหมุดไม่ได้อัตโนมัติ', 'กดค้างที่ไอคอน Mizu บนหน้าจอโฮม แล้วลาก "สแกนตาชั่ง" ออกมาวางได้ทันที');
    }
  };

  const handleAddTile = async () => {
    const res = await requestQuickSettingsScanTile().catch(() => 'manual' as const);
    if (res === 'already_added') {
      Alert.alert('มีปุ่มนี้อยู่แล้ว', 'ปัดแถบด้านบนลงแล้วแตะ "สแกนตาชั่ง" ได้เลย');
    } else if (res === 'manual') {
      Alert.alert('เพิ่มปุ่มในแถบปัดลง', 'ปัดแถบแจ้งเตือนด้านบนลง 2 ครั้ง → แตะแก้ไข (ดินสอ) → ลาก "สแกนตาชั่ง" ขึ้นมา');
    }
  };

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

        {shortcutsSupported && (
          <Section title="ทางลัดสแกนด่วน">
            <Row
              label="กดปุ่ม Power 2 ที (แทนกล้องด่วน)"
              sub={quickScan.powerCameraEnabled ? 'กดปุ่ม Power 2 ที → เลือก "Mizu สแกน"' : 'ใช้สิทธิ์กล้องด่วนของเครื่องเปิดหน้าสแกน'}
              right={<Toggle value={quickScan.powerCameraEnabled} onChange={handleTogglePowerCamera} />}
            />
            <Divider />
            <Row
              label="ไอคอน 'สแกนตาชั่ง' สำหรับปุ่มข้าง"
              sub="สำหรับ Samsung / Xiaomi ที่ตั้งกด 2 ทีเปิดแอปได้"
              right={<Toggle value={quickScan.launcherAliasEnabled} onChange={handleToggleLauncherAlias} />}
            />
            <Divider />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 10 }}>
              <Chip small label="ปักหมุดหน้าโฮม" onPress={handlePinHome} />
              <Chip small label="เพิ่มในแถบปัดลง" onPress={handleAddTile} />
              <Chip small label="ตั้งค่าปุ่มเครื่อง" onPress={() => openDeviceButtonSettings().catch(() => {})} />
            </View>
          </Section>
        )}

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

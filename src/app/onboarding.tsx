import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import Animated, { FadeInRight, FadeOutLeft } from 'react-native-reanimated';
import { Bottle3D } from '../bottle3d/Bottle3D';
import * as repo from '../db/repo';
import { autoGoal } from '../domain/goal';
import { fmtClock } from '../domain/time';
import { ensurePermission, rescheduleAll } from '../services/notifications';
import { useApp } from '../store/useApp';
import { PrimaryButton, Stepper } from '../ui/components/Bits';
import { BottleWizard } from '../ui/components/BottleWizard';
import { Jelly } from '../ui/components/Jelly';
import { Screen } from '../ui/components/Screen';
import { Txt } from '../ui/components/Txt';
import { C, card, F, R } from '../ui/theme';

export default function Onboarding() {
  const st = useApp();
  const [step, setStep] = useState(0);
  const [kg, setKg] = useState(st.settings.bodyWeight);
  const [wake, setWake] = useState(st.settings.wakeMin);
  const [sleep, setSleep] = useState(st.settings.sleepMin);
  const next = () => setStep((s) => s + 1);

  const finish = async () => {
    await ensurePermission().catch(() => false);
    repo.saveSettings({ onboarded: true, bodyWeight: kg, wakeMin: wake, sleepMin: sleep });
    st.refresh();
    rescheduleAll();
    router.replace('/');
  };

  const hasBottle = st.bottles.length > 0;

  return (
    <Screen edges={['top', 'bottom']}>
      <View style={{ flex: 1, padding: 24 }}>
        <View style={{ flexDirection: 'row', gap: 6, justifyContent: 'center', marginBottom: 12 }}>
          {[0, 1, 2, 3, 4].map((i) => (
            <View key={i} style={{ width: i === step ? 22 : 8, height: 8, borderRadius: 4, backgroundColor: i <= step ? C.primary : C.line }} />
          ))}
        </View>
        <Animated.View key={step} entering={FadeInRight.springify().damping(16)} exiting={FadeOutLeft.duration(150)} style={{ flex: 1 }}>
          {step === 0 && (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 18 }}>
              <Bottle3D level={0.7} width={300} height={400} reduceMotion={st.settings.reduceMotion} />
              <Txt v="title" style={{ textAlign: 'center' }}>
                สวัสดี!
              </Txt>
              <Txt v="body" style={{ textAlign: 'center', color: C.sub }}>
                ชั่งกระบอกน้ำ ใส่ตัวเลข แล้วปล่อยให้แอพวางแผนและเตือนให้ดื่มพอดีๆ ทั้งวัน
              </Txt>
              <View style={{ flex: 1 }} />
              <View style={{ alignSelf: 'stretch' }}>
                <PrimaryButton label="เริ่มกันเลย" onPress={next} />
              </View>
            </View>
          )}
          {step === 1 && (
            <View style={{ flex: 1, alignItems: 'center', gap: 16 }}>
              <Txt v="title">น้ำหนักตัวเท่าไหร่?</Txt>
              <Txt v="sub">ใช้คำนวณเป้าการดื่มน้ำต่อวัน</Txt>
              <View style={{ transform: [{ scale: 1.4 }], marginVertical: 20 }}>
                <Stepper value={kg} onChange={setKg} min={25} max={200} format={(n) => `${n} kg`} />
              </View>
              <View style={{ ...card, borderRadius: R.md, padding: 16, alignItems: 'center' }}>
                <Txt v="sub">เป้าของคุณ</Txt>
                <Txt style={{ fontFamily: F.num, fontSize: 34, color: C.primaryDark }}>{autoGoal(kg, st.settings.mlPerKg).toLocaleString('en-US')} ml</Txt>
                <Txt v="small">ปรับได้ภายหลังในตั้งค่า</Txt>
              </View>
              <View style={{ flex: 1 }} />
              <View style={{ alignSelf: 'stretch' }}>
                <PrimaryButton label="ต่อไป" onPress={next} />
              </View>
            </View>
          )}
          {step === 2 && (
            <View style={{ flex: 1, alignItems: 'center', gap: 16 }}>
              <Txt v="title">ตื่น–นอนกี่โมง?</Txt>
              <Txt v="sub" style={{ textAlign: 'center' }}>
                แอพจะกระจายการดื่มตลอดวัน และให้ดื่มเสร็จก่อนนอน จะได้ไม่ต้องตื่นมาเข้าห้องน้ำ
              </Txt>
              <View style={{ alignSelf: 'stretch', ...card, borderRadius: R.md, padding: 16, gap: 14 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Txt v="h2">ตื่น</Txt>
                  <Stepper value={wake} step={15} onChange={(v) => setWake((v + 1440) % 1440)} format={fmtClock} />
                </View>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Txt v="h2">นอน</Txt>
                  <Stepper value={sleep} step={15} onChange={(v) => setSleep((v + 1440) % 1440)} format={fmtClock} />
                </View>
              </View>
              <View style={{ flex: 1 }} />
              <View style={{ alignSelf: 'stretch' }}>
                <PrimaryButton label="ต่อไป" onPress={next} />
              </View>
            </View>
          )}
          {step === 3 && (
            <View style={{ flex: 1, gap: 12 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Txt v="title">กระบอกของคุณ</Txt>
                {!hasBottle && (
                  <Jelly onPress={next} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: R.pill, backgroundColor: C.soft }}>
                    <Txt v="sub">ข้าม</Txt>
                  </Jelly>
                )}
              </View>
              {hasBottle ? (
                <>
                  <View style={{ alignItems: 'center' }}>
                    <Bottle3D level={1} width={260} height={380} reduceMotion={st.settings.reduceMotion} />
                  </View>
                  <Txt v="body" style={{ textAlign: 'center', color: C.sub }}>
                    Nitori AW-530 สีขาว · เปล่า {st.bottles[0].tare} g · เต็ม {st.bottles[0].full} g
                  </Txt>
                  <View style={{ flex: 1 }} />
                  <PrimaryButton label="ต่อไป" onPress={next} />
                </>
              ) : (
                <BottleWizard
                  doneLabel="บันทึกกระบอก"
                  onDone={(b) => {
                    const id = repo.addBottle(b);
                    repo.saveSettings({ lastBottleId: id, bottleReady: true });
                    st.refresh();
                    next();
                  }}
                />
              )}
            </View>
          )}
          {step === 4 && (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 18 }}>
              <Bottle3D level={1} width={260} height={320} reduceMotion={st.settings.reduceMotion} />
              <Txt v="title">พร้อมแล้ว!</Txt>
              <Txt v="body" style={{ textAlign: 'center', color: C.sub }}>
                อนุญาตแจ้งเตือนเพื่อให้แอพเตือนในจังหวะที่เหมาะ ไม่ถี่เกินไป ไม่ห่างเกินไป
              </Txt>
              <View style={{ flex: 1 }} />
              <View style={{ alignSelf: 'stretch' }}>
                <PrimaryButton label="อนุญาตแจ้งเตือนและเริ่มใช้" onPress={finish} />
              </View>
            </View>
          )}
        </Animated.View>
      </View>
    </Screen>
  );
}

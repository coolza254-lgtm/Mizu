import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Bottle3D } from '../bottle3d/Bottle3D';
import { capacityMl, evaluateFill, evaluateWeighing, fillFraction, referenceWeight, remainingMl, targetWeightAfter } from '../domain/intake';
import { adviceNow, currentBottle, todayPlan, useApp } from '../store/useApp';
import { Chip, PrimaryButton } from '../ui/components/Bits';
import { IconCamera, IconClose } from '../ui/components/Icons';
import { Jelly } from '../ui/components/Jelly';
import { isNativeScaleScannerAvailable } from '../ui/components/NativeScaleScanner';
import { applyKey, NumPad } from '../ui/components/NumPad';
import { Screen } from '../ui/components/Screen';
import { Txt } from '../ui/components/Txt';
import { C, card, F, R } from '../ui/theme';

type Mode = 'weigh' | 'fill' | 'quick' | 'edit';

export default function Weigh() {
  const p = useLocalSearchParams<{ mode?: Mode; bottleId?: string; editId?: string; initial?: string }>();
  const mode: Mode = p.mode ?? 'weigh';
  const st = useApp();
  const bottle = st.bottles.find((b) => b.id === Number(p.bottleId)) ?? currentBottle(st);
  const [val, setVal] = useState(p.initial ?? '');
  const [confirmBig, setConfirmBig] = useState(false);
  const num = val === '' ? NaN : Number(val);
  const plan = useMemo(() => todayPlan(st), [st.dataVersion]);

  const needsBottle = mode === 'weigh' || mode === 'fill';
  const unit = needsBottle ? 'g' : 'ml';
  const placeholder = (mode === 'weigh' || mode === 'fill') && bottle ? String(Math.round(referenceWeight(bottle))) : '0';

  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));

  const result = useMemo(() => {
    if (mode !== 'weigh' || !bottle || !Number.isFinite(num)) return null;
    if (bottle.current === null && num >= bottle.tare - 10) return null; // first weighing: a starting point only
    return evaluateWeighing(bottle, num);
  }, [mode, bottle, num]);

  let info: { text: string; color: string } | null = null;
  let canConfirm = Number.isFinite(num) && num > 0;
  if (mode === 'weigh' && bottle) {
    if (bottle.current === null && !result) {
      info = { text: Number.isFinite(num) ? `เริ่มต้นที่ ${Math.max(0, num - bottle.tare)} ml` : 'ชั่งครั้งแรกเพื่อเริ่มนับ', color: C.sub };
    } else if (!result) {
      const ml = adviceNow(st, plan).ml;
      const tw = ml > 0 ? targetWeightAfter(bottle, ml) : null;
      info = { text: tw ? `ตอนนี้ควรดื่ม ${ml} ml\nให้ตาชั่งเหลือราว ${tw} g` : `ครั้งก่อน ${Math.round(referenceWeight(bottle))} g`, color: C.sub };
    } else if (result.kind === 'drink') info = { text: `ดื่มไป ${result.ml} ml · เหลือในกระบอก ${result.remaining} ml`, color: C.mint };
    else if (result.kind === 'refill') info = { text: `หนักขึ้น +${result.added} g → บันทึกเป็นการเติมน้ำ`, color: C.primaryDark };
    else if (result.kind === 'nochange') info = { text: 'น้ำหนักเท่าเดิม (ยังไม่ได้ดื่ม)', color: C.sub };
    else if (result.kind === 'belowTare') {
      info = { text: `เบากว่ากระบอกเปล่า (${bottle.tare} g) พิมพ์ผิดหรือเปล่า?`, color: C.danger };
      canConfirm = false;
    } else canConfirm = false;
  }
  const fill = mode === 'fill' && bottle && Number.isFinite(num) ? evaluateFill(bottle, num) : null;
  if (mode === 'fill' && bottle) {
    const before = bottle.current === null ? null : `ก่อนเติม ${Math.round(bottle.current)} g (เหลือ ${remainingMl(bottle, bottle.current)} ml)`;
    if (!fill) {
      info = { text: `เติมแล้ววางทั้งกระบอกบนตาชั่ง${before ? `\n${before}` : ''}`, color: C.sub };
      canConfirm = false;
    } else if (fill.kind === 'ok') {
      info = {
        text: fill.added === null ? `ในกระบอกมี ${fill.total} ml` : `เติมเพิ่ม +${fill.added} ml\nรวมในกระบอก ${fill.total} ml`,
        color: C.mint,
      };
    } else if (fill.kind === 'lighter') {
      info = { text: `เบากว่าก่อนเติม (${fill.prev} g)\nถ้าดื่มไป ให้ใช้ "ชั่งกระบอก" แทน`, color: C.danger };
      canConfirm = false;
    } else if (fill.kind === 'belowTare') {
      info = { text: `เบากว่ากระบอกเปล่า (${bottle.tare} g)`, color: C.danger };
      canConfirm = false;
    } else canConfirm = false;
  }
  const overFull = fill?.kind === 'ok' && fill.overFull;
  const big = result?.kind === 'drink' && result.big;

  // the bottle on screen follows the number while it is being typed
  const previewWeight = !bottle ? null : Number.isFinite(num) && num >= bottle.tare - 10 ? num : bottle.current;
  const previewLevel = bottle ? fillFraction(bottle, previewWeight) : 0;

  const confirm = () => {
    if (!canConfirm) return;
    if (big && !confirmBig) {
      setConfirmBig(true);
      return;
    }
    if (mode === 'weigh' && bottle) st.weigh(bottle.id, num);
    else if (mode === 'fill' && bottle) st.fill(bottle.id, num);
    else if (mode === 'quick') st.quick(num);
    else if (mode === 'edit' && p.editId) st.editEntry(Number(p.editId), num);
    close();
  };

  const title = { weigh: 'ชั่งกระบอก', fill: 'เติมน้ำ', quick: 'ดื่มจากที่อื่น', edit: 'แก้ไขปริมาณ' }[mode];
  const confirmLabel = mode === 'fill' && fill?.kind === 'ok' ? (fill.added === null ? 'บันทึกการเติมน้ำ' : `บันทึก เติม +${fill.added} ml`) : big && confirmBig ? 'แน่ใจ บันทึกเลย' : big ? `เยอะมากเลยนะ ${result && result.kind === 'drink' ? result.ml : ''} ml?` : mode === 'weigh' && result?.kind === 'drink' ? `บันทึก ดื่ม ${result.ml} ml` : mode === 'weigh' && result?.kind === 'refill' ? 'บันทึกการเติมน้ำ' : 'บันทึก';

  return (
    <Screen edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, padding: 20, gap: 12 }} keyboardShouldPersistTaps="handled">
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Txt v="title">{title}</Txt>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            {needsBottle && isNativeScaleScannerAvailable() && (
              <Jelly
                onPress={() =>
                  router.push({
                    pathname: '/scan',
                    params: { mode, ...(bottle ? { bottleId: String(bottle.id) } : {}) },
                  })
                }
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  height: 42,
                  paddingHorizontal: 14,
                  borderRadius: 21,
                  backgroundColor: C.soft,
                }}
              >
                <IconCamera size={18} color={C.primary} />
                <Txt style={{ fontFamily: F.semi, fontSize: 13, color: C.primary }}>สแกน</Txt>
              </Jelly>
            )}
            <Jelly onPress={close} style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: C.soft, alignItems: 'center', justifyContent: 'center' }}>
              <IconClose color={C.text} />
            </Jelly>
          </View>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', borderRadius: R.lg, paddingVertical: 8, ...card }}>
          {needsBottle && bottle && <Bottle3D level={previewLevel} width={150} height={262} interactive={false} reduceMotion={st.settings.reduceMotion} quality={1} />}
          <View style={{ flex: 1, alignItems: 'center' }}>
            <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
              <Txt style={{ fontFamily: F.num, fontSize: 56, lineHeight: 70, color: val ? C.text : C.faint }}>{val || placeholder}</Txt>
              <Txt style={{ fontFamily: F.num, fontSize: 22, color: C.sub, marginLeft: 6 }}>{unit}</Txt>
            </View>
            <View style={{ minHeight: 44, justifyContent: 'center' }}>
              {info && <Txt style={{ fontFamily: F.semi, fontSize: 14, color: info.color, textAlign: 'center', paddingHorizontal: 12 }}>{info.text}</Txt>}
            </View>
            {needsBottle && bottle && (
              <Txt v="sub" style={{ marginTop: 4 }}>
                {Math.round(previewLevel * 100)}% ของ {capacityMl(bottle)} ml
              </Txt>
            )}
          </View>
        </View>

        {mode === 'quick' && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}>
            {[100, 150, 200, 250, 350, 500].map((n) => (
              <Chip key={n} small label={`${n}`} active={val === String(n)} onPress={() => setVal(String(n))} />
            ))}
          </View>
        )}
        {mode === 'weigh' && bottle && (
          <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'center' }}>
            <Chip small label="ดื่มหมดแล้ว" active={val === String(bottle.tare)} onPress={() => setVal(String(bottle.tare))} />
            {result?.kind === 'drink' && (
              <Chip
                small
                label={`เททิ้ง ไม่นับ ${result.ml} ml`}
                onPress={() => {
                  st.pour(bottle.id, num);
                  close();
                }}
              />
            )}
          </View>
        )}
        {mode === 'fill' && bottle && (
          <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'center' }}>
            <Chip small label={`เติมเต็ม ${bottle.full} g`} active={val === String(bottle.full)} onPress={() => setVal(String(bottle.full))} />
          </View>
        )}
        {(mode === 'fill' && overFull) || (mode === 'weigh' && bottle && bottle.current !== null && Number.isFinite(num) && num > bottle.full + 5 && (result?.kind === 'nochange' || result?.kind === 'refill')) ? (
          <Txt v="sub" style={{ textAlign: 'center', color: C.primaryDark }}>
            หนักกว่าเต็มที่จำไว้ ({bottle?.full} g) — จะจำ {num} g เป็นความจุสูงสุดใหม่
          </Txt>
        ) : null}

        <View style={{ flex: 1 }} />
        <NumPad
          onKey={(k) => {
            setConfirmBig(false);
            setVal((v) => applyKey(v, k, 5));
          }}
        />
        <PrimaryButton label={confirmLabel} onPress={confirm} disabled={!canConfirm} color={big ? C.pink : C.primary} />
      </ScrollView>
    </Screen>
  );
}

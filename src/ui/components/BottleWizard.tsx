import { useState } from 'react';
import { View } from 'react-native';
import { Bottle3D } from '../../bottle3d/Bottle3D';
import { SPEC } from '../../bottle3d/profile';
import { C, card, F, R } from '../theme';
import { Chip, PrimaryButton } from './Bits';
import { Jelly } from './Jelly';
import { applyKey, NumPad } from './NumPad';
import { Txt } from './Txt';

export type BottleDraft = { name: string; color: string; tare: number; full: number };

/** Calibrate the bottle in two weighings: empty, then full. */
export function BottleWizard({ initial, onDone, doneLabel = 'บันทึก' }: { initial?: Partial<BottleDraft>; onDone: (b: BottleDraft) => void; doneLabel?: string }) {
  const [isTare, setIsTare] = useState(true);
  const [tare, setTare] = useState(initial?.tare ? String(initial.tare) : '');
  const [full, setFull] = useState(initial?.full ? String(initial.full) : '');
  const tareN = Number(tare);
  const fullN = Number(full);
  const v = isTare ? tare : full;
  const setV = isTare ? setTare : setFull;
  const cap = Math.round(fullN - tareN);
  const invalid = isTare ? !(tareN >= 100 && tareN <= 600) : !(cap > 50);
  const suggestion = isTare ? SPEC.weightG : tareN + SPEC.capacityMl;

  return (
    <View style={{ flex: 1, gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Bottle3D level={isTare ? 0 : 1} width={132} height={210} interactive={false} />
        <View style={{ flex: 1, gap: 4 }}>
          <Txt v="small" style={{ color: C.primaryDark }}>
            ขั้นที่ {isTare ? 1 : 2} จาก 2
          </Txt>
          <Txt v="h2">{isTare ? 'ชั่งกระบอกเปล่า' : 'เติมน้ำให้เต็มแล้วชั่ง'}</Txt>
          <Txt v="sub">{isTare ? 'ปิดฝาไว้ด้วย แล้วใส่ตัวเลขบนตาชั่ง' : 'เติมถึงระดับที่เติมทุกวัน ปิดฝา แล้วชั่ง'}</Txt>
        </View>
      </View>
      <View style={{ alignItems: 'center', paddingVertical: 8, borderRadius: R.lg, ...card }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
          <Txt style={{ fontFamily: F.num, fontSize: 50, lineHeight: 62, color: v ? C.text : C.faint }}>{v || suggestion}</Txt>
          <Txt style={{ fontFamily: F.num, fontSize: 20, color: C.sub, marginLeft: 6 }}>g</Txt>
        </View>
        <View style={{ height: 22, justifyContent: 'center' }}>
          {v === '' ? (
            <Txt v="sub">ค่าที่ใช้อยู่</Txt>
          ) : isTare ? (
            invalid ? <Txt style={{ color: C.danger, fontSize: 13 }}>กระบอกเปล่าควรอยู่ระหว่าง 100–600 g</Txt> : null
          ) : cap > 50 ? (
            <Txt v="sub" style={{ color: Math.abs(cap - SPEC.capacityMl) > 90 ? C.sun : C.mint }}>
              จุน้ำ {cap} ml {Math.abs(cap - SPEC.capacityMl) > 90 ? `· ต่างจากค่าเดิม ${SPEC.capacityMl} ml มาก ลองเช็กอีกครั้ง` : ''}
            </Txt>
          ) : (
            <Txt style={{ color: C.danger, fontSize: 13 }}>ต้องหนักกว่ากระบอกเปล่า ({tareN} g)</Txt>
          )}
        </View>
      </View>
      <View style={{ alignItems: 'center' }}>
        <Chip small label={`ใช้ค่าเดิม ${suggestion} g`} onPress={() => setV(String(suggestion))} />
      </View>
      <View style={{ flex: 1 }} />
      <NumPad onKey={(k) => setV((x) => applyKey(x, k, 4))} />
      <View style={{ flexDirection: 'row', gap: 10 }}>
        {!isTare && (
          <Jelly onPress={() => setIsTare(true)} style={{ height: 58, paddingHorizontal: 22, borderRadius: R.lg, backgroundColor: C.soft, alignItems: 'center', justifyContent: 'center' }}>
            <Txt style={{ fontFamily: F.semi, color: C.primaryDark }}>ย้อน</Txt>
          </Jelly>
        )}
        <View style={{ flex: 1 }}>
          <PrimaryButton
            label={isTare ? 'ต่อไป' : doneLabel}
            disabled={invalid}
            onPress={() => (isTare ? setIsTare(false) : onDone({ name: SPEC.model, color: '#FFFFFF', tare: tareN, full: fullN }))}
          />
        </View>
      </View>
    </View>
  );
}

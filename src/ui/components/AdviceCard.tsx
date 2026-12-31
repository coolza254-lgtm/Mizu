import { View } from 'react-native';
import type { Advice } from '../../domain/advisor';
import { fmtTime } from '../../domain/time';
import { C, card, F, R } from '../theme';
import { Txt } from './Txt';

const TONE: Record<Advice['level'], string> = { drink: C.primaryDark, sip: C.mint, wait: C.sub, stop: C.danger, done: C.mint };

/** What to drink right now, why, and how close the last hour is to its limit. */
export function AdviceCard({ advice, target, hasBottle }: { advice: Advice; target: number | null; hasBottle: boolean }) {
  const tone = TONE[advice.level];
  const load = Math.min(1, advice.load / Math.max(1, advice.hourMax));
  return (
    <View style={{ ...card, borderRadius: R.md, padding: 16, gap: 6, borderColor: advice.level === 'stop' ? C.danger : card.borderColor }}>
      {advice.ml > 0 ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <View>
            <Txt v="sub">{advice.title}</Txt>
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 5 }}>
              <Txt style={{ fontFamily: F.num, fontSize: 34, lineHeight: 42, color: tone }}>{advice.ml}</Txt>
              <Txt v="sub">ml</Txt>
            </View>
          </View>
          {hasBottle && (
            <View style={{ alignItems: 'flex-end' }}>
              {target !== null ? (
                <>
                  <Txt v="sub">ดื่มจนตาชั่งเหลือ</Txt>
                  <Txt style={{ fontFamily: F.num, fontSize: 20, lineHeight: 28 }}>{target} g</Txt>
                </>
              ) : (
                <Txt v="sub" style={{ color: C.sun }}>
                  น้ำในกระบอกไม่พอ เติมก่อน
                </Txt>
              )}
            </View>
          )}
        </View>
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <Txt style={{ fontFamily: F.title, fontSize: 18, color: tone, flexShrink: 1 }}>{advice.title}</Txt>
          {advice.nextAt !== null && <Txt style={{ fontFamily: F.semi, color: C.primaryDark }}>ดื่มต่อ {fmtTime(advice.nextAt)}</Txt>}
        </View>
      )}
      <Txt v="sub">{advice.reason}</Txt>
      {advice.load > 20 && (
        <View style={{ gap: 4, marginTop: 2 }}>
          <View style={{ height: 5, borderRadius: 3, backgroundColor: C.soft, overflow: 'hidden' }}>
            <View style={{ height: 5, borderRadius: 3, width: `${load * 100}%`, backgroundColor: load >= 1 ? C.danger : load > 0.75 ? C.sun : C.mint }} />
          </View>
          <Txt v="small">
            ร่างกายกำลังจัดการน้ำ {advice.load} ml{advice.stomach > 20 ? ` (ในกระเพาะ ${advice.stomach})` : ''}
            {advice.clearAt !== null ? ` · หมดราว ${fmtTime(advice.clearAt)}` : ''}
          </Txt>
        </View>
      )}
    </View>
  );
}

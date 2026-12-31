import { View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { C, F, R } from '../theme';
import { Jelly } from './Jelly';
import { Txt } from './Txt';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'del'];

/** Clean tactile keypad: crisp matte white keys with subtle hairlines. */
export function NumPad({ onKey, allowDot = false }: { onKey: (k: string) => void; allowDot?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 8 }}>
      {KEYS.map((k) => {
        if (k === '.' && !allowDot) return <View key={k} style={{ width: '100%', height: 52 }} />;
        return (
          <Jelly
            key={k}
            onPress={() => onKey(k)}
            onLongPress={k === 'del' ? () => onKey('clear') : undefined}
            style={{
              width: '100%',
              height: 52,
              borderRadius: R.md,
              backgroundColor: k === 'del' ? C.soft : C.surface,
              borderWidth: 1,
              borderColor: C.line,
              alignItems: 'center',
              justifyContent: 'center',
            }}
            haptic="light"
          >
            {k === 'del' ? (
              <Svg width={26} height={18} viewBox="0 0 28 20">
                <Path d="M9 1 H25 a2 2 0 0 1 2 2 V17 a2 2 0 0 1 -2 2 H9 L1 10 Z" stroke={C.sub} strokeWidth={2} fill="none" strokeLinejoin="round" />
                <Path d="M13 6 L20 13 M20 6 L13 13" stroke={C.sub} strokeWidth={2} strokeLinecap="round" />
              </Svg>
            ) : (
              <Txt style={{ fontFamily: F.num, fontSize: 24, color: C.text }}>{k}</Txt>
            )}
          </Jelly>
        );
      }).map((el, i) => (
        <View key={i} style={{ width: '31.5%' }}>
          {el}
        </View>
      ))}
    </View>
  );
}

/** Apply a key press to a numeric string. */
export function applyKey(cur: string, k: string, maxLen = 5): string {
  if (k === 'clear') return '';
  if (k === 'del') return cur.slice(0, -1);
  if (k === '.' && cur.includes('.')) return cur;
  if (cur.replace('.', '').length >= maxLen) return cur;
  if (cur === '0' && k !== '.') return k;
  return cur + k;
}

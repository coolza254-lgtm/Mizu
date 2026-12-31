import { Text, TextProps, TextStyle } from 'react-native';
import { C, F } from '../theme';

type Variant = 'title' | 'h2' | 'body' | 'sub' | 'num' | 'bigNum' | 'small';

const styles: Record<Variant, TextStyle> = {
  title: { fontFamily: F.title, fontSize: 24, color: C.text },
  h2: { fontFamily: F.semi, fontSize: 18, color: C.text },
  body: { fontFamily: F.body, fontSize: 15, color: C.text },
  sub: { fontFamily: F.body, fontSize: 13, color: C.sub },
  small: { fontFamily: F.body, fontSize: 11, color: C.sub },
  num: { fontFamily: F.num, fontSize: 18, color: C.text },
  bigNum: { fontFamily: F.num, fontSize: 44, color: C.text, letterSpacing: -0.5 },
};

export function Txt({ v = 'body', style, ...p }: TextProps & { v?: Variant }) {
  return <Text {...p} style={[styles[v], style]} />;
}

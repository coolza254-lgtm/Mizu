import { useEffect, useRef, useState } from 'react';
import { TextStyle, StyleProp } from 'react-native';
import { Txt } from './Txt';

/** Number that counts up/down smoothly when it changes. */
export function CountText({ value, style, format = (n: number) => n.toLocaleString('en-US') }: { value: number; style?: StyleProp<TextStyle>; format?: (n: number) => string }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = Date.now();
    const a = from.current;
    const b = value;
    if (a === b) return;
    let raf = 0;
    const tick = () => {
      const t = Math.min(1, (Date.now() - start) / 800);
      const e = 1 - Math.pow(1 - t, 3);
      const cur = Math.round(a + (b - a) * e);
      setShown(cur);
      from.current = cur;
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return (
    <Txt v="bigNum" style={style}>
      {format(shown)}
    </Txt>
  );
}

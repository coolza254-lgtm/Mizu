import { useEffect, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withSequence, withTiming } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { useApp } from '../../store/useApp';
import { C, F } from '../theme';
import { Txt } from '../components/Txt';

const COLORS = [C.primary, C.mint, C.pink, C.sun, '#A98BFF', C.water];
const DROP = 'M12 2 C12 2 5 10 5 14.5 A7 7 0 0 0 19 14.5 C19 10 12 2 12 2 Z';

function MiniDrop({ color, size }: { color: string; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d={DROP} fill={color} />
    </Svg>
  );
}

/** Droplet flying from (x0,y0) to (x1,y1) on an arc. */
function Flyer({ x0, y0, x1, y1, delay, size, color }: { x0: number; y0: number; x1: number; y1: number; delay: number; size: number; color: string }) {
  const t = useSharedValue(0);
  useEffect(() => {
    t.value = withDelay(delay, withTiming(1, { duration: 750, easing: Easing.inOut(Easing.cubic) }));
  }, []);
  const lift = 80 + Math.random() * 90;
  const st = useAnimatedStyle(() => {
    const p = t.value;
    const x = x0 + (x1 - x0) * p;
    const y = y0 + (y1 - y0) * p - Math.sin(p * Math.PI) * lift;
    return { transform: [{ translateX: x }, { translateY: y }, { scale: 1 - p * 0.5 }], opacity: p < 0.95 ? 1 : (1 - p) * 20 };
  });
  return (
    <Animated.View style={[{ position: 'absolute', left: 0, top: 0 }, st]}>
      <MiniDrop color={color} size={size} />
    </Animated.View>
  );
}

function Confetti({ x, w, h, delay, color, kind }: { x: number; w: number; h: number; delay: number; color: string; kind: number }) {
  const y = useSharedValue(-40);
  const r = useSharedValue(0);
  const sway = useSharedValue(0);
  useEffect(() => {
    y.value = withDelay(delay, withTiming(h + 40, { duration: 2200 + Math.random() * 900, easing: Easing.in(Easing.quad) }));
    r.value = withDelay(delay, withTiming((Math.random() - 0.5) * 720, { duration: 2800 }));
    sway.value = withDelay(delay, withSequence(withTiming(30, { duration: 700 }), withTiming(-30, { duration: 900 }), withTiming(20, { duration: 900 })));
  }, []);
  const st = useAnimatedStyle(() => ({ transform: [{ translateX: x + sway.value }, { translateY: y.value }, { rotate: `${r.value}deg` }] }));
  const size = 12 + (kind % 3) * 5;
  return (
    <Animated.View style={[{ position: 'absolute', left: 0, top: 0 }, st]}>
      {kind % 3 === 0 ? (
        <MiniDrop color={color} size={size + 4} />
      ) : kind % 3 === 1 ? (
        <View style={{ width: size, height: size, borderRadius: size, borderWidth: 2.5, borderColor: color }} />
      ) : (
        <View style={{ width: size * 0.6, height: size, borderRadius: 3, backgroundColor: color }} />
      )}
    </Animated.View>
  );
}

function FloatText({ text, x, y, color }: { text: string; x: number; y: number; color: string }) {
  const t = useSharedValue(0);
  useEffect(() => {
    t.value = withTiming(1, { duration: 1300, easing: Easing.out(Easing.cubic) });
  }, []);
  const st = useAnimatedStyle(() => ({
    opacity: t.value < 0.7 ? 1 : (1 - t.value) / 0.3,
    transform: [{ translateY: y - t.value * 70 }, { scale: 0.7 + Math.min(1, t.value * 4) * 0.35 }],
  }));
  return (
    <Animated.View style={[{ position: 'absolute', left: 0, right: 0, top: 0, alignItems: 'center' }, st]}>
      <Txt style={{ fontFamily: F.title, fontSize: 26, color, marginLeft: x }}>{text}</Txt>
    </Animated.View>
  );
}

/** Global overlay for celebratory/feedback effects triggered via the store. */
export function FxLayer() {
  const fx = useApp((s) => s.fx);
  const reduce = useApp((s) => s.settings.reduceMotion);
  const { width: W, height: H } = useWindowDimensions();
  const [bursts, setBursts] = useState<{ id: number; type: string; ml?: number }[]>([]);

  useEffect(() => {
    if (!fx.seq || fx.type === 'tap') return;
    const b = { id: fx.seq, type: fx.type, ml: fx.ml };
    setBursts((x) => [...x.slice(-3), b]);
    const t = setTimeout(() => setBursts((x) => x.filter((y) => y.id !== b.id)), fx.type === 'goal' ? 3800 : 1800);
    return () => clearTimeout(t);
  }, [fx.seq]);

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {bursts.map((b) => {
        if (b.type === 'drink')
          return (
            <View key={b.id} style={StyleSheet.absoluteFill}>
              {!reduce &&
                Array.from({ length: 12 }, (_, i) => (
                  <Flyer
                    key={i}
                    x0={W * 0.25 + (Math.random() - 0.5) * 40}
                    y0={H * 0.66}
                    x1={W / 2 - 10 + (Math.random() - 0.5) * 60}
                    y1={H * 0.24 + (Math.random() - 0.5) * 40}
                    delay={i * 35}
                    size={12 + (i % 3) * 5}
                    color={i % 4 === 0 ? C.mint : C.water}
                  />
                ))}
              <FloatText text={`+${b.ml ?? ''} ml`} x={0} y={H * 0.4} color={C.primaryDark} />
            </View>
          );
        if (b.type === 'goal')
          return (
            <View key={b.id} style={StyleSheet.absoluteFill}>
              {!reduce &&
                Array.from({ length: 40 }, (_, i) => (
                  <Confetti key={i} x={Math.random() * W} w={W} h={H} delay={Math.random() * 600} color={COLORS[i % COLORS.length]} kind={i} />
                ))}
              <FloatText text="ถึงเป้าแล้ว! 🎉" x={0} y={H * 0.45} color={C.primaryDark} />
            </View>
          );
        if (b.type === 'fill')
          return (
            <View key={b.id} style={StyleSheet.absoluteFill}>
              {!reduce &&
                Array.from({ length: 8 }, (_, i) => (
                  <Flyer key={i} x0={W * 0.25} y0={H * 0.5} x1={W * 0.25 + (i - 4) * 18} y1={H * 0.6} delay={i * 30} size={10 + (i % 3) * 4} color={C.water} />
                ))}
              <FloatText text="เติมน้ำแล้ว" x={0} y={H * 0.42} color={C.primaryDark} />
            </View>
          );
        if (b.type === 'undo') return <FloatText key={b.id} text="ย้อนกลับแล้ว" x={0} y={H * 0.42} color={C.sub} />;
        if (b.type === 'dizzy') return <FloatText key={b.id} text="ค่อยๆ จิบนะ~" x={0} y={H * 0.42} color={C.pink} />;
        return null;
      })}
    </View>
  );
}

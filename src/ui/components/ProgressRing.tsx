import { ReactNode, useEffect } from 'react';
import { View } from 'react-native';
import Animated, { Easing, useAnimatedProps, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import Svg, { Circle, Defs, LinearGradient, Stop } from 'react-native-svg';
import { C } from '../theme';

const ACircle = Animated.createAnimatedComponent(Circle);

/** Progress ring with a marker showing where the plan expects you to be now. */
export function ProgressRing({ size = 260, stroke = 18, pct, planPct, children }: { size?: number; stroke?: number; pct: number; planPct?: number; children?: ReactNode }) {
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const p = useSharedValue(0);
  useEffect(() => {
    p.value = withSpring(Math.min(1, Math.max(0, pct)), { damping: 14, stiffness: 70 });
  }, [pct]);
  const props = useAnimatedProps(() => ({ strokeDashoffset: circ * (1 - p.value) }));
  const over = pct > 1;
  const marker = planPct !== undefined && planPct > 0 && planPct < 1 ? planPct : null;
  const ang = marker !== null ? marker * 2 * Math.PI - Math.PI / 2 : 0;

  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={{ position: 'absolute' }}>
        <Defs>
          <LinearGradient id="rg" x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor={over ? C.mint : '#8FD3FF'} />
            <Stop offset="1" stopColor={over ? '#3CC9A4' : C.waterDeep} />
          </LinearGradient>
        </Defs>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={C.soft} strokeWidth={stroke} fill="none" />
        <ACircle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke="url(#rg)"
          strokeWidth={stroke}
          strokeLinecap="round"
          fill="none"
          strokeDasharray={`${circ} ${circ}`}
          animatedProps={props}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
        {marker !== null && (
          <Circle
            cx={size / 2 + r * Math.cos(ang)}
            cy={size / 2 + r * Math.sin(ang)}
            r={stroke / 2 - 3}
            fill={C.bg}
            stroke={C.sun}
            strokeWidth={3}
          />
        )}
      </Svg>
      {children}
    </View>
  );
}

/** Animated count-up number. */
export function useCountUp(target: number, duration = 700) {
  const v = useSharedValue(target);
  useEffect(() => {
    v.value = withTiming(target, { duration, easing: Easing.out(Easing.cubic) });
  }, [target]);
  return v;
}

import { useEffect, useState } from 'react';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, Ellipse, G, LinearGradient, Path, Stop } from 'react-native-svg';

export type Mood = 'normal' | 'happy' | 'thirsty' | 'dizzy' | 'sleepy';
export type DropAction = 'jump' | 'gulp' | 'clap' | 'dance' | 'dizzy' | 'shrink' | null;

const DARK = '#1F3A57';
export const DROP_PATH = 'M100 10 C100 10 28 92 28 142 A72 72 0 0 0 172 142 C172 92 100 10 100 10 Z';

function Eyes({ mood, blink }: { mood: Mood; blink: boolean }) {
  if (mood === 'happy')
    return (
      <G stroke={DARK} strokeWidth={6} strokeLinecap="round" fill="none">
        <Path d="M64 140 Q75 126 86 140" />
        <Path d="M114 140 Q125 126 136 140" />
      </G>
    );
  if (mood === 'sleepy' || blink)
    return (
      <G stroke={DARK} strokeWidth={5} strokeLinecap="round" fill="none">
        <Path d="M65 138 Q75 145 85 138" />
        <Path d="M115 138 Q125 145 135 138" />
      </G>
    );
  if (mood === 'dizzy')
    return (
      <G stroke={DARK} strokeWidth={4} strokeLinecap="round" fill="none">
        <Path d="M75 136 m-3 0 a3 3 0 1 1 6 0 a6 6 0 1 1 -12 0 a9 9 0 1 1 18 0" />
        <Path d="M125 136 m-3 0 a3 3 0 1 1 6 0 a6 6 0 1 1 -12 0 a9 9 0 1 1 18 0" />
      </G>
    );
  if (mood === 'thirsty')
    return (
      <G>
        <Ellipse cx={75} cy={140} rx={7} ry={7} fill={DARK} />
        <Ellipse cx={125} cy={140} rx={7} ry={7} fill={DARK} />
        <Path d="M64 132 L86 136" stroke={DARK} strokeWidth={4} strokeLinecap="round" />
        <Path d="M136 132 L114 136" stroke={DARK} strokeWidth={4} strokeLinecap="round" />
      </G>
    );
  return (
    <G>
      <Ellipse cx={75} cy={138} rx={8} ry={10} fill={DARK} />
      <Ellipse cx={125} cy={138} rx={8} ry={10} fill={DARK} />
      <Circle cx={78} cy={134} r={3} fill="#fff" />
      <Circle cx={128} cy={134} r={3} fill="#fff" />
    </G>
  );
}

function Mouth({ mood, open }: { mood: Mood; open: boolean }) {
  if (open || mood === 'happy')
    return (
      <G>
        <Path d="M84 160 Q100 186 116 160 Z" fill={DARK} />
        <Path d="M92 172 Q100 180 108 172 Q100 168 92 172 Z" fill="#FF8FA8" />
      </G>
    );
  if (mood === 'thirsty') return <Path d="M90 168 Q95 162 100 168 Q105 174 110 168" stroke={DARK} strokeWidth={4} fill="none" strokeLinecap="round" />;
  if (mood === 'dizzy') return <Path d="M86 166 Q93 160 100 166 Q107 172 114 166" stroke={DARK} strokeWidth={4} fill="none" strokeLinecap="round" />;
  if (mood === 'sleepy') return <Ellipse cx={100} cy={166} rx={5} ry={4} fill={DARK} />;
  return <Path d="M88 160 Q100 172 112 160" stroke={DARK} strokeWidth={5} fill="none" strokeLinecap="round" />;
}

export function DropArt({ size = 160, mood = 'normal', blink = false, open = false }: { size?: number; mood?: Mood; blink?: boolean; open?: boolean }) {
  const top = mood === 'thirsty' ? '#A9DCFF' : '#8FD3FF';
  const bottom = mood === 'thirsty' ? '#6DB8EE' : '#3FA2F2';
  return (
    <Svg width={size} height={size * 1.1} viewBox="0 0 200 220">
      <Defs>
        <LinearGradient id="dg" x1="0" y1="0" x2="0.4" y2="1">
          <Stop offset="0" stopColor={top} />
          <Stop offset="1" stopColor={bottom} />
        </LinearGradient>
      </Defs>
      <Ellipse cx={100} cy={212} rx={52} ry={7} fill="#3E8BD6" opacity={0.12} />
      <Path d={DROP_PATH} fill="url(#dg)" />
      <Path d="M58 118 Q60 84 88 52" stroke="#fff" strokeWidth={10} strokeLinecap="round" fill="none" opacity={0.55} />
      <Circle cx={54} cy={140} r={6} fill="#fff" opacity={0.5} />
      <Ellipse cx={60} cy={160} rx={11} ry={6} fill="#FF9FB8" opacity={mood === 'thirsty' ? 0.2 : 0.55} />
      <Ellipse cx={140} cy={160} rx={11} ry={6} fill="#FF9FB8" opacity={mood === 'thirsty' ? 0.2 : 0.55} />
      <Eyes mood={mood} blink={blink} />
      <Mouth mood={mood} open={open} />
      {mood === 'thirsty' && <Path d="M150 96 C150 96 140 110 140 116 A10 10 0 0 0 160 116 C160 110 150 96 150 96 Z" fill="#CDEBFF" />}
      {mood === 'sleepy' && (
        <G>
          <Path d="M150 70 h14 l-14 14 h14" stroke={DARK} strokeWidth={3} fill="none" strokeLinejoin="round" opacity={0.6} />
          <Path d="M168 46 h10 l-10 10 h10" stroke={DARK} strokeWidth={3} fill="none" strokeLinejoin="round" opacity={0.4} />
        </G>
      )}
    </Svg>
  );
}

/** The living mascot: breathes, blinks, and reacts to actions. */
export function Drop({ size = 160, mood = 'normal', action, actionKey = 0, reduceMotion = false }: { size?: number; mood?: Mood; action?: DropAction; actionKey?: number; reduceMotion?: boolean }) {
  const [blink, setBlink] = useState(false);
  const [open, setOpen] = useState(false);
  const breath = useSharedValue(1);
  const y = useSharedValue(0);
  const rot = useSharedValue(0);
  const sx = useSharedValue(1);
  const sy = useSharedValue(1);

  useEffect(() => {
    if (reduceMotion) return;
    breath.value = withRepeat(withTiming(1.03, { duration: 1600, easing: Easing.inOut(Easing.sin) }), -1, true);
    let alive = true;
    const loop = () => {
      if (!alive) return;
      setBlink(true);
      setTimeout(() => alive && setBlink(false), 130);
      setTimeout(loop, 2500 + Math.random() * 3000);
    };
    const t = setTimeout(loop, 2000);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [reduceMotion]);

  useEffect(() => {
    if (!action || !actionKey || reduceMotion) return;
    const squash = () => {
      sx.value = withSequence(withTiming(1.15, { duration: 120 }), withSpring(1, { damping: 5 }));
      sy.value = withSequence(withTiming(0.85, { duration: 120 }), withSpring(1, { damping: 5 }));
    };
    if (action === 'jump' || action === 'clap') {
      squash();
      y.value = withSequence(withDelay(110, withTiming(-size * 0.22, { duration: 220, easing: Easing.out(Easing.quad) })), withSpring(0, { damping: 7, stiffness: 160 }));
      if (action === 'clap') rot.value = withSequence(withTiming(-6, { duration: 90 }), withRepeat(withTiming(6, { duration: 120 }), 4, true), withTiming(0, { duration: 90 }));
    } else if (action === 'gulp') {
      setOpen(true);
      setTimeout(() => setOpen(false), 700);
      sx.value = withSequence(withTiming(1.08, { duration: 140 }), withTiming(0.95, { duration: 140 }), withTiming(1.06, { duration: 140 }), withSpring(1));
      sy.value = withSequence(withTiming(0.94, { duration: 140 }), withTiming(1.05, { duration: 140 }), withTiming(0.96, { duration: 140 }), withSpring(1));
      y.value = withSequence(withDelay(420, withTiming(-size * 0.15, { duration: 200 })), withSpring(0, { damping: 7 }));
    } else if (action === 'dance') {
      rot.value = withSequence(withRepeat(withSequence(withTiming(-10, { duration: 160 }), withTiming(10, { duration: 160 })), 4), withTiming(0, { duration: 160 }));
      y.value = withRepeat(withSequence(withTiming(-size * 0.12, { duration: 160 }), withTiming(0, { duration: 160 })), 4);
    } else if (action === 'dizzy') {
      rot.value = withSequence(withRepeat(withSequence(withTiming(-8, { duration: 260 }), withTiming(8, { duration: 260 })), 3), withTiming(0, { duration: 200 }));
    } else if (action === 'shrink') {
      sx.value = withSequence(withTiming(0.9, { duration: 160 }), withSpring(1, { damping: 6 }));
      sy.value = withSequence(withTiming(0.9, { duration: 160 }), withSpring(1, { damping: 6 }));
    }
  }, [actionKey]);

  const st = useAnimatedStyle(() => ({
    transform: [
      { translateY: y.value },
      { rotate: `${rot.value}deg` },
      { scaleX: sx.value * (2 - breath.value) },
      { scaleY: sy.value * breath.value },
    ],
  }));

  return (
    <Animated.View style={[{ width: size, height: size * 1.1, transformOrigin: 'bottom' }, st]}>
      <DropArt size={size} mood={mood} blink={blink} open={open} />
    </Animated.View>
  );
}

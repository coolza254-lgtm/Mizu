import { useEffect, useState } from 'react';
import { View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSpring, withTiming } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { C } from '../theme';

type Props = { level: number; color?: string; width?: number; height?: number; bubbleKey?: number; reduceMotion?: boolean };

function Bubble({ i, h, w }: { i: number; h: number; w: number }) {
  const y = useSharedValue(0);
  const o = useSharedValue(0.9);
  useEffect(() => {
    y.value = withDelay(i * 70, withTiming(-h * 0.8, { duration: 900 + i * 60, easing: Easing.out(Easing.quad) }));
    o.value = withDelay(i * 70 + 500, withTiming(0, { duration: 500 }));
  }, []);
  const st = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }], opacity: o.value }));
  const size = 4 + ((i * 7) % 6);
  return (
    <Animated.View
      style={[
        { position: 'absolute', bottom: 6, left: ((i * 37) % (w - 16)) + 4, width: size, height: size, borderRadius: size, borderWidth: 1.5, borderColor: '#fff' },
        st,
      ]}
    />
  );
}

/** Bottle with an animated water level and a moving wave on top. */
export function BottleView({ level, color = C.primary, width = 86, height = 150, bubbleKey = 0, reduceMotion }: Props) {
  const lv = useSharedValue(level);
  const wave = useSharedValue(0);
  const [bubbles, setBubbles] = useState(0);
  useEffect(() => {
    lv.value = withSpring(Math.max(0, Math.min(1, level)), { damping: 13, stiffness: 60 });
  }, [level]);
  useEffect(() => {
    if (reduceMotion) return;
    wave.value = withRepeat(withTiming(1, { duration: 2200, easing: Easing.linear }), -1, false);
  }, [reduceMotion]);
  useEffect(() => {
    if (bubbleKey) setBubbles(bubbleKey);
  }, [bubbleKey]);

  const bodyH = height - 26;
  const waterSt = useAnimatedStyle(() => ({ height: Math.max(0, lv.value * (bodyH - 8)) + 4 }));
  const waveSt = useAnimatedStyle(() => ({ transform: [{ translateX: -wave.value * width }] }));
  const wavePath = (() => {
    const w = width;
    let d = `M0 6`;
    for (let k = 0; k < 4; k++) d += ` Q${w * (k * 0.5 + 0.125)} 0 ${w * (k * 0.5 + 0.25)} 6 T${w * (k * 0.5 + 0.5)} 6`;
    return d + ` V14 H0 Z`;
  })();

  return (
    <View style={{ width, height, alignItems: 'center' }}>
      {/* cap */}
      <View style={{ width: width * 0.42, height: 16, borderRadius: 6, backgroundColor: color, opacity: 0.9 }} />
      <View style={{ width: width * 0.5, height: 8, backgroundColor: color, opacity: 0.35, borderBottomLeftRadius: 4, borderBottomRightRadius: 4 }} />
      {/* body */}
      <View
        style={{
          marginTop: 2,
          width,
          height: bodyH,
          borderRadius: 24,
          borderWidth: 3,
          borderColor: color,
          backgroundColor: '#fff',
          overflow: 'hidden',
          justifyContent: 'flex-end',
        }}
      >
        <Animated.View style={[{ width: '100%', backgroundColor: C.water }, waterSt]}>
          <Animated.View style={[{ position: 'absolute', top: -10, left: 0, width: width * 2, height: 14 }, waveSt]}>
            <Svg width={width * 2} height={14}>
              <Path d={wavePath} fill={C.water} />
            </Svg>
          </Animated.View>
          <View style={{ position: 'absolute', left: 8, top: 10, bottom: 10, width: 6, borderRadius: 3, backgroundColor: '#fff', opacity: 0.35 }} />
        </Animated.View>
        {bubbles > 0 && (
          <View key={bubbles} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, top: 0 }} pointerEvents="none">
            {Array.from({ length: 9 }, (_, i) => (
              <Bubble key={i} i={i} h={bodyH} w={width} />
            ))}
          </View>
        )}
      </View>
    </View>
  );
}

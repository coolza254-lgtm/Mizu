import { useEffect } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { CAM, fillHeight, projectY } from '../../bottle3d/profile';
import { C, F } from '../theme';
import { Txt } from './Txt';

const FRONT_Z = 3.3;

/** Scale beside the 3D bottle: a tick per 100 ml and a pointer that follows the waterline. */
export function LevelMarker({ level, capacity, centerX, height, visible = true, target = null }: { level: number; /** suggested level after drinking */ target?: number | null; capacity: number; centerX: number; height: number; visible?: boolean }) {
  const bodyHalf = ((height / 2) * 3.65) / CAM.half;
  const yFor = (f: number) => projectY(fillHeight(f), FRONT_Z) * height;
  const y = useSharedValue(yFor(level));
  const o = useSharedValue(visible ? 1 : 0);
  const to = yFor(level);
  useEffect(() => {
    y.value = withSpring(to, { damping: 14, stiffness: 60 });
  }, [to, y]);
  useEffect(() => {
    o.value = withTiming(visible ? 1 : 0, { duration: 350 });
  }, [visible, o]);
  const pointer = useAnimatedStyle(() => ({ transform: [{ translateY: y.value - 12 }] }));
  const fade = useAnimatedStyle(() => ({ opacity: o.value }));
  const ticks = [];
  for (let ml = 100; ml < capacity * 0.97; ml += 100) ticks.push(ml);

  return (
    <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 0, right: 0, height }, fade]}>
      {ticks.map((ml) => (
        <View key={ml} style={{ position: 'absolute', left: centerX - bodyHalf - 40, width: 32, top: yFor(ml / capacity) - 8, height: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 5 }}>
          <Txt style={{ fontFamily: F.numMed, fontSize: 10, lineHeight: 16, color: C.faint }}>{ml}</Txt>
          <View style={{ width: 7, height: 1.5, borderRadius: 1, backgroundColor: C.faint }} />
        </View>
      ))}
      {target !== null && (
        <View style={{ position: 'absolute', left: centerX - bodyHalf * 0.8, width: bodyHalf * 1.8 + 60, top: yFor(target) - 9, height: 18, flexDirection: 'row', alignItems: 'center' }}>
          <View style={{ width: bodyHalf * 1.6, flexDirection: 'row', justifyContent: 'space-between' }}>
            {Array.from({ length: 11 }, (_, i) => (
              <View key={i} style={{ width: 6, height: 2, borderRadius: 1, backgroundColor: C.white, opacity: 0.9 }} />
            ))}
          </View>
          <Txt style={{ marginLeft: bodyHalf * 0.2 + 6, fontFamily: F.semi, fontSize: 11, lineHeight: 18, color: C.mint }}>ถึงตรงนี้</Txt>
        </View>
      )}
      <Animated.View style={[{ position: 'absolute', left: centerX + bodyHalf + 4, top: 0, height: 24, flexDirection: 'row', alignItems: 'center' }, pointer]}>
        <View style={{ width: 0, height: 0, borderTopWidth: 5, borderBottomWidth: 5, borderRightWidth: 7, borderTopColor: 'transparent', borderBottomColor: 'transparent', borderRightColor: C.primaryDark }} />
        <View style={{ width: 18, height: 1.5, backgroundColor: C.primaryDark }} />
      </Animated.View>
    </Animated.View>
  );
}

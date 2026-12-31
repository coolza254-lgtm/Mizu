import * as Haptics from 'expo-haptics';
import { ReactNode } from 'react';
import { Pressable, StyleProp, ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated';

type Props = {
  onPress?: () => void;
  onLongPress?: () => void;
  onPressOut?: () => void;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
  disabled?: boolean;
  haptic?: 'light' | 'medium' | 'none';
  /** squash amount */
  depth?: number;
  hitSlop?: number;
};

/** Pressable with a jelly squash & stretch + haptic tick. Used for every button. */
export function Jelly({ onPress, onLongPress, onPressOut, style, children, disabled, haptic = 'light', depth = 0.9, hitSlop }: Props) {
  const sx = useSharedValue(1);
  const sy = useSharedValue(1);
  const a = useAnimatedStyle(() => ({ transform: [{ scaleX: sx.value }, { scaleY: sy.value }] }));

  return (
    <Pressable
      hitSlop={hitSlop}
      disabled={disabled}
      onPressIn={() => {
        sx.value = withTiming(1 + (1 - depth) * 0.5, { duration: 90 });
        sy.value = withTiming(depth, { duration: 90 });
        if (haptic !== 'none') Haptics.impactAsync(haptic === 'medium' ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      }}
      onPressOut={() => {
        onPressOut?.();
        sx.value = withSequence(withSpring(0.96, { damping: 6, stiffness: 400 }), withSpring(1, { damping: 8, stiffness: 220 }));
        sy.value = withSequence(withSpring(1.06, { damping: 6, stiffness: 400 }), withSpring(1, { damping: 8, stiffness: 220 }));
      }}
      onPress={onPress}
      onLongPress={onLongPress}
    >
      <Animated.View style={[style, a, disabled && { opacity: 0.45 }]}>{children}</Animated.View>
    </Pressable>
  );
}

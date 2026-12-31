import { ReactNode, useEffect, useRef } from 'react';
import { StyleProp, Switch, View, ViewStyle } from 'react-native';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';
import { C, card, F, R } from '../theme';
import { IconUndo } from './Icons';
import { Jelly } from './Jelly';
import { Txt } from './Txt';

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ borderRadius: R.md, padding: 16 }, card, style]}>{children}</View>;
}

export function Chip({ label, onPress, active, color = C.primary, small }: { label: string; onPress?: () => void; active?: boolean; color?: string; small?: boolean }) {
  return (
    <Jelly
      onPress={onPress}
      style={{
        paddingHorizontal: small ? 13 : 16,
        height: small ? 34 : 40,
        borderRadius: R.pill,
        backgroundColor: active ? color : C.surface,
        borderWidth: 1,
        borderColor: active ? color : C.line,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Txt style={{ fontFamily: F.semi, fontSize: small ? 13 : 14, color: active ? C.white : C.text }}>{label}</Txt>
    </Jelly>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <View style={{ flexDirection: 'row', backgroundColor: C.soft, borderRadius: R.pill, padding: 4 }}>
      {options.map((o) => {
        const active = value === o.value;
        return (
          <View key={o.value} style={{ flex: 1 }}>
            <Jelly
              onPress={() => onChange(o.value)}
              style={{
                height: 36,
                borderRadius: R.pill,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: active ? C.surface : 'transparent',
                borderWidth: active ? 1 : 0,
                borderColor: active ? C.line : 'transparent',
              }}
            >
              <Txt style={{ fontFamily: F.semi, fontSize: 13.5, color: active ? C.primary : C.sub }}>{o.label}</Txt>
            </Jelly>
          </View>
        );
      })}
    </View>
  );
}

/** -/+ stepper with press-and-hold repeat. */
export function Stepper({ value, onChange, step = 1, min = -Infinity, max = Infinity, format = (n: number) => String(n) }: { value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number; format?: (n: number) => string }) {
  const ref = useRef(value);
  ref.current = value;
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const bump = (d: number) => onChange(Math.min(max, Math.max(min, ref.current + d)));
  const stop = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  };
  useEffect(() => stop, []);
  // a plain function, not a component: a component defined here would remount on every change and break press-and-hold
  const btn = (d: number, label: string) => (
    <Jelly
      onPress={() => bump(d)}
      onLongPress={() => {
        timer.current = setInterval(() => bump(d), 90);
      }}
      onPressOut={stop}
      style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: C.soft, alignItems: 'center', justifyContent: 'center' }}
    >
      <Txt style={{ fontFamily: F.num, fontSize: 20, color: C.primary, marginTop: -2 }}>
        {label}
      </Txt>
    </Jelly>
  );
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      {btn(-step, '−')}
      <Txt v="num" style={{ minWidth: 64, textAlign: 'center' }}>
        {format(value)}
      </Txt>
      {btn(step, '+')}
    </View>
  );
}

export function Row({ label, sub, right, onPress }: { label: string; sub?: string; right?: ReactNode; onPress?: () => void }) {
  const body = (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 12, gap: 12 }}>
      <View style={{ flex: 1 }}>
        <Txt>{label}</Txt>
        {sub ? <Txt v="sub">{sub}</Txt> : null}
      </View>
      {right}
    </View>
  );
  return onPress ? (
    <Jelly onPress={onPress} depth={0.97}>
      {body}
    </Jelly>
  ) : (
    body
  );
}

export function Toggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return <Switch value={value} onValueChange={onChange} trackColor={{ true: C.primary, false: 'rgba(30,36,33,0.16)' }} thumbColor={C.white} />;
}

export function Divider() {
  return <View style={{ height: 1, backgroundColor: C.line }} />;
}

export function UndoBar({ label, onUndo, onHide }: { label: string; onUndo: () => void; onHide: () => void }) {
  useEffect(() => {
    const t = setTimeout(onHide, 5000);
    return () => clearTimeout(t);
  }, [label]);
  return (
    <Animated.View
      entering={FadeInDown.springify().damping(14)}
      exiting={FadeOutDown}
      style={{
        position: 'absolute',
        left: 18,
        right: 18,
        bottom: 16,
        backgroundColor: C.text,
        borderRadius: R.pill,
        paddingLeft: 20,
        paddingRight: 6,
        height: 52,
        flexDirection: 'row',
        alignItems: 'center',
      }}
    >
      <Txt style={{ color: C.white, flex: 1, fontFamily: F.semi, fontSize: 14 }}>{label}</Txt>
      <Jelly onPress={onUndo} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, height: 38, borderRadius: R.pill, backgroundColor: 'rgba(255,255,255,0.14)' }}>
        <IconUndo color={C.white} />
        <Txt style={{ color: C.white, fontFamily: F.semi, fontSize: 13 }}>ย้อนกลับ</Txt>
      </Jelly>
    </Animated.View>
  );
}

export function PrimaryButton({
  label,
  onPress,
  color = C.primary,
  textColor = C.white,
  icon,
  disabled,
  onLongPress,
  style,
}: {
  label: string;
  onPress?: () => void;
  color?: string;
  textColor?: string;
  icon?: ReactNode;
  disabled?: boolean;
  onLongPress?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Jelly
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled}
      haptic="medium"
      style={[
        {
          height: 54,
          borderRadius: R.md,
          backgroundColor: color,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 10,
        },
        style,
      ]}
    >
      {icon}
      <Txt style={{ color: textColor, fontFamily: F.title, fontSize: 16.5 }}>{label}</Txt>
    </Jelly>
  );
}

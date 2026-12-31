import { Redirect, Tabs } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useApp } from '../../store/useApp';
import { IconBottle, IconGear, IconHome, IconStats } from '../../ui/components/Icons';
import { Jelly } from '../../ui/components/Jelly';
import { Txt } from '../../ui/components/Txt';
import { C, F } from '../../ui/theme';

const TAB_META = {
  index: { label: 'วันนี้', Icon: IconHome },
  stats: { label: 'สถิติ', Icon: IconStats },
  bottles: { label: 'กระบอก', Icon: IconBottle },
  settings: { label: 'ตั้งค่า', Icon: IconGear },
} as const;

type TabName = keyof typeof TAB_META;

/** Quiet 4-tab Warm Mist navigation bar (no duplicate camera button). */
function MinimalTabBar({
  state,
  emitter,
  navigateToTab,
  insets,
}: {
  state: any;
  emitter: any;
  navigateToTab: (routeKey: string) => void;
  insets: { bottom: number };
}) {
  return (
    <View style={[styles.barWrap, { paddingBottom: Math.max(insets.bottom, 8) }]}>
      <View style={styles.barInner}>
        {state.routes.map((route: any, idx: number) => {
          const name = route.name as TabName;
          const meta = TAB_META[name];
          if (!meta) return null;
          const focused = state.index === idx;
          const color = focused ? C.primary : C.faint;
          const { Icon, label } = meta;
          return (
            <View key={route.key} style={{ flex: 1 }}>
              <Jelly
                depth={0.94}
                haptic="light"
                onPress={() => {
                  const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
                  if (!focused && !event.defaultPrevented) {
                    navigateToTab(route.key);
                  }
                }}
                style={styles.tabItem}
              >
                <Icon size={21} color={color} filled={focused} />
                <Txt style={[styles.tabLabel, { color, fontFamily: focused ? F.semi : F.body }]}>{label}</Txt>
              </Jelly>
            </View>
          );
        })}
      </View>
    </View>
  );
}

export default function TabsLayout() {
  const onboarded = useApp((s) => s.settings.onboarded);
  if (!onboarded) return <Redirect href="/onboarding" />;
  return (
    <Tabs
      tabBar={(props) => <MinimalTabBar {...props} />}
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: C.bg },
        animation: 'fade',
      }}
    >
      <Tabs.Screen name="index" />
      <Tabs.Screen name="stats" />
      <Tabs.Screen name="bottles" />
      <Tabs.Screen name="settings" />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  barWrap: {
    backgroundColor: C.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.line,
    paddingTop: 6,
  },
  barInner: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 52,
    paddingHorizontal: 10,
  },
  tabItem: {
    alignItems: 'center',
    justifyContent: 'center',
    height: 48,
    gap: 3,
  },
  tabLabel: {
    fontSize: 11,
    lineHeight: 14,
  },
});

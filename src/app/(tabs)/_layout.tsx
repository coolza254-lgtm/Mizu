import { Redirect, router, Tabs } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { currentBottle, useApp } from '../../store/useApp';
import { IconBottle, IconCamera, IconGear, IconHome, IconStats } from '../../ui/components/Icons';
import { Jelly } from '../../ui/components/Jelly';
import { isNativeScaleScannerAvailable } from '../../ui/components/NativeScaleScanner';
import { Txt } from '../../ui/components/Txt';
import { C, F } from '../../ui/theme';

const TAB_META = {
  index: { label: 'วันนี้', Icon: IconHome },
  stats: { label: 'สถิติ', Icon: IconStats },
  bottles: { label: 'กระบอก', Icon: IconBottle },
  settings: { label: 'ตั้งค่า', Icon: IconGear },
} as const;

type TabName = keyof typeof TAB_META;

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
  const canScan = isNativeScaleScannerAvailable();
  const st = useApp();
  const bottle = currentBottle(st);

  const openQuickScan = () => {
    router.push({
      pathname: canScan ? '/scan' : '/weigh',
      params: { mode: 'weigh', ...(bottle ? { bottleId: String(bottle.id) } : {}) },
    });
  };

  const renderTab = (route: any, idx: number) => {
    const name = route.name as TabName;
    const meta = TAB_META[name];
    if (!meta) return null;
    const focused = state.index === idx;
    const color = focused ? C.text : C.faint;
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
          <Txt style={[styles.tabLabel, { color }]}>{label}</Txt>
        </Jelly>
      </View>
    );
  };

  const routes = state.routes;
  const left = routes.slice(0, 2);
  const right = routes.slice(2);

  return (
    <View style={[styles.barWrap, { paddingBottom: Math.max(insets.bottom, 6) }]}>
      <View style={styles.barInner}>
        {left.map((r: any, i: number) => renderTab(r, i))}

        {/* Quiet inline camera button — sits cleanly inside the bar plane */}
        <View style={styles.centerSlot}>
          <Jelly haptic="medium" depth={0.9} onPress={openQuickScan} style={styles.scanBtn}>
            <IconCamera size={20} color="#061220" />
          </Jelly>
        </View>

        {right.map((r: any, i: number) => renderTab(r, i + 2))}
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
    backgroundColor: '#0A131F',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.09)',
    paddingTop: 6,
  },
  barInner: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 54,
    paddingHorizontal: 8,
  },
  tabItem: {
    alignItems: 'center',
    justifyContent: 'center',
    height: 50,
    gap: 3,
  },
  tabLabel: {
    fontFamily: F.semi,
    fontSize: 10.5,
    lineHeight: 14,
  },
  centerSlot: {
    width: 60,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scanBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: C.text,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

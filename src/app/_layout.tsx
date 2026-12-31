import { K2D_400Regular, K2D_500Medium, K2D_600SemiBold, K2D_700Bold } from '@expo-google-fonts/k2d';
import * as Notifications from 'expo-notifications';
import { useFonts } from 'expo-font';
import { router, Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { AppState, View } from 'react-native';
import { configureNotifications, handleAction, rescheduleAll } from '../services/notifications';
import { useUpdateStore } from '../services/updateStore';
import { setRescheduleHook, useApp } from '../store/useApp';
import { isNativeScaleScannerAvailable } from '../ui/components/NativeScaleScanner';
import { UpdateModal } from '../ui/components/UpdateModal';
import { FxLayer } from '../ui/fx/FxLayer';
import { C } from '../ui/theme';

SplashScreen.preventAutoHideAsync().catch(() => {});

export default function RootLayout() {
  const [fontsLoaded] = useFonts({ K2D_400Regular, K2D_500Medium, K2D_600SemiBold, K2D_700Bold });
  const ready = useApp((s) => s.ready);
  const [booted, setBooted] = useState(false);
  const lastResponse = Notifications.useLastNotificationResponse();

  useEffect(() => {
    setRescheduleHook(() => {
      rescheduleAll();
    });
    useApp.getState().init();
    configureNotifications().then(() => rescheduleAll());
    setBooted(true);
    const updateTimer = setTimeout(() => {
      useUpdateStore.getState().checkQuietly();
    }, 2000);
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') {
        useApp.getState().refresh();
        rescheduleAll();
        useUpdateStore.getState().resumeAfterPermission();
      }
    });
    return () => {
      clearTimeout(updateTimer);
      sub.remove();
    };
  }, []);

  useEffect(() => {
    if (fontsLoaded && ready) SplashScreen.hideAsync().catch(() => {});
  }, [fontsLoaded, ready]);

  // notification taps / action buttons while the app is alive
  useEffect(() => {
    if (!lastResponse || !booted) return;
    const req = lastResponse.notification.request;
    handleAction(lastResponse.actionIdentifier, req.content.data as any, req.identifier).then((r) => {
      useApp.getState().refresh();
      if (r === 'open-weigh') router.push(isNativeScaleScannerAvailable() ? '/scan' : '/weigh');
      Notifications.clearLastNotificationResponseAsync?.().catch(() => {});
    });
  }, [lastResponse, booted]);

  if (!fontsLoaded || !ready) return <View style={{ flex: 1, backgroundColor: C.bg }} />;

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: C.bg }, animation: 'fade_from_bottom' }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="weigh" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
        <Stack.Screen name="scan" options={{ presentation: 'fullScreenModal', animation: 'fade' }} />
        <Stack.Screen name="bottle-edit" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
        <Stack.Screen name="onboarding" options={{ gestureEnabled: false, animation: 'fade' }} />
      </Stack>
      <FxLayer />
      <UpdateModal />
    </View>
  );
}

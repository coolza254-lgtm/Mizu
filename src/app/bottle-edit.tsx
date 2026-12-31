import { router } from 'expo-router';
import { ScrollView, View } from 'react-native';
import * as repo from '../db/repo';
import { currentBottle, useApp } from '../store/useApp';
import { BottleWizard } from '../ui/components/BottleWizard';
import { IconClose } from '../ui/components/Icons';
import { Jelly } from '../ui/components/Jelly';
import { Screen } from '../ui/components/Screen';
import { Txt } from '../ui/components/Txt';
import { C } from '../ui/theme';

export default function BottleEdit() {
  const st = useApp();
  const existing = currentBottle(st);
  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));

  return (
    <Screen edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, padding: 20, gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Txt v="title">ตั้งค่ากระบอก</Txt>
          <Jelly onPress={close} style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: C.soft, alignItems: 'center', justifyContent: 'center' }}>
            <IconClose color={C.text} />
          </Jelly>
        </View>
        <BottleWizard
          initial={existing ?? undefined}
          onDone={(b) => {
            let id: number;
            if (existing) {
              id = existing.id;
              // a new full weight means the bottle was just filled and weighed
              repo.updateBottle(id, b.full !== existing.full ? { ...b, current: b.full } : b);
            } else id = repo.addBottle(b);
            st.setSettings({ lastBottleId: id, bottleReady: true });
            st.emit('fill');
            close();
          }}
        />
      </ScrollView>
    </Screen>
  );
}

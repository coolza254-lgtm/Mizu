import { Modal, StyleSheet, View } from 'react-native';
import { formatBytes, isInAppUpdaterAvailable } from '../../services/updater';
import { useUpdateStore } from '../../services/updateStore';
import { C, F, R } from '../theme';
import { PrimaryButton } from './Bits';
import { Jelly } from './Jelly';
import { Txt } from './Txt';

/** Clean Warm Mist in-app update sheet with live download progress and 1-tap native install. */
export function UpdateModal() {
  const {
    available,
    modalOpen,
    phase,
    progress,
    downloaded,
    total,
    errorMsg,
    closeModal,
    startUpdate,
    requestPermissionAndResume,
    cancelDownload,
  } = useUpdateStore();

  if (!available || !modalOpen) return null;

  const pct = Math.round(progress * 100);
  const canInApp = isInAppUpdaterAvailable() && available.isApk;
  const isBusy = phase === 'downloading';

  return (
    <Modal visible transparent animationType="fade" onRequestClose={closeModal}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          {/* Header */}
          <View style={styles.header}>
            <View style={styles.badge}>
              <Txt style={styles.badgeText}>เวอร์ชันใหม่ v{available.latest}</Txt>
            </View>
            <Txt style={styles.curText}>ปัจจุบัน v{available.current}</Txt>
          </View>

          <Txt style={styles.title}>
            {phase === 'downloading'
              ? 'กำลังดาวน์โหลดอัปเดต...'
              : phase === 'needs_permission'
                ? 'เปิดสิทธิ์ติดตั้งอัปเดต'
                : phase === 'installing'
                  ? 'พร้อมติดตั้งอัปเดตแล้ว'
                  : 'มีอัปเดตใหม่ของ Mizu'}
          </Txt>

          {phase === 'idle' && (
            <Txt style={styles.desc}>
              {available.notes
                ? available.notes.slice(0, 240)
                : canInApp
                  ? 'แตะอัปเดตเพื่อดาวน์โหลดและติดตั้งทับของเดิมในแอปทันที ข้อมูลการดื่มน้ำทั้งหมดจะยังอยู่ครบ'
                  : 'แตะดาวน์โหลดเพื่อติดตั้งเวอร์ชันใหม่ทับของเดิมได้เลย'}
            </Txt>
          )}

          {phase === 'downloading' && (
            <View style={styles.progressWrap}>
              <View style={styles.track}>
                <View style={[styles.fill, { width: `${Math.max(4, pct)}%` }]} />
              </View>
              <View style={styles.progressMeta}>
                <Txt style={styles.progressPct}>{pct}%</Txt>
                <Txt style={styles.progressSize}>
                  {formatBytes(downloaded)}
                  {total > 0 ? ` / ${formatBytes(total)}` : ''}
                </Txt>
              </View>
            </View>
          )}

          {phase === 'needs_permission' && (
            <Txt style={styles.desc}>
              ดาวน์โหลดเสร็จแล้ว! เปิดสวิตช์ “อนุญาตจากแหล่งนี้” ให้ Mizu เพียงครั้งเดียว พอกดกลับเข้ามาในแอป หน้าต่างอัปเดตจะเด้งขึ้นให้ทันที
            </Txt>
          )}

          {phase === 'installing' && (
            <Txt style={styles.desc}>
              แตะ “อัปเดต” บนหน้าต่างระบบ Android เพื่อเริ่มใช้งาน v{available.latest} ได้เลย
            </Txt>
          )}

          {phase === 'error' && (
            <Txt style={[styles.desc, { color: C.danger }]}>
              {errorMsg || 'เกิดข้อผิดพลาดระหว่างอัปเดต กรุณาลองใหม่อีกครั้ง'}
            </Txt>
          )}

          {/* Actions */}
          <View style={styles.actions}>
            {phase === 'downloading' ? (
              <Jelly onPress={cancelDownload} style={styles.secondaryBtn}>
                <Txt style={styles.secondaryText}>ยกเลิกดาวน์โหลด</Txt>
              </Jelly>
            ) : phase === 'needs_permission' ? (
              <>
                <PrimaryButton label="เปิดสิทธิ์ติดตั้งอัปเดต" onPress={requestPermissionAndResume} />
                <Jelly onPress={closeModal} style={styles.ghostBtn}>
                  <Txt style={styles.ghostText}>ไว้ทีหลัง</Txt>
                </Jelly>
              </>
            ) : phase === 'installing' ? (
              <>
                <PrimaryButton label="เปิดหน้าติดตั้งอีกครั้ง" onPress={startUpdate} />
                <Jelly onPress={closeModal} style={styles.ghostBtn}>
                  <Txt style={styles.ghostText}>ปิด</Txt>
                </Jelly>
              </>
            ) : (
              <>
                <PrimaryButton
                  label={phase === 'error' ? 'ลองใหม่อีกครั้ง' : canInApp ? 'อัปเดตในแอปเลย' : 'ดาวน์โหลด APK'}
                  onPress={startUpdate}
                />
                {!isBusy && (
                  <Jelly onPress={closeModal} style={styles.ghostBtn}>
                    <Txt style={styles.ghostText}>ไว้ทีหลัง</Txt>
                  </Jelly>
                )}
              </>
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(20, 24, 22, 0.48)',
    justifyContent: 'center',
    padding: 24,
  },
  sheet: {
    backgroundColor: C.surface,
    borderRadius: R.lg,
    borderWidth: 1,
    borderColor: C.line,
    padding: 22,
    gap: 12,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: R.pill,
    backgroundColor: C.primarySoft,
  },
  badgeText: {
    fontFamily: F.semi,
    fontSize: 12,
    color: C.primary,
  },
  curText: {
    fontFamily: F.numMed,
    fontSize: 12,
    color: C.faint,
  },
  title: {
    fontFamily: F.title,
    fontSize: 20,
    color: C.text,
  },
  desc: {
    fontFamily: F.body,
    fontSize: 14,
    lineHeight: 21,
    color: C.sub,
  },
  progressWrap: {
    gap: 8,
    paddingVertical: 6,
  },
  track: {
    height: 8,
    borderRadius: R.pill,
    backgroundColor: C.soft,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: R.pill,
    backgroundColor: C.primary,
  },
  progressMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  progressPct: {
    fontFamily: F.num,
    fontSize: 14,
    color: C.primary,
  },
  progressSize: {
    fontFamily: F.numMed,
    fontSize: 12.5,
    color: C.sub,
  },
  actions: {
    gap: 8,
    marginTop: 6,
  },
  secondaryBtn: {
    height: 46,
    borderRadius: R.md,
    backgroundColor: C.soft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryText: {
    fontFamily: F.semi,
    fontSize: 14,
    color: C.text,
  },
  ghostBtn: {
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ghostText: {
    fontFamily: F.semi,
    fontSize: 13.5,
    color: C.sub,
  },
});

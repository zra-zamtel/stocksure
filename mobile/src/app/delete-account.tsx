import { useRouter } from 'expo-router';
import { useRef, useState, type ReactNode } from 'react';
import { StyleSheet, Text } from 'react-native';
import { HandOverError, useAuth } from '@/auth/session';
import { ConfirmSheet, type Confirm } from '@/components/confirm-sheet';
import { ConnectSheet } from '@/components/connect-device';
import { Fact, Step } from '@/components/steps';
import { Button, Card, Field, Screen, SectionTitle } from '@/components/ui';
import { resetSyncProblem, useSync } from '@/db/use-sync';
import { useI18n } from '@/i18n';
import { ApiError } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { colors, themed, typeScale } from '@/theme/tokens';

/**
 * The owner deletes their account. The screen says first what goes and what
 * stays (tax law keeps the shop's records), offers the tax record, makes sure
 * everything is uploaded, and asks for the PIN before anything is removed.
 */
export default function DeleteAccountScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const { deviceToken, deleteAccount } = useAuth();
  const sync = useSync();
  const [connectOpen, setConnectOpen] = useState(false);
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [deleting, setDeleting] = useState(false);
  const deletingRef = useRef(false);

  const connected = deviceToken !== null;
  const backedUp = connected && sync.pending === 0 && sync.lastSyncAt !== null && sync.problem === null;

  function ask() {
    setError(null);
    setPinError(null);
    if (!backedUp) {
      setError(t('deleteAccount.error.notBackedUp'));
      return;
    }
    if (pin.length < 4) {
      setPinError(t('handOver.error.pinMissing'));
      return;
    }
    setConfirm({
      title: t('deleteAccount.confirm.title'),
      message: t('deleteAccount.confirm.message'),
      icon: 'delete_forever',
      tone: 'danger',
      confirmLabel: t('deleteAccount.action'),
      keepLabel: t('deleteAccount.confirm.keep'),
      onConfirm: () => void remove(),
    });
  }

  async function remove() {
    if (deletingRef.current) return;
    deletingRef.current = true;
    setDeleting(true);
    try {
      await deleteAccount(pin);
      resetSyncProblem();
      router.replace('/');
    } catch (cause) {
      deletingRef.current = false;
      setDeleting(false);
      setPin('');
      if (cause instanceof HandOverError && cause.reason === 'pin') {
        setPinError(t('handOver.error.pin'));
      } else if (cause instanceof HandOverError && cause.reason === 'pending') {
        void sync.refresh();
        setError(t('handOver.error.pending'));
      } else if (cause instanceof ApiError && cause.code === 'offline') {
        setError(t('deleteAccount.error.offline'));
      } else {
        setError(t('deleteAccount.error.generic'));
      }
    }
  }

  const backupStep: { done: boolean; text: string; action?: ReactNode } = !connected
    ? {
        done: false,
        text: t('handOver.backup.notConnected'),
        action: (
          <Button label={t('handOver.backup.connect')} icon="link" variant="secondary" onPress={() => setConnectOpen(true)} />
        ),
      }
    : backedUp
      ? { done: true, text: t('handOver.backup.done', { time: formatDateTime(sync.lastSyncAt!) }) }
      : {
          done: false,
          text:
            sync.problem === 'offline'
              ? t('handOver.backup.offline', { count: sync.pending })
              : sync.pending > 0
                ? t('handOver.backup.waiting', { count: sync.pending })
                : t('handOver.backup.never'),
          action: (
            <Button
              label={sync.busy ? t('sync.syncing') : t('handOver.backup.upload')}
              icon="cloud_upload"
              variant="secondary"
              loading={sync.busy}
              onPress={() => void sync.syncNow()}
            />
          ),
        };

  return (
    <Screen back title={t('deleteAccount.title')}>
      <Card>
        <Fact icon="delete" tone="danger" text={t('deleteAccount.removes')} />
        <Fact icon="lock" tone="success" text={t('deleteAccount.keeps')} />
      </Card>

      <SectionTitle>{t('handOver.steps')}</SectionTitle>

      <Step n={1} title={t('deleteAccount.record.title')} done={false} text={t('deleteAccount.record.text')}>
        <Button
          label={t('deleteAccount.record.action')}
          icon="description"
          variant="secondary"
          onPress={() => router.push('/trading-record')}
        />
      </Step>

      <Step n={2} title={t('handOver.backup.title')} done={backupStep.done} text={backupStep.text}>
        {backupStep.action}
      </Step>

      <Step
        n={3}
        title={t('deleteAccount.pin.title')}
        done={false}
        disabled={!backedUp}
        text={backedUp ? t('deleteAccount.pin.text') : t('handOver.confirm.waiting')}
      >
        {backedUp ? (
          <>
            <Field
              label={t('handOver.confirm.pin')}
              value={pin}
              onChangeText={(value) => {
                setPin(value.replace(/\D/g, ''));
                if (pinError) setPinError(null);
              }}
              keyboardType="numeric"
              secureTextEntry
              maxLength={8}
              error={pinError}
              revealLabels={{ show: t('common.showTyped'), hide: t('common.hideTyped') }}
            />
            <Button
              label={t('deleteAccount.action')}
              icon="delete_forever"
              variant="danger"
              loading={deleting}
              onPress={ask}
            />
          </>
        ) : null}
      </Step>

      {error ? (
        <Text style={styles.error} accessibilityLiveRegion="assertive">
          {error}
        </Text>
      ) : null}

      <ConfirmSheet request={confirm} onClose={() => setConfirm(null)} />
      <ConnectSheet
        visible={connectOpen}
        onClose={() => {
          setConnectOpen(false);
          void sync.syncNow();
        }}
      />
    </Screen>
  );
}

const styles = themed(() => StyleSheet.create({
  error: { fontSize: typeScale.label, color: colors.danger, fontWeight: '600' },
}));

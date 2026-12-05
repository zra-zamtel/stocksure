import { useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, Text } from 'react-native';
import { HandOverError, useAuth } from '@/auth/session';
import { ConnectSheet } from '@/components/connect-device';
import { Fact, Step } from '@/components/steps';
import { Button, Card, Field, Screen, SectionTitle } from '@/components/ui';
import { countSales } from '@/db/repos';
import { resetSyncProblem, useSync } from '@/db/use-sync';
import { useI18n } from '@/i18n';
import { formatDateTime } from '@/lib/format';
import { colors, themed, typeScale } from '@/theme/tokens';

/**
 * Hand over this phone: back everything up, confirm with the owner PIN, then
 * clear the phone so the next person starts like a new install. Each step says
 * whether it is done and, if not, the one thing that finishes it, so the clear
 * button is never disabled without a reason on screen.
 */
export default function HandOverScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const db = useSQLiteContext();
  const { deviceToken, handOverPhone, ownerPreview } = useAuth();
  const sync = useSync();
  const [connectOpen, setConnectOpen] = useState(false);
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const clearingRef = useRef(false);

  const connected = deviceToken !== null;
  const backedUp = connected && sync.pending === 0 && sync.lastSyncAt !== null && sync.problem === null;
  // Never saved online: nothing can be backed up, so the owner may clear the
  // phone anyway once told what is lost (step 1 says it, the button repeats it).
  const unsaved = !connected && !ownerPreview?.email;
  const ready = backedUp || unsaved;
  const [salesHere, setSalesHere] = useState(0);
  useEffect(() => {
    if (!unsaved) return;
    let cancelled = false;
    countSales(db)
      .then((count) => {
        if (!cancelled) setSalesHere(count);
      })
      .catch(() => {
        // The warning still says sales are lost, just without the number.
      });
    return () => {
      cancelled = true;
    };
  }, [db, unsaved]);

  async function clearPhone() {
    if (clearingRef.current || clearing) return;
    setError(null);
    setPinError(null);
    if (!ready) {
      setError(t('handOver.error.notBackedUp'));
      return;
    }
    if (pin.length < 4) {
      setPinError(t('handOver.error.pinMissing'));
      return;
    }
    clearingRef.current = true;
    setClearing(true);
    try {
      await handOverPhone(pin, { discardUnsaved: unsaved });
      resetSyncProblem();
      // The phone has no account now; the gate opens setup like a new install,
      // and that first screen says the phone was cleared.
      router.replace('/');
    } catch (cause) {
      clearingRef.current = false;
      setClearing(false);
      setPin('');
      if (cause instanceof HandOverError && cause.reason === 'pin') {
        setPinError(t('handOver.error.pin'));
      } else if (cause instanceof HandOverError && cause.reason === 'pending') {
        // Something was recorded meanwhile: upload it first.
        void sync.refresh();
        setError(t('handOver.error.pending'));
      } else {
        setError(t('handOver.error.generic'));
      }
    }
  }

  const backupStep: { done: boolean; text: string; action?: ReactNode } = unsaved
    ? {
        done: false,
        text: t(salesHere === 1 ? 'handOver.unsaved.textOne' : 'handOver.unsaved.text', { count: salesHere }),
        action: (
          <Button
            label={t('saveShop.action')}
            icon="cloud_upload"
            variant="secondary"
            onPress={() => router.push('/save-shop')}
          />
        ),
      }
    : !connected
    ? {
        done: false,
        text: t('handOver.backup.notConnected'),
        action: <Button label={t('handOver.backup.connect')} icon="link" variant="secondary" onPress={() => setConnectOpen(true)} />,
      }
    : backedUp
      ? {
          done: true,
          text: t('handOver.backup.done', { time: formatDateTime(sync.lastSyncAt!) }),
        }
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
    <Screen back title={t('handOver.title')} subtitle={t('handOver.subtitle')}>
      <Card>
        <Fact icon="delete" tone="danger" text={t('handOver.clears')} />
        {unsaved ? null : <Fact icon="cloud_done" tone="success" text={t('handOver.keeps')} />}
      </Card>

      <SectionTitle>{t('handOver.steps')}</SectionTitle>

      <Step n={1} title={t(unsaved ? 'handOver.unsaved.title' : 'handOver.backup.title')} done={backupStep.done} text={backupStep.text}>
        {backupStep.action}
      </Step>

      <Step
        n={2}
        title={t('handOver.confirm.title')}
        done={false}
        disabled={!ready}
        text={ready ? t('handOver.confirm.text') : t('handOver.confirm.waiting')}
      >
        {ready ? (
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
        ) : null}
      </Step>

      <Step n={3} title={t('handOver.clear.title')} done={false} disabled={!ready} text={t('handOver.clear.text')}>
        <Button
          label={t(unsaved ? 'handOver.unsaved.action' : 'handOver.clear.action')}
          icon="phonelink_erase"
          variant="danger"
          disabled={!ready}
          loading={clearing}
          onPress={() => void clearPhone()}
        />
      </Step>

      {error ? (
        <Text style={styles.error} accessibilityLiveRegion="assertive">
          {error}
        </Text>
      ) : null}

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

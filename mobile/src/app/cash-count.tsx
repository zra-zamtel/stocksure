import { useRouter } from 'expo-router';
import { goBack } from '@/lib/go-back';
import { useSQLiteContext } from 'expo-sqlite';
import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { usePermissionGuard } from '@/auth/permissions';
import { useAuth } from '@/auth/session';
import { Notice } from '@/components/auth';
import { CashResult } from '@/components/cash-result';
import { MoneyKeypad } from '@/components/money-keypad';
import { Button, Field, Icon, LoadingList, Screen, TextLink } from '@/components/ui';
import { PermissionError, toNgwee, type Ngwee } from '@/core';
import { useReconciliation } from '@/db/hooks';
import { DayClosedError, saveCashCount } from '@/db/repos';
import { useSyncRenewing } from '@/db/use-sync';
import { useI18n } from '@/i18n';
import { colors, fonts, iconSize, spacing, themed, typeScale } from '@/theme/tokens';

/**
 * One question: how much cash is in the drawer? The answer (correct, missing or
 * extra) comes after saving, and only the owner sees it.
 */
export default function CashCountScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const db = useSQLiteContext();
  const { user, can, deviceToken } = useAuth();
  const guard = usePermissionGuard();
  const sync = useSyncRenewing();
  const { data, initialLoading, error, reload } = useReconciliation();
  const seesMoney = can('money.insights');

  const [amount, setAmount] = useState('');
  // null until the note is touched, so a saved note is kept on a second count.
  const [noteDraft, setNoteDraft] = useState<string | null>(null);
  const [noteOpen, setNoteOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [saved, setSaved] = useState<{ counted: Ngwee; expected: Ngwee } | null>(null);

  const done = <Button label={t('money.cash.done')} icon="check" onPress={() => goBack(router)} />;

  if (!data) {
    return (
      <Screen title={t('money.cash.count')} back>
        {initialLoading ? <LoadingList label={t('state.loading')} count={2} /> : null}
        {error ? (
          <>
            <Notice tone="error">{error}</Notice>
            <Button label={t('common.retry')} icon="refresh" onPress={reload} />
          </>
        ) : null}
      </Screen>
    );
  }

  const cash = data.cash;

  if (saved) {
    return (
      <Screen title={t('money.cash.count')} footer={done}>
        {seesMoney ? (
          <CashResult
            counted={saved.counted}
            expected={saved.expected}
            openingFloat={cash.openingFloat}
            tolerance={cash.tolerance}
          />
        ) : (
          <View style={styles.row}>
            <Icon name="check_circle" size={iconSize.xl} color={colors.success} />
            <Text style={styles.question} accessibilityLiveRegion="polite">
              {t('reconcile.cashSaved')}
            </Text>
          </View>
        )}
      </Screen>
    );
  }

  if (cash.closed) {
    return (
      <Screen title={t('money.cash.count')} back footer={done}>
        <Notice tone="info">{t('money.dayClosed')}</Notice>
      </Screen>
    );
  }

  // Staff count once.
  if (!seesMoney && cash.countedCash !== undefined) {
    return (
      <Screen title={t('money.cash.count')} footer={done}>
        <Notice tone="info">{t('reconcile.cash.staffNote')}</Notice>
      </Screen>
    );
  }

  const note = noteDraft ?? cash.note ?? '';
  const day = data.day;

  async function save() {
    if (busyRef.current || busy) return;
    // Checked on press: a greyed-out button would not say what is missing.
    const typed = Number.parseFloat(amount);
    if (!Number.isFinite(typed)) {
      setProblem(t('reconcile.cash.enterAmount'));
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setProblem(null);
    try {
      guard('cash.count');
      const counted = toNgwee(typed);
      const { expected } = await saveCashCount(db, day, counted, note.trim(), seesMoney, user?.id);
      setSaved({ counted, expected });
      reload();
      // Send it now so the owner's phone can see it. Offline, it waits in the queue.
      if (deviceToken) void sync(deviceToken).catch(() => undefined);
    } catch (cause) {
      setProblem(
        cause instanceof PermissionError
          ? t('permission.denied')
          : cause instanceof DayClosedError
            ? t('money.dayClosed')
            : cause instanceof Error
            ? cause.message
            : t('reconcile.error')
      );
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <Screen
      title={t('money.cash.count')}
      back
      footer={<Button label={t('common.save')} icon="save" loading={busy} onPress={() => void save()} />}
    >
      <Text style={styles.question}>{t('money.cash.question')}</Text>
      <MoneyKeypad
        value={amount}
        onChange={(next) => {
          setProblem(null);
          setAmount(next);
        }}
        label={t('money.cash.question')}
        disabled={busy}
      />
      {problem ? <Notice tone="error">{problem}</Notice> : null}
      {noteOpen || note !== '' ? (
        <Field
          label={t('reconcile.cash.note')}
          value={note}
          onChangeText={setNoteDraft}
          placeholder={t('common.optional')}
          maxLength={255}
        />
      ) : (
        <TextLink accent label={t('money.cash.addNote')} onPress={() => setNoteOpen(true)} />
      )}
    </Screen>
  );
}

const styles = themed(() => StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  question: { flexShrink: 1, fontFamily: fonts.display, fontSize: typeScale.title, color: colors.text },
}));

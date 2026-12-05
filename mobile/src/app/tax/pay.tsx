import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, StyleSheet, Text, View } from 'react-native';
import { useAuth } from '@/auth/session';
import { Notice } from '@/components/auth';
import { ConfirmSheet, type Confirm } from '@/components/confirm-sheet';
import { ConnectNotice } from '@/components/connect-device';
import { PracticePrompt } from '@/components/practice-prompt';
import { providerForPhone } from '@/components/request-to-pay';
import { Amount, Button, Card, EmptyState, Field, Icon, LoadingList, Pill, Row, Screen, SectionTitle, TextLink } from '@/components/ui';
import {
  estimateTurnoverTax,
  formatPhone,
  hasTpin,
  normalisePhone,
  parsePrice,
  taxStanding,
  ZRA_TAX_ONLINE_URL,
} from '@/core';
import { taxRules } from '@/data/fake';
import { useShop, useTaxSnapshot } from '@/db/hooks';
import { recordTaxPaidElsewhere } from '@/db/repos';
import { applyServerChanges } from '@/db/sync';
import { useSyncRenewing } from '@/db/use-sync';
import { useI18n } from '@/i18n';
import {
  answerZraPracticeOnServer,
  ApiError,
  checkZraPaymentOnServer,
  getZraPaymentOnServer,
  startZraPaymentOnServer,
  withDeviceTokenRetry,
  type ZraPayment,
} from '@/lib/api';
import { formatDateTime, formatDay, formatKwacha } from '@/lib/format';
import { goBack } from '@/lib/go-back';
import { useNotifications } from '@/notifications/provider';
import { colors, iconSize, spacing, themed, typeScale } from '@/theme/tokens';

/** How often the screen asks whether the owner has approved yet. */
const POLL_MS = 2000;
/** Stop spinning and offer retry/change-number options if approval takes too long. */
const WAIT_TIMEOUT_MS = 90_000;
/** Show an offline notice after this many consecutive failed status checks. */
const POLL_ERROR_LIMIT = 3;

/** PRNs read better in groups of four: 2123 1006 8614. */
const grouped = (prn: string) => (prn.match(/.{1,4}/g) ?? [prn]).join(' ');

/**
 * Pay ZRA in one tap. The owner checks their Zamtel Money number once and taps
 * Pay; StockSure gets the PRN from ZRA and Zamtel asks for their PIN on their
 * own phone. The PIN is never typed here.
 *
 * Before any of that, the screen works out where the shop stands with ZRA
 * (core/tax-standing): with no TPIN it offers the PACRA guide (tax/register);
 * at or above the turnover tax ceiling it explains income tax instead, since
 * there is no turnover tax to pay.
 *
 * Practice mode: the server makes the PRN up and approves the prompt by
 * itself after a few seconds; no money moves.
 */
export default function PayZraScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const db = useSQLiteContext();
  const { deviceToken, renewDeviceToken, user } = useAuth();
  const syncRenewing = useSyncRenewing();
  const { data: shop } = useShop();
  const { data: snapshot, loading: snapshotLoading, reload } = useTaxSnapshot();
  const { afterTaxChange } = useNotifications();
  const period = snapshot.period;
  const estimate = estimateTurnoverTax(snapshot.turnover, taxRules, snapshot.yearToDate);
  const params = useLocalSearchParams<{ haveTpin?: string }>();

  const [haveTpin, setHaveTpin] = useState(params.haveTpin === '1');
  const [payment, setPayment] = useState<ZraPayment | null>(null);
  const [serverTpin, setServerTpin] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [serverCheckFailed, setServerCheckFailed] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [phone, setPhone] = useState('');
  const [tpin, setTpin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pollErrors, setPollErrors] = useState(0);
  const [timedOut, setTimedOut] = useState(false);
  const [pollAttempt, setPollAttempt] = useState(0);
  const applied = useRef<string | null>(null);
  // The amount starts at the estimate; the owner may change it.
  const [amountText, setAmountText] = useState<string | null>(null);
  // Paid or failed pops a dialog only for a payment started on this visit.
  const watching = useRef(false);
  const [dialog, setDialog] = useState<Confirm | null>(null);
  const [answering, setAnswering] = useState(false);
  const busyRef = useRef(false);

  const describe = useCallback(
    (cause: unknown) => {
      if (cause instanceof ApiError) {
        if (cause.code === 'offline') return t('pay.error.offline');
        if (cause.code === 'unauthorized') return t('si.error.signIn');
        if (cause.code === 'validation') return cause.message;
      }
      return t('pay.error.server');
    },
    [t]
  );

  /** One online call, renewing an expired device key once before giving up. */
  const withKey = useCallback(
    <T,>(call: (key: string) => Promise<T>): Promise<T> => withDeviceTokenRetry(deviceToken, renewDeviceToken, call),
    [deviceToken, renewDeviceToken]
  );

  /** Once paid, the pot entry and the closed period land on this phone at once. */
  const settle = useCallback(
    async (next: ZraPayment) => {
      setPayment(next);
      if (watching.current && next.status === 'failed') {
        watching.current = false;
        setDialog({
          result: true,
          title: t('pay.failedTitle'),
          message: next.failure || t('pay.error.server'),
          amount: formatKwacha(next.amount),
          icon: 'close',
          tone: 'danger',
          confirmLabel: t('common.close'),
          onConfirm: () => undefined,
          facts: [
            { label: t('pay.prn'), value: grouped(next.prn) },
            { label: t('pay.from'), value: formatPhone(next.phone) },
          ],
        });
      }
      if (next.status !== 'paid' || applied.current === next.prn) return;
      if (watching.current) {
        watching.current = false;
        setDialog({
          result: true,
          title: t('pay.paidTitle'),
          message: t('pay.paid', { amount: formatKwacha(next.amount) }),
          amount: formatKwacha(next.amount),
          icon: 'check',
          tone: 'success',
          confirmLabel: t('common.done'),
          onConfirm: () => undefined,
          facts: [
            { label: t('pay.zraReceipt'), value: next.zraReceiptNo },
            { label: t('pay.prn'), value: grouped(next.prn) },
            { label: t('pay.walletRef'), value: next.walletReference },
            ...(next.paidAt ? [{ label: t('pay.paidAt'), value: formatDateTime(next.paidAt) }] : []),
          ],
        });
      }
      applied.current = next.prn;
      await applyServerChanges(db, next.changes);
      afterTaxChange();
      reload();
    },
    [afterTaxChange, db, reload, t]
  );

  /** Practice mode: the owner's answer to the Zamtel Money prompt shown in the app. */
  async function answerPractice(approve: boolean) {
    if (!payment || answering) return;
    setAnswering(true);
    try {
      await settle(await withKey((key) => answerZraPracticeOnServer({ deviceToken: key, prn: payment.prn, approve })));
    } catch (cause) {
      setError(describe(cause));
    } finally {
      setAnswering(false);
    }
  }

  // Pick up where the owner left off: a prompt still open, or a receipt.
  useFocusEffect(
    useCallback(() => {
      if (!deviceToken || !shop || !period) return;
      void reloadTick;
      let live = true;
      setServerCheckFailed(false);
      withKey((key) => getZraPaymentOnServer({ deviceToken: key, shopId: shop.id, periodId: period.id }))
        .then(async (found) => {
          if (!live) return;
          setServerCheckFailed(false);
          setServerTpin(found.tpin || null);
          if (found.payment) await settle(found.payment);
          setPhone((current) => current || normalisePhone(found.payment?.phone ?? user?.phone ?? ''));
        })
        .catch(() => {
          // Offline or unreachable: remember the failure so we do not falsely
          // tell an already-registered owner to register with PACRA.
          if (live) {
            setServerCheckFailed(true);
            setPhone((current) => current || normalisePhone(user?.phone ?? ''));
          }
        })
        .finally(() => live && setLoaded(true));
      return () => {
        live = false;
      };
    }, [deviceToken, period, reloadTick, settle, shop, user?.phone, withKey])
  );

  // While the prompt is open on the owner's phone, keep asking until it settles or times out.
  const waitingPrn = payment?.status === 'waiting' ? payment.prn : null;
  useEffect(() => {
    if (!waitingPrn || timedOut) return;
    let stopped = false;

    const checkOnce = () => {
      withKey((key) => checkZraPaymentOnServer({ deviceToken: key, prn: waitingPrn }))
        .then((next) => {
          if (stopped) return;
          setPollErrors(0);
          return settle(next);
        })
        .catch(() => {
          if (!stopped) setPollErrors((count) => count + 1);
        });
    };

    const timer = setInterval(checkOnce, POLL_MS);
    const timeout = setTimeout(() => {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      setTimedOut(true);
    }, WAIT_TIMEOUT_MS);
    if (pollAttempt > 0) checkOnce();

    return () => {
      stopped = true;
      clearInterval(timer);
      clearTimeout(timeout);
    };
  }, [pollAttempt, settle, timedOut, waitingPrn, withKey]);

  const knownTpin = (serverTpin || shop?.tpin || '').replace(/\D/g, '');
  const needsTpin = !hasTpin(knownTpin);
  const standing = taxStanding({ tpin: knownTpin, yearToDate: snapshot.yearToDate, rules: taxRules });
  const amountValue = amountText ?? (estimate.estimatedTax > 0 ? String(estimate.estimatedTax / 100) : '');
  const parsedAmount = parsePrice(amountValue);
  const amount = parsedAmount.ok ? parsedAmount.ngwee : 0;

  function confirmPaidElsewhere() {
    if (!period || amount <= 0) return;
    setDialog({
      title: t('tax.pot.confirmPayTitle'),
      message: t('pay.elsewhereBody', { amount: formatKwacha(amount) }),
      amount: formatKwacha(amount),
      icon: 'account_balance',
      tone: 'warning',
      confirmLabel: t('tax.pot.confirmPay'),
      keepLabel: t('common.cancel'),
      onConfirm: () =>
        void recordTaxPaidElsewhere(db, period.id, amount)
          .then(() => {
            afterTaxChange();
            reload();
            setDialog({
              result: true,
              title: t('pay.recordedTitle'),
              message: t('tax.pot.paidBody', { amount: formatKwacha(amount) }),
              amount: formatKwacha(amount),
              icon: 'check',
              tone: 'success',
              confirmLabel: t('common.done'),
              onConfirm: () => goBack(router),
            });
          })
          .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : t('state.error.message'))),
    });
  }

  async function pay() {
    if (busyRef.current || busy || !shop || !period) return;
    if (amount <= 0) {
      setError(t('pay.error.amount'));
      return;
    }
    const number = normalisePhone(phone);
    if (number.length !== 10 || providerForPhone(number) !== 'Zamtel') {
      setError(t('pay.error.zamtel'));
      return;
    }
    const typedTpin = tpin.replace(/\D/g, '');
    if (needsTpin && typedTpin.length !== 10) {
      setError(t('si.error.tpin'));
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError(null);
    setPollErrors(0);
    setTimedOut(false);
    setPollAttempt(0);
    try {
      // The server needs the tax period, so send anything not synced yet first.
      if (deviceToken) await syncRenewing(deviceToken).catch(() => undefined);
      const started = await withKey((key) =>
        startZraPaymentOnServer({
          deviceToken: key,
          shopId: shop.id,
          periodId: period.id,
          phone: number,
          amount,
          ...(needsTpin ? { tpin: typedTpin } : {}),
        })
      );
      watching.current = true;
      await settle(started);
    } catch (cause) {
      // The request never reached the owner's phone: say so plainly, not only in a notice.
      setDialog({
        result: true,
        title: t('pay.failedTitle'),
        message: describe(cause),
        amount: formatKwacha(amount),
        icon: 'close',
        tone: 'danger',
        confirmLabel: t('common.retry'),
        keepLabel: t('common.close'),
        onConfirm: () => void pay(),
      });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const title = t('pay.title');
  const subtitle = period ? t('pay.subtitle', { due: formatDay(period.dueOn) }) : undefined;

  if (snapshotLoading && !period) {
    return (
      <Screen back title={title}>
        <LoadingList label={t('state.loading')} hero count={2} />
      </Screen>
    );
  }

  if (!period) {
    return (
      <Screen back title={title}>
        <EmptyState
          message={t('common.notYet')}
          action={{ label: t('common.back'), icon: 'arrow_back', onPress: () => goBack(router) }}
        />
      </Screen>
    );
  }

  const resultDialog = <ConfirmSheet request={dialog} onClose={() => setDialog(null)} />;

  // Paid: the receipt is the whole screen.
  if (payment?.status === 'paid') {
    return (
      <Screen
        back
        title={title}
        subtitle={subtitle}
        footer={<Button label={t('common.close')} icon="check" onPress={() => goBack(router)} />}
      >
        <Notice tone="success">{t('pay.paid', { amount: formatKwacha(payment.amount) })}</Notice>
        <Card>
          <Row label={t('pay.amount')} value={formatKwacha(payment.amount)} />
          <Row label={t('pay.prn')} value={grouped(payment.prn)} />
          <Row label={t('pay.zraReceipt')} value={payment.zraReceiptNo} />
          <Row label={t('pay.walletRef')} value={payment.walletReference} />
          <Row label={t('pay.from')} value={formatPhone(payment.phone)} />
          <Row label={t('si.tpin')} value={payment.tpin} />
          {payment.paidAt ? <Row label={t('pay.paidAt')} value={formatDateTime(payment.paidAt)} /> : null}
        </Card>
        {/* The payment now counts in the Trading Record a lender sees. */}
        <TextLink
          accent
          label={t('pay.toTradingRecord')}
          onPress={() => router.push({ pathname: '/trading-record', params: { withTax: '1' } })}
        />
        {resultDialog}
      </Screen>
    );
  }

  // The prompt is open on the owner's phone.
  if (payment?.status === 'waiting') {
    return (
      <Screen
        back
        title={title}
        subtitle={subtitle}
        footer={
          <View style={styles.waitActions}>
            {timedOut ? (
              <Button
                label={t('pay.checkAgain')}
                icon="refresh"
                onPress={() => {
                  setPollErrors(0);
                  setTimedOut(false);
                  setPollAttempt((count) => count + 1);
                }}
              />
            ) : null}
            <Button
              label={t('pay.startAgain')}
              variant="secondary"
              onPress={() => {
                setPayment(null);
                setPollErrors(0);
                setTimedOut(false);
              }}
            />
          </View>
        }
      >
        <Card style={styles.waiting}>
          {timedOut ? (
            <Icon name="schedule" size={iconSize.xl} color={colors.warning} />
          ) : (
            <ActivityIndicator size="large" color={colors.primary} />
          )}
          <Text style={styles.waitingTitle} accessibilityLiveRegion="polite">
            {timedOut ? t('pay.timeoutTitle') : t('pay.approveTitle')}
          </Text>
          <Text style={styles.waitingBody}>
            {timedOut
              ? t('pay.timeoutBody', {
                  amount: formatKwacha(payment.amount),
                  phone: formatPhone(payment.phone),
                })
              : t('pay.approveBody', {
                  amount: formatKwacha(payment.amount),
                  phone: formatPhone(payment.phone),
                })}
          </Text>
          {payment.simulated ? null : <Text style={styles.caption}>{t('pay.cancelWarning')}</Text>}
        </Card>
        {!timedOut && pollErrors >= POLL_ERROR_LIMIT ? <Notice tone="error">{t('pay.waitingOffline')}</Notice> : null}
        {payment.simulated && !timedOut ? (
          <PracticePrompt
            provider="Zamtel"
            amount={payment.amount}
            payee="ZRA"
            detail={`${t('pay.prn')} ${grouped(payment.prn)}`}
            busy={answering}
            onAnswer={(approve) => void answerPractice(approve)}
          />
        ) : (
          <Card>
            <Row label={t('pay.prn')} value={grouped(payment.prn)} />
            <Row label={t('pay.prnValid')} value={formatDay(payment.prnExpiresAt)} />
          </Card>
        )}
        {error ? <Notice tone="error">{error}</Notice> : null}
        {resultDialog}
      </Screen>
    );
  }

  // The server may know a TPIN this phone does not; wait for it before
  // telling the owner they are not registered.
  if (!loaded && deviceToken) {
    return (
      <Screen back title={title} subtitle={subtitle}>
        <LoadingList label={t('state.loading')} hero count={2} />
      </Screen>
    );
  }

  // Sales passed the turnover tax ceiling: nothing to pay here, and why.
  if (standing.kind === 'income_tax') {
    return (
      <Screen
        back
        title={title}
        footer={
          <Button
            label={t('standing.openZra')}
            icon="open_in_new"
            onPress={() => void Linking.openURL(ZRA_TAX_ONLINE_URL).catch(() => undefined)}
          />
        }
      >
        <Pill label={t('standing.incomeTax')} tone="warning" solid />
        <Notice tone="warning">
          {t('standing.incomeBody', { amount: formatKwacha(taxRules.threshold) })}
        </Notice>
        <SectionTitle>{t('standing.whatNow')}</SectionTitle>
        {([1, 2, 3] as const).map((n) => (
          <View key={n} style={styles.step}>
            <Text style={styles.stepNo}>{n}</Text>
            <Text style={styles.stepText}>{t(`standing.income.${n}`)}</Text>
          </View>
        ))}
      </Screen>
    );
  }

  // Could not reach the server to check whether this shop already has a TPIN.
  if (serverCheckFailed && needsTpin && !haveTpin) {
    return (
      <Screen
        back
        title={title}
        subtitle={subtitle}
        footer={
          <Button
            label={t('common.retry')}
            icon="refresh"
            onPress={() => {
              setLoaded(false);
              setReloadTick((tick) => tick + 1);
            }}
          />
        }
      >
        <Notice tone="error">{t('pay.error.offline')}</Notice>
        <Button
          label={t('standing.haveTpin')}
          variant="secondary"
          icon="edit"
          onPress={() => setHaveTpin(true)}
        />
      </Screen>
    );
  }

  // No TPIN on record: get one through PACRA, or type the one they have.
  if (standing.kind === 'register' && !haveTpin) {
    return (
      <Screen
        back
        title={title}
        footer={
          <Button
            label={t('standing.howToRegister')}
            icon="storefront"
            onPress={() => router.push('/tax/register')}
          />
        }
      >
        <Card style={styles.register}>
          <Icon name="badge" size={iconSize.lg} color={colors.primaryInk} />
          <Text style={styles.waitingTitle}>{t('standing.registerTitle')}</Text>
          <Text style={styles.waitingBody}>{t('standing.registerBody')}</Text>
        </Card>
        <Button
          label={t('standing.haveTpin')}
          variant="secondary"
          icon="edit"
          onPress={() => setHaveTpin(true)}
        />
      </Screen>
    );
  }

  const failed = payment?.status === 'failed' ? payment.failure : null;
  const nothingDue = estimate.estimatedTax <= 0 && amountText === null;

  return (
    <Screen
      back
      title={title}
      subtitle={subtitle}
      footer={
        nothingDue ? undefined : (
          <Button
            label={failed ? t('pay.tryAgain') : t('pay.payAmount', { amount: formatKwacha(amount) })}
            icon="account_balance"
            loading={busy}
            disabled={!deviceToken || !loaded || amount <= 0}
            onPress={() => void pay()}
          />
        )
      }
    >
      {deviceToken ? null : <ConnectNotice title={t('pay.connect')} />}
      {failed ? <Notice tone="error">{failed}</Notice> : null}

      {nothingDue ? (
        <EmptyState
          message={t('pay.nothing')}
          action={{ label: t('pay.payAnyway'), icon: 'edit', onPress: () => setAmountText('') }}
        />
      ) : (
        <>
          <View style={styles.hero}>
            <Pill label={t('standing.turnoverTax')} tone="neutral" />
            <Amount value={formatKwacha(amount)} size="lg" />
          </View>
          <Field
            label={t('pay.amount')}
            value={amountValue}
            onChangeText={setAmountText}
            placeholder="0.00"
            keyboardType="decimal-pad"
            prefix="K"
            hint={t('pay.amountHint', { estimate: formatKwacha(estimate.estimatedTax) })}
            required
          />
          <Field
            label={t('pay.zamtelNumber')}
            value={phone}
            onChangeText={setPhone}
            placeholder="0955 123 456"
            keyboardType="phone-pad"
            maxLength={13}
            icon="smartphone"
            hint={t('pay.zamtelHint')}
            required
          />
          {needsTpin ? (
            <Field
              label={t('si.tpin')}
              value={tpin}
              onChangeText={setTpin}
              placeholder={t('si.tpinPlaceholder')}
              keyboardType="numeric"
              maxLength={12}
              icon="badge"
              required
            />
          ) : null}
          <Text style={styles.caption}>{t('pay.howItWorks')}</Text>
          {standing.checkVat ? <Notice tone="info">{t('standing.checkVat')}</Notice> : null}
          <TextLink label={t('tax.pot.paidElsewhere')} disabled={busy || amount <= 0} onPress={confirmPaidElsewhere} />
        </>
      )}

      {error ? <Notice tone="error">{error}</Notice> : null}
      {resultDialog}
    </Screen>
  );
}

const styles = themed(() => StyleSheet.create({
  hero: { alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.md },
  heroLabel: { fontSize: typeScale.label, color: colors.textMuted },
  caption: { fontSize: typeScale.caption, color: colors.textMuted },
  register: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.lg },
  step: { flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start' },
  stepNo: { width: 24, fontSize: typeScale.body, fontWeight: '800', color: colors.primaryInk },
  stepText: { flex: 1, fontSize: typeScale.body, color: colors.text },
  waiting: { alignItems: 'center', gap: spacing.md, paddingVertical: spacing.xl },
  waitActions: { gap: spacing.sm },
  waitingTitle: { fontSize: typeScale.heading, fontWeight: '800', color: colors.text, textAlign: 'center' },
  waitingBody: { fontSize: typeScale.body, color: colors.text, textAlign: 'center' },
}));

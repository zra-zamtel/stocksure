import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, StyleSheet, Text, View } from 'react-native';
import { useAuth } from '@/auth/session';
import { Notice } from '@/components/auth';
import { ConnectNotice } from '@/components/connect-device';
import { Amount, Button, Card, EmptyState, Field, Icon, LoadingList, Pill, Row, Screen, SectionTitle, TextLink } from '@/components/ui';
import { taxStanding } from '@/core';
import { taxRules } from '@/data/fake';
import { useShop, useTaxPot } from '@/db/hooks';
import { applyServerChanges } from '@/db/sync';
import { useSyncRenewing } from '@/db/use-sync';
import { useI18n } from '@/i18n';
import {
  ApiError,
  checkZraPaymentOnServer,
  getZraPaymentOnServer,
  startZraPaymentOnServer,
  type ZraPayment,
} from '@/lib/api';
import { formatDateTime, formatDay, formatKwacha } from '@/lib/format';
import { goBack } from '@/lib/go-back';
import { useNotifications } from '@/notifications/provider';
import { colors, iconSize, radii, spacing, themed, typeScale } from '@/theme/tokens';

/** How often the screen asks whether the owner has approved yet. */
const POLL_MS = 2000;

const ZRA_TAX_ONLINE_URL = 'https://portal.zra.org.zm';

/** 260955123456 or 0955123456 -> 0955123456. */
function localNumber(raw: string | undefined | null): string {
  const digits = (raw ?? '').replace(/\D/g, '');
  if (digits.startsWith('260') && digits.length === 12) return `0${digits.slice(3)}`;
  return digits;
}

const isZamtel = (number: string) => /^0(95|75)\d{7}$/.test(number);

/** 0955123456 -> 0955 123 456, easier to check at a glance. */
const spaced = (number: string) => number.replace(/^(\d{4})(\d{3})(\d{3})$/, '$1 $2 $3');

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
  const { data: pot, loading: potLoading, reload } = useTaxPot();
  const { afterTaxChange } = useNotifications();
  const period = pot.period;
  const params = useLocalSearchParams<{ haveTpin?: string }>();

  const [haveTpin, setHaveTpin] = useState(params.haveTpin === '1');
  const [payment, setPayment] = useState<ZraPayment | null>(null);
  const [serverTpin, setServerTpin] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [phone, setPhone] = useState('');
  const [tpin, setTpin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const applied = useRef<string | null>(null);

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
    async <T,>(call: (key: string) => Promise<T>): Promise<T> => {
      if (!deviceToken) throw new ApiError('unauthorized', 'Sign in again.');
      try {
        return await call(deviceToken);
      } catch (cause) {
        if (!(cause instanceof ApiError) || cause.code !== 'unauthorized') throw cause;
        const renewed = await renewDeviceToken();
        if (!renewed) throw cause;
        return call(renewed);
      }
    },
    [deviceToken, renewDeviceToken]
  );

  /** Once paid, the pot entry and the closed period land on this phone at once. */
  const settle = useCallback(
    async (next: ZraPayment) => {
      setPayment(next);
      if (next.status !== 'paid' || applied.current === next.prn) return;
      applied.current = next.prn;
      await applyServerChanges(db, next.changes);
      afterTaxChange();
      reload();
    },
    [afterTaxChange, db, reload]
  );

  // Pick up where the owner left off: a prompt still open, or a receipt.
  useFocusEffect(
    useCallback(() => {
      if (!deviceToken || !shop || !period) return;
      let live = true;
      withKey((key) => getZraPaymentOnServer({ deviceToken: key, shopId: shop.id, periodId: period.id }))
        .then(async (found) => {
          if (!live) return;
          setServerTpin(found.tpin || null);
          if (found.payment) await settle(found.payment);
          setPhone((current) => current || localNumber(found.payment?.phone ?? user?.phone));
        })
        .catch(() => {
          // Not synced yet or offline: the form still works and says why on Pay.
          if (live) setPhone((current) => current || localNumber(user?.phone));
        })
        .finally(() => live && setLoaded(true));
      return () => {
        live = false;
      };
    }, [deviceToken, period, settle, shop, user?.phone, withKey])
  );

  // While the prompt is open on the owner's phone, keep asking.
  const waitingPrn = payment?.status === 'waiting' ? payment.prn : null;
  useEffect(() => {
    if (!waitingPrn) return;
    const timer = setInterval(() => {
      withKey((key) => checkZraPaymentOnServer({ deviceToken: key, prn: waitingPrn }))
        .then(settle)
        .catch(() => undefined); // a dropped poll is tried again on the next tick
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [settle, waitingPrn, withKey]);

  const knownTpin = (serverTpin || shop?.tpin || '').replace(/\D/g, '');
  const needsTpin = knownTpin.length !== 10;
  const standing = taxStanding({ tpin: knownTpin, yearToDate: pot.yearToDate, rules: taxRules });

  async function pay() {
    if (busy || !shop || !period) return;
    const number = localNumber(phone);
    if (!isZamtel(number)) {
      setError(t('pay.error.zamtel'));
      return;
    }
    const typedTpin = tpin.replace(/\D/g, '');
    if (needsTpin && typedTpin.length !== 10) {
      setError(t('si.error.tpin'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      // The server pays what is in the pot, so it needs every top-up first.
      if (deviceToken) await syncRenewing(deviceToken).catch(() => undefined);
      const started = await withKey((key) =>
        startZraPaymentOnServer({
          deviceToken: key,
          shopId: shop.id,
          periodId: period.id,
          phone: number,
          ...(needsTpin ? { tpin: typedTpin } : {}),
        })
      );
      await settle(started);
    } catch (cause) {
      setError(describe(cause));
    } finally {
      setBusy(false);
    }
  }

  const title = t('pay.title');
  const subtitle = period ? t('pay.subtitle', { due: formatDay(period.dueOn) }) : undefined;

  if (potLoading && !period) {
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

  const practice = (
    <View style={styles.practice}>
      <Icon name="science" size={iconSize.md} color={colors.warning} />
      <Text style={styles.practiceText}>{t('pay.practice')}</Text>
    </View>
  );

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
          <Row label={t('pay.from')} value={spaced(localNumber(payment.phone))} />
          <Row label={t('si.tpin')} value={payment.tpin} />
          {payment.paidAt ? <Row label={t('pay.paidAt')} value={formatDateTime(payment.paidAt)} /> : null}
        </Card>
        {/* The payment now counts in the Trading Record a lender sees. */}
        <TextLink
          accent
          label={t('pay.toTradingRecord')}
          onPress={() => router.push({ pathname: '/trading-record', params: { withTax: '1' } })}
        />
        {payment.simulated ? practice : null}
      </Screen>
    );
  }

  // The prompt is open on the owner's phone.
  if (payment?.status === 'waiting') {
    return (
      <Screen back title={title} subtitle={subtitle}>
        <Card style={styles.waiting}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={styles.waitingTitle}>{t('pay.approveTitle')}</Text>
          <Text style={styles.waitingBody}>
            {t('pay.approveBody', {
              amount: formatKwacha(payment.amount),
              phone: spaced(localNumber(payment.phone)),
            })}
          </Text>
        </Card>
        <Card>
          <Row label={t('pay.prn')} value={grouped(payment.prn)} />
          <Row label={t('pay.prnValid')} value={formatDay(payment.prnExpiresAt)} />
        </Card>
        {payment.simulated ? practice : null}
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
            onPress={() => void Linking.openURL(ZRA_TAX_ONLINE_URL)}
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

  const amount = pot.potBalance;
  const failed = payment?.status === 'failed' ? payment.failure : null;

  return (
    <Screen
      back
      title={title}
      subtitle={subtitle}
      footer={
        amount > 0 ? (
          <Button
            label={failed ? t('pay.tryAgain') : t('pay.payAmount', { amount: formatKwacha(amount) })}
            icon="account_balance"
            loading={busy}
            disabled={!loaded && Boolean(deviceToken)}
            onPress={() => void pay()}
          />
        ) : undefined
      }
    >
      {deviceToken ? null : <ConnectNotice title={t('pay.connect')} />}
      {failed ? <Notice tone="error">{failed}</Notice> : null}

      {amount > 0 ? (
        <>
          <View style={styles.hero}>
            <Pill label={t('standing.turnoverTax')} tone="neutral" />
            <Text style={styles.heroLabel}>{t('pay.fromPot')}</Text>
            <Amount value={formatKwacha(amount)} size="lg" />
          </View>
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
              hint={t('si.tpinHint')}
              required
            />
          ) : null}
          <Text style={styles.caption}>{t('pay.howItWorks')}</Text>
          {standing.checkVat ? <Notice tone="info">{t('standing.checkVat')}</Notice> : null}
          {practice}
        </>
      ) : (
        <EmptyState
          message={t('pay.nothing')}
          action={{ label: t('tax.pot.title'), icon: 'savings', onPress: () => router.replace('/tax/pot') }}
        />
      )}

      {error ? <Notice tone="error">{error}</Notice> : null}
    </Screen>
  );
}

const styles = themed(() => StyleSheet.create({
  hero: { alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.md },
  heroLabel: { fontSize: typeScale.label, color: colors.textMuted },
  caption: { fontSize: typeScale.caption, color: colors.textMuted },
  practice: {
    flexDirection: 'row',
    gap: spacing.sm,
    alignItems: 'flex-start',
    padding: spacing.md,
    borderRadius: radii.md,
    backgroundColor: colors.warningSoft,
  },
  practiceText: { flex: 1, fontSize: typeScale.label, color: colors.text },
  register: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.lg },
  step: { flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start' },
  stepNo: { width: 24, fontSize: typeScale.body, fontWeight: '800', color: colors.primaryInk },
  stepText: { flex: 1, fontSize: typeScale.body, color: colors.text },
  waiting: { alignItems: 'center', gap: spacing.md, paddingVertical: spacing.xl },
  waitingTitle: { fontSize: typeScale.heading, fontWeight: '800', color: colors.text, textAlign: 'center' },
  waitingBody: { fontSize: typeScale.body, color: colors.text, textAlign: 'center' },
}));

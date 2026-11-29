import { useFocusEffect, useRouter } from 'expo-router';
import type { AndroidSymbol } from 'expo-symbols';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { usePermissionGuard } from '@/auth/permissions';
import { useAuth } from '@/auth/session';
import { Notice } from '@/components/auth';
import { CashResult } from '@/components/cash-result';
import { DrawerChange } from '@/components/drawer-change';
import {
  Button,
  EmptyState,
  ErrorState,
  Icon,
  LoadingList,
  Screen,
  SectionTitle,
  TextLink,
} from '@/components/ui';
import { PermissionError } from '@/core';
import { useReconciliation } from '@/db/hooks';
import { DEMO_TOOLS } from '@/lib/demo';
import {
  ignorePayment,
  injectDemoMessages,
  markSalePaid,
  pairPayment,
  voidSale,
  type SaleToChoose,
  type SaleWithoutPayment,
} from '@/db/repos';
import { useI18n } from '@/i18n';
import { useFlash } from '@/lib/use-flash';
import { formatDay, formatKwacha, formatTime } from '@/lib/format';
import { markVisited } from '@/lib/getting-started';
import { colors, elevation, fonts, iconSize, radii, spacing, themed, touch, typeScale } from '@/theme/tokens';

const time = (iso: string) => new Date(iso).toTimeString().slice(0, 5);
// Older sales beyond these sit behind a link, so the cash box stays in reach.
const EARLIER_SHOWN = 3;

/**
 * Two jobs, each saying what to do: paste the message when a customer pays by
 * phone, and count the drawer at closing. Anything that does not add up is a
 * card with one question and its answers.
 */
export default function ReconcileScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const db = useSQLiteContext();
  const { can } = useAuth();
  const guard = usePermissionGuard();
  const { data, initialLoading, error, reload } = useReconciliation();
  // Opening this tab ticks "Check today's money" on the start list.
  useFocusEffect(useCallback(() => markVisited('reconcile'), []));
  const canResolve = can('reconcile.resolve');
  const canCountCash = can('cash.count');
  const seesMoney = can('money.insights');

  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  // "Done" notices fade on their own; errors stay until dealt with.
  const [message, setMessage] = useFlash();
  const [showMatched, setShowMatched] = useState(false);
  const [showEarlier, setShowEarlier] = useState(false);

  async function perform(action: () => Promise<unknown>, success?: string) {
    setBusy(true);
    setActionError(null);
    setMessage(null);
    try {
      guard('reconcile.resolve');
      await action();
      if (success) setMessage(success);
      reload();
    } catch (cause) {
      setActionError(
        cause instanceof PermissionError
          ? t('permission.denied')
          : cause instanceof Error
            ? cause.message
            : t('reconcile.error')
      );
    } finally {
      setBusy(false);
    }
  }

  /** Cancelling a sale is the one action that asks first: it cannot be taken back. */
  function confirmVoid(saleId: string, total: number) {
    Alert.alert(t('money.voidTitle'), t('money.voidBody', { amount: formatKwacha(total) }), [
      { text: t('money.keep'), style: 'cancel' },
      {
        text: t('money.voidConfirm'),
        style: 'destructive',
        onPress: () => void perform(() => voidSale(db, saleId, 'No payment received')),
      },
    ]);
  }

  if (!data) {
    return (
      <Screen title={t('nav.money')}>
        {initialLoading ? (
          <LoadingList label={t('state.loading')} hero count={2} />
        ) : error ? (
          <ErrorState
            title={t('state.error.title')}
            message={t('state.error.message')}
            detail={error}
            retryLabel={t('common.retry')}
            onRetry={reload}
          />
        ) : (
          <EmptyState
            icon="fact_check"
            title={t('reconcile.empty.title')}
            message={t('reconcile.empty.message')}
            action={{ label: t('common.retry'), icon: 'refresh', onPress: reload }}
          />
        )}
      </Screen>
    );
  }

  const cash = data.cash;
  const toCheck =
    data.salesWithoutPayment.length +
    data.needsReview.length +
    data.paymentsWithoutSale.length +
    data.earlier.length;
  const saleVars = (sale: SaleWithoutPayment) => ({
    provider: sale.provider ?? t('sale.new.mobileMoney'),
    time: time(sale.createdAt),
  });
  const todayMeta = (sale: SaleWithoutPayment) => t('money.q.saleAt', saleVars(sale));
  const earlierMeta = (sale: SaleWithoutPayment) =>
    t('money.q.saleOn', { ...saleVars(sale), date: formatDay(sale.createdAt) });

  /** A sale with no message for it: did the money come? */
  const askGotIt = (sale: SaleWithoutPayment, key: string, meta: string) => (
    <Question
      key={key}
      icon="receipt_long"
      question={t('money.q.gotIt')}
      amount={sale.total}
      meta={meta}
      yes={{ label: t('common.yes'), icon: 'check', onPress: () => void perform(() => markSalePaid(db, sale.saleId)) }}
      no={{ label: t('common.no'), icon: 'close', onPress: () => confirmVoid(sale.saleId, sale.total) }}
      busy={busy}
    />
  );

  /** A plain "yes" would not say which message paid, so one is picked. */
  const askWhich = (sale: SaleToChoose, meta: string) => (
    <Question
      key={sale.paymentId}
      icon="help"
      question={t('money.q.which')}
      amount={sale.total}
      meta={meta}
      hint={t('money.q.whichHint')}
      choices={sale.messages.map((message) => ({
        key: message.txnId,
        label: [time(message.receivedAt), message.sender || message.reference || message.provider].join(' · '),
        icon: 'sms',
        onPress: () => void perform(() => pairPayment(db, sale.paymentId, message.txnId)),
      }))}
      no={{ label: t('money.q.noMoney'), icon: 'close', onPress: () => confirmVoid(sale.saleId, sale.total) }}
      busy={busy}
    />
  );

  return (
    <Screen title={t('nav.money')} subtitle={t('reconcile.today')}>
      {message ? <Notice tone="success">{message}</Notice> : null}
      {actionError ? <Notice tone="error">{actionError}</Notice> : null}

      {canResolve ? (
        <>
          <SectionTitle>{t('money.phone.title')}</SectionTitle>
          <View style={styles.card}>
            <Text style={styles.ask}>{t('money.phone.ask')}</Text>
            <Button label={t('money.phone.paste')} icon="sms" onPress={() => router.push('/payment-message')} />
          </View>

          {toCheck === 0 && data.matched.length > 0 ? (
            <View style={styles.row}>
              <Icon name="check_circle" size={iconSize.lg} color={colors.success} />
              <Text style={styles.good} accessibilityLiveRegion="polite">
                {t('money.phone.allMatched')}
              </Text>
            </View>
          ) : null}

          {data.salesWithoutPayment.map((sale) => askGotIt(sale, sale.saleId, todayMeta(sale)))}

          {data.needsReview.map((sale) => askWhich(sale, todayMeta(sale)))}

          {data.paymentsWithoutSale.map((payment) => (
            <Question
              key={payment.txnId}
              icon="sms"
              question={t('money.q.wasSale')}
              amount={payment.amount}
              meta={[
                t('money.q.messageAt', { provider: payment.provider, time: time(payment.receivedAt) }),
                payment.sender,
              ]
                .filter(Boolean)
                .join(' · ')}
              // An owner with staff does not sell, so say who records it.
              hint={can('sales.record') ? undefined : t('money.q.askStaff')}
              yes={
                can('sales.record')
                  ? { label: t('money.makeSale'), icon: 'point_of_sale', onPress: () => router.push('/sale/new') }
                  : undefined
              }
              no={{ label: t('money.notSale'), icon: 'block', onPress: () => void perform(() => ignorePayment(db, payment.txnId)) }}
              busy={busy}
            />
          ))}

          {data.matched.length > 0 ? (
            <View style={styles.matched}>
              <TextLink
                accent
                label={showMatched ? t('reconcile.hideMatched') : t('reconcile.showMatched', { count: data.matched.length })}
                onPress={() => setShowMatched((value) => !value)}
              />
              {showMatched
                ? data.matched.map((match) => (
                    <View key={`${match.saleId}-${match.txnId}`} style={styles.matchRow}>
                      <Icon name="check_circle" size={iconSize.md} color={colors.success} />
                      <Text style={styles.matchAmount}>{formatKwacha(match.amount)}</Text>
                      <Text style={styles.muted}>{time(match.at)}</Text>
                    </View>
                  ))
                : null}
            </View>
          ) : null}

          {/* Tax counts these too, so they must be answerable somewhere. */}
          {data.earlier.length > 0 ? (
            <>
              <SectionTitle>{t('money.phone.earlier')}</SectionTitle>
              {(showEarlier ? data.earlier : data.earlier.slice(0, EARLIER_SHOWN)).map((sale) =>
                sale.messages.length > 0
                  ? askWhich(sale, earlierMeta(sale))
                  : askGotIt(sale, sale.paymentId, earlierMeta(sale))
              )}
              {data.earlier.length > EARLIER_SHOWN ? (
                <TextLink
                  accent
                  label={
                    showEarlier
                      ? t('money.phone.showFewer')
                      : t('money.phone.showAll', { count: data.earlier.length })
                  }
                  onPress={() => setShowEarlier((value) => !value)}
                />
              ) : null}
            </>
          ) : null}
        </>
      ) : null}

      <SectionTitle>{t('money.cash.section')}</SectionTitle>
      <View style={styles.card}>
        {cash.countedCash === undefined ? (
          <>
            <Text style={styles.ask}>{t('money.cash.closing')}</Text>
            <Button
              label={t('money.cash.count')}
              icon="calculate"
              variant="secondary"
              disabled={!canCountCash}
              onPress={() => router.push('/cash-count')}
            />
          </>
        ) : (
          <>
            {/* Owners see the answer; staff count blind. */}
            {seesMoney ? (
              <CashResult counted={cash.countedCash} expected={cash.expected} openingFloat={cash.openingFloat} />
            ) : null}
            {seesMoney && cash.note ? <Text style={styles.muted}>{cash.note}</Text> : null}
            {cash.countedAt ? (
              <View style={styles.row}>
                <Icon name="check_circle" size={iconSize.md} color={colors.success} />
                <Text style={styles.good}>{t('reconcile.cash.savedAt', { time: formatTime(cash.countedAt) })}</Text>
              </View>
            ) : null}
            {seesMoney ? (
              <Button
                label={t('money.cash.again')}
                icon="refresh"
                variant="secondary"
                onPress={() => router.push('/cash-count')}
              />
            ) : (
              <Text style={styles.muted}>{t('reconcile.cash.staffNote')}</Text>
            )}
          </>
        )}
        {/* The owner's setting; staff count without seeing it. */}
        {seesMoney ? <DrawerChange amount={cash.drawerChange} onSaved={reload} /> : null}
      </View>

      {canResolve && DEMO_TOOLS ? (
        <View style={styles.demo}>
          <TextLink
            label={t('reconcile.demo')}
            onPress={() => void perform(() => injectDemoMessages(db, data.day), t('reconcile.demoAdded'))}
          />
        </View>
      ) : null}
    </Screen>
  );
}

type Answer = { label: string; icon: AndroidSymbol; onPress: () => void };

/** One thing to sort out: the question, the amount, and the answers as big buttons. */
function Question({
  icon,
  question,
  amount,
  meta,
  hint,
  choices,
  yes,
  no,
  busy,
}: {
  icon: AndroidSymbol;
  question: string;
  amount: number;
  meta: string;
  hint?: string;
  /** Answers listed one above the other, such as the messages to pick from. */
  choices?: (Answer & { key: string })[];
  yes?: Answer;
  no?: Answer;
  busy: boolean;
}) {
  return (
    <View style={styles.card}>
      <View style={styles.questionHead}>
        <View style={styles.questionIcon}>
          <Icon name={icon} size={iconSize.lg} color={colors.warning} />
        </View>
        <View style={styles.questionText}>
          <Text style={styles.ask}>{question}</Text>
          <Text style={styles.amount}>{formatKwacha(amount)}</Text>
          <Text style={styles.muted}>{meta}</Text>
        </View>
      </View>
      {hint ? <Text style={styles.muted}>{hint}</Text> : null}
      {choices?.map((choice) => (
        <Button key={choice.key} label={choice.label} icon={choice.icon} disabled={busy} onPress={choice.onPress} />
      ))}
      <View style={styles.answers}>
        {yes ? (
          <View style={styles.answer}>
            <Button label={yes.label} icon={yes.icon} disabled={busy} onPress={yes.onPress} />
          </View>
        ) : null}
        {no ? (
          <View style={styles.answer}>
            <Button label={no.label} icon={no.icon} variant="secondary" disabled={busy} onPress={no.onPress} />
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  card: {
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radii.xl,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    ...elevation.card,
  },
  ask: { fontSize: typeScale.heading, color: colors.text, fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  good: { flex: 1, fontSize: typeScale.body, color: colors.success, fontWeight: '600' },
  muted: { fontSize: typeScale.body, color: colors.textMuted },
  questionHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  questionIcon: {
    width: touch.big,
    height: touch.big,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.warningSoft,
  },
  questionText: { flex: 1, gap: spacing.xxs },
  amount: { fontFamily: fonts.display, fontSize: typeScale.display, color: colors.text, fontVariant: ['tabular-nums'] },
  answers: { flexDirection: 'row', gap: spacing.sm },
  answer: { flex: 1 },
  matched: { gap: spacing.xs },
  matchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: touch.minHeight },
  matchAmount: { flex: 1, fontFamily: fonts.display, fontSize: typeScale.body, color: colors.text, fontVariant: ['tabular-nums'] },
  demo: { alignItems: 'center' },
}));

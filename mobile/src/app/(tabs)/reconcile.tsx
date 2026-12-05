import { useFocusEffect, useRouter, type Href } from 'expo-router';
import type { AndroidSymbol } from 'expo-symbols';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { usePermissionGuard } from '@/auth/permissions';
import { useAuth } from '@/auth/session';
import { Notice } from '@/components/auth';
import { BigTile, PressScale } from '@/components/big-ui';
import { CashResult } from '@/components/cash-result';
import { ConfirmSheet, type Confirm } from '@/components/confirm-sheet';
import { DrawerChange } from '@/components/drawer-change';
import { ReasonSheet, type ReasonRequest } from '@/components/reason-sheet';
import {
  Button,
  EmptyState,
  ErrorState,
  Icon,
  ListGroup,
  ListRow,
  LoadingList,
  Pill,
  Row,
  Screen,
  SectionTitle,
  TextLink,
} from '@/components/ui';
import { UndoBar } from '@/components/undo-bar';
import { PermissionError, resolutionEffect, RESOLVE_REASONS, todayLocal, type ReconcileItemKind } from '@/core';
import { useDayHistory, useMoneyDay } from '@/db/hooks';
import {
  injectDemoMessages,
  resolveReconciliationItem,
  type PaymentWithoutSale,
  type SaleToChoose,
  type SaleWithoutPayment,
} from '@/db/repos';
import { useI18n } from '@/i18n';
import { differenceText } from '@/lib/day-close-pdf';
import { DEMO_TOOLS } from '@/lib/demo';
import { formatDay, formatKwacha, formatTime } from '@/lib/format';
import { markVisited } from '@/lib/getting-started';
import { moneyChanged } from '@/lib/money-changed';
import { itemAge, itemName } from '@/lib/open-item';
import { createUndoQueue, type Waiting } from '@/lib/undo';
import { useFlash } from '@/lib/use-flash';
import { colors, elevation, fonts, iconSize, radii, spacing, themed, touch, typeScale } from '@/theme/tokens';

const time = (iso: string) => new Date(iso).toTimeString().slice(0, 5);
// Waiting questions beyond these sit behind a link, so the cash box stays in reach.
const ROWS_SHOWN = 5;

/** Something waiting for an answer: how it looks as one row, and as the open card. */
interface OpenQuestion {
  key: string;
  at: string;
  icon: AndroidSymbol;
  amount: number;
  /** The row's second line, such as "MTN sale, 12:00". */
  name: string;
  /** How long it has waited, for items from earlier days. */
  age?: string;
  card: () => ReactNode;
}

/**
 * The next question to answer and the next button to press. One question is
 * open at a time and the others wait as rows; everything else on the screen is
 * one number, one tile or one row that opens the detail.
 */
export default function ReconcileScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const db = useSQLiteContext();
  const { user, can } = useAuth();
  const guard = usePermissionGuard();
  const { data: today, initialLoading, error, reload } = useMoneyDay(user);
  // Opening this tab ticks "Check today's money" on the start list.
  useFocusEffect(useCallback(() => markVisited('reconcile'), []));
  const canResolve = can('reconcile.resolve');
  const canCountCash = can('cash.count');
  const canClose = can('reconciliation.close');
  const seesMoney = can('money.insights');

  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  // "Done" notices fade on their own; errors stay until dealt with.
  const [message, setMessage] = useFlash();
  // The row the owner tapped; otherwise the first question is the open one.
  const [picked, setPicked] = useState<string | null>(null);
  const [showMatched, setShowMatched] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [showDays, setShowDays] = useState(false);
  const { data: history, reload: reloadHistory } = useDayHistory(seesMoney);
  const [asking, setAsking] = useState<Confirm | null>(null);
  const busyRef = useRef(false);
  const [reasoning, setReasoning] = useState<ReasonRequest | null>(null);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [queue] = useState(() => createUndoQueue(setWaiting));
  // Cards already answered stay out of sight while their answer waits or saves.
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set());
  // Leaving the tab saves whatever is still waiting.
  useFocusEffect(useCallback(() => () => void queue.flush(), [queue]));

  async function perform(action: () => Promise<unknown>, success?: string): Promise<boolean> {
    if (busyRef.current || busy) return false;
    busyRef.current = true;
    setBusy(true);
    setActionError(null);
    setMessage(null);
    try {
      guard('reconcile.resolve');
      await action();
      if (success) setMessage(success);
      reload();
      reloadHistory();
      moneyChanged();
      return true;
    } catch (cause) {
      setActionError(
        cause instanceof PermissionError
          ? t('permission.denied')
          : cause instanceof Error
            ? cause.message
            : t('reconcile.error')
      );
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const bringBack = (key: string) =>
    setAnswered((keys) => new Set([...keys].filter((other) => other !== key)));

  /** The card goes at once; the answer is saved only after the undo bar does. */
  function answer(key: string, said: string, action: () => Promise<unknown>) {
    setAnswered((keys) => new Set(keys).add(key));
    queue.hold({
      key,
      message: said,
      save: async () => {
        // A refused answer brings its question back, with the reason on top.
        if (!(await perform(action))) bringBack(key);
      },
    });
  }

  function undo() {
    const dropped = queue.undo();
    if (dropped) bringBack(dropped.key);
  }

  /** Saves a waiting answer before another screen reads or writes. */
  async function go(href: Href) {
    await queue.flush();
    router.push(href);
  }

  /** Every answer is kept with who gave it, when and why. */
  const resolve = (input: Parameters<typeof resolveReconciliationItem>[2]) =>
    resolveReconciliationItem(db, user!, input);

  /** Cancelling a sale is the one action that asks first: it cannot be taken back. */
  function confirmVoid(
    input: Parameters<typeof resolveReconciliationItem>[2],
    total: number,
    detail: string,
    message = t('money.voidBody')
  ) {
    setAsking({
      title: t('money.voidTitle'),
      message,
      amount: formatKwacha(total),
      detail,
      icon: 'block',
      tone: 'danger',
      confirmLabel: t('money.voidConfirm'),
      keepLabel: t('money.keep'),
      onConfirm: () => void queue.flush().then(() => perform(() => resolve(input))),
    });
  }

  /** An answer with its own reason and note, for what Yes and No do not say. */
  function askReason(kind: ReconcileItemKind, refId: string, key: string, total: number, detail: string) {
    setReasoning({
      detail: `${detail} · ${formatKwacha(total)}`,
      // With several messages fitting, "customer paid" is said by picking one.
      reasons: RESOLVE_REASONS.filter((reason) => !(kind === 'needs_review' && reason === 'customer_paid')),
      onSave: (reason, note) => {
        const input = { kind, refId, reason, note };
        if (resolutionEffect(kind, reason) === 'void') {
          confirmVoid(input, total, detail, t('money.voidBody.reason'));
        } else {
          answer(key, t('money.said.answered'), () => resolve(input));
        }
      },
    });
  }

  if (!today) {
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

  const data = today.reconciliation;
  const cash = data.cash;
  // Everything that left today, whatever the owner decides about each claim.
  const moneyOut = [...today.expenses, ...today.drawings].reduce((total, row) => total + row.amount, 0);
  const left = today.moneyIn - moneyOut;
  const stillOpen = (sale: SaleWithoutPayment) =>
    !answered.has(`sale:${sale.saleId}`) && !answered.has(`pay:${sale.paymentId}`);
  const unanswered = (payment: PaymentWithoutSale) => !answered.has(`msg:${payment.txnId}`);
  const claims = can('expense.approve') ? today.pending.length : 0;
  const providerOf = (provider?: string) => provider ?? t('sale.new.mobileMoney');
  const ageOf = (at: string) => itemAge(t, todayLocal(new Date(at)), data.day);

  /** A sale with no message for it: did the money come? */
  const askGotIt = (sale: SaleWithoutPayment, meta: string, age?: string) => (
    <Question
      key={sale.paymentId}
      icon="receipt_long"
      question={t('money.q.gotIt')}
      amount={sale.total}
      meta={meta}
      age={age}
      yes={{
        label: t('common.yes'),
        icon: 'check',
        onPress: () =>
          answer(`sale:${sale.saleId}`, t('money.said.paid'), () =>
            resolve({ kind: 'sale_no_payment', refId: sale.paymentId, reason: 'customer_paid' })
          ),
      }}
      no={{
        label: t('common.no'),
        icon: 'close',
        onPress: () =>
          confirmVoid({ kind: 'sale_no_payment', refId: sale.paymentId, reason: 'not_a_sale' }, sale.total, meta),
      }}
      onReason={() => askReason('sale_no_payment', sale.paymentId, `sale:${sale.saleId}`, sale.total, meta)}
      busy={busy}
    />
  );

  /** A plain "yes" would not say which message paid, so one is picked. */
  const askWhich = (sale: SaleToChoose, meta: string, age?: string) => (
    <Question
      key={sale.paymentId}
      icon="help"
      question={t('money.q.which')}
      amount={sale.total}
      meta={meta}
      age={age}
      hint={t('money.q.whichHint')}
      choices={sale.messages.map((message) => ({
        key: message.txnId,
        label: [time(message.receivedAt), message.sender || message.reference || message.provider].join(' · '),
        icon: 'sms',
        onPress: () =>
          answer(`pay:${sale.paymentId}`, t('money.said.paid'), () =>
            resolve({ kind: 'needs_review', refId: sale.paymentId, reason: 'customer_paid', txnId: message.txnId })
          ),
      }))}
      no={{
        label: t('money.q.noMoney'),
        icon: 'close',
        onPress: () =>
          confirmVoid({ kind: 'needs_review', refId: sale.paymentId, reason: 'not_a_sale' }, sale.total, meta),
      }}
      onReason={() => askReason('needs_review', sale.paymentId, `pay:${sale.paymentId}`, sale.total, meta)}
      busy={busy}
    />
  );

  /** Money no sale claims: was it a sale? */
  const askWasSale = (payment: PaymentWithoutSale, meta: string, age?: string) => (
    <Question
      key={payment.txnId}
      icon="sms"
      question={t('money.q.wasSale')}
      amount={payment.amount}
      meta={[meta, payment.sender].filter(Boolean).join(' · ')}
      age={age}
      // An owner with staff does not sell, so say who records it.
      hint={can('sales.record') ? undefined : t('money.q.askStaff')}
      yes={
        can('sales.record')
          ? { label: t('money.makeSale'), icon: 'point_of_sale', onPress: () => void go('/sale/new') }
          : undefined
      }
      no={{
        label: t('money.notSale'),
        icon: 'block',
        onPress: () =>
          answer(`msg:${payment.txnId}`, t('money.said.notSale'), () =>
            resolve({ kind: 'payment_no_sale', refId: payment.txnId, reason: 'not_a_sale' })
          ),
      }}
      onReason={() =>
        askReason(
          'payment_no_sale',
          payment.txnId,
          `msg:${payment.txnId}`,
          payment.amount,
          itemName(t, 'payment_no_sale', payment.provider)
        )
      }
      busy={busy}
    />
  );

  // Today's items show the time; earlier ones the date and how long they have waited.
  const saleQuestion = (sale: SaleWithoutPayment | SaleToChoose, earlier: boolean): OpenQuestion => {
    const choose = 'messages' in sale && sale.messages.length > 0 ? sale : null;
    const provider = providerOf(sale.provider);
    const meta = earlier
      ? t('money.q.saleDate', { provider, date: formatDay(sale.createdAt) })
      : t('money.q.saleAt', { provider, time: time(sale.createdAt) });
    const age = earlier ? ageOf(sale.createdAt) : undefined;
    return {
      key: `pay:${sale.paymentId}`,
      at: sale.createdAt,
      icon: choose ? 'help' : 'receipt_long',
      amount: sale.total,
      name: earlier ? itemName(t, 'sale_no_payment', sale.provider) : meta,
      age,
      card: () => (choose ? askWhich(choose, meta, age) : askGotIt(sale, meta, age)),
    };
  };
  const messageQuestion = (payment: PaymentWithoutSale, earlier: boolean): OpenQuestion => {
    const meta = earlier
      ? t('money.q.messageDate', { provider: payment.provider, date: formatDay(payment.receivedAt) })
      : t('money.q.messageAt', { provider: payment.provider, time: time(payment.receivedAt) });
    const age = earlier ? ageOf(payment.receivedAt) : undefined;
    return {
      key: `msg:${payment.txnId}`,
      at: payment.receivedAt,
      icon: 'sms',
      amount: payment.amount,
      name: earlier ? itemName(t, 'payment_no_sale', payment.provider) : meta,
      age,
      card: () => askWasSale(payment, meta, age),
    };
  };

  // Today's questions first, then earlier ones, newest first.
  const questions: OpenQuestion[] = canResolve
    ? [
        ...data.salesWithoutPayment.filter(stillOpen).map((sale) => saleQuestion(sale, false)),
        ...data.needsReview.filter(stillOpen).map((sale) => saleQuestion(sale, false)),
        ...data.paymentsWithoutSale.filter(unanswered).map((payment) => messageQuestion(payment, false)),
        ...[
          ...data.earlier.filter(stillOpen).map((sale) => saleQuestion(sale, true)),
          ...data.earlierPayments.filter(unanswered).map((payment) => messageQuestion(payment, true)),
        ].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime()),
      ]
    : [];
  const current = questions.find((question) => question.key === picked) ?? questions[0];
  const rest = questions.filter((question) => question !== current);
  const claimsText = t(claims === 1 ? 'expense.review.countOne' : 'expense.review.countMany', { count: claims });

  const dayLink = { pathname: '/day/[day]' as const, params: { day: data.day } };
  const recordsSpending = can('expense.record') && !cash.closed;
  const notClosed = history.filter((past) => !past.closed).length;
  const undoBar = waiting ? <UndoBar message={waiting.message} onUndo={undo} /> : undefined;

  return (
    <Screen banner title={t('nav.money')} footer={undoBar}>
      {message ? <Notice tone="success">{message}</Notice> : null}
      {actionError ? <Notice tone="error">{actionError}</Notice> : null}

      {/* Today in three numbers; the whole card opens the day. */}
      {seesMoney ? (
        <PressScale
          onPress={() => void go(dayLink)}
          accessibilityLabel={[
            `${t('money.today.in')}: ${formatKwacha(today.moneyIn)}`,
            `${t('money.today.out')}: ${formatKwacha(moneyOut)}`,
            `${t('money.today.left')}: ${formatKwacha(left)}`,
          ].join('. ')}
          style={[styles.card, styles.strip]}
        >
          <View style={styles.stripRows}>
            <Row label={t('money.today.in')} value={formatKwacha(today.moneyIn)} />
            <Row label={t('money.today.out')} value={formatKwacha(moneyOut)} />
            <Row label={t('money.today.left')} value={formatKwacha(left)} emphasis negative={left < 0} />
          </View>
          <Icon name="chevron_right" size={iconSize.md} color={colors.textMuted} />
        </PressScale>
      ) : null}

      {canResolve ? <SectionTitle>{t('money.group.mobile')}</SectionTitle> : null}
      {questions.length + claims > 0 ? <SectionTitle>{t('money.needsYou')}</SectionTitle> : null}
      {current?.card()}

      {rest.length > 0 || claims > 0 ? (
        <ListGroup>
          {(showAll ? rest : rest.slice(0, ROWS_SHOWN)).map((question) => (
            <ListRow
              key={question.key}
              icon={question.icon}
              iconTone="warning"
              title={formatKwacha(question.amount)}
              meta={question.name}
              below={question.age ? <Pill label={question.age} tone="warning" /> : null}
              onPress={() => setPicked(question.key)}
            />
          ))}
          {claims > 0 ? (
            // Not a ListRow: its one-line title would cut this sentence off in Nyanja.
            <PressScale
              onPress={() => void go('/expense/review')}
              accessibilityLabel={claimsText}
              style={[styles.card, styles.claims]}
            >
              <Icon name="pending_actions" size={iconSize.lg} color={colors.warning} />
              <Text style={styles.claimsText}>{claimsText}</Text>
              <Icon name="chevron_right" size={iconSize.md} color={colors.textMuted} />
            </PressScale>
          ) : null}
        </ListGroup>
      ) : null}
      {rest.length > ROWS_SHOWN ? (
        <TextLink
          accent
          expanded={showAll}
          label={showAll ? t('money.phone.showFewer') : t('money.phone.showAll', { count: rest.length })}
          onPress={() => setShowAll((value) => !value)}
        />
      ) : null}

      {canResolve && data.matched.length > 0 ? (
        <View style={styles.matched}>
          {questions.length === 0 ? <Notice tone="success">{t('money.phone.allMatched')}</Notice> : null}
          <TextLink
            accent
            expanded={showMatched}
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

      {/* The two things that happen during the day, as pictures. */}
      {canResolve || recordsSpending ? (
        <View style={styles.tiles}>
          {canResolve ? (
            <BigTile icon="sms" label={t('money.tile.paste')} onPress={() => void go('/payment-message')} />
          ) : null}
          {recordsSpending ? (
            <BigTile icon="wallet" label={t('home.tiles.spent')} onPress={() => void go('/expense/new')} />
          ) : null}
        </View>
      ) : null}
      {/* The owner reaches the list from the day; staff have no day screen. */}
      {seesMoney ? null : (
        <TextLink accent label={t('money.out.seeList')} onPress={() => void go('/expense/list')} />
      )}

      <SectionTitle>{t('money.cash.section')}</SectionTitle>
      <View style={styles.card}>
        {cash.closed && seesMoney ? (
          <View style={styles.row}>
            <Icon name="lock" size={iconSize.md} color={colors.success} />
            <Text style={styles.good}>
              {t('money.close.closedAt', { time: cash.closedAt ? formatTime(cash.closedAt) : '' })}
            </Text>
          </View>
        ) : null}
        {/* Before the count, and beside a result that is wrong: a forgotten
            change is the usual reason. Staff count without seeing it. */}
        {seesMoney && !cash.closed && cash.status !== 'balanced' ? (
          <DrawerChange amount={cash.drawerChange} onPress={() => void go('/drawer-change')} />
        ) : null}

        {cash.countedCash === undefined ? (
          <>
            {canClose ? <Text style={styles.ask}>{t('money.cash.then')}</Text> : null}
            <Button
              label={t('money.cash.count')}
              icon="calculate"
              // The blue button only when no question is waiting for an answer.
              variant={questions.length > 0 ? 'secondary' : 'primary'}
              disabled={!canCountCash}
              onPress={() => void go('/cash-count')}
            />
          </>
        ) : seesMoney ? (
          <>
            <CashResult
              counted={cash.countedCash}
              expected={cash.expected}
              openingFloat={cash.openingFloat}
              tolerance={cash.tolerance}
              hideDetailWhenCorrect
            />
            {cash.countedAt ? (
              <Text style={styles.muted}>{t('money.cash.countedAt', { time: formatTime(cash.countedAt) })}</Text>
            ) : null}
            {cash.closed ? (
              <Button
                label={t('money.close.receipt')}
                icon="receipt_long"
                variant="secondary"
                onPress={() => void go(dayLink)}
              />
            ) : data.movedAfterCount ? (
              // Closing would be refused, so counting again is the next step.
              <>
                <Notice tone="warning">{t('money.cash.stale')}</Notice>
                <Button label={t('money.cash.again')} icon="refresh" onPress={() => void go('/cash-count')} />
              </>
            ) : (
              <>
                {canClose ? (
                  <Button
                    label={t('money.close.action')}
                    icon="lock"
                    variant={questions.length > 0 ? 'secondary' : 'primary'}
                    onPress={() => void go({ pathname: '/day/[day]', params: { day: data.day, close: '1' } })}
                  />
                ) : null}
                <TextLink accent label={t('money.cash.again')} onPress={() => void go('/cash-count')} />
              </>
            )}
          </>
        ) : (
          // Staff count once and blind.
          <>
            {cash.countedAt ? (
              <View style={styles.row}>
                <Icon name="check_circle" size={iconSize.md} color={colors.success} />
                <Text style={styles.good}>{t('reconcile.cash.savedAt', { time: formatTime(cash.countedAt) })}</Text>
              </View>
            ) : null}
            <Text style={styles.muted}>{t('reconcile.cash.staffNote')}</Text>
          </>
        )}
      </View>

      {seesMoney && history.length > 0 ? (
        <>
          <ListRow
            icon={notClosed > 0 ? 'pending_actions' : 'history'}
            iconTone={notClosed > 0 ? 'warning' : undefined}
            title={t('money.history.title')}
            // Days left open are waiting on the owner: an amber count and what to do.
            meta={notClosed > 0 ? t('money.history.prompt') : null}
            below={
              notClosed > 0 ? <Pill solid tone="warning" label={t('money.history.summary', { count: notClosed })} /> : null
            }
            onPress={() => setShowDays((value) => !value)}
          />
          {showDays ? (
            <ListGroup>
              {history.map((past) => (
                <ListRow
                  key={past.day}
                  icon={past.closed ? 'lock' : 'history'}
                  iconTone={past.closed ? 'success' : 'neutral'}
                  title={`${formatDay(past.day)} · ${t(past.closed ? 'money.history.closed' : 'money.history.notClosed')}`}
                  meta={
                    past.difference === null
                      ? t('money.history.notCounted')
                      : differenceText(t, past.difference, past.status)
                  }
                  below={
                    past.openCount > 0 ? (
                      <Pill
                        tone="warning"
                        label={t(past.openCount === 1 ? 'money.history.openOne' : 'money.history.openMany', {
                          count: past.openCount,
                        })}
                      />
                    ) : null
                  }
                  onPress={() => void go({ pathname: '/day/[day]', params: { day: past.day } })}
                />
              ))}
            </ListGroup>
          ) : null}
        </>
      ) : null}

      {canResolve && DEMO_TOOLS ? (
        <View style={styles.demo}>
          <TextLink
            label={t('reconcile.demo')}
            onPress={() =>
              void queue.flush().then(() => perform(() => injectDemoMessages(db, data.day), t('reconcile.demoAdded')))
            }
          />
        </View>
      ) : null}

      <ReasonSheet request={reasoning} onClose={() => setReasoning(null)} />
      <ConfirmSheet request={asking} onClose={() => setAsking(null)} />
    </Screen>
  );
}

type Answer = { label: string; icon: AndroidSymbol; onPress: () => void };

/** The one open question: the amount, and the answers as big buttons. */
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
  age,
  onReason,
}: {
  icon: AndroidSymbol;
  question: string;
  amount: number;
  meta: string;
  /** How long it has been open, for items from earlier days. */
  age?: string;
  hint?: string;
  /** Answers listed one above the other, such as the messages to pick from. */
  choices?: (Answer & { key: string })[];
  yes?: Answer;
  no?: Answer;
  /** Opens the list of reasons. */
  onReason?: () => void;
  busy: boolean;
}) {
  const { t } = useI18n();
  return (
    <View style={styles.card}>
      <View style={styles.row}>
        <Icon name={icon} size={iconSize.md} color={colors.warning} />
        <Text style={styles.questionAsk}>{question}</Text>
      </View>
      <View style={styles.figures}>
        <Text style={styles.amount}>{formatKwacha(amount)}</Text>
        <View style={styles.metaRow}>
          <Text style={styles.meta}>{meta}</Text>
          {age ? <Pill label={age} tone="warning" /> : null}
        </View>
      </View>
      {hint ? <Text style={styles.muted}>{hint}</Text> : null}
      {/* Outlined, so a list of messages is not a wall of blue. */}
      {choices?.map((choice) => (
        <Button
          key={choice.key}
          label={choice.label}
          icon={choice.icon}
          variant="secondary"
          disabled={busy}
          onPress={choice.onPress}
        />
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
      {onReason ? <TextLink accent label={t('money.q.otherReason')} onPress={onReason} /> : null}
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
  strip: { flexDirection: 'row', alignItems: 'center', overflow: 'hidden' },
  stripRows: { flex: 1 },
  claims: { flexDirection: 'row', alignItems: 'center', minHeight: touch.big, overflow: 'hidden' },
  claimsText: { flex: 1, fontSize: typeScale.body, fontWeight: '700', color: colors.text },
  tiles: { flexDirection: 'row', gap: spacing.sm },
  ask: { fontSize: typeScale.heading, color: colors.text, fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  good: { flex: 1, fontSize: typeScale.body, color: colors.success, fontWeight: '600' },
  muted: { fontSize: typeScale.body, color: colors.textMuted },
  questionAsk: { flex: 1, fontSize: typeScale.heading, color: colors.text, fontWeight: '700' },
  figures: { gap: spacing.xxs },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  meta: { flexShrink: 1, fontSize: typeScale.body, color: colors.textMuted },
  amount: { fontFamily: fonts.display, fontSize: typeScale.display, color: colors.text, fontVariant: ['tabular-nums'] },
  answers: { flexDirection: 'row', gap: spacing.sm },
  answer: { flex: 1 },
  matched: { gap: spacing.xs },
  matchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: touch.minHeight },
  matchAmount: { flex: 1, fontFamily: fonts.display, fontSize: typeScale.body, color: colors.text, fontVariant: ['tabular-nums'] },
  demo: { alignItems: 'center' },
}));

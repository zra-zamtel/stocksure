import * as Print from 'expo-print';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { useSQLiteContext } from 'expo-sqlite';
import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { usePermissionGuard } from '@/auth/permissions';
import { useAuth } from '@/auth/session';
import { Notice } from '@/components/auth';
import { CashResult } from '@/components/cash-result';
import { ConfirmSheet, type Confirm } from '@/components/confirm-sheet';
import { ReasonSheet, type ReasonRequest } from '@/components/reason-sheet';
import {
  Button,
  Card,
  ErrorState,
  ListGroup,
  ListRow,
  LoadingList,
  Row,
  Screen,
  SectionTitle,
  TextLink,
} from '@/components/ui';
import { PermissionError, RESOLVE_REASONS, todayLocal } from '@/core';
import { useDayReceipt, useShop } from '@/db/hooks';
import {
  closeDay,
  DayClosedError,
  RecountNeededError,
  reopenDay,
  type AcceptedItem,
  type DayReceipt,
  type Expense,
  type OpenItem,
} from '@/db/repos';
import { useSyncRenewing } from '@/db/use-sync';
import { useI18n } from '@/i18n';
import { dayCloseHtml } from '@/lib/day-close-pdf';
import { formatDay, formatKwacha, formatTime } from '@/lib/format';
import { moneyChanged } from '@/lib/money-changed';
import { itemName } from '@/lib/open-item';
import { colors, spacing, themed, typeScale } from '@/theme/tokens';

const total = (rows: readonly { amount: number }[]) => rows.reduce((sum, row) => sum + row.amount, 0);

/**
 * One day on one page: money in, money out, the drawer and what is not sorted
 * out. Until the day is closed this is where the owner closes it; afterwards it
 * is the receipt, to share or to open again.
 */
export default function DayScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const db = useSQLiteContext();
  const { user, deviceToken } = useAuth();
  const guard = usePermissionGuard();
  const sync = useSyncRenewing();
  const { data: shop } = useShop();
  const params = useLocalSearchParams<{ day: string; close?: string }>();
  const day = String(params.day ?? '');
  // Set when the owner came here to close the day, not just to look.
  const closing = params.close === '1';
  const { data, initialLoading, error, reload } = useDayReceipt(day, user);
  const [reasons, setReasons] = useState<ReadonlyMap<string, AcceptedItem>>(new Map());
  const [asking, setAsking] = useState<ReasonRequest | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const busyRef = useRef(false);

  if (!data) {
    return (
      <Screen title={t('day.receipt')} back>
        {initialLoading ? (
          <LoadingList label={t('state.loading')} count={3} />
        ) : error ? (
          <ErrorState
            title={t('state.error.title')}
            message={t('state.error.message')}
            detail={error}
            retryLabel={t('common.retry')}
            onRetry={reload}
          />
        ) : (
          <Notice tone="info">{t('day.notFound')}</Notice>
        )}
      </Screen>
    );
  }

  const receipt = data;
  const isToday = receipt.day === todayLocal();
  const counted = receipt.countedCash !== null;
  // Today's drawer can be counted again, so a count that fell behind is redone first.
  const stale = !receipt.closed && isToday && receipt.changedAfter;
  const waiting = receipt.expenses.filter((expense) => expense.status === 'pending');
  const spent = receipt.expenses.length + receipt.drawings.length > 0;
  const title = receipt.closed
    ? t('day.receipt')
    : closing
      ? t('money.close.action')
      : isToday
        ? t('common.today')
        : formatDay(receipt.day);

  async function change(action: () => Promise<void>, failed: string) {
    if (busyRef.current || busy) return;
    busyRef.current = true;
    setBusy(true);
    setProblem(null);
    try {
      guard('reconciliation.close');
      await action();
      moneyChanged();
      reload();
      if (deviceToken) void sync(deviceToken).catch(() => undefined);
    } catch (cause) {
      setProblem(
        cause instanceof PermissionError
          ? t('permission.denied')
          : cause instanceof RecountNeededError
            ? t('money.cash.stale')
            : cause instanceof DayClosedError
              ? t('money.dayClosed')
              : failed
      );
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const close = () =>
    change(async () => {
      const accept = receipt.stillOpen
        .map((item) => reasons.get(item.refId))
        .filter((item): item is AcceptedItem => Boolean(item));
      await closeDay(db, user!, receipt.day, { accept });
      setReasons(new Map());
    }, t('day.error.close'));

  async function share() {
    if (busyRef.current || busy) return;
    busyRef.current = true;
    setBusy(true);
    setProblem(null);
    try {
      const { uri } = await Print.printToFileAsync({ html: dayCloseHtml(receipt, shop?.name ?? '', t) });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: t('day.share') });
      } else {
        await Print.printAsync({ uri });
      }
    } catch {
      setProblem(t('day.error.pdf'));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function askReopen() {
    if (busyRef.current || busy) return;
    setConfirm({
      title: t('day.reopenConfirm.title'),
      message: t('day.reopenConfirm.message'),
      detail: formatDay(receipt.day),
      icon: 'lock_open',
      tone: 'warning',
      confirmLabel: t('day.reopenConfirm.confirm'),
      keepLabel: t('day.reopenConfirm.keep'),
      onConfirm: () => void change(() => reopenDay(db, user!, receipt.day), t('day.error.reopen')),
    });
  }

  function askReason(item: OpenItem) {
    setAsking({
      detail: `${itemName(t, item.kind, item.provider)} · ${formatKwacha(item.amount)}`,
      reasons: RESOLVE_REASONS,
      current: reasons.get(item.refId)?.reason,
      onSave: (reason, note) =>
        setReasons((map) => new Map(map).set(item.refId, { kind: item.kind, refId: item.refId, reason, note })),
    });
  }

  const footer = receipt.closed ? (
    <View style={styles.footer}>
      <Button label={t('day.share')} icon="picture_as_pdf" loading={busy} onPress={() => void share()} />
      <Button
        label={t('day.reopen')}
        icon="lock_open"
        variant="secondary"
        disabled={busy}
        onPress={askReopen}
      />
    </View>
  ) : counted ? (
    <View style={styles.footer}>
      {stale ? (
        <Button label={t('money.cash.again')} icon="refresh" onPress={() => router.push('/cash-count')} />
      ) : (
        <Button label={t('money.close.action')} icon="lock" loading={busy} onPress={() => void close()} />
      )}
    </View>
  ) : isToday ? (
    <Button label={t('money.cash.count')} icon="calculate" onPress={() => router.push('/cash-count')} />
  ) : undefined;

  return (
    <Screen
      title={title}
      subtitle={title === formatDay(receipt.day) ? t('money.history.notClosed') : formatDay(receipt.day)}
      back
      footer={footer}
    >
      {problem ? <Notice tone="error">{problem}</Notice> : null}
      {receipt.closed ? (
        <Notice tone="success">
          {t('day.closedBy', {
            time: receipt.closedAt ? formatTime(receipt.closedAt) : '',
            name: receipt.closedByName ?? t('staff.role.owner'),
          })}
        </Notice>
      ) : null}
      {receipt.countedCash === null ? (
        <Text style={styles.muted}>{t('money.history.notCounted')}</Text>
      ) : (
        <Card>
          <CashResult
            counted={receipt.countedCash}
            expected={receipt.expected}
            openingFloat={receipt.openingFloat}
            tolerance={receipt.tolerance}
            hideDetailWhenCorrect
          />
          {receipt.countedByName ? (
            <Text style={styles.muted}>{t('day.countedBy', { name: receipt.countedByName })}</Text>
          ) : null}
        </Card>
      )}
      {receipt.changedAfter ? (
        <Notice tone="warning">
          {t(receipt.closed ? 'day.changed' : isToday ? 'money.cash.stale' : 'day.afterCount')}
        </Notice>
      ) : null}
      {waiting.length > 0 ? (
        <Notice
          tone="warning"
          action={<TextLink accent label={t('expense.review.open')} onPress={() => router.push('/expense/review')} />}
        >
          {t(waiting.length === 1 ? 'expense.review.countOne' : 'expense.review.countMany', { count: waiting.length })}
        </Notice>
      ) : null}

      <SectionTitle>{t('day.open')}</SectionTitle>
      {receipt.accepted.length === 0 && receipt.stillOpen.length === 0 ? (
        <Text style={styles.muted}>{t('day.open.none')}</Text>
      ) : (
        <ListGroup>
          {receipt.accepted.map(({ item, amount, provider }) => (
            <ListRow
              key={item.id}
              icon="check"
              title={`${itemName(t, item.kind, provider)} · ${formatKwacha(amount)}`}
              meta={item.reason ? t('day.open.accepted', { reason: t(`reason.${item.reason}`) }) : null}
              below={item.note ? <Text style={styles.muted}>{item.note}</Text> : null}
            />
          ))}
          {receipt.stillOpen.map((item) => {
            const picked = reasons.get(item.refId);
            return (
              <ListRow
                key={item.refId}
                icon="help"
                iconTone="warning"
                title={`${itemName(t, item.kind, item.provider)} · ${formatKwacha(item.amount)}`}
                meta={
                  receipt.closed
                    ? null
                    : picked
                      ? t('day.open.accepted', { reason: t(`reason.${picked.reason}`) })
                      : t('day.open.reason')
                }
                onPress={receipt.closed ? undefined : () => askReason(item)}
              />
            );
          })}
        </ListGroup>
      )}

      <SectionTitle>{t('money.today.in')}</SectionTitle>
      <Card>
        <Row label={t('money.cash.sales')} value={formatKwacha(receipt.cashSales)} />
        <Row label={t('day.in.mobile')} value={formatKwacha(receipt.mobileSales)} />
        <Row label={t('day.total')} value={formatKwacha(receipt.cashSales + receipt.mobileSales)} emphasis />
      </Card>

      <SectionTitle>{t('money.today.out')}</SectionTitle>
      <MoneyOut receipt={receipt} />
      {/* The list screen shows today only. */}
      {isToday && spent ? (
        <TextLink accent label={t('money.out.seeList')} onPress={() => router.push('/expense/list')} />
      ) : null}

      <SectionTitle>{t('day.drawer')}</SectionTitle>
      <Card>
        <Row label={t('money.cash.change')} value={formatKwacha(receipt.openingFloat)} />
        <Row label={t('money.cash.sales')} value={formatKwacha(receipt.drawerSales)} />
        <Row label={t('money.cash.spent')} value={formatKwacha(-receipt.drawerOut)} />
        <Row label={t('money.cash.shouldBe')} value={formatKwacha(receipt.expected)} emphasis />
        <Row
          label={t('money.cash.counted')}
          value={receipt.countedCash === null ? t('money.history.notCounted') : formatKwacha(receipt.countedCash)}
        />
        {receipt.note ? <Text style={styles.muted}>{receipt.note}</Text> : null}
      </Card>

      <ReasonSheet request={asking} onClose={() => setAsking(null)} />
      <ConfirmSheet request={confirm} onClose={() => setConfirm(null)} />
    </Screen>
  );
}

function MoneyOut({ receipt }: { receipt: DayReceipt }) {
  const { t } = useI18n();
  if (receipt.expenses.length === 0 && receipt.drawings.length === 0) {
    return <Text style={styles.muted}>{t('day.out.none')}</Text>;
  }
  const group = (title: string, rows: Expense[]) =>
    rows.length === 0 ? null : (
      <View style={styles.group}>
        <Text style={styles.heading}>{`${t(title)} · ${formatKwacha(total(rows))}`}</Text>
        {rows.map((expense) => (
          <Row
            key={expense.id}
            label={[
              t(`expense.category.${expense.category}`),
              expense.paidFrom === 'mobile_money' ? t('expense.paidFrom.mobile_money') : null,
              expense.createdByName,
            ]
              .filter(Boolean)
              .join(' · ')}
            value={formatKwacha(expense.amount)}
          />
        ))}
      </View>
    );
  const withStatus = (status: Expense['status']) => receipt.expenses.filter((expense) => expense.status === status);

  return (
    <Card>
      {group('day.out.shop', withStatus('approved'))}
      {group('day.out.notShop', withStatus('rejected'))}
      {group('day.out.waiting', withStatus('pending'))}
      {receipt.drawings.length > 0 ? (
        <Row label={t('day.out.myself')} value={formatKwacha(total(receipt.drawings))} />
      ) : null}
      <Row label={t('day.total')} value={formatKwacha(total(receipt.expenses) + total(receipt.drawings))} emphasis />
    </Card>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    footer: { gap: spacing.sm },
    group: { gap: spacing.xxs, marginBottom: spacing.sm },
    heading: { fontSize: typeScale.body, fontWeight: '700', color: colors.text },
    muted: { fontSize: typeScale.body, color: colors.textMuted },
  })
);

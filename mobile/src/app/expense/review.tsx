import { useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { usePermissionGuard } from '@/auth/permissions';
import { useAuth } from '@/auth/session';
import { Notice } from '@/components/auth';
import { EXPENSE_ICONS } from '@/components/expense-category';
import { Button, Card, EmptyState, ErrorState, Icon, LoadingList, Screen } from '@/components/ui';
import { UndoBar } from '@/components/undo-bar';
import { PermissionError } from '@/core';
import { usePendingExpenses } from '@/db/hooks';
import { reviewExpense, type Expense } from '@/db/repos';
import { useSyncRenewing } from '@/db/use-sync';
import { useI18n } from '@/i18n';
import { formatDay, formatKwacha, formatTime } from '@/lib/format';
import { moneyChanged } from '@/lib/money-changed';
import { createUndoQueue, type Waiting } from '@/lib/undo';
import { colors, fonts, iconSize, spacing, themed, typeScale } from '@/theme/tokens';

type Decision = 'approved' | 'rejected';

/**
 * The owner looks at what staff say they spent: one card each, and two answers.
 * An answer can be taken back for a few seconds, as on the Money tab.
 */
export default function ExpenseReviewScreen() {
  const { t } = useI18n();
  const db = useSQLiteContext();
  const { user, deviceToken } = useAuth();
  const guard = usePermissionGuard();
  const sync = useSyncRenewing();
  const { data, initialLoading, error, reload } = usePendingExpenses(user);
  const [problem, setProblem] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [queue] = useState(() => createUndoQueue(setWaiting));
  // Answered cards stay out of sight while their answer waits or saves.
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set());
  // Leaving the screen saves whatever is still waiting.
  useFocusEffect(useCallback(() => () => void queue.flush(), [queue]));

  async function save(ids: string[], decision: Decision) {
    setProblem(null);
    try {
      guard('expense.approve');
      for (const id of ids) await reviewExpense(db, user!, id, decision);
      if (deviceToken) void sync(deviceToken).catch(() => undefined);
    } catch (cause) {
      setAnswered((keys) => new Set([...keys].filter((key) => !ids.includes(key))));
      setProblem(cause instanceof PermissionError ? t('permission.denied') : t('expense.error.save'));
    }
    reload();
    moneyChanged();
  }

  /** The cards go at once; the answer is saved only after the undo bar does. */
  function answer(ids: string[], decision: Decision, said: string) {
    setAnswered((keys) => new Set([...keys, ...ids]));
    queue.hold({ key: ids.join(','), message: said, save: () => save(ids, decision) });
  }

  function undo() {
    const dropped = queue.undo();
    if (!dropped) return;
    const ids = dropped.key.split(',');
    setAnswered((keys) => new Set([...keys].filter((key) => !ids.includes(key))));
  }

  const open = (data ?? []).filter((expense) => !answered.has(expense.id));
  const footer = waiting ? (
    <UndoBar message={waiting.message} onUndo={undo} />
  ) : open.length > 1 ? (
    <Button
      label={t('expense.review.all')}
      icon="done_all"
      onPress={() => answer(open.map((expense) => expense.id), 'approved', t('expense.review.saidAll'))}
    />
  ) : undefined;

  return (
    <Screen title={t('expense.review.title')} back footer={footer}>
      {problem ? <Notice tone="error">{problem}</Notice> : null}
      {!data ? (
        initialLoading ? (
          <LoadingList label={t('state.loading')} count={2} />
        ) : error ? (
          <ErrorState
            title={t('state.error.title')}
            message={t('state.error.message')}
            detail={error}
            retryLabel={t('common.retry')}
            onRetry={reload}
          />
        ) : null
      ) : open.length === 0 ? (
        <EmptyState icon="check_circle" tone="success" message={t('expense.review.empty')} />
      ) : (
        <>
          <Text style={styles.muted}>{t('expense.review.hint')}</Text>
          {open.map((expense) => (
            <Claim
              key={expense.id}
              expense={expense}
              onShop={() => answer([expense.id], 'approved', t('expense.review.saidShop'))}
              onNotShop={() => answer([expense.id], 'rejected', t('expense.review.saidNotShop'))}
            />
          ))}
        </>
      )}
    </Screen>
  );
}

function Claim({ expense, onShop, onNotShop }: { expense: Expense; onShop: () => void; onNotShop: () => void }) {
  const { t } = useI18n();
  return (
    <Card>
      <View style={styles.head}>
        <Icon name={EXPENSE_ICONS[expense.category]} size={iconSize.xl} color={colors.primaryInk} />
        <Text style={styles.category}>{t(`expense.category.${expense.category}`)}</Text>
      </View>
      <View style={styles.figures}>
        <Text style={styles.amount}>{formatKwacha(expense.amount)}</Text>
        <Text style={styles.muted}>{expense.createdByName ?? t('staff.role.staff')}</Text>
        <Text style={styles.muted}>
          {[formatDay(expense.spentAt), formatTime(expense.spentAt), t(`expense.paidFrom.${expense.paidFrom}`)].join(' · ')}
        </Text>
        {expense.note ? <Text style={styles.note}>{expense.note}</Text> : null}
      </View>
      <View style={styles.answers}>
        <View style={styles.answer}>
          <Button label={t('expense.review.shop')} icon="check" onPress={onShop} />
        </View>
        <View style={styles.answer}>
          <Button label={t('expense.review.notShop')} icon="close" variant="secondary" onPress={onNotShop} />
        </View>
      </View>
    </Card>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    category: { flex: 1, fontSize: typeScale.heading, fontWeight: '700', color: colors.text },
    figures: { gap: spacing.xxs, marginVertical: spacing.md },
    amount: { fontFamily: fonts.display, fontSize: typeScale.display, color: colors.text, fontVariant: ['tabular-nums'] },
    muted: { fontSize: typeScale.body, color: colors.textMuted },
    note: { fontSize: typeScale.body, color: colors.text },
    answers: { flexDirection: 'row', gap: spacing.sm },
    answer: { flex: 1 },
  })
);

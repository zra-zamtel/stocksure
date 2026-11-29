import { useRouter } from 'expo-router';
import { StyleSheet, Text } from 'react-native';
import { useAuth } from '@/auth/session';
import { EXPENSE_ICONS } from '@/components/expense-category';
import { Button, EmptyState, ErrorState, ListGroup, ListRow, LoadingList, Pill, Screen, type Tone } from '@/components/ui';
import type { ExpenseStatus } from '@/core';
import { useMoneyDay } from '@/db/hooks';
import { useI18n } from '@/i18n';
import { formatKwacha, formatTime } from '@/lib/format';
import { colors, themed, typeScale } from '@/theme/tokens';

const STATUS_TONES: Record<ExpenseStatus, Tone> = { pending: 'warning', approved: 'success', rejected: 'neutral' };

/** Today's money out. Staff see only what they wrote down themselves. */
export default function ExpenseListScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const { user, can } = useAuth();
  const { data, initialLoading, error, reload } = useMoneyDay(user);
  const seesAll = can('expense.approve');

  const footer = (
    <Button label={t('money.out.add')} icon="add" onPress={() => router.push('/expense/new')} />
  );

  return (
    <Screen title={t('expense.list.title')} subtitle={t('common.today')} back footer={footer}>
      {!data ? (
        initialLoading ? (
          <LoadingList label={t('state.loading')} count={3} />
        ) : error ? (
          <ErrorState
            title={t('state.error.title')}
            message={t('state.error.message')}
            detail={error}
            retryLabel={t('common.retry')}
            onRetry={reload}
          />
        ) : null
      ) : data.expenses.length === 0 && data.drawings.length === 0 ? (
        <EmptyState icon="payments" message={t('expense.list.empty')} />
      ) : (
        <ListGroup>
          {data.expenses.map((expense) => (
            <ListRow
              key={expense.id}
              icon={EXPENSE_ICONS[expense.category]}
              title={`${formatKwacha(expense.amount)} · ${t(`expense.category.${expense.category}`)}`}
              meta={[
                t(`expense.paidFrom.${expense.paidFrom}`),
                formatTime(expense.spentAt),
                seesAll ? expense.createdByName ?? t('staff.role.staff') : null,
              ]
                .filter(Boolean)
                .join(' · ')}
              below={
                <>
                  {expense.note ? <Text style={styles.note}>{expense.note}</Text> : null}
                  <Pill label={t(`expense.status.${expense.status}`)} tone={STATUS_TONES[expense.status]} />
                </>
              }
            />
          ))}
          {data.drawings.map((drawing) => (
            <ListRow
              key={drawing.id}
              icon="person"
              title={`${formatKwacha(drawing.amount)} · ${t('expense.list.mine')}`}
              meta={formatTime(drawing.at)}
              below={drawing.note ? <Text style={styles.note}>{drawing.note}</Text> : null}
            />
          ))}
        </ListGroup>
      )}
    </Screen>
  );
}

const styles = themed(() => StyleSheet.create({ note: { fontSize: typeScale.label, color: colors.textMuted } }));

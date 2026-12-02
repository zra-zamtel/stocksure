import { useAuth } from '@/auth/session';
import { useRouter } from 'expo-router';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { useMemo, useState } from 'react';
import {
  Button,
  EmptyState,
  ErrorState,
  ListGroup,
  ListRow,
  LoadingList,
  Pill,
  Screen,
  SectionTitle,
  StatTile,
} from '@/components/ui';
import { useDayTotals, useSales } from '@/db/hooks';
import type { SaleSummary } from '@/db/repos';
import { useI18n } from '@/i18n';
import { formatDay, formatKwacha, formatTime, localDayKey } from '@/lib/format';
import { saleStatusView } from '@/lib/sale-status';
import { colors, radii, spacing, themed, typeScale } from '@/theme/tokens';

const METHOD_KEYS = {
  cash: 'sales.method.cash',
  mobile_money: 'sales.method.mobileMoney',
  split: 'sales.method.split',
} as const;

/** Newest first, split by local day so older sales never sit under "Today". */
function groupByDay(sales: SaleSummary[]): { day: string; sales: SaleSummary[] }[] {
  const groups: { day: string; sales: SaleSummary[] }[] = [];
  for (const sale of sales) {
    const day = localDayKey(sale.createdAt);
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.sales.push(sale);
    else groups.push({ day, sales: [sale] });
  }
  return groups;
}

// One row per sale: amount, time and who, and whether the money was found.
// The whole row opens the sale; cost and discount breakdowns live there.
export default function SalesScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const { data: totals, initialLoading: totalsLoading } = useDayTotals();
  const [yearInput, setYearInput] = useState('');
  const [monthInput, setMonthInput] = useState('');
  const [dayInput, setDayInput] = useState('');
  const filter = useMemo(() => ({
    year: /^\d{4}$/.test(yearInput) ? Number(yearInput) : undefined,
    month: /^(0?[1-9]|1[0-2])$/.test(monthInput) ? Number(monthInput) : undefined,
    day: /^(0?[1-9]|[12]\d|3[01])$/.test(dayInput) ? Number(dayInput) : undefined,
  }), [yearInput, monthInput, dayInput]);
  const filtered = Boolean(filter.year || filter.month || filter.day);
  const { data: sales, initialLoading, error, reload } = useSales(filter);
  const { can } = useAuth();
  const canRecord = can('sales.record');
  const recordSale = () => router.push('/sale/new');
  const now = new Date();
  const today = localDayKey(now.toISOString());
  const yesterday = localDayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toISOString());
  const dayLabel = (day: string) =>
    day === today ? t('common.today') : day === yesterday ? t('common.yesterday') : formatDay(day);

  if (initialLoading || totalsLoading || error) {
    return (
      <Screen back title={t('financial.title')} subtitle={t('financial.subtitle')}>
        {error ? (
          <ErrorState
            title={t('state.error.title')}
            message={t('state.error.message')}
            detail={error}
            retryLabel={t('common.retry')}
            onRetry={reload}
          />
        ) : (
          <LoadingList label={t('state.loading')} hero count={3} />
        )}
      </Screen>
    );
  }

  if (sales.length === 0) {
    return (
      <Screen back title={t('financial.title')} subtitle={t('financial.subtitle')}>
        <View style={styles.filters}>
          <DateInput label={t('financial.year')} value={yearInput} onChangeText={setYearInput} placeholder="YYYY" maxLength={4} />
          <DateInput label={t('financial.month')} value={monthInput} onChangeText={setMonthInput} placeholder="MM" maxLength={2} />
          <DateInput label={t('financial.day')} value={dayInput} onChangeText={setDayInput} placeholder="DD" maxLength={2} />
        </View>
        <EmptyState
          icon="receipt_long"
          title={t('sales.empty.title')}
          message={t(canRecord ? 'sales.empty.message' : 'sales.empty.ownerMessage')}
          action={canRecord ? { label: t('sales.new'), icon: 'add', onPress: recordSale } : undefined}
        />
      </Screen>
    );
  }

  return (
    <Screen
      back
      title={t('financial.title')}
      subtitle={t('financial.subtitle')}
      footer={canRecord ? <Button label={t('sales.new')} icon="add" onPress={recordSale} /> : undefined}
    >
      <View style={styles.filters}>
        <DateInput label={t('financial.year')} value={yearInput} onChangeText={setYearInput} placeholder="YYYY" maxLength={4} />
        <DateInput label={t('financial.month')} value={monthInput} onChangeText={setMonthInput} placeholder="MM" maxLength={2} />
        <DateInput label={t('financial.day')} value={dayInput} onChangeText={setDayInput} placeholder="DD" maxLength={2} />
      </View>
      {!filtered ? <View style={styles.stats}>
        <StatTile value={formatKwacha(totals.salesTotal)} label={t('sales.todayTotal')} icon="payments" />
        <StatTile value={totals.saleCount} label={t('home.today.count')} icon="receipt_long" />
      </View> : null}

      <SectionTitle>{t('sales.items')}</SectionTitle>

      {groupByDay(sales).map((group) => (
        <View key={group.day} style={styles.day}>
          <Text style={styles.dayLabel} accessibilityRole="header">
            {dayLabel(group.day)}
          </Text>
          <ListGroup>
            {group.sales.map((sale, index) => {
              const status = saleStatusView({
                status: sale.status,
                reconcileStatus: sale.reconcileStatus,
                cashOnly: sale.paymentMethod === 'cash',
              });
              const label = t(status.key);
              const tone = status.tone;
              const when = formatTime(sale.createdAt);
              const method = sale.paymentMethod ? t(METHOD_KEYS[sale.paymentMethod]) : null;
              const provider = sale.paymentProviders?.split(',').join(', ');
              const meta = [when, method, provider, sale.recordedByName].filter(Boolean).join(' · ');
              const taxPaidLabel = sale.taxPaid === 1 ? t('financial.taxPaid') : sale.taxPaid === 0 ? t('financial.taxUnpaid') : t('financial.taxUnknown');
              const taxMeta = `${t('financial.potentialTax')}: ${formatKwacha(sale.estimatedTax)} · ${taxPaidLabel}`;
              return (
                <ListRow
                  key={sale.id}
                  last={index === group.sales.length - 1}
                  icon={status.icon}
                  iconTone={tone}
                  title={formatKwacha(sale.total)}
                  meta={meta}
                  below={<View style={styles.rowBelow}><Pill label={label} tone={tone} /><Text style={styles.taxMeta}>{taxMeta}</Text></View>}
                  accessibilityLabel={`${dayLabel(group.day)} ${when}, ${formatKwacha(sale.total)}, ${method ?? ''}, ${label}`}
                  onPress={() => router.push(`/sale/${sale.id}`)}
                />
              );
            })}
          </ListGroup>
        </View>
      ))}
    </Screen>
  );
}

function DateInput({ label, ...props }: { label: string; value: string; onChangeText: (value: string) => void; placeholder: string; maxLength: number }) {
  return <View style={styles.dateField}><Text style={styles.filterLabel}>{label}</Text><TextInput {...props} keyboardType="number-pad" style={styles.dateInput} /></View>;
}

const styles = themed(() => StyleSheet.create({
  stats: { flexDirection: 'row', gap: spacing.sm },
  day: { gap: spacing.xs },
  dayLabel: { fontSize: typeScale.label, fontWeight: '700', color: colors.textMuted, marginTop: spacing.xs },
  filters: { flexDirection: 'row', gap: spacing.sm },
  dateField: { flex: 1, gap: spacing.xxs },
  filterLabel: { fontSize: typeScale.caption, color: colors.textMuted },
  dateInput: { minHeight: 44, borderWidth: 1, borderColor: colors.border, borderRadius: radii.md, paddingHorizontal: spacing.sm, color: colors.text, backgroundColor: colors.surface },
  rowBelow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' },
  taxMeta: { fontSize: typeScale.caption, color: colors.textMuted },
}));

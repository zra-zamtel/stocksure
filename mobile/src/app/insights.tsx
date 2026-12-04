import { useRouter } from 'expo-router';
import { goBack } from '@/lib/go-back';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  ChartCard,
  ColumnChart,
  compactNumber,
  RankedBars,
  SegmentedBar,
  StatTile,
  Toggle,
  type ColumnPoint,
  type RankedItem,
} from '@/components/charts';
import { useAuth } from '@/auth/session';
import { DayPickerSheet } from '@/components/day-picker-sheet';
import { MoneyStatementCard } from '@/components/money-statement';
import { EmptyState, ErrorState, Icon, IconButton, LoadingList, Screen, TextLink } from '@/components/ui';
import {
  change,
  shiftDay,
  todayLocal,
  type InsightPeriod,
  type Insights,
  type PaymentKey,
  type PeriodStatement,
} from '@/core';
import { useInsights, useMoneyStatement } from '@/db/hooks';
import { useI18n } from '@/i18n';
import { formatCount, formatKwacha } from '@/lib/format';
import { colors, radii, spacing, themed, touch, typeScale } from '@/theme/tokens';

type Translate = ReturnType<typeof useI18n>['t'];
type ProductMetric = 'sales' | 'profit' | 'units';
type TimeView = 'hour' | 'weekday';

const PAYMENT_SLOTS: Record<PaymentKey, number> = { cash: 0, MTN: 1, Airtel: 2, Zamtel: 3, mobile: 4 };
const TOP = 5;

/**
 * Owner-only. Each card answers one business question and leads with the
 * answer in words; the chart under it is the evidence.
 */
export default function InsightsScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const [period, setPeriod] = useState<InsightPeriod>(7);
  const today = todayLocal();
  // The last day shown; the arrows step it back and forward by one period.
  const [end, setEnd] = useState(today);
  const [metric, setMetric] = useState<ProductMetric>('sales');
  const [timeView, setTimeView] = useState<TimeView>('hour');
  const [calendarOpen, setCalendarOpen] = useState(false);
  const { data, loading, error, reload } = useInsights(period, end);
  const { user, can } = useAuth();
  const { data: statement } = useMoneyStatement(period, end, can('money.insights') ? user : null);
  const words = windowWords(t, period, end, today);

  const back = <IconButton name="close" label={t('common.back')} onPress={() => goBack(router)} />;

  return (
    <Screen
      title={t('insights.title')}
      subtitle={period === 1 ? t('insights.subtitleDay') : t('insights.subtitle', { days: period })}
      action={back}
    >
      <Toggle
        options={[
          { value: 1 as InsightPeriod, label: t('insights.period.1') },
          { value: 7 as InsightPeriod, label: t('insights.period.7') },
          { value: 30 as InsightPeriod, label: t('insights.period.30') },
        ]}
        value={period}
        onChange={setPeriod}
      />
      <DateStepper
        label={words.label}
        onEarlier={() => setEnd(shiftDay(end, -period))}
        // Never past today: there is nothing to show yet.
        onLater={end < today ? () => setEnd(minDay(shiftDay(end, period), today)) : undefined}
        onToday={end < today ? () => setEnd(today) : undefined}
        onCalendar={() => setCalendarOpen(true)}
        t={t}
      />
      <DayPickerSheet
        visible={calendarOpen}
        // In 7 and 30 days the picked day is the last one shown.
        title={period === 1 ? t('insights.pickDay') : t('insights.pickEnd', { days: period })}
        selected={end}
        onPick={setEnd}
        onClose={() => setCalendarOpen(false)}
      />

      {error ? (
        <ErrorState
          title={t('state.error.title')}
          message={t('state.error.message')}
          detail={error}
          retryLabel={t('common.retry')}
          onRetry={reload}
        />
      ) : null}
      {!data ? (
        loading ? <LoadingList label={t('insights.loading')} hero count={2} /> : null
      ) : (
        <Body
          data={data}
          statement={statement}
          words={words}
          today={today}
          t={t}
          metric={metric}
          onMetric={setMetric}
          timeView={timeView}
          onTimeView={setTimeView}
        />
      )}
    </Screen>
  );
}

function Body({
  data,
  statement,
  words,
  today,
  t,
  metric,
  onMetric,
  timeView,
  onTimeView,
}: {
  statement: PeriodStatement | null;
  data: Insights;
  words: WindowWords;
  today: string;
  t: Translate;
  metric: ProductMetric;
  onMetric: (metric: ProductMetric) => void;
  timeView: TimeView;
  onTimeView: (view: TimeView) => void;
}) {
  const { current, previous, period } = data;
  const vs = period === 1 ? t('insights.vsDay') : t('insights.vs', { days: period });
  const hasSales = current.saleCount > 0;

  return (
    <>
      <View style={styles.tiles}>
        <StatTile
          label={t('insights.kpi.sales')}
          value={formatKwacha(current.sales)}
          delta={change(current.sales, previous.sales)}
          deltaLabel={previous.sales > 0 ? vs : t('insights.noCompare')}
        />
        <StatTile
          label={t('insights.kpi.profit')}
          value={formatKwacha(current.profit)}
          hint={current.margin === null ? undefined : t('insights.kpi.margin', { percent: Math.round(current.margin * 100) })}
          delta={change(current.profit, previous.profit)}
          deltaLabel={previous.profit !== 0 ? vs : t('insights.noCompare')}
        />
        <StatTile
          label={t('insights.kpi.count')}
          value={formatCount(current.saleCount)}
          delta={change(current.saleCount, previous.saleCount)}
          deltaLabel={previous.saleCount > 0 ? vs : t('insights.noCompare')}
        />
        <StatTile
          label={t('insights.kpi.average')}
          value={formatKwacha(current.avgSale)}
          delta={change(current.avgSale, previous.avgSale)}
          deltaLabel={previous.avgSale > 0 ? vs : t('insights.noCompare')}
        />
      </View>

      {/* Shown with no sales too: money can go out on a quiet week. */}
      {statement ? <MoneyStatementCard statement={statement} when={words.when} /> : null}

      {!hasSales ? (
        <EmptyState
          icon="bar_chart"
          title={t('insights.empty.title')}
          message={t('insights.empty', { when: words.when })}
        />
      ) : (
        <>
          {/* One bar is not a chart: a single day skips straight to its hours. */}
          {period === 1 ? null : <DailyCard data={data} t={t} today={today} />}
          <ProductsCard data={data} t={t} metric={metric} onMetric={onMetric} />
          <TimingCard data={data} t={t} view={period === 1 ? 'hour' : timeView} onView={period === 1 ? undefined : onTimeView} />
          <PaymentsCard data={data} t={t} />
        </>
      )}
      <ShelfCard data={data} t={t} span={words.span} />
    </>
  );
}

/* ---------------------------------------------------------------- */

const minDay = (a: string, b: string) => (a < b ? a : b);

interface WindowWords {
  /** What the stepper shows: "Today", "Wed 2 Dec", "Last 7 days", "26 Nov – 2 Dec". */
  label: string;
  /** Ends a sentence: "No sales {when}." */
  when: string;
  /** "{sold} sold {span}": how long the window is. */
  span: string;
}

function windowWords(t: Translate, period: InsightPeriod, end: string, today: string): WindowWords {
  const named = (day: string) => `${t(`insights.weekday.${weekdayIndex(day)}`)} ${shortDate(day)}`;
  if (period === 1) {
    if (end === today) return { label: t('common.today'), when: t('insights.when.today'), span: t('insights.when.today') };
    const label = end === shiftDay(today, -1) ? t('common.yesterday') : named(end);
    return { label, when: t('insights.when.day', { day: named(end) }), span: t('insights.span.day') };
  }
  const span = t('insights.span.days', { days: period });
  if (end === today) return { label: t('insights.lastDays', { days: period }), when: t('insights.when.last', { days: period }), span };
  const from = shortDate(shiftDay(end, 1 - period));
  const to = shortDate(end);
  return { label: `${from} – ${to}`, when: t('insights.when.range', { from, to }), span };
}

/** Back and forward through time, one period at a time. */
function DateStepper({
  label,
  onEarlier,
  onLater,
  onToday,
  onCalendar,
  t,
}: {
  label: string;
  onEarlier: () => void;
  /** Missing when already at today. */
  onLater?: () => void;
  onToday?: () => void;
  onCalendar: () => void;
  t: Translate;
}) {
  return (
    <View style={styles.stepper}>
      <View style={styles.stepperRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('insights.earlier')}
          onPress={onEarlier}
          style={({ pressed }) => [styles.arrow, pressed && styles.arrowPressed]}
        >
          <Icon name="chevron_left" color={colors.text} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label}. ${t('insights.openCalendar')}`}
          onPress={onCalendar}
          style={({ pressed }) => [styles.stepperDate, pressed && styles.arrowPressed]}
        >
          <Icon name="calendar_month" size={20} color={colors.primaryInk} />
          <Text style={styles.stepperLabel} accessibilityLiveRegion="polite">
            {label}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('insights.later')}
          accessibilityState={{ disabled: !onLater }}
          disabled={!onLater}
          onPress={onLater}
          style={({ pressed }) => [styles.arrow, pressed && styles.arrowPressed, !onLater && styles.arrowOff]}
        >
          <Icon name="chevron_right" color={colors.text} />
        </Pressable>
      </View>
      {onToday ? <TextLink label={t('insights.backToToday')} onPress={onToday} /> : null}
    </View>
  );
}

const tickKwacha = (ngwee: number) => compactNumber(ngwee / 100);

function weekdayIndex(day: string) {
  const [y, m, d] = day.split('-').map(Number);
  return (new Date(y, m - 1, d).getDay() + 6) % 7;
}

function shortDate(day: string) {
  const [y, m, d] = day.split('-').map(Number);
  return new Intl.DateTimeFormat('en-ZM', { day: 'numeric', month: 'short' }).format(new Date(y, m - 1, d));
}

function DailyCard({ data, t, today }: { data: Insights; t: Translate; today: string }) {
  const points: ColumnPoint[] = data.daily.map((point, index) => {
    const weekday = t(`insights.weekday.${weekdayIndex(point.day)}`);
    const isToday = point.day === today;
    const label =
      data.period === 7 ? weekday : index % 7 === (data.daily.length - 1) % 7 ? String(Number(point.day.slice(8))) : '';
    return {
      key: point.day,
      label: isToday ? t('insights.today') : label,
      value: point.sales,
      describe: t('insights.daily.describe', {
        day: `${weekday} ${shortDate(point.day)}`,
        amount: formatKwacha(point.sales),
        count: point.saleCount,
      }),
    };
  });
  const best = data.daily.reduce((top, point) => (point.sales > top.sales ? point : top), data.daily[0]);

  return (
    <ChartCard
      title={t('insights.daily.title')}
      takeaway={t('insights.daily.takeaway', {
        day: `${t(`insights.weekday.${weekdayIndex(best.day)}`)} ${shortDate(best.day)}`,
        amount: formatKwacha(best.sales),
      })}
    >
      <ColumnChart points={points} initialIndex={points.length - 1} formatTick={tickKwacha} />
    </ChartCard>
  );
}

function ProductsCard({
  data,
  t,
  metric,
  onMetric,
}: {
  data: Insights;
  t: Translate;
  metric: ProductMetric;
  onMetric: (metric: ProductMetric) => void;
}) {
  const sorted = [...data.products].sort((a, b) => b[metric] - a[metric] || b.sales - a.sales);
  const items: RankedItem[] = sorted.slice(0, TOP).map((product) => ({
    key: product.productId,
    label: product.name,
    value: product[metric],
    valueLabel: metric === 'units' ? formatCount(product.units) : formatKwacha(product[metric]),
    note:
      metric === 'units'
        ? formatKwacha(product.sales)
        : t('insights.products.units', { count: product.units }),
    flag: product.profit < 0 ? { label: t('insights.products.belowCost'), tone: 'danger' } : undefined,
  }));
  const leader = sorted[0];
  const share = data.current.sales > 0 && leader ? Math.round((leader.sales / data.current.sales) * 100) : 0;
  const takeaway =
    metric === 'profit'
      ? t('insights.products.takeawayProfit', { name: leader?.name ?? '', amount: formatKwacha(leader?.profit ?? 0) })
      : metric === 'units'
        ? t('insights.products.takeawayUnits', { name: leader?.name ?? '', count: leader?.units ?? 0 })
        : t('insights.products.takeawaySales', { name: leader?.name ?? '', percent: share });

  return (
    <ChartCard
      title={t('insights.products.title')}
      takeaway={takeaway}
      control={
        <Toggle
          options={[
            { value: 'sales' as ProductMetric, label: t('insights.metric.sales') },
            { value: 'profit' as ProductMetric, label: t('insights.metric.profit') },
            { value: 'units' as ProductMetric, label: t('insights.metric.units') },
          ]}
          value={metric}
          onChange={onMetric}
        />
      }
    >
      <RankedBars items={items} />
    </ChartCard>
  );
}

function hourLabel(hour: number) {
  return `${String(hour).padStart(2, '0')}:00`;
}

function TimingCard({
  data,
  t,
  view,
  onView,
}: {
  data: Insights;
  t: Translate;
  view: TimeView;
  /** Left out for a single day, where only the hours make sense. */
  onView?: (view: TimeView) => void;
}) {
  let points: ColumnPoint[];
  let peak: number;
  let takeaway: string;

  if (view === 'hour') {
    points = data.hours.map((point) => ({
      key: String(point.hour),
      label: point.hour % 3 === 0 ? String(point.hour) : '',
      value: point.sales,
      describe: t('insights.timing.hourDescribe', {
        from: hourLabel(point.hour),
        to: hourLabel(point.hour + 1),
        amount: formatKwacha(point.sales),
        count: point.saleCount,
      }),
    }));
    peak = data.hours.reduce((best, point, index) => (point.sales > data.hours[best].sales ? index : best), 0);
    takeaway = t('insights.timing.hourTakeaway', {
      from: hourLabel(data.hours[peak].hour),
      to: hourLabel(data.hours[peak].hour + 1),
    });
  } else {
    points = data.weekdays.map((point) => ({
      key: String(point.weekday),
      label: t(`insights.weekday.${point.weekday}`),
      value: point.sales,
      describe: t('insights.timing.dayDescribe', {
        day: t(`insights.weekdayLong.${point.weekday}`),
        amount: formatKwacha(point.sales),
      }),
    }));
    peak = data.weekdays.reduce((best, point, index) => (point.sales > data.weekdays[best].sales ? index : best), 0);
    takeaway = t('insights.timing.dayTakeaway', { day: t(`insights.weekdayLong.${data.weekdays[peak].weekday}`) });
  }

  return (
    <ChartCard
      title={t('insights.timing.title')}
      takeaway={takeaway}
      control={
        onView ? (
          <Toggle
            options={[
              { value: 'hour' as TimeView, label: t('insights.timing.byHour') },
              { value: 'weekday' as TimeView, label: t('insights.timing.byDay') },
            ]}
            value={view}
            onChange={onView}
          />
        ) : undefined
      }
    >
      <ColumnChart key={view} points={points} initialIndex={peak} formatTick={tickKwacha} />
    </ChartCard>
  );
}

function PaymentsCard({ data, t }: { data: Insights; t: Translate }) {
  const total = data.payments.reduce((sum, payment) => sum + payment.amount, 0);
  const mobile = data.payments.filter((payment) => payment.key !== 'cash').reduce((sum, payment) => sum + payment.amount, 0);
  const percent = total > 0 ? Math.round((mobile / total) * 100) : 0;

  return (
    <ChartCard title={t('insights.payments.title')} takeaway={t('insights.payments.takeaway', { percent })}>
      <SegmentedBar
        segments={data.payments.map((payment) => ({
          key: payment.key,
          label: t(`insights.payments.${payment.key}`),
          value: payment.amount,
          valueLabel: formatKwacha(payment.amount),
          slot: PAYMENT_SLOTS[payment.key],
        }))}
      />
    </ChartCard>
  );
}

function ShelfCard({ data, t, span }: { data: Insights; t: Translate; span: string }) {
  const total = data.shelf.reduce((sum, item) => sum + item.value, 0);
  const idle = data.shelf.filter((item) => item.soldUnits === 0).length;
  const items: RankedItem[] = data.shelf.slice(0, TOP).map((item) => ({
    key: item.productId,
    label: item.name,
    value: item.value,
    valueLabel: formatKwacha(item.value),
    note:
      item.soldUnits > 0
        ? t('insights.shelf.sold', { units: item.units, sold: item.soldUnits, span })
        : t('insights.shelf.onHand', { units: item.units }),
    flag:
      item.soldUnits === 0 ? { label: t('insights.shelf.idle', { span }), tone: 'warning' } : undefined,
  }));

  return (
    <ChartCard
      title={t('insights.shelf.title')}
      takeaway={
        data.shelf.length === 0
          ? t('insights.shelf.empty')
          : t(idle === 1 ? 'insights.shelf.takeawayOne' : 'insights.shelf.takeaway', {
              amount: formatKwacha(total),
              count: idle,
              span,
            })
      }
    >
      {items.length > 0 ? <RankedBars items={items} /> : null}
    </ChartCard>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
    stepper: { gap: spacing.xs, alignItems: 'center' },
    stepperRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, alignSelf: 'stretch' },
    stepperDate: {
      flex: 1,
      minHeight: touch.minHeight,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.sm,
      borderRadius: radii.pill,
    },
    stepperLabel: { fontSize: typeScale.body, fontWeight: '700', color: colors.text },
    arrow: {
      minWidth: touch.minWidth,
      minHeight: touch.minHeight,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: radii.pill,
      backgroundColor: colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    arrowPressed: { backgroundColor: colors.surfaceAlt },
    arrowOff: { opacity: 0.35 },
  })
);

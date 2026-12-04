// Money in and out over a period, for the owner: what came in, what left, what
// it was spent on and what was kept, led by one sentence.
import { StyleSheet, Text, View } from 'react-native';
import { ChartCard, RankedBars } from '@/components/charts';
import { Row } from '@/components/ui';
import type { PeriodStatement } from '@/core';
import { useI18n } from '@/i18n';
import { formatKwacha } from '@/lib/format';
import { colors, spacing, themed, typeScale } from '@/theme/tokens';

/** `when` finishes "No money in or out ...", e.g. "today" or "in the last 7 days". */
export function MoneyStatementCard({ statement, when }: { statement: PeriodStatement; when: string }) {
  const { t } = useI18n();
  const { moneyIn, moneyOut, left, grossProfit, expenses, stockBought, netProfit, byCategory } = statement;
  const { drawings, notShop, waiting } = statement;
  // What the profit figure takes off. Stock's cost is already off as it sells.
  const running = expenses - stockBought;
  const quiet = moneyIn === 0 && moneyOut === 0;
  const sentence = t(netProfit < 0 ? 'statement.takeawayLoss' : 'statement.takeaway', {
    sold: formatKwacha(moneyIn),
    spent: formatKwacha(running),
    kept: formatKwacha(netProfit),
    lost: formatKwacha(-netProfit),
  });
  const takeaway = quiet
    ? t('statement.empty', { when })
    : stockBought > 0
      ? `${sentence} ${t('statement.alsoStock', { amount: formatKwacha(stockBought) })}`
      : sentence;

  return (
    <ChartCard title={t('statement.title')} takeaway={takeaway}>
      {quiet ? null : (
        <View style={styles.body}>
          <View>
            <Row label={t('money.today.in')} value={formatKwacha(moneyIn)} />
            <Row label={t('money.today.out')} value={formatKwacha(moneyOut)} />
            <Row label={t('money.today.left')} value={formatKwacha(left)} emphasis />
            {/* Parts of "money out", worded so they are not taken off twice. */}
            {drawings > 0 ? (
              <Text style={styles.note}>{t('statement.includesMine', { amount: formatKwacha(drawings) })}</Text>
            ) : null}
            {notShop > 0 ? (
              <Text style={styles.note}>{t('statement.includesNotShop', { amount: formatKwacha(notShop) })}</Text>
            ) : null}
          </View>

          {byCategory.length > 0 ? (
            <View style={styles.section}>
              <Text style={styles.heading}>{t('statement.byCategory')}</Text>
              <RankedBars
                items={byCategory.map(({ category, total }) => ({
                  key: category,
                  label: t(`expense.category.${category}`),
                  value: total,
                  valueLabel: formatKwacha(total),
                }))}
              />
            </View>
          ) : null}

          <View>
            <Row label={t('statement.profit')} value={formatKwacha(grossProfit)} />
            <Row label={t(stockBought > 0 ? 'statement.running' : 'day.out.shop')} value={formatKwacha(-running)} />
            <Row
              label={t(netProfit < 0 ? 'statement.lost' : 'statement.kept')}
              value={formatKwacha(Math.abs(netProfit))}
              emphasis
            />
            {stockBought > 0 ? <Text style={styles.note}>{t('statement.stockNote')}</Text> : null}
          </View>
          {waiting > 0 ? (
            <Text style={styles.note}>{t('statement.waiting', { amount: formatKwacha(waiting) })}</Text>
          ) : null}
        </View>
      )}
    </ChartCard>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    body: { gap: spacing.lg },
    section: { gap: spacing.sm },
    heading: { fontSize: typeScale.body, fontWeight: '700', color: colors.text },
    note: { fontSize: typeScale.label, color: colors.textMuted },
  })
);

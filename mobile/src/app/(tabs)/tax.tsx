import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Notice } from '@/components/auth';
import { TaxJar } from '@/components/tax-jar';
import { Button, Card, ErrorState, HelpTip, Icon, ListRow, LoadingList, Row, Screen, TextLink } from '@/components/ui';
import { estimateTurnoverTax, potStatus } from '@/core';
import { useSmartInvoiceLink, useTaxSnapshot } from '@/db/hooks';
import { taxRules } from '@/data/fake';
import { useI18n } from '@/i18n';
import { formatDay, formatKwacha } from '@/lib/format';
import { markVisited } from '@/lib/getting-started';
import { colors, elevation, fonts, iconSize, radii, spacing, themed, touch, typeScale } from '@/theme/tokens';

/**
 * Tax in one sentence: how much you may owe and by when, a jar that shows how
 * much is already set aside, and one button to put more aside. How the
 * estimate was worked out (turnover, rate) waits behind "How we got this",
 * and Smart Invoice is one row that opens its own screen.
 */
export default function TaxScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const { data: snapshot, initialLoading, error, reload } = useTaxSnapshot();
  const { data: smartInvoice } = useSmartInvoiceLink();
  const [howOpen, setHowOpen] = useState(false);
  // Opening this tab ticks "See your tax estimate" on the start list.
  useFocusEffect(useCallback(() => markVisited('tax'), []));
  const estimate = estimateTurnoverTax(snapshot.turnover, taxRules, snapshot.yearToDate);
  const pot = potStatus(estimate.estimatedTax, snapshot.potBalance);
  const period = snapshot.period;
  // 0.05 → "5%", 0.015 → "1.5%".
  const ratePercent = `${Number((estimate.rate * 100).toFixed(2))}%`;

  if (initialLoading) {
    return (
      <Screen title={t('tax.title')}>
        <LoadingList label={t('state.loading')} hero count={1} />
      </Screen>
    );
  }

  if (error) {
    return (
      <Screen title={t('tax.title')}>
        <ErrorState
          title={t('state.error.title')}
          message={t('state.error.message')}
          detail={error}
          retryLabel={t('common.retry')}
          onRetry={reload}
        />
      </Screen>
    );
  }

  const readyToPay = snapshot.potBalance > 0 && pot.state === 'covered';

  return (
    <Screen
      title={t('tax.title')}
      subtitle={period ? `${formatDay(period.startsOn)} – ${formatDay(period.endsOn)}` : undefined}
      footer={
        readyToPay ? (
          <View style={styles.footerActions}>
            <Button label={t('tax.pot.payZra')} icon="account_balance" onPress={() => router.push('/tax/pay')} />
            <Button
              label={t('tax.putAside')}
              icon="savings"
              variant="secondary"
              onPress={() => router.push('/tax/pot')}
            />
          </View>
        ) : (
          <Button label={t('tax.putAside')} icon="savings" onPress={() => router.push('/tax/pot')} />
        )
      }
    >
      {estimate.turnover === 0 ? <HelpTip icon="info">{t('tax.empty.tip')}</HelpTip> : null}

      <View
        style={styles.hero}
        accessible
        accessibilityLabel={`${t('tax.owe')} ${formatKwacha(estimate.estimatedTax)}, ${
          period?.dueOn ? t('tax.by', { date: formatDay(period.dueOn) }) : t('tax.noDate')
        }. ${t('tax.estimateNote')}`}
      >
        <View style={styles.heroTop}>
          <Icon name="account_balance" size={iconSize.lg} color={colors.onInkMuted} />
          <Text style={styles.heroLabel}>{t('tax.owe')}</Text>
        </View>
        <Text style={styles.heroValue} numberOfLines={1} adjustsFontSizeToFit>
          {formatKwacha(estimate.estimatedTax)}
        </Text>
        <View style={styles.heroStat}>
          <Icon name="calendar_month" size={iconSize.md} color={colors.onInkMuted} />
          <Text style={styles.heroMeta}>
            {period?.dueOn ? t('tax.by', { date: formatDay(period.dueOn) }) : t('tax.noDate')}
          </Text>
        </View>
        <Text style={styles.heroNote}>{t('tax.estimateNote')}</Text>
      </View>

      <Card>
        <TaxJar saved={snapshot.potBalance} owed={estimate.estimatedTax} state={pot.state} />
      </Card>

      {snapshot.unresolvedSales > 0 ? (
        <Notice
          tone="warning"
          action={<TextLink accent label={t('tax.openMoney')} onPress={() => router.push('/reconcile')} />}
        >
          {t('tax.atRisk', { amount: formatKwacha(snapshot.atRisk), count: snapshot.unresolvedSales })}
        </Notice>
      ) : null}

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('tax.how')}
        accessibilityState={{ expanded: howOpen }}
        onPress={() => setHowOpen((open) => !open)}
        android_ripple={{ color: colors.ripple }}
        style={styles.howToggle}
      >
        <Icon name="help" size={iconSize.lg} color={colors.primaryInk} />
        <Text style={styles.howText}>{t('tax.how')}</Text>
        <Icon name={howOpen ? 'expand_less' : 'expand_more'} size={iconSize.lg} color={colors.primaryInk} />
      </Pressable>

      {howOpen ? (
        <Card>
          {/* The basis first: what is taxed, then the sum that gives the figure. */}
          <Text style={styles.basis}>{t('tax.basis', { rate: ratePercent })}</Text>
          <Row label={t('tax.turnover')} value={formatKwacha(estimate.turnover)} />
          <Row label={t('tax.rate')} value={ratePercent} />
          {estimate.incomeTax ? (
            <Text style={styles.caption}>{t('tax.incomeTax', { amount: formatKwacha(estimate.threshold) })}</Text>
          ) : (
            <>
              <Row
                label={t('tax.sum', { turnover: formatKwacha(estimate.turnover), rate: ratePercent })}
                value={formatKwacha(estimate.estimatedTax)}
                emphasis
              />
              <Text style={styles.caption}>{t('tax.threshold', { amount: formatKwacha(estimate.threshold) })}</Text>
            </>
          )}
          <Text style={styles.caption}>{t('tax.warning')}</Text>
        </Card>
      ) : null}

      {snapshot.potBalance > 0 && !readyToPay ? (
        <ListRow
          icon="account_balance"
          iconTone="primary"
          title={t('tax.pot.payZra')}
          meta={t('tax.payReady', { amount: formatKwacha(snapshot.potBalance) })}
          onPress={() => router.push('/tax/pay')}
        />
      ) : null}

      {/* Setting it up has its own screen, so this page keeps one blue button. */}
      <ListRow
        icon="receipt_long"
        iconTone={smartInvoice ? 'success' : 'primary'}
        title={t('si.title')}
        meta={t(smartInvoice ? 'si.settings.connected' : 'si.settings.connect')}
        onPress={() => router.push('/smart-invoice')}
      />
    </Screen>
  );
}

const styles = themed(() => StyleSheet.create({
  footerActions: { gap: spacing.sm },
  hero: {
    backgroundColor: colors.ink,
    borderRadius: radii.xl,
    padding: spacing.xl,
    gap: spacing.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.inkLine,
    ...elevation.raised,
  },
  heroTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  heroLabel: { flex: 1, fontFamily: fonts.display, fontSize: typeScale.heading, color: colors.onInkMuted },
  heroValue: {
    fontFamily: fonts.display,
    fontSize: typeScale.money,
    lineHeight: typeScale.money + 8,
    letterSpacing: -1,
    color: colors.onInk,
    fontVariant: ['tabular-nums'],
  },
  heroStat: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  heroMeta: { fontSize: typeScale.body, color: colors.onInk, fontWeight: '600' },
  heroNote: { fontSize: typeScale.caption, color: colors.onInkMuted },
  howToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: touch.big,
    paddingHorizontal: spacing.xs,
    borderRadius: radii.md,
    overflow: 'hidden',
  },
  howText: { flex: 1, fontSize: typeScale.body, fontWeight: '700', color: colors.primaryInk },
  caption: { fontSize: typeScale.caption, color: colors.textMuted, marginTop: spacing.xs },
  basis: { fontSize: typeScale.body, color: colors.text, marginBottom: spacing.xs },
}));

// The answer to a cash count in plain words: correct, missing or extra.
import { StyleSheet, Text, View } from 'react-native';
import { Icon } from '@/components/ui';
import type { Ngwee } from '@/core';
import { useI18n } from '@/i18n';
import { formatKwacha } from '@/lib/format';
import { colors, fonts, iconSize, spacing, themed, typeScale } from '@/theme/tokens';

export function CashResult({
  counted,
  expected,
  openingFloat,
}: {
  counted: Ngwee;
  expected: Ngwee;
  /** Change kept in the drawer; with none set, extra cash gets a pointer to where to add it. */
  openingFloat: Ngwee;
}) {
  const { t } = useI18n();
  const variance = counted - expected;
  // A non-breaking space, so "K" is never left on the line above its amount.
  const money = (amount: Ngwee) => formatKwacha(amount).replace(' ', ' ');
  // Icon, colour and words together, never colour alone. Extra is a warning
  // too: it means the drawer and the sales do not agree.
  const look =
    variance === 0
      ? { icon: 'check_circle' as const, color: colors.success, text: t('money.result.correct') }
      : variance > 0
        ? { icon: 'warning' as const, color: colors.warning, text: t('money.result.extra', { amount: money(variance) }) }
        : { icon: 'error' as const, color: colors.danger, text: t('money.result.missing', { amount: money(-variance) }) };

  return (
    <View style={styles.root} accessibilityLiveRegion="polite">
      <View style={styles.headline}>
        <Icon name={look.icon} size={iconSize.xl} color={look.color} />
        <Text style={styles.headlineText}>{look.text}</Text>
      </View>
      <Text style={styles.detail}>
        {t('money.result.detail', { counted: money(counted), expected: money(expected) })}
      </Text>
      {variance > 0 && openingFloat === 0 ? <Text style={styles.detail}>{t('money.result.floatHint')}</Text> : null}
    </View>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    root: { gap: spacing.sm },
    headline: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    headlineText: { flex: 1, fontFamily: fonts.display, fontSize: typeScale.title, color: colors.text },
    detail: { fontSize: typeScale.body, color: colors.textMuted },
  })
);

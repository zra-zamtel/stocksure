// The change left in the drawer, shown where cash is counted: a row with the
// amount that opens the number pad to change it. A count adds it to the cash sales.
import { Pressable, StyleSheet, Text } from 'react-native';
import { Icon } from '@/components/ui';
import type { Ngwee } from '@/core';
import { useI18n } from '@/i18n';
import { formatKwacha } from '@/lib/format';
import { colors, fonts, iconSize, spacing, themed, touch, typeScale } from '@/theme/tokens';

export function DrawerChange({ amount, onPress }: { amount: Ngwee; onPress: () => void }) {
  const { t } = useI18n();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${t('money.drawer.label')}: ${formatKwacha(amount)}`}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <Icon name="savings" size={iconSize.lg} color={colors.textMuted} />
      <Text style={styles.label}>{t('money.drawer.label')}</Text>
      <Text style={styles.value}>{formatKwacha(amount)}</Text>
      <Icon name="chevron_right" size={iconSize.md} color={colors.textMuted} />
    </Pressable>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      minHeight: touch.big,
      paddingBottom: spacing.sm,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    pressed: { opacity: 0.6 },
    label: { flex: 1, fontSize: typeScale.body, color: colors.textMuted },
    value: { fontFamily: fonts.display, fontSize: typeScale.body, color: colors.text, fontVariant: ['tabular-nums'] },
  })
);

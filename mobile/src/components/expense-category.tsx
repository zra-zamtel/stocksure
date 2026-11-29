// The six things money gets spent on, as picture tiles to pick from, and the
// picture each one keeps wherever an expense is listed.
import type { AndroidSymbol } from 'expo-symbols';
import { StyleSheet, Text, View } from 'react-native';
import { PressScale } from '@/components/big-ui';
import { Icon } from '@/components/ui';
import { EXPENSE_CATEGORIES, type ExpenseCategory } from '@/core';
import { useI18n } from '@/i18n';
import { colors, iconSize, radii, spacing, themed, touch, typeScale } from '@/theme/tokens';

export const EXPENSE_ICONS: Record<ExpenseCategory, AndroidSymbol> = {
  stock: 'inventory_2',
  rent: 'storefront',
  transport: 'directions_bus',
  wages: 'badge',
  airtime: 'smartphone',
  other: 'more_horiz',
};

export function CategoryTiles({
  selected,
  onSelect,
  disabled,
}: {
  selected: ExpenseCategory | null;
  onSelect: (category: ExpenseCategory) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  return (
    <View style={styles.grid}>
      {EXPENSE_CATEGORIES.map((category) => {
        const on = category === selected;
        const label = t(`expense.category.${category}`);
        return (
          <View key={category} style={styles.cell}>
            <PressScale
              selected={on}
              disabled={disabled}
              onPress={() => onSelect(category)}
              accessibilityLabel={label}
              style={[styles.tile, on && styles.tileOn]}
            >
              <Icon name={EXPENSE_ICONS[category]} size={iconSize.xl} color={on ? colors.primaryInk : colors.textMuted} />
              <Text style={[styles.label, on && styles.labelOn]} numberOfLines={2} adjustsFontSizeToFit>
                {label}
              </Text>
              {/* A tick as well as the colour, so the choice never rests on colour alone. */}
              {on ? (
                <View style={styles.tick}>
                  <Icon name="check_circle" size={iconSize.md} color={colors.primaryInk} />
                </View>
              ) : null}
            </PressScale>
          </View>
        );
      })}
    </View>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    grid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -spacing.xs },
    cell: { width: '33.33%', padding: spacing.xs },
    tile: {
      minHeight: touch.big + spacing.xxl,
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.xs,
      padding: spacing.xs,
      borderRadius: radii.lg,
      borderWidth: 2,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      overflow: 'hidden',
    },
    tileOn: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
    label: { fontSize: typeScale.body, fontWeight: '700', color: colors.text, textAlign: 'center' },
    labelOn: { color: colors.primaryInk },
    tick: { position: 'absolute', top: spacing.xs, right: spacing.xs },
  })
);

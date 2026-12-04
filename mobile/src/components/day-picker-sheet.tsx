// A month calendar in a bottom sheet, for jumping straight to a day. Plain
// React Native, so it needs no native module and works on the web build too.
// Days with sales carry a dot; days after today cannot be picked.
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { BottomSheet } from '@/components/big-ui';
import { Icon } from '@/components/ui';
import { monthGrid, monthOf, shiftMonth, todayLocal } from '@/core';
import { useSaleDays } from '@/db/hooks';
import { useI18n } from '@/i18n';
import { colors, radii, spacing, themed, touch, typeScale } from '@/theme/tokens';

function monthName(month: string) {
  const [y, m] = month.split('-').map(Number);
  return new Intl.DateTimeFormat('en-ZM', { month: 'long', year: 'numeric' }).format(new Date(y, m - 1, 1));
}

export function DayPickerSheet({
  visible,
  title,
  selected,
  onPick,
  onClose,
}: {
  visible: boolean;
  title: string;
  /** The day shown now; the calendar opens on its month. */
  selected: string;
  onPick: (day: string) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const today = todayLocal();
  const [month, setMonth] = useState(monthOf(selected));
  // Open on the selected day's month each time the sheet comes up.
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) setMonth(monthOf(selected));
  }
  const { data: sold } = useSaleDays(month);
  const soldSet = new Set(sold);
  const canGoLater = month < monthOf(today);

  return (
    <BottomSheet visible={visible} onClose={onClose} title={title} closeLabel={t('common.close')}>
      <View style={styles.body}>
        <View style={styles.header}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('calendar.previousMonth')}
            onPress={() => setMonth(shiftMonth(month, -1))}
            style={({ pressed }) => [styles.arrow, pressed && styles.pressed]}
          >
            <Icon name="chevron_left" color={colors.text} />
          </Pressable>
          <Text style={styles.month} accessibilityLiveRegion="polite">
            {monthName(month)}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('calendar.nextMonth')}
            accessibilityState={{ disabled: !canGoLater }}
            disabled={!canGoLater}
            onPress={() => setMonth(shiftMonth(month, 1))}
            style={({ pressed }) => [styles.arrow, pressed && styles.pressed, !canGoLater && styles.off]}
          >
            <Icon name="chevron_right" color={colors.text} />
          </Pressable>
        </View>

        <View style={styles.week}>
          {[0, 1, 2, 3, 4, 5, 6].map((weekday) => (
            <Text key={weekday} style={styles.weekday}>
              {t(`insights.weekday.${weekday}`)}
            </Text>
          ))}
        </View>

        {monthGrid(month).map((week, row) => (
          <View key={row} style={styles.week}>
            {week.map((day, column) => {
              if (!day) return <View key={column} style={styles.cell} />;
              const future = day > today;
              const isSelected = day === selected;
              const isToday = day === today;
              const hasSales = soldSet.has(day);
              const date = Number(day.slice(8));
              return (
                <Pressable
                  key={day}
                  accessibilityRole="button"
                  accessibilityLabel={`${date} ${monthName(month)}${hasSales ? `, ${t('calendar.hadSales')}` : ''}`}
                  accessibilityState={{ selected: isSelected, disabled: future }}
                  disabled={future}
                  onPress={() => {
                    onPick(day);
                    onClose();
                  }}
                  style={({ pressed }) => [
                    styles.cell,
                    styles.day,
                    isToday && styles.today,
                    isSelected && styles.selected,
                    pressed && !isSelected && styles.pressed,
                    future && styles.off,
                  ]}
                >
                  <Text style={[styles.date, isSelected && styles.selectedText]}>{date}</Text>
                  <View style={[styles.dot, hasSales && (isSelected ? styles.dotOnSelected : styles.dotOn)]} />
                </Pressable>
              );
            })}
          </View>
        ))}
        <View style={styles.legend}>
          <View style={[styles.dot, styles.dotOn]} />
          <Text style={styles.legendText}>{t('calendar.hadSales')}</Text>
        </View>
      </View>
    </BottomSheet>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    body: { gap: spacing.xs },
    header: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginBottom: spacing.sm },
    month: { flex: 1, textAlign: 'center', fontSize: typeScale.body, fontWeight: '700', color: colors.text },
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
    week: { flexDirection: 'row' },
    weekday: { flex: 1, textAlign: 'center', fontSize: typeScale.label, color: colors.textMuted },
    cell: { flex: 1, aspectRatio: 1, maxHeight: 52 },
    day: { alignItems: 'center', justifyContent: 'center', borderRadius: radii.pill, gap: 2 },
    today: { borderWidth: 1, borderColor: colors.primaryInk },
    selected: { backgroundColor: colors.primary, borderWidth: 0 },
    pressed: { backgroundColor: colors.surfaceAlt },
    off: { opacity: 0.35 },
    date: { fontSize: typeScale.body, fontWeight: '600', color: colors.text },
    selectedText: { color: colors.primaryText },
    dot: { width: 5, height: 5, borderRadius: 3 },
    dotOn: { backgroundColor: colors.success },
    dotOnSelected: { backgroundColor: colors.primaryText },
    legend: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.sm },
    legendText: { fontSize: typeScale.label, color: colors.textMuted },
  })
);

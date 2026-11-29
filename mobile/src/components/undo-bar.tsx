// The strip at the foot of a screen while an answer waits to be saved.
import { StyleSheet, Text, View } from 'react-native';
import { Button, Icon } from '@/components/ui';
import { useI18n } from '@/i18n';
import { colors, elevation, iconSize, radii, spacing, themed, typeScale } from '@/theme/tokens';

export function UndoBar({ message, onUndo }: { message: string; onUndo: () => void }) {
  const { t } = useI18n();
  return (
    <View style={styles.bar} accessibilityLiveRegion="polite">
      <Icon name="check_circle" size={iconSize.lg} color={colors.success} />
      <Text style={styles.text}>{message}</Text>
      <Button label={t('money.undo')} icon="undo" variant="secondary" onPress={onUndo} />
    </View>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    bar: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      padding: spacing.md,
      borderRadius: radii.xl,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      ...elevation.raised,
    },
    text: { flex: 1, fontSize: typeScale.body, color: colors.text, fontWeight: '600' },
  })
);

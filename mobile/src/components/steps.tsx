// Numbered steps and plain facts for the screens that walk the owner through
// something that cannot be undone: handing the phone over, deleting the account.
import type { AndroidSymbol } from 'expo-symbols';
import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Card, Icon } from '@/components/ui';
import { colors, fonts, iconSize, radii, spacing, themed, typeScale } from '@/theme/tokens';

export function Fact({ icon, tone, text }: { icon: AndroidSymbol; tone: 'danger' | 'success'; text: string }) {
  return (
    <View style={styles.fact}>
      <Icon name={icon} size={iconSize.md} color={tone === 'danger' ? colors.danger : colors.success} />
      <Text style={styles.factText}>{text}</Text>
    </View>
  );
}

/** A numbered step: a tick once done, a faded look (with the reason) while it waits. */
export function Step({
  n,
  title,
  text,
  done,
  disabled,
  children,
}: {
  n: number;
  title: string;
  text: string;
  done: boolean;
  disabled?: boolean;
  children?: ReactNode;
}) {
  return (
    <Card>
      <View style={[styles.stepHead, disabled && styles.stepWaiting]}>
        <View style={[styles.stepNo, done && styles.stepNoDone]}>
          {done ? (
            <Icon name="check" size={iconSize.sm} color={colors.primaryText} />
          ) : (
            <Text style={styles.stepNoText}>{n}</Text>
          )}
        </View>
        <View style={styles.stepBody}>
          <Text style={styles.stepTitle} accessibilityRole="header">
            {title}
          </Text>
          <Text style={[styles.stepText, done && styles.stepTextDone]} accessibilityLiveRegion="polite">
            {text}
          </Text>
        </View>
      </View>
      {children}
    </Card>
  );
}

const styles = themed(() => StyleSheet.create({
  fact: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  factText: { flex: 1, fontSize: typeScale.body, lineHeight: 22, color: colors.text },
  stepHead: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  stepWaiting: { opacity: 0.6 },
  stepNo: {
    width: 28,
    height: 28,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceAlt,
  },
  stepNoDone: { backgroundColor: colors.success },
  stepNoText: { fontFamily: fonts.display, fontSize: typeScale.label, color: colors.text },
  stepBody: { flex: 1, gap: 2 },
  stepTitle: { fontSize: typeScale.body, fontWeight: '700', color: colors.text },
  stepText: { fontSize: typeScale.label, lineHeight: 19, color: colors.textMuted },
  stepTextDone: { color: colors.success, fontWeight: '600' },
}));

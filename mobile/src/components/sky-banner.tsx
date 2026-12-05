import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { LOOK, Orb, SCRIPT, SkyArt } from '@/components/sky-art';
import { Icon } from '@/components/ui';
import type { SkyStage } from '@/lib/sky';
import { radii, spacing, typeScale } from '@/theme/tokens';

/**
 * The greeting card on Home. `action` is the header buttons (backup, profile),
 * in a frosted pill at the top right. The name and the shop share one line, and
 * long ones shrink to fit instead of running off the card.
 */
export function SkyBanner({
  stage,
  greeting,
  name,
  shop,
  dateLine,
  action,
}: {
  stage: SkyStage;
  greeting: string;
  name: string;
  shop: string;
  dateLine: string;
  action?: ReactNode;
}) {
  const look = LOOK[stage];
  return (
    <View style={[styles.banner, { backgroundColor: look.stops[1] }]} accessible accessibilityRole="header" accessibilityLabel={`${greeting}, ${name}. ${shop}`}>
      <SkyArt stage={stage} />
      <Orb stage={stage} size={40} style={styles.orb} />
      <View style={styles.topRow}>
        <View style={styles.dayLine}>
          <Icon name={look.icon} size={16} color={look.ink} />
          <Text style={[styles.dayText, { color: look.muted }]} numberOfLines={1}>
            {dateLine}
          </Text>
        </View>
        {action ? <View style={styles.actionPill}>{action}</View> : null}
      </View>
      <View style={styles.copy}>
        <Text style={[styles.greeting, { color: look.ink, fontFamily: SCRIPT }]} numberOfLines={1} adjustsFontSizeToFit>
          {greeting}
        </Text>
        <Text style={[styles.name, { color: look.ink }]} numberOfLines={1}>
          {name}
          <Text style={[styles.shop, { color: look.muted }]}>{`  ·  ${shop}`}</Text>
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    borderRadius: radii.xl,
    overflow: 'hidden',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.md,
    gap: spacing.xs,
  },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  dayLine: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minWidth: 0 },
  dayText: { flexShrink: 1, fontSize: typeScale.label, fontWeight: '700' },
  // Below the buttons, at the right; the words keep clear of it.
  orb: { right: spacing.lg, top: 62 },
  // A frosted pill, so the buttons sit in the sky instead of on top of it.
  actionPill: { borderRadius: radii.pill, paddingHorizontal: spacing.sm, backgroundColor: 'rgba(255, 255, 255, 0.45)' },
  copy: { paddingRight: 56 },
  greeting: { fontStyle: 'italic', fontSize: 34, lineHeight: 40, letterSpacing: -0.4 },
  name: { fontSize: typeScale.body, fontWeight: '700' },
  shop: { fontWeight: '500' },
});

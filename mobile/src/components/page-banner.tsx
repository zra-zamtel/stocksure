import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { LOOK, Orb, SCRIPT, SkyArt } from '@/components/sky-art';
import { skyStage } from '@/lib/sky';
import { usePhoneHour } from '@/lib/use-phone-hour';
import { radii, spacing, typeScale } from '@/theme/tokens';

/**
 * The slim version of Home's greeting card, at the top of the other tabs: the
 * same sky for the time of day, with the page title in script.
 */
export function PageBanner({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  const stage = skyStage(usePhoneHour());
  const look = LOOK[stage];
  return (
    <View style={[styles.banner, { backgroundColor: look.stops[1] }]} accessibilityRole="header" accessibilityLabel={title}>
      <SkyArt stage={stage} />
      {action ? null : <Orb stage={stage} size={34} style={styles.orb} />}
      <View style={styles.copy}>
        <Text style={[styles.title, { color: look.ink, fontFamily: SCRIPT }]} numberOfLines={1} adjustsFontSizeToFit>
          {title}
        </Text>
        {subtitle ? (
          <Text style={[styles.subtitle, { color: look.muted }]} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {action ? <View style={styles.actionPill}>{action}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    minHeight: 76,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radii.xl,
    overflow: 'hidden',
  },
  orb: { right: spacing.lg, top: 12 },
  copy: { flex: 1, minWidth: 0 },
  title: { fontStyle: 'italic', fontSize: 32, lineHeight: 38, letterSpacing: -0.3 },
  subtitle: { fontSize: typeScale.label, fontWeight: '600' },
  actionPill: { borderRadius: radii.pill, paddingHorizontal: spacing.sm, backgroundColor: 'rgba(255, 255, 255, 0.45)' },
});

import type { AndroidSymbol } from 'expo-symbols';
import type { ReactNode } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { Icon } from '@/components/ui';
import { skyStage, type SkyStage } from '@/lib/sky';
import { radii, spacing, typeScale } from '@/theme/tokens';

// The banner is the one place the app changes with the clock: a soft sky that
// follows the phone's time. Its colours are fixed (they do not follow the
// light/dark theme) and the text on each stage is checked against it.
const SKY: Record<SkyStage, { stops: [string, string, string]; ink: string; muted: string; icon: AndroidSymbol }> = {
  dawn: { stops: ['#FFE3C7', '#FBC9B5', '#D9B8E8'], ink: '#2A2140', muted: '#5A4A63', icon: 'wb_twilight' },
  day: { stops: ['#BFE0FF', '#D8EBFF', '#EEF6FF'], ink: '#0F1B2D', muted: '#3F5675', icon: 'wb_sunny' },
  dusk: { stops: ['#F2A65F', '#C4558A', '#3F2A7A'], ink: '#FFFFFF', muted: '#F3DDEB', icon: 'wb_twilight' },
  night: { stops: ['#0A1230', '#14235A', '#223A82'], ink: '#FFFFFF', muted: '#BFD0F5', icon: 'bedtime' },
};

// Fixed positions (percent of the banner) so the stars never jump between renders.
const STARS: ReadonlyArray<readonly [number, number, number]> = [
  [8, 14, 1.4], [18, 40, 1], [27, 18, 1.2], [38, 52, 0.9], [46, 12, 1.5], [57, 34, 1],
  [66, 20, 1.2], [74, 56, 0.9], [83, 16, 1.4], [90, 38, 1], [12, 70, 1], [33, 78, 1.1],
  [52, 72, 0.9], [70, 82, 1.2], [93, 68, 1],
];

const SCRIPT = Platform.select({ ios: 'Georgia-Italic', default: 'serif' });

function SkyArt({ stage }: { stage: SkyStage }) {
  const sky = SKY[stage];
  return (
    <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" preserveAspectRatio="none" viewBox="0 0 100 100">
      <Defs>
        <LinearGradient id="sky" x1="0" y1="0" x2="0.4" y2="1">
          <Stop offset="0" stopColor={sky.stops[0]} />
          <Stop offset="0.55" stopColor={sky.stops[1]} />
          <Stop offset="1" stopColor={sky.stops[2]} />
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width="100" height="100" fill="url(#sky)" />
      {stage === 'night' || stage === 'dusk'
        ? STARS.slice(0, stage === 'night' ? STARS.length : 6).map(([x, y, r]) => (
            <Circle key={`${x}-${y}`} cx={x} cy={y} r={r * 0.45} fill="#FFFFFF" opacity={stage === 'night' ? 0.9 : 0.55} />
          ))
        : null}
      {stage === 'day' ? (
        <Path d="M64 70 q4 -9 12 -6 q5 -8 13 -2 q9 0 8 8 z" fill="#FFFFFF" opacity={0.7} />
      ) : null}
    </Svg>
  );
}

/** The sun, a low sun, or the moon, in the top right corner. */
function Orb({ stage }: { stage: SkyStage }) {
  const fill = stage === 'night' ? '#F4F1D8' : stage === 'dusk' ? '#FFD59A' : stage === 'dawn' ? '#FFF1C9' : '#FFE27A';
  return (
    <View style={styles.orb} pointerEvents="none">
      <Svg width={46} height={46} viewBox="0 0 46 46">
        {stage === 'night' ? (
          <>
            <Circle cx={23} cy={23} r={16} fill={fill} />
            <Circle cx={30} cy={19} r={14} fill={SKY.night.stops[1]} />
          </>
        ) : (
          <>
            <Circle cx={23} cy={23} r={20} fill={fill} opacity={0.35} />
            <Circle cx={23} cy={23} r={13} fill={fill} />
          </>
        )}
      </Svg>
    </View>
  );
}

/**
 * Greeting banner for Home. `action` is the header buttons (backup, profile),
 * drawn over the sky at the top right, beside the sun or moon.
 */
export function SkyBanner({
  now,
  greeting,
  name,
  shop,
  dateLine,
  action,
}: {
  now: Date;
  greeting: string;
  name: string;
  shop: string;
  dateLine: string;
  action?: ReactNode;
}) {
  const stage = skyStage(now);
  const sky = SKY[stage];
  return (
    <View style={styles.banner} accessible accessibilityRole="header" accessibilityLabel={`${greeting}, ${name}. ${shop}`}>
      <SkyArt stage={stage} />
      <Orb stage={stage} />
      <View style={styles.dayLine}>
        <Icon name={sky.icon} size={16} color={sky.ink} />
        <Text style={[styles.dayText, { color: sky.muted }]}>{dateLine}</Text>
      </View>
      {action ? <View style={styles.action}>{action}</View> : null}
      <Text style={[styles.greeting, { color: sky.ink, fontFamily: SCRIPT }]} numberOfLines={1} adjustsFontSizeToFit>
        {greeting}
      </Text>
      <Text style={[styles.name, { color: sky.ink }]} numberOfLines={1}>
        {name}
      </Text>
      <Text style={[styles.shop, { color: sky.muted }]} numberOfLines={1}>
        {shop}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    borderRadius: radii.xl,
    overflow: 'hidden',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.lg,
    gap: 2,
    minHeight: 148,
    justifyContent: 'flex-end',
  },
  orb: { position: 'absolute', right: 74, top: 10 },
  action: { position: 'absolute', right: spacing.md, top: spacing.sm },
  dayLine: { position: 'absolute', left: spacing.lg, top: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  dayText: { fontSize: typeScale.label, fontWeight: '700' },
  greeting: { fontStyle: 'italic', fontSize: 44, lineHeight: 50, letterSpacing: -0.5 },
  name: { fontSize: typeScale.heading, fontWeight: '700' },
  shop: { fontSize: typeScale.label },
});

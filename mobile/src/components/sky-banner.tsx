import type { AndroidSymbol } from 'expo-symbols';
import type { ReactNode } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { FillSvg } from '@/components/fill-svg';
import { Icon } from '@/components/ui';
import type { SkyStage } from '@/lib/sky';
import { radii, spacing, typeScale } from '@/theme/tokens';

// The greeting sits on a sky that follows the phone's clock. Its colours are
// fixed (they do not follow the light or dark theme); the text colour on each
// stage is chosen to stay readable on that sky.
const LOOK: Record<SkyStage, { stops: [string, string, string]; ink: string; muted: string; icon: AndroidSymbol }> = {
  dawn: { stops: ['#FFE3C7', '#FBC9B5', '#D9B8E8'], ink: '#2A2140', muted: '#4F4059', icon: 'wb_twilight' },
  day: { stops: ['#BFE0FF', '#D8EBFF', '#EEF6FF'], ink: '#0F1B2D', muted: '#34506F', icon: 'wb_sunny' },
  dusk: { stops: ['#F2A65F', '#C4558A', '#3F2A7A'], ink: '#FFFFFF', muted: '#FBE9F2', icon: 'wb_twilight' },
  night: { stops: ['#0A1230', '#14235A', '#223A82'], ink: '#FFFFFF', muted: '#C8D6F7', icon: 'bedtime' },
};

// Fixed spots (percent of the card) so the stars never jump between renders.
const STARS: ReadonlyArray<readonly [number, number, number]> = [
  [8, 14, 1.4], [18, 40, 1], [27, 18, 1.2], [38, 52, 0.9], [46, 12, 1.5], [57, 34, 1],
  [66, 20, 1.2], [74, 56, 0.9], [83, 16, 1.4], [90, 38, 1], [12, 70, 1], [33, 78, 1.1],
  [52, 72, 0.9], [70, 82, 1.2], [93, 68, 1],
];

// A cursive face once its font is installed; until then an italic serif.
const SCRIPT = Platform.select({ ios: 'Georgia-Italic', default: 'serif' });

function SkyArt({ stage }: { stage: SkyStage }) {
  const look = LOOK[stage];
  return (
    <FillSvg>
      <Defs>
        <LinearGradient id="sky" x1="0" y1="0" x2="0.4" y2="1">
          <Stop offset="0" stopColor={look.stops[0]} />
          <Stop offset="0.55" stopColor={look.stops[1]} />
          <Stop offset="1" stopColor={look.stops[2]} />
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width="100" height="100" fill="url(#sky)" />
      {stage === 'night' || stage === 'dusk'
        ? STARS.slice(0, stage === 'night' ? STARS.length : 6).map(([x, y, r]) => (
            <Circle key={`${x}-${y}`} cx={x} cy={y} r={r * 0.45} fill="#FFFFFF" opacity={stage === 'night' ? 0.9 : 0.55} />
          ))
        : null}
      {stage === 'day' ? <Path d="M60 88 q4 -9 12 -6 q5 -8 13 -2 q9 0 8 8 z" fill="#FFFFFF" opacity={0.7} /> : null}
    </FillSvg>
  );
}

/** The sun, a low sun, or the moon, below the header buttons at the right. */
function Orb({ stage }: { stage: SkyStage }) {
  const fill = stage === 'night' ? '#F4F1D8' : stage === 'dusk' ? '#FFD59A' : stage === 'dawn' ? '#FFF1C9' : '#FFE27A';
  return (
    <View style={styles.orb} pointerEvents="none">
      <Svg width={44} height={44} viewBox="0 0 46 46">
        {stage === 'night' ? (
          <>
            <Circle cx={23} cy={23} r={16} fill={fill} />
            <Circle cx={30} cy={19} r={14} fill={LOOK.night.stops[1]} />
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
 * The greeting card on Home. `action` is the header buttons (backup, profile),
 * drawn on the sky at the top right. Long names and shop names shrink to one
 * line instead of running off the card.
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
      <Orb stage={stage} />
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
        </Text>
        <Text style={[styles.shop, { color: look.muted }]} numberOfLines={1}>
          {shop}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    borderRadius: radii.xl,
    overflow: 'hidden',
    padding: spacing.lg,
    minHeight: 172,
    justifyContent: 'space-between',
  },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  dayLine: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minWidth: 0 },
  dayText: { flexShrink: 1, fontSize: typeScale.label, fontWeight: '700' },
  orb: { position: 'absolute', right: spacing.lg, top: 78 },
  // A frosted pill, so the buttons sit in the sky instead of on top of it.
  actionPill: { borderRadius: radii.pill, paddingHorizontal: spacing.sm, backgroundColor: 'rgba(255, 255, 255, 0.45)' },
  // Keeps the words clear of the sun or moon at the right edge.
  copy: { paddingRight: 56, gap: 2 },
  greeting: { fontStyle: 'italic', fontSize: 42, lineHeight: 48, letterSpacing: -0.5 },
  name: { fontSize: typeScale.heading, fontWeight: '700' },
  shop: { fontSize: typeScale.label },
});

import type { AndroidSymbol } from 'expo-symbols';
import { Platform, type StyleProp, type ViewStyle, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { FillSvg } from '@/components/fill-svg';
import type { SkyStage } from '@/lib/sky';

// The greeting sits on a sky that follows the phone's clock. Its colours are
// fixed (they do not follow the light or dark theme); the text colour on each
// stage is chosen to stay readable on that sky.
export const LOOK: Record<SkyStage, { stops: [string, string, string]; ink: string; muted: string; icon: AndroidSymbol }> = {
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
export const SCRIPT = Platform.select({ ios: 'Georgia-Italic', default: 'serif' });

export function SkyArt({ stage }: { stage: SkyStage }) {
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
export function Orb({ stage, size = 44, style }: { stage: SkyStage; size?: number; style?: StyleProp<ViewStyle> }) {
  const fill = stage === 'night' ? '#F4F1D8' : stage === 'dusk' ? '#FFD59A' : stage === 'dawn' ? '#FFF1C9' : '#FFE27A';
  return (
    <View style={[{ position: 'absolute' }, style]} pointerEvents="none">
      <Svg width={size} height={size} viewBox="0 0 46 46">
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


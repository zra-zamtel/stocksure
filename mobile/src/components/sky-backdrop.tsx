import { useEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import { SKY, starField, type SkyStage } from '@/lib/sky';
import { skyColors } from '@/theme/tokens';

const STARS = starField(16);

/**
 * The sky behind the Today card. Dawn and day have a sun and drifting clouds,
 * dusk and night have twinkling stars, and night has a moon. It only decorates:
 * TalkBack skips it, and with reduced motion it stands still.
 */
export function SkyBackdrop({ stage }: { stage: SkyStage }) {
  const look = SKY[stage];
  const reduceMotion = useReducedMotion();
  const stars = useMemo(
    () => (stage === 'night' ? STARS : STARS.filter(([, y]) => y < 40)),
    [stage],
  );

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width="100%" height="100%" preserveAspectRatio="none">
        <Defs>
          <LinearGradient id="sky" x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor={look.from} />
            <Stop offset="1" stopColor={look.to} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#sky)" />
      </Svg>
      {look.stars ? stars.map((star, i) => <Star key={i} star={star} still={reduceMotion} />) : null}
      {look.clouds ? (
        <>
          <Cloud top="18%" width={110} from={-0.15} still={reduceMotion} duration={38000} />
          <Cloud top="52%" width={80} from={0.35} still={reduceMotion} duration={52000} opacity={0.12} />
        </>
      ) : null}
      <Orb stage={stage} still={reduceMotion} />
    </View>
  );
}

function Star({ star, still }: { star: [number, number, number, number, number]; still: boolean }) {
  const [x, y, size, delay, length] = star;
  const glow = useSharedValue(0.8);
  useEffect(() => {
    if (still) return;
    glow.value = withDelay(
      delay,
      withRepeat(
        withSequence(
          withTiming(0.2, { duration: length / 2, easing: Easing.inOut(Easing.sin) }),
          withTiming(1, { duration: length / 2, easing: Easing.inOut(Easing.sin) }),
        ),
        -1,
      ),
    );
    return () => cancelAnimation(glow);
  }, [still, delay, length, glow]);
  const style = useAnimatedStyle(() => ({ opacity: glow.value }));
  return (
    <Animated.View
      style={[
        styles.star,
        { left: `${x}%`, top: `${y}%`, width: size, height: size, borderRadius: size / 2 },
        style,
      ]}
    />
  );
}

function Cloud({
  top,
  width,
  from,
  still,
  duration,
  opacity = 0.18,
}: {
  top: `${number}%`;
  width: number;
  /** Where it starts, as a share of the card width. */
  from: number;
  still: boolean;
  duration: number;
  opacity?: number;
}) {
  const drift = useSharedValue(0);
  useEffect(() => {
    if (still) return;
    drift.value = withRepeat(withTiming(1, { duration, easing: Easing.linear }), -1, true);
    return () => cancelAnimation(drift);
  }, [still, duration, drift]);
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: drift.value * 90 }] }));
  return (
    <Animated.View style={[styles.cloud, { top, left: `${from * 100}%`, width, height: width * 0.36, opacity }, style]}>
      <View style={[styles.puff, { width: width * 0.45, height: width * 0.45, left: width * 0.14, top: -width * 0.16 }]} />
      <View style={[styles.puff, { width: width * 0.34, height: width * 0.34, left: width * 0.48, top: -width * 0.1 }]} />
    </Animated.View>
  );
}

function Orb({ stage, still }: { stage: SkyStage; still: boolean }) {
  const look = SKY[stage];
  const pulse = useSharedValue(0);
  useEffect(() => {
    if (still) return;
    pulse.value = withRepeat(withTiming(1, { duration: 3600, easing: Easing.inOut(Easing.sin) }), -1, true);
    return () => cancelAnimation(pulse);
  }, [still, pulse]);
  const style = useAnimatedStyle(() => ({
    transform: [{ translateY: -4 * pulse.value }, { scale: 1 + 0.04 * pulse.value }],
  }));
  return (
    <Animated.View style={[styles.orb, style]}>
      <Svg width={120} height={120} viewBox="0 0 120 120">
        <Defs>
          <RadialGradient id="glow" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={look.glow} stopOpacity={0.7} />
            <Stop offset="1" stopColor={look.glow} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Circle cx={60} cy={60} r={58} fill="url(#glow)" />
        {stage === 'night' ? (
          <Path d="M78 76a28 28 0 1 1-30-46 22 22 0 0 0 30 46Z" fill={look.orb} />
        ) : (
          <Circle cx={60} cy={60} r={22} fill={look.orb} />
        )}
      </Svg>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  star: { position: 'absolute', backgroundColor: skyColors.onSky },
  cloud: { position: 'absolute', borderRadius: 999, backgroundColor: skyColors.onSky },
  puff: { position: 'absolute', borderRadius: 999, backgroundColor: skyColors.onSky },
  orb: { position: 'absolute', right: -18, top: -22 },
});

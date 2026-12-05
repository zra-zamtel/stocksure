import * as SplashScreen from 'expo-splash-screen';
import Storage from 'expo-sqlite/kv-store';
import { useEffect, useRef, useState } from 'react';
import { Dimensions, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { MARK_DOT, MARK_STROKE, MARK_S_PATH, MARK_VIEWBOX, WORDMARK_FONT } from './brand';
import { useI18n } from '../i18n';
import { spacing, typeScale } from '../theme/tokens';

// Keep the native splash (plain paper, no image) up until this overlay has
// painted, so the hand-over is invisible. Called once, at import time.
void SplashScreen.preventAutoHideAsync().catch(() => undefined);

const SEEN_KEY = 'stocksure.splashSeen';
const MINT = '#7BE3B0';

/**
 * One continuous motion: the S spins a single turn while gliding left from the
 * middle, "tockSure" fades in beside it, and the green tick pops in last. Only
 * transforms and opacity move, so the layout never changes while it plays. The
 * full version plays on the first launch; later launches are shorter, but still
 * long enough to read.
 */
const TIMINGS = {
  full: { spin: 1900, revealAt: 800, reveal: 1100, tick: 2400, tag: 2700, min: 4600 },
  short: { spin: 1100, revealAt: 450, reveal: 700, tick: 1300, tag: 1500, min: 2500 },
} as const;
const EXIT_MS = 320;
const NAME_SIZE = 40;
const GAP = 8;
const TICK = 26;
// The S's drawing has empty margin around it; pull the name in so they read as one word.
const NAME_PULL = -12;

function readSeen() {
  try {
    return Storage.getItemSync(SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * The StockSure splash. It stays until the app is `ready` (database and session
 * loaded) and the animation has played, then fades out to reveal the app.
 */
export function AnimatedSplash({ ready, onDone }: { ready: boolean; onDone: () => void }) {
  const { t } = useI18n();
  const reduceMotion = useReducedMotion();
  const win = useWindowDimensions();
  // Sized outright, not only pinned to the corners: some phones laid the
  // overlay out narrower than the screen and showed the next screen beside it.
  const width = Math.max(win.width, Dimensions.get('screen').width);
  const height = Math.max(win.height, Dimensions.get('screen').height);
  const [timing] = useState(() => (readSeen() ? TIMINGS.short : TIMINGS.full));
  const [played, setPlayed] = useState(false);
  const [nameWidth, setNameWidth] = useState(0);
  const exiting = useRef(false);

  const spin = useSharedValue(reduceMotion ? 1 : 0);
  const reveal = useSharedValue(reduceMotion ? 1 : 0);
  const tick = useSharedValue(reduceMotion ? 1 : 0);
  const tag = useSharedValue(reduceMotion ? 1 : 0);
  const screen = useSharedValue(1);

  // Start once the name has been measured, so the row is centred from the first frame.
  useEffect(() => {
    if (reduceMotion || nameWidth === 0) return;
    spin.value = withTiming(1, { duration: timing.spin, easing: Easing.inOut(Easing.cubic) });
    reveal.value = withDelay(timing.revealAt, withTiming(1, { duration: timing.reveal, easing: Easing.out(Easing.cubic) }));
    tick.value = withDelay(timing.tick, withSequence(withTiming(1.25, { duration: 200 }), withTiming(1, { duration: 160 })));
    tag.value = withDelay(timing.tag, withTiming(1, { duration: 500, easing: Easing.out(Easing.cubic) }));
  }, [nameWidth, reduceMotion, reveal, spin, tag, tick, timing]);

  useEffect(() => {
    const id = setTimeout(() => setPlayed(true), reduceMotion ? 900 : timing.min);
    try {
      Storage.setItemSync(SEEN_KEY, '1');
    } catch {
      // A missing flag only means the long version plays again.
    }
    return () => clearTimeout(id);
  }, [reduceMotion, timing]);

  useEffect(() => {
    if (!ready || !played || exiting.current) return;
    exiting.current = true;
    screen.value = withTiming(0, { duration: EXIT_MS });
    const id = setTimeout(onDone, EXIT_MS);
    return () => clearTimeout(id);
  }, [onDone, played, ready, screen]);

  // At the start the S sits in the middle: half of everything that follows it.
  const shift = (nameWidth + NAME_PULL + GAP + TICK + GAP) / 2;
  const sStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: shift * (1 - spin.value) }, { rotate: `${spin.value * 360}deg` }],
  }));
  const nameStyle = useAnimatedStyle(() => ({
    opacity: reveal.value,
    transform: [{ translateX: -24 * (1 - reveal.value) }],
  }));
  const tickStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, tick.value * 2),
    transform: [{ scale: tick.value }],
  }));
  const tagStyle = useAnimatedStyle(() => ({
    opacity: tag.value,
    transform: [{ translateY: 8 * (1 - tag.value) }],
  }));
  const screenStyle = useAnimatedStyle(() => ({ opacity: screen.value }));

  return (
    <Animated.View
      style={[styles.screen, { width, height }, screenStyle]}
      onLayout={() => void SplashScreen.hideAsync().catch(() => undefined)}
      accessibilityLabel={`StockSure. ${t('splash.tagline')}`}
      accessible
      pointerEvents={ready && played ? 'none' : 'auto'}
    >
      {/* A lighter blue wash, fixed colours: the splash does not follow the theme. */}
      <Svg style={StyleSheet.absoluteFill} width={width} height={height} viewBox="0 0 100 100" preserveAspectRatio="none">
        <Defs>
          <LinearGradient id="splash" x1="0" y1="0" x2="0.5" y2="1">
            <Stop offset="0" stopColor="#3F83F0" />
            <Stop offset="1" stopColor="#1B4BB0" />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100" height="100" fill="url(#splash)" />
      </Svg>

      <View style={[styles.row, { opacity: nameWidth > 0 ? 1 : 0 }]}>
        <Animated.View style={[styles.sSlot, sStyle]}>
          <Svg width={64} height={64} viewBox={MARK_VIEWBOX}>
            <Path d={MARK_S_PATH} fill="none" stroke="#FFFFFF" strokeWidth={MARK_STROKE} strokeLinejoin="round" />
            <Circle cx={MARK_DOT.cx} cy={MARK_DOT.cy} r={MARK_DOT.r} fill={MINT} />
          </Svg>
        </Animated.View>

        <Animated.View style={[{ marginLeft: NAME_PULL }, nameStyle]}>
          <Text style={styles.name} numberOfLines={1}>
            tock<Text style={{ color: MINT }}>Sure</Text>
          </Text>
        </Animated.View>

        <Animated.View style={tickStyle}>
          <Svg width={TICK} height={TICK} viewBox="0 0 32 32">
            <Circle cx={16} cy={16} r={14} fill="#17A267" />
            <Path d="M9.5 16.5 L14 21 L22.5 11.5" fill="none" stroke="#FFFFFF" strokeWidth={3.2} strokeLinecap="round" strokeLinejoin="round" />
          </Svg>
        </Animated.View>
      </View>

      <Animated.View style={tagStyle}>
        <Text style={[styles.tagline, { maxWidth: Math.min(280, width - spacing.xxl * 2) }]}>{t('splash.tagline')}</Text>
      </Animated.View>

      {/* Off screen: only here to measure how wide the name is. */}
      <Text
        style={[styles.name, styles.measure]}
        onLayout={(event) => setNameWidth(Math.ceil(event.nativeEvent.layout.width) + 2)}
      >
        tockSure
      </Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  screen: {
    position: 'absolute',
    top: 0,
    left: 0,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 18,
    zIndex: 10,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: GAP },
  // Above the name, so the S passes over it while it fades in.
  sSlot: { zIndex: 2 },
  name: { fontFamily: WORDMARK_FONT, fontSize: NAME_SIZE, letterSpacing: -NAME_SIZE * 0.02, color: '#FFFFFF' },
  measure: { position: 'absolute', opacity: 0, left: -1000, top: 0 },
  tagline: {
    fontSize: typeScale.body,
    lineHeight: 24,
    color: '#EAF3FF',
    textAlign: 'center',
    fontStyle: 'italic',
  },
});

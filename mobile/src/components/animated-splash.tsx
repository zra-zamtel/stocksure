import * as SplashScreen from 'expo-splash-screen';
import Storage from 'expo-sqlite/kv-store';
import { useEffect, useRef, useState } from 'react';
import { ImageBackground, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Circle, ClipPath, Defs, Ellipse, G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import { Wordmark } from './brand';
import { useI18n } from '../i18n';
import { colors, currentScheme, spacing, themed, typeScale } from '../theme/tokens';

// Keep the native splash (plain paper, no image) up until this overlay has
// painted, so the hand-over is invisible. Called once, at import time.
void SplashScreen.preventAutoHideAsync().catch(() => undefined);

const PAPER = require('../../assets/images/paper.png');

const easeOutCubic = (x: number) => 1 - (1 - x) ** 3;
const easeInOutCubic = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const easeInQuad = (x: number) => x * x;
const easeOutBack = (x: number) => 1 + 2.5 * (x - 1) ** 3 + 1.5 * (x - 1) ** 2;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

const SEEN_KEY = 'stocksure.splashSeen';
const EXIT_MS = 380;

/**
 * Timings in ms. First launch plays the full story; returning launches run
 * snappier so a cashier opening the app to record a sale is never held up.
 */
const TIMINGS = {
  full: {
    enterEnd: 420,
    coinStarts: [380, 820, 1260] as readonly number[],
    coinDrop: 420,
    fullPause: 240,
    glideStart: 1920,
    glideLen: 1200,
    tagStart: 2800,
    tagLen: 520,
    min: 3850,
  },
  short: {
    enterEnd: 300,
    coinStarts: [260, 560, 860] as readonly number[],
    coinDrop: 320,
    fullPause: 160,
    glideStart: 1340,
    glideLen: 880,
    tagStart: 1960,
    tagLen: 400,
    min: 2650,
  },
} as const;

type Timing = (typeof TIMINGS)[keyof typeof TIMINGS];

type Frame = {
  /** 0..1 piggy entrance pop. */
  enter: number;
  /** Drop progress (0..1) for each of the 3 silver Kwacha coins, or -1 if not active. */
  coins: [number, number, number];
  /** 0..1 blue savings fill level inside the piggy bank. */
  fill: number;
  /** Squash-and-stretch impulse (0..1) when a coin lands. */
  bounce: number;
  /** 0..1 glint flash once the 3rd coin fills the piggy. */
  sparkle: number;
  /** 0..1 glide to the right that reveals StockSure. */
  glide: number;
  /** 0..1 tagline fade/rise. */
  tag: number;
};

const FINAL_FRAME: Frame = {
  enter: 1,
  coins: [-1, -1, -1],
  fill: 1,
  bounce: 0,
  sparkle: 0,
  glide: 1,
  tag: 1,
};

function computeFrame(elapsed: number, timing: Timing): Frame {
  const enter = easeOutBack(clamp01(elapsed / timing.enterEnd));

  // Each of the 3 silver Kwacha coins drops into the top slot and raises the fill.
  const coins: [number, number, number] = [-1, -1, -1];
  let fill = 0;
  let bounce = 0;

  timing.coinStarts.forEach((start, index) => {
    const t = (elapsed - start) / timing.coinDrop;
    if (t >= 0 && t <= 1) coins[index] = t;

    const landedAt = start + timing.coinDrop;
    const fillStep = clamp01((elapsed - (landedAt - 40)) / 240);
    fill += easeOutCubic(fillStep) / timing.coinStarts.length;

    const sinceLand = elapsed - landedAt;
    if (sinceLand >= 0 && sinceLand < 280) {
      // Smooth damped bell pulse for the squash-and-stretch bounce.
      bounce = Math.max(bounce, Math.sin((sinceLand / 280) * Math.PI));
    }
  });

  const lastLand = timing.coinStarts[timing.coinStarts.length - 1] + timing.coinDrop;
  const sparkleT = (elapsed - lastLand) / 460;
  const sparkle = sparkleT > 0 && sparkleT < 1 ? Math.sin(sparkleT * Math.PI) : 0;

  const glide = easeInOutCubic(clamp01((elapsed - timing.glideStart) / timing.glideLen));
  const tag = easeOutCubic(clamp01((elapsed - timing.tagStart) / timing.tagLen));

  return { enter, coins, fill: clamp01(fill), bounce, sparkle, glide, tag };
}

/**
 * Drives the SVG coin drop, piggy fill, and glide-reveal from a single
 * requestAnimationFrame clock so the piggy bank and wordmark mask stay
 * pixel-locked on every Android device.
 */
function useSplashTimeline(timing: Timing, still: boolean): Frame {
  const [frame, setFrame] = useState<Frame>(() => (still ? FINAL_FRAME : computeFrame(0, timing)));

  useEffect(() => {
    if (still) return;
    const start = Date.now();
    const endAt = Math.max(timing.glideStart + timing.glideLen, timing.tagStart + timing.tagLen) + 40;
    let raf = 0;

    const tick = () => {
      const elapsed = Date.now() - start;
      setFrame(computeFrame(elapsed, timing));
      if (elapsed < endAt) raf = requestAnimationFrame(tick);
      else setFrame(FINAL_FRAME);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [still, timing]);

  return frame;
}

function readSeen() {
  try {
    return Storage.getItemSync(SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * The StockSure splash: a piggy bank fills up with silver Kwacha coins, then
 * trots to the right to uncover the StockSure wordmark and tagline. Stays up
 * until the app is `ready` (database and session loaded) and the story has
 * played, then lifts away smoothly.
 */
export function AnimatedSplash({ ready, onDone }: { ready: boolean; onDone: () => void }) {
  const { t } = useI18n();
  const { width: screenWidth } = useWindowDimensions();
  const reduceMotion = useReducedMotion();
  const [timing] = useState<Timing>(() => (readSeen() ? TIMINGS.short : TIMINGS.full));
  const [played, setPlayed] = useState(false);
  const [wordWidth, setWordWidth] = useState(240);
  const exiting = useRef(false);

  const frame = useSplashTimeline(timing, reduceMotion);
  const exitProgress = useSharedValue(0);

  useEffect(() => {
    const id = setTimeout(() => setPlayed(true), reduceMotion ? 600 : timing.min);
    try {
      Storage.setItemSync(SEEN_KEY, '1');
    } catch {
      // A missing flag only means the full version plays again.
    }
    return () => clearTimeout(id);
  }, [reduceMotion, timing.min]);

  useEffect(() => {
    if (!ready || !played || exiting.current) return;
    exiting.current = true;
    exitProgress.value = withTiming(1, { duration: EXIT_MS });
    const id = setTimeout(onDone, EXIT_MS);
    return () => clearTimeout(id);
  }, [exitProgress, onDone, played, ready]);

  function skipIfReady() {
    if (ready) setPlayed(true);
  }

  const screenStyle = useAnimatedStyle(() => ({
    opacity: 1 - exitProgress.value,
    transform: [{ translateY: reduceMotion ? 0 : -14 * exitProgress.value }],
  }));

  // Piggy bank moves from centered (0) past the right edge of the screen.
  const travelDistance = Math.max(screenWidth * 0.55 + 90, wordWidth * 0.8 + 110);
  const piggyX = frame.glide * travelDistance;
  // Subtle joyful trot while gliding right.
  const trotY = frame.glide > 0 && frame.glide < 1 ? -Math.abs(Math.sin(frame.glide * Math.PI * 3.5)) * 7 : 0;
  const leanDeg = frame.glide > 0 && frame.glide < 1 ? Math.sin(frame.glide * Math.PI) * 5 : 0;
  const piggyOpacity = frame.glide > 0.78 ? clamp01(1 - (frame.glide - 0.78) / 0.22) : 1;

  // Squash and stretch when a coin lands.
  const scaleX = frame.enter * (1 + frame.bounce * 0.075);
  const scaleY = frame.enter * (1 - frame.bounce * 0.085);

  // Wordmark reveal stays locked behind the piggy bank as it moves right.
  const revealWidth = reduceMotion ? wordWidth : wordWidth * clamp01(frame.glide * 1.28);

  const content = (
    <Pressable
      onPress={skipIfReady}
      style={styles.inner}
      accessibilityLabel={`StockSure. ${t('splash.tagline')}`}
      accessible
    >
      <View style={styles.stage}>
        {/* Revealed left-to-right behind the gliding piggy bank. */}
        <View style={styles.wordCenter}>
          {/* Unclipped invisible twin keeps the exact single-line width for the mask. */}
          <View
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={styles.wordGhost}
            onLayout={(event) => {
              const measured = Math.ceil(event.nativeEvent.layout.width) + 16;
              if (measured > 16 && measured !== wordWidth) setWordWidth(measured);
            }}
          >
            <Wordmark size={40} />
          </View>
          {reduceMotion || frame.glide >= 0.99 ? (
            <View style={styles.wordFull}>
              <Wordmark size={40} />
            </View>
          ) : (
            <View style={[styles.wordMaskWrap, { width: wordWidth }]}>
              <View style={[styles.wordMask, { width: revealWidth }]}>
                <View style={{ width: wordWidth, alignItems: 'center' }}>
                  <Wordmark size={40} />
                </View>
              </View>
            </View>
          )}
        </View>

        {/* Piggy bank + falling silver Kwacha coins. */}
        {!reduceMotion && piggyOpacity > 0.01 ? (
          <View
            pointerEvents="none"
            style={[
              styles.piggyWrap,
              {
                opacity: piggyOpacity,
                transform: [
                  { translateX: piggyX },
                  { translateY: trotY },
                  { rotate: `${leanDeg}deg` },
                  { scaleX },
                  { scaleY },
                ],
              },
            ]}
          >
            <PiggyBankSvg fill={frame.fill} coins={frame.coins} sparkle={frame.sparkle} />
          </View>
        ) : null}
      </View>

      <Text
        style={[
          styles.tagline,
          {
            opacity: frame.tag,
            transform: [{ translateY: 10 * (1 - frame.tag) }],
          },
        ]}
      >
        {t('splash.tagline')}
      </Text>
    </Pressable>
  );

  return (
    <Animated.View
      style={[StyleSheet.absoluteFill, styles.screen, screenStyle]}
      onLayout={() => void SplashScreen.hideAsync().catch(() => undefined)}
      pointerEvents={ready && played ? 'none' : 'auto'}
    >
      {currentScheme() === 'dark' ? (
        content
      ) : (
        <ImageBackground source={PAPER} resizeMode="repeat" style={styles.paper}>
          {content}
        </ImageBackground>
      )}
    </Animated.View>
  );
}

/**
 * Geometric StockSure piggy bank facing right, filled by silver Zambian Kwacha
 * coins dropping into the top slot. The electric-blue fill is clipped cleanly
 * to the piggy body.
 */
function PiggyBankSvg({
  fill,
  coins,
  sparkle,
}: {
  fill: number;
  coins: [number, number, number];
  sparkle: number;
}) {
  // Body spans roughly y = 44 (top) to y = 104 (bottom) in the 140x124 viewBox.
  const bodyBottom = 105;
  const bodyHeight = 62;
  const fillHeight = bodyHeight * fill;
  const fillY = bodyBottom - fillHeight;
  const ink = colors.charcoal;
  const bodyFill = colors.surface;

  return (
    <Svg width={140} height={124} viewBox="0 0 140 124">
      <Defs>
        <ClipPath id="piggyBodyClip">
          <Ellipse cx={66} cy={74} rx={42} ry={30} />
        </ClipPath>
      </Defs>

      {/* Soft ground shadow */}
      <Ellipse cx={66} cy={116} rx={36} ry={5} fill={ink} opacity={0.12} />

      {/* Falling silver Kwacha coins */}
      {coins.map((t, index) => {
        if (t < 0) return null;
        const dropY = 8 + easeInQuad(t) * 38;
        const opacity = t > 0.8 ? clamp01(1 - (t - 0.8) / 0.2) : 1;
        const xOffset = index === 1 ? 1.5 : index === 2 ? -1.5 : 0;
        const cx = 64 + xOffset;
        return (
          <G key={index} opacity={opacity}>
            {/* Silver coin outer rim */}
            <Circle cx={cx} cy={dropY} r={10.5} fill="#9AA3B0" stroke="#6B7280" strokeWidth={1.2} />
            {/* Bright silver face */}
            <Circle cx={cx} cy={dropY} r={8.2} fill="#E4E8EE" />
            {/* Specular highlight */}
            <Path
              d={`M ${cx - 5} ${dropY - 3} A 6 6 0 0 1 ${cx + 3} ${dropY - 5}`}
              fill="none"
              stroke="#FFFFFF"
              strokeWidth={1.6}
              strokeLinecap="round"
            />
            {/* Engraved K for Kwacha */}
            <SvgText
              x={cx}
              y={dropY + 3.6}
              fontSize={10}
              fontWeight="800"
              fill="#4B5563"
              textAnchor="middle"
            >
              K
            </SvgText>
          </G>
        );
      })}

      {/* Curly tail on the left */}
      <Path
        d="M 24 72 C 14 70, 13 59, 20 58 C 25 58, 25 65, 19 65"
        fill="none"
        stroke={ink}
        strokeWidth={3.5}
        strokeLinecap="round"
      />

      {/* Legs */}
      <Rect x={42} y={96} width={11} height={16} rx={5.5} fill={bodyFill} stroke={ink} strokeWidth={3.5} />
      <Rect x={78} y={96} width={11} height={16} rx={5.5} fill={bodyFill} stroke={ink} strokeWidth={3.5} />

      {/* Piggy body base */}
      <Ellipse cx={66} cy={74} rx={42} ry={30} fill={bodyFill} />

      {/* Rising electric-blue savings fill clipped inside the piggy body */}
      {fillHeight > 0.5 ? (
        <G clipPath="url(#piggyBodyClip)">
          <Rect x={22} y={fillY} width={88} height={fillHeight + 2} fill={colors.primary} opacity={0.9} />
          {/* Soft top surface wave line */}
          <Rect x={22} y={fillY} width={88} height={3} fill="#FFFFFF" opacity={0.25} />
        </G>
      ) : null}

      {/* Piggy body crisp outline */}
      <Ellipse cx={66} cy={74} rx={42} ry={30} fill="none" stroke={ink} strokeWidth={3.5} />

      {/* Ear */}
      <Path
        d="M 80 48 C 82 35, 95 36, 94 50 Z"
        fill={bodyFill}
        stroke={ink}
        strokeWidth={3.5}
        strokeLinejoin="round"
      />

      {/* Snout on the right */}
      <Rect x={102} y={64} width={17} height={20} rx={8} fill={bodyFill} stroke={ink} strokeWidth={3.5} />
      <Circle cx={108.5} cy={74} r={1.8} fill={ink} />
      <Circle cx={113.5} cy={74} r={1.8} fill={ink} />

      {/* Eye */}
      <Circle cx={92} cy={65} r={3} fill={fill > 0.72 ? colors.primaryText : ink} />

      {/* Coin slot on top */}
      <Line x1={54} y1={46} x2={74} y2={46} stroke={ink} strokeWidth={4} strokeLinecap="round" />

      {/* Sparkle glint when full */}
      {sparkle > 0.02 ? (
        <G opacity={sparkle}>
          <Path
            d="M 64 16 L 66.5 23.5 L 74 26 L 66.5 28.5 L 64 36 L 61.5 28.5 L 54 26 L 61.5 23.5 Z"
            fill="#E4E8EE"
            stroke="#9AA3B0"
            strokeWidth={1}
          />
          <Circle cx={82} cy={22} r={2.5} fill={colors.primary} />
          <Circle cx={47} cy={24} r={2} fill={colors.primary} />
        </G>
      ) : null}
    </Svg>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    screen: {
      backgroundColor: colors.bg,
      zIndex: 10,
    },
    paper: {
      flex: 1,
    },
    inner: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.lg,
      padding: spacing.xxl,
    },
    stage: {
      width: '100%',
      height: 136,
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'visible',
    },
    wordCenter: {
      position: 'absolute',
      alignItems: 'center',
      justifyContent: 'center',
    },
    wordGhost: {
      opacity: 0,
    },
    wordFull: {
      position: 'absolute',
      alignItems: 'center',
      justifyContent: 'center',
    },
    wordMaskWrap: {
      position: 'absolute',
      alignItems: 'flex-start',
    },
    wordMask: {
      overflow: 'hidden',
      alignItems: 'flex-start',
    },
    piggyWrap: {
      position: 'absolute',
      alignItems: 'center',
      justifyContent: 'center',
    },
    tagline: {
      fontSize: typeScale.body,
      lineHeight: 24,
      color: colors.textMuted,
      textAlign: 'center',
      maxWidth: 260,
    },
  })
);

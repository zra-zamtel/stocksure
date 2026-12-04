import type { AndroidSymbol } from 'expo-symbols';
import { useCallback, useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, withTiming } from 'react-native-reanimated';
import { PressScale } from '@/components/big-ui';
import { Icon } from '@/components/ui';
import { colors, elevation, fonts, iconSize, radii, spacing, themed, touch, typeScale } from '@/theme/tokens';

export type HighlightTone = 'blue' | 'green' | 'amber' | 'red';

export interface Highlight {
  key: string;
  kicker: string;
  icon: AndroidSymbol;
  title: string;
  sub?: string;
  cta: string;
  tone: HighlightTone;
  /** A product picture on the right; without one, a large icon. */
  art?: ReactNode;
  onPress: () => void;
}

const SLIDE_MS = 5000;

/**
 * The shop's own highlights, one card at a time: the most urgent first, then
 * what is selling and how the TaxPot is doing. They move on by themselves,
 * stop while a thumb is on them, and stand still with reduced motion or
 * TalkBack, where every card is reached by swiping instead.
 */
export function Highlights({ slides }: { slides: Highlight[] }) {
  const reduceMotion = useReducedMotion();
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState(0);
  const [held, setHeld] = useState(false);
  const [screenReader, setScreenReader] = useState(false);
  const count = slides.length;
  const current = Math.min(active, Math.max(count - 1, 0));

  useEffect(() => {
    void AccessibilityInfo.isScreenReaderEnabled().then(setScreenReader);
    const sub = AccessibilityInfo.addEventListener('screenReaderChanged', setScreenReader);
    return () => sub.remove();
  }, []);

  const go = useCallback(
    (index: number) => {
      if (count === 0 || width === 0) return;
      const next = ((index % count) + count) % count;
      scroller.current?.scrollTo({ x: next * width, animated: true });
      setActive(next);
    },
    [count, width],
  );

  useEffect(() => {
    if (held || reduceMotion || screenReader || count < 2 || width === 0) return;
    const id = setTimeout(() => go(current + 1), SLIDE_MS);
    return () => clearTimeout(id);
  }, [current, held, reduceMotion, screenReader, count, width, go]);

  if (count === 0) return null;

  const onLayout = (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width);
  const onSettle = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (width > 0) setActive(Math.round(event.nativeEvent.contentOffset.x / width));
    setHeld(false);
  };

  return (
    <View onLayout={onLayout} style={styles.wrap}>
      {width > 0 ? (
        <ScrollView
          ref={scroller}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          onScrollBeginDrag={() => setHeld(true)}
          onScrollEndDrag={onSettle}
          onMomentumScrollEnd={onSettle}
          onTouchStart={() => setHeld(true)}
          onTouchEnd={() => setHeld(false)}
          onTouchCancel={() => setHeld(false)}
        >
          {slides.map((slide, i) => (
            <View key={slide.key} style={{ width }}>
              <Card slide={slide} position={`${i + 1} / ${count}`} />
            </View>
          ))}
        </ScrollView>
      ) : (
        <View style={styles.placeholder} />
      )}
      {count > 1 ? (
        <View style={styles.dots} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {slides.map((slide, i) => (
            <Dot key={slide.key} on={i === current} still={reduceMotion} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

function Card({ slide, position }: { slide: Highlight; position: string }) {
  const tone = toneColors(slide.tone);
  return (
    <PressScale
      onPress={slide.onPress}
      accessibilityLabel={[slide.kicker, slide.title, slide.sub, position].filter(Boolean).join('. ')}
      accessibilityHint={slide.cta}
      style={[styles.card, { backgroundColor: tone.bg, borderColor: tone.line }]}
    >
      <View style={styles.copy}>
        <View style={styles.kicker}>
          <Icon name={slide.icon} size={iconSize.sm} color={tone.ink} />
          <Text style={[styles.kickerText, { color: tone.ink }]} numberOfLines={1}>
            {slide.kicker}
          </Text>
        </View>
        <Text style={styles.title} numberOfLines={2}>
          {slide.title}
        </Text>
        {slide.sub ? (
          <Text style={styles.sub} numberOfLines={2}>
            {slide.sub}
          </Text>
        ) : null}
        <View style={styles.cta}>
          <Text style={[styles.ctaText, { color: tone.ink }]}>{slide.cta}</Text>
          <Icon name="arrow_forward" size={iconSize.sm} color={tone.ink} />
        </View>
      </View>
      <View style={styles.art}>{slide.art ?? <Icon name={slide.icon} size={56} color={tone.ink} />}</View>
    </PressScale>
  );
}

function Dot({ on, still }: { on: boolean; still: boolean }) {
  const style = useAnimatedStyle(() => {
    const w = on ? 18 : 6;
    return {
      width: still ? w : withTiming(w, { duration: 220 }),
      opacity: still ? (on ? 1 : 0.4) : withTiming(on ? 1 : 0.4, { duration: 220 }),
    };
  });
  return <Animated.View style={[styles.dot, style]} />;
}

function toneColors(tone: HighlightTone) {
  switch (tone) {
    case 'green':
      return { bg: colors.successSoft, ink: colors.success, line: colors.border };
    case 'amber':
      return { bg: colors.warningSoft, ink: colors.warning, line: colors.border };
    case 'red':
      return { bg: colors.dangerSoft, ink: colors.danger, line: colors.border };
    default:
      return { bg: colors.primarySoft, ink: colors.primaryInk, line: colors.border };
  }
}

const styles = themed(() =>
  StyleSheet.create({
    wrap: { gap: spacing.sm },
    placeholder: { minHeight: touch.big * 2.4 },
    card: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      minHeight: touch.big * 2.4,
      padding: spacing.lg,
      borderRadius: radii.xl,
      borderWidth: StyleSheet.hairlineWidth,
      overflow: 'hidden',
      ...elevation.card,
    },
    copy: { flex: 1, gap: spacing.xs },
    kicker: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
    kickerText: { flexShrink: 1, fontSize: typeScale.caption, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.6 },
    title: { fontFamily: fonts.display, fontSize: typeScale.heading, color: colors.text },
    sub: { fontSize: typeScale.body, color: colors.textMuted },
    cta: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, marginTop: spacing.xs },
    ctaText: { flexShrink: 1, fontSize: typeScale.body, fontWeight: '800' },
    art: { width: 88, height: 88, alignItems: 'center', justifyContent: 'center' },
    dots: { flexDirection: 'row', justifyContent: 'center', gap: spacing.xs },
    dot: { height: 6, borderRadius: 3, backgroundColor: colors.primaryInk },
  }),
);

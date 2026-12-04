import type { AndroidSymbol } from 'expo-symbols';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { Icon } from '@/components/ui';
import { colors, iconSize, radii, spacing, themed, typeScale } from '@/theme/tokens';

export type HighlightSlide = {
  key: string;
  kicker: string;
  title: string;
  sub?: string;
  icon: AndroidSymbol;
  tone: 'blue' | 'green' | 'sun';
  cta: string;
  onPress: () => void;
};

const SLIDE_MS = 4800;

/**
 * Rotating cards on Home, like "today's deals" in a shop app but for the shop's
 * own status: money, stock, tax. Moves on by itself, stops while a finger is
 * on it, swipe or tap the dots. With reduce motion on it never moves by itself.
 */
export function Highlights({ slides }: { slides: HighlightSlide[] }) {
  const reduceMotion = useReducedMotion();
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const [width, setWidth] = useState(0);
  const [index, setIndex] = useState(0);
  const [touching, setTouching] = useState(false);
  const count = slides.length;
  const active = count === 0 ? 0 : Math.min(index, count - 1);

  const goTo = useCallback(
    (next: number) => {
      if (count === 0 || width === 0) return;
      const target = ((next % count) + count) % count;
      setIndex(target);
      scroller.current?.scrollTo({ x: target * width, animated: !reduceMotion });
    },
    [count, reduceMotion, width],
  );

  useEffect(() => {
    if (touching || reduceMotion || count < 2) return;
    const id = setTimeout(() => goTo(active + 1), SLIDE_MS);
    return () => clearTimeout(id);
  }, [active, count, goTo, reduceMotion, touching]);

  if (count === 0) return null;

  const onEnd = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    setTouching(false);
    if (width > 0) setIndex(Math.round(event.nativeEvent.contentOffset.x / width));
  };

  return (
    <View onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)} accessibilityRole="adjustable">
      <ScrollView
        ref={scroller}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onScrollBeginDrag={() => setTouching(true)}
        onMomentumScrollEnd={onEnd}
        onScrollEndDrag={() => setTouching(false)}
        style={styles.viewport}
      >
        {slides.map((slide) => (
          <Pressable
            key={slide.key}
            accessibilityRole="button"
            accessibilityLabel={[slide.kicker, slide.title, slide.sub].filter(Boolean).join('. ')}
            onPress={slide.onPress}
            style={[styles.slide, { width }, toneStyle(slide.tone)]}
          >
            <View style={styles.copy}>
              <View style={styles.kickerRow}>
                <Icon name={slide.icon} size={iconSize.sm} color={toneInk(slide.tone)} />
                <Text style={[styles.kicker, { color: toneInk(slide.tone) }]} numberOfLines={1}>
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
              <Text style={[styles.cta, { color: toneInk(slide.tone) }]}>{slide.cta} →</Text>
            </View>
            <View style={[styles.art, { backgroundColor: toneInk(slide.tone) }]}>
              <Icon name={slide.icon} size={44} color={colors.primaryText} />
            </View>
          </Pressable>
        ))}
      </ScrollView>
      {count > 1 ? (
        <View style={styles.dots}>
          {slides.map((slide, i) => (
            <Pressable
              key={slide.key}
              accessibilityRole="button"
              accessibilityLabel={slide.kicker}
              hitSlop={10}
              onPress={() => goTo(i)}
              style={[styles.dot, i === active && styles.dotActive]}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

function toneInk(tone: HighlightSlide['tone']) {
  return tone === 'green' ? colors.success : tone === 'sun' ? colors.warning : colors.primaryInk;
}
function toneStyle(tone: HighlightSlide['tone']) {
  return { backgroundColor: tone === 'green' ? colors.successSoft : tone === 'sun' ? colors.warningSoft : colors.primarySoft };
}

const styles = themed(() => StyleSheet.create({
  viewport: { borderRadius: radii.xl },
  slide: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 116,
    padding: spacing.lg,
    borderRadius: radii.xl,
    overflow: 'hidden',
  },
  copy: { flex: 1, gap: spacing.xs },
  kickerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  kicker: { fontSize: typeScale.caption, fontWeight: '800', letterSpacing: 0.6, textTransform: 'uppercase' },
  title: { fontSize: typeScale.heading, fontWeight: '800', color: colors.text },
  sub: { fontSize: typeScale.label, color: colors.textMuted },
  cta: { fontSize: typeScale.label, fontWeight: '800', marginTop: spacing.xs },
  art: { width: 72, height: 72, borderRadius: radii.xl, alignItems: 'center', justifyContent: 'center', opacity: 0.92 },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: spacing.sm, paddingTop: spacing.sm },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.border },
  dotActive: { width: 18, backgroundColor: colors.primary },
}));

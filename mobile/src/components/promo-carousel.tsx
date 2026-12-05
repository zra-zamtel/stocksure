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
import type { Highlight, HighlightTone } from '@/components/highlights';
import { Icon } from '@/components/ui';
import { colors, iconSize, radii, spacing, themed, typeScale } from '@/theme/tokens';

const SLIDE_MS = 4800;

/**
 * Rotating cards on Home, in the soft split style: words on the left, a
 * product picture or a large icon on the right. Moves on by itself, holds
 * while a finger is on it, swipe or tap the dots. With reduce motion on it
 * never moves by itself.
 */
export function PromoCarousel({ slides }: { slides: Highlight[] }) {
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
    <View onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)}>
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
        {slides.map((slide) => {
          const tone = TONES()[slide.tone];
          return (
            <Pressable
              key={slide.key}
              accessibilityRole="button"
              accessibilityLabel={[slide.kicker, slide.title, slide.sub].filter(Boolean).join('. ')}
              onPress={slide.onPress}
              style={[styles.slide, { width, backgroundColor: tone.soft }]}
            >
              <View style={styles.copy}>
                <View style={styles.kickerRow}>
                  <Icon name={slide.icon} size={iconSize.sm} color={tone.ink} />
                  <Text style={[styles.kicker, { color: tone.ink }]} numberOfLines={1}>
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
                <Text style={[styles.cta, { color: tone.ink }]} numberOfLines={1}>
                  {slide.cta} →
                </Text>
              </View>
              <View style={styles.art}>
                {slide.art ?? (
                  <View style={[styles.artIcon, { backgroundColor: tone.ink }]}>
                    <Icon name={slide.icon} size={40} color={colors.primaryText} />
                  </View>
                )}
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
      {count > 1 ? (
        <View style={styles.dots}>
          {slides.map((slide, i) => (
            <Pressable
              key={slide.key}
              accessibilityRole="button"
              accessibilityLabel={slide.kicker}
              hitSlop={12}
              onPress={() => goTo(i)}
              style={[styles.dot, i === active && styles.dotActive]}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

const TONES = (): Record<HighlightTone, { soft: string; ink: string }> => ({
  blue: { soft: colors.primarySoft, ink: colors.primaryInk },
  green: { soft: colors.successSoft, ink: colors.success },
  amber: { soft: colors.warningSoft, ink: colors.warning },
  red: { soft: colors.dangerSoft, ink: colors.danger },
});

const styles = themed(() => StyleSheet.create({
  viewport: { borderRadius: radii.xl },
  slide: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 124,
    padding: spacing.lg,
    borderRadius: radii.xl,
    overflow: 'hidden',
  },
  copy: { flex: 1, minWidth: 0, gap: spacing.xs },
  kickerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  kicker: { flexShrink: 1, fontSize: typeScale.caption, fontWeight: '800', letterSpacing: 0.6, textTransform: 'uppercase' },
  title: { fontSize: typeScale.heading, fontWeight: '800', color: colors.text },
  sub: { fontSize: typeScale.label, color: colors.textMuted },
  cta: { fontSize: typeScale.label, fontWeight: '800', marginTop: spacing.xs },
  art: { width: 88, height: 88, alignItems: 'center', justifyContent: 'center', borderRadius: radii.lg, overflow: 'hidden' },
  artIcon: { width: 88, height: 88, borderRadius: radii.lg, alignItems: 'center', justifyContent: 'center', opacity: 0.92 },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: spacing.sm, paddingTop: spacing.sm },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.border },
  dotActive: { width: 18, backgroundColor: colors.primary },
}));

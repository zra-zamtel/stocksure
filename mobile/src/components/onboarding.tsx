import type { ReactNode } from 'react';
import { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { AndroidSymbol } from 'expo-symbols';
import Animated, {
  FadeInRight,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { BrandMark, Wordmark } from './brand';
import { Icon, Screen } from './ui';
import { colors, radii, spacing, themed, touch, typeScale } from '../theme/tokens';

/**
 * Setup is two screens: what you sell and your shop. Both share this frame
 * so the owner sees how far along they are (two dots),
 * and every "Next" visibly moves something: the next dot fills and the new
 * step slides in.
 */
export const SETUP_STEPS = {
  sell: 1,
  shop: 2,
} as const;
export const SETUP_TOTAL = Object.keys(SETUP_STEPS).length;

type Props = {
  /** Omit outside setup (e.g. sign-in): no progress bar or step count. */
  step?: number;
  /** Small blue label above the title, e.g. "SHOP SETUP". */
  eyebrow?: string;
  title: string;
  subtitle?: string;
  /** Changes whenever the content should replay its entrance, e.g. a sub-step. */
  contentKey?: string;
  onBack?: () => void;
  backLabel?: string;
  footer: ReactNode;
  /** Shown above the title. */
  hero?: ReactNode;
  children?: ReactNode;
};

export function SetupStep({
  step,
  eyebrow,
  title,
  subtitle,
  contentKey,
  onBack,
  backLabel,
  footer,
  hero,
  children,
}: Props) {
  return (
    <Screen footer={footer}>
      {onBack || step !== undefined ? (
      <View style={styles.top}>
        {onBack ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={backLabel}
            onPress={onBack}
            style={({ pressed }) => [styles.back, pressed && styles.pressed]}
          >
            <Icon name="arrow_back" color={colors.text} />
          </Pressable>
        ) : (
          <View style={styles.backSpacer} />
        )}
        {step !== undefined ? <Progress step={step} /> : null}
      </View>
      ) : null}

      <Animated.View key={contentKey ?? title} entering={FadeInRight.duration(260)} style={styles.content}>
        {hero}
        <View style={styles.heading}>
          {eyebrow ? <Text style={styles.eyebrow}>{eyebrow}</Text> : null}
          <Text style={styles.title} accessibilityRole="header">
            {title}
          </Text>
          {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
        </View>
        {children}
      </Animated.View>
    </Screen>
  );
}

function Progress({ step }: { step: number }) {
  return (
    <View
      style={styles.dots}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: SETUP_TOTAL, now: step }}
    >
      {Array.from({ length: SETUP_TOTAL }, (_, index) => (
        <Dot key={index} filled={index < step} current={index === step - 1} />
      ))}
    </View>
  );
}

/** One step's dot: it fills and widens when its step is reached. */
function Dot({ filled, current }: { filled: boolean; current: boolean }) {
  const on = useSharedValue(0);
  useEffect(() => {
    on.value = withTiming(filled ? 1 : 0, { duration: 300 });
  }, [filled, on]);
  const style = useAnimatedStyle(() => ({ opacity: interpolate(on.value, [0, 1], [0.35, 1]) }));
  return (
    <Animated.View
      style={[styles.dot3, filled ? styles.dotOn : styles.dotOff, current && styles.dotCurrent, style]}
    />
  );
}

/** Uppercase section label inside a setup step, e.g. "SHOP TYPE". */
export function StepSection({ children }: { children: ReactNode }) {
  return <Text style={styles.section}>{children}</Text>;
}

const SPRING = { damping: 12, stiffness: 220, mass: 0.6 };

/**
 * A large tappable card with an icon, a title and a short line under it. Used
 * in a grid where one card is picked. The card dips when pressed, and when it
 * becomes the choice its icon hops and a check badge pops in.
 */
export function OptionCard({
  icon,
  title,
  caption,
  selected,
  onPress,
}: {
  icon: AndroidSymbol;
  title: string;
  caption?: string;
  selected: boolean;
  onPress: () => void;
}) {
  const press = useSharedValue(1);
  const pick = useSharedValue(selected ? 1 : 0);

  useEffect(() => {
    pick.value = withSpring(selected ? 1 : 0, SPRING);
  }, [pick, selected]);

  const cardStyle = useAnimatedStyle(() => ({ transform: [{ scale: press.value }] }));
  const iconStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: interpolate(pick.value, [0, 1], [0, -3]) },
      { rotate: `${interpolate(pick.value, [0, 1], [0, -8])}deg` },
      { scale: interpolate(pick.value, [0, 1], [1, 1.08]) },
    ],
  }));
  const badgeStyle = useAnimatedStyle(() => ({
    opacity: pick.value,
    transform: [{ scale: interpolate(pick.value, [0, 1], [0.4, 1]) }],
  }));

  return (
    <Animated.View style={[styles.optionWrap, cardStyle]}>
      <Pressable
        accessibilityRole="radio"
        accessibilityState={{ checked: selected }}
        accessibilityLabel={caption ? `${title}. ${caption}` : title}
        onPress={onPress}
        onPressIn={() => {
          press.set(withSpring(0.95, SPRING));
        }}
        onPressOut={() => {
          press.set(withSequence(withSpring(1.02, SPRING), withSpring(1, SPRING)));
        }}
        style={[styles.option, selected && styles.optionSelected]}
      >
        <Animated.View style={[styles.optionIcon, selected && styles.optionIconSelected, iconStyle]}>
          <Icon name={icon} size={30} color={selected ? colors.primaryInk : colors.text} />
        </Animated.View>
        <Text style={styles.optionTitle}>{title}</Text>
        {caption ? <Text style={styles.optionCaption}>{caption}</Text> : null}
        <Animated.View style={[styles.optionBadge, badgeStyle]} pointerEvents="none">
          <Icon name="check" size={14} color={colors.primaryText} />
        </Animated.View>
      </Pressable>
    </Animated.View>
  );
}

/** Lays option cards out two to a row. */
export function OptionGrid({ children }: { children: ReactNode }) {
  return <View style={styles.grid}>{children}</View>;
}

/** The StockSure mark beside the name, for the top of welcome and sign-in screens. */
export function Logo({ size = 44, align = 'center' }: { size?: number; align?: 'center' | 'start' }) {
  return (
    <View style={[styles.logo, align === 'start' && styles.logoStart]} accessible accessibilityRole="image" accessibilityLabel="StockSure">
      <BrandMark size={size} />
      {/* The mark is the S, so the name carries on with "tock". */}
      <Wordmark size={size * 0.62} dropS style={{ marginLeft: -size * 0.2 }} />
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  back: {
    width: touch.minWidth,
    height: touch.minHeight,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.pill,
    marginLeft: -spacing.md,
  },
  backSpacer: { width: touch.minWidth - spacing.md, height: touch.minHeight },
  pressed: { opacity: 0.6 },
  dots: { flex: 1, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: spacing.sm },
  dot3: { width: 10, height: 10, borderRadius: 5 },
  dotOn: { backgroundColor: colors.charcoal },
  dotOff: { backgroundColor: colors.border },
  dotCurrent: { width: 28 },
  content: { gap: spacing.lg, marginTop: spacing.md },
  heading: { gap: spacing.xs },
  eyebrow: {
    fontSize: typeScale.label,
    fontWeight: '800',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    color: colors.primaryInk,
  },
  title: { fontSize: typeScale.display, fontWeight: '800', color: colors.text, letterSpacing: -0.4 },
  subtitle: { fontSize: typeScale.body, color: colors.textMuted, lineHeight: 22 },
  section: {
    fontSize: typeScale.label,
    fontWeight: '800',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: colors.text,
    marginBottom: -spacing.sm,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'stretch', gap: spacing.md },
  optionWrap: { flexBasis: '47%', flexGrow: 1 },
  option: {
    flex: 1,
    minHeight: 132,
    borderRadius: radii.lg,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.md,
    gap: spacing.xs,
  },
  optionSelected: { borderColor: colors.primary, borderWidth: 2, backgroundColor: colors.primarySoft },
  optionIcon: {
    width: 52,
    height: 52,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceAlt,
    marginBottom: spacing.xs,
  },
  optionIconSelected: { backgroundColor: colors.surface },
  optionTitle: { fontSize: typeScale.body, fontWeight: '700', color: colors.text, textAlign: 'center' },
  optionCaption: { fontSize: typeScale.label, color: colors.textMuted, textAlign: 'center', lineHeight: 17 },
  optionBadge: {
    position: 'absolute',
    top: spacing.sm,
    right: spacing.sm,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logo: { flexDirection: 'row', alignItems: 'center', alignSelf: 'center', gap: 0 },
  logoStart: { alignSelf: 'flex-start' },
}));

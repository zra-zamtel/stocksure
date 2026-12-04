import type { AndroidSymbol } from 'expo-symbols';
import type { ComponentRef, ReactNode } from 'react';
import { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { MAX_PIN_LENGTH, normalisePin } from '@/core';
import { Icon } from './ui';
import { colors, fonts, radii, spacing, themed, touch, typeScale } from '../theme/tokens';

/**
 * Pieces shared by the sign-in screens so they read as one family with setup:
 * PIN boxes instead of a plain text box, one inline message style, and the
 * other ways in shown as tappable rows rather than a stack of grey buttons.
 */

const MIN_PIN = 4;

/** Digits in an emailed or texted one-time code. */
export const CODE_LENGTH = 6;

/**
 * How long the boxes stay green after a right PIN or code before the screen
 * moves on: long enough to see, short enough not to wait for.
 */
export const SUCCESS_BEAT_MS = 450;

/** Waits out the green beat, so the next screen does not cut it off. */
export function successBeat(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, SUCCESS_BEAT_MS));
}

/** The row shakes when `shakeKey` changes: a wrong PIN or code. */
function useShake(shakeKey?: number) {
  const shake = useSharedValue(0);
  useEffect(() => {
    if (!shakeKey) return;
    shake.value = withSequence(
      withTiming(-10, { duration: 50 }),
      withTiming(10, { duration: 50 }),
      withTiming(-6, { duration: 50 }),
      withTiming(6, { duration: 50 }),
      withSpring(0)
    );
  }, [shake, shakeKey]);
  return useAnimatedStyle(() => ({ transform: [{ translateX: shake.value }] }));
}

/**
 * One box of a PIN or code. When the whole entry is right it turns green and
 * pops, each box a beat after the one before, like a wave along the row.
 */
function EntryBox({
  index,
  success,
  style,
  children,
}: {
  index: number;
  success?: boolean;
  style: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  const reduceMotion = useReducedMotion();
  const scale = useSharedValue(1);
  useEffect(() => {
    if (!success || reduceMotion) return;
    scale.value = withDelay(
      index * 45,
      withSequence(withTiming(1.12, { duration: 110 }), withSpring(1, { damping: 9, stiffness: 240 }))
    );
  }, [index, reduceMotion, scale, success]);
  const pop = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return <Animated.View style={[style, success && styles.boxSuccess, pop]}>{children}</Animated.View>;
}

/**
 * Six boxes for a one-time code, driven by one hidden input that the phone can
 * fill from the message. Give `onComplete` and the sixth digit sends it, so
 * there is nothing to tap. Red and a shake for a wrong code (change
 * `shakeKey`), green for a right one (`success`).
 */
export function CodeBoxes({
  label,
  value,
  onChange,
  onComplete,
  error,
  shakeKey,
  success,
  disabled,
  autoFocus = true,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Called with the code as soon as the last digit lands. */
  onComplete?: (code: string) => void;
  /** A message under the boxes; also outlines them in red. */
  error?: string | null;
  shakeKey?: number;
  success?: boolean;
  /** While the code is being checked: typing waits. */
  disabled?: boolean;
  autoFocus?: boolean;
}) {
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const shakeStyle = useShake(shakeKey);

  useEffect(() => {
    if (!autoFocus) return;
    // Opening the code step brings the keyboard up straight away.
    const timer = setTimeout(() => input.current?.focus(), 150);
    return () => clearTimeout(timer);
  }, [autoFocus]);

  return (
    <View style={styles.pin}>
      <Text style={styles.pinLabel}>{label}</Text>
      <Pressable onPress={() => input.current?.focus()} accessible={false}>
        <Animated.View style={[styles.pinRow, shakeStyle]}>
          {Array.from({ length: CODE_LENGTH }, (_, index) => {
            const digit = value[index];
            const active = !success && !disabled && index === Math.min(value.length, CODE_LENGTH - 1);
            return (
              <EntryBox
                key={index}
                index={index}
                success={success}
                style={[
                  styles.pinBox,
                  digit ? styles.pinBoxFilled : null,
                  active && !error ? styles.pinBoxActive : null,
                  error ? styles.pinBoxInvalid : null,
                ]}
              >
                <Text style={[styles.codeDigit, success && styles.digitSuccess]}>{digit ?? ''}</Text>
              </EntryBox>
            );
          })}
          <TextInput
            ref={input}
            value={value}
            // Pasting the code from the message works: anything that is not a
            // digit is dropped, so "Your code is 123 456" still fills the boxes.
            onChangeText={(text) => {
              const next = text.replace(/\D/g, '').slice(0, CODE_LENGTH);
              onChange(next);
              if (onComplete && next.length === CODE_LENGTH && next !== value) onComplete(next);
            }}
            keyboardType="number-pad"
            textContentType="oneTimeCode"
            autoComplete="one-time-code"
            maxLength={CODE_LENGTH + 8}
            caretHidden
            editable={!disabled && !success}
            accessibilityLabel={label}
            style={styles.pinInput}
          />
        </Animated.View>
      </Pressable>
      {error ? (
        <Text style={styles.pinError} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

/** "elton chiwala" -> "Elton Chiwala", for greeting the owner by name. */
export function displayName(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

/**
 * A 4 to 6 digit PIN typed into one hidden input and drawn as boxes. Four
 * boxes show at first and one more appears as each digit lands, up to six.
 * When `shakeKey` changes (a wrong PIN) the row shakes and turns red.
 */
export function PinBoxes({
  label,
  value,
  onChange,
  autoFocus,
  invalid,
  shakeKey,
  onSubmit,
  disabled,
  error,
  success,
  maxLength = MAX_PIN_LENGTH,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoFocus?: boolean;
  invalid?: boolean;
  shakeKey?: number;
  onSubmit?: () => void;
  /** Stops typing, e.g. while the PIN is locked after wrong tries. */
  disabled?: boolean;
  /** A message right under the boxes; also outlines them in red. */
  error?: string | null;
  /** The PIN was right: the boxes turn green before the next screen. */
  success?: boolean;
  /** Maximum PIN digits; defaults to MAX_PIN_LENGTH (6), pass 4 for USSD PINs. */
  maxLength?: number;
}) {
  // Once right, the row stays at the length that was typed.
  const boxes = success ? value.length : Math.min(maxLength, Math.max(Math.min(MIN_PIN, maxLength), value.length + 1));
  const shakeStyle = useShake(shakeKey);

  return (
    <View style={styles.pin}>
      <Text style={styles.pinLabel}>{label}</Text>
      <Animated.View style={[styles.pinRow, shakeStyle]}>
        {Array.from({ length: boxes }, (_, index) => {
          const filled = index < value.length;
          const active = !success && index === Math.min(value.length, maxLength - 1);
          return (
            <EntryBox
              key={index}
              index={index}
              success={success}
              style={[
                styles.pinBox,
                filled && styles.pinBoxFilled,
                active && styles.pinBoxActive,
                (invalid || Boolean(error)) && styles.pinBoxInvalid,
              ]}
            >
              {filled ? <PinDot success={success} /> : null}
            </EntryBox>
          );
        })}
        {/* The real input covers the boxes, so a tap anywhere focuses it. */}
        <TextInput
          value={value}
          onChangeText={(text) => onChange(normalisePin(text).slice(0, maxLength))}
          keyboardType="number-pad"
          maxLength={maxLength}
          autoFocus={autoFocus}
          secureTextEntry
          caretHidden
          editable={!disabled && !success}
          contextMenuHidden
          accessibilityLabel={label}
          returnKeyType="done"
          onSubmitEditing={onSubmit}
          style={styles.pinInput}
        />
      </Animated.View>
      {error ? (
        <Text style={styles.pinError} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

function PinDot({ success }: { success?: boolean }) {
  const scale = useSharedValue(0.3);
  useEffect(() => {
    scale.value = withSpring(1, { damping: 10, stiffness: 260 });
  }, [scale]);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return <Animated.View style={[styles.pinDot, success && styles.dotSuccess, style]} />;
}

const NOTICE = themed(() => ({
  error: { icon: 'error', ink: colors.danger, bg: colors.dangerSoft },
  success: { icon: 'check_circle', ink: colors.success, bg: colors.successSoft },
  info: { icon: 'info', ink: colors.info, bg: colors.infoSoft },
  warning: { icon: 'warning', ink: colors.warning, bg: colors.warningSoft },
}) as const satisfies Record<string, { icon: AndroidSymbol; ink: string; bg: string }>);

/** One inline message style for errors, confirmations and tips. */
export function Notice({
  tone,
  children,
  action,
  icon,
}: {
  tone: keyof typeof NOTICE;
  children: ReactNode;
  action?: ReactNode;
  /** Replaces the tone's own icon, e.g. a flask for practice mode. */
  icon?: AndroidSymbol;
}) {
  const look = NOTICE[tone];
  return (
    <View
      style={[styles.notice, { backgroundColor: look.bg }]}
      accessibilityRole={tone === 'error' ? 'alert' : undefined}
      accessibilityLiveRegion="polite"
    >
      <View style={styles.noticeRow}>
        <Icon name={icon ?? look.icon} size={20} color={look.ink} />
        <Text style={[styles.noticeText, { color: tone === 'info' ? colors.text : look.ink }]}>{children}</Text>
      </View>
      {action}
    </View>
  );
}

/** A small muted line with an icon, e.g. "Works without internet". */
export function Hint({ icon, children }: { icon: AndroidSymbol; children: ReactNode }) {
  return (
    <View style={styles.hint}>
      <Icon name={icon} size={16} color={colors.textMuted} />
      <Text style={styles.hintText}>{children}</Text>
    </View>
  );
}

/** "Other ways to sign in" with a hairline either side. */
export function SectionDivider({ label }: { label: string }) {
  return (
    <View style={styles.divider}>
      <Text style={styles.dividerText}>{label}</Text>
    </View>
  );
}

/** A full-width row that leads somewhere else: icon, title, a line, chevron. */
export function OptionRow({
  icon,
  title,
  caption,
  onPress,
}: {
  icon: AndroidSymbol;
  title: string;
  caption?: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={caption ? `${title}. ${caption}` : title}
      onPress={onPress}
      style={({ pressed }) => [styles.option, pressed && styles.optionPressed]}
    >
      <View style={styles.optionIcon}>
        <Icon name={icon} size={22} color={colors.primaryInk} />
      </View>
      <View style={styles.optionText}>
        <Text style={styles.optionTitle}>{title}</Text>
        {caption ? <Text style={styles.optionCaption}>{caption}</Text> : null}
      </View>
      <Icon name="chevron_right" color={colors.textMuted} />
    </Pressable>
  );
}

/** Initials in a blue circle, greeting a known owner. */
export function Avatar({ name, size = 56 }: { name: string; size?: number }) {
  const initials = displayName(name)
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join('');
  return (
    <View style={[styles.avatar, { width: size, height: size, borderRadius: size / 2 }]} accessible={false}>
      <Text style={[styles.avatarText, { fontSize: size * 0.38 }]}>{initials || '?'}</Text>
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  pin: { gap: spacing.sm, alignSelf: 'stretch', width: '100%' },
  pinLabel: { fontSize: typeScale.label, color: colors.textMuted, fontWeight: '600' },
  pinError: { fontSize: typeScale.label, color: colors.danger, fontWeight: '600' },
  // The row always spans the full width, so it can never shrink to its contents.
  pinRow: { flexDirection: 'row', gap: spacing.sm, alignSelf: 'stretch', width: '100%' },
  // Each box asks for 44px, may shrink to 36px and grows to 52px, so six always
  // fit a 320px screen and no box can collapse to a sliver whatever the phone.
  pinBox: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 44,
    minWidth: 36,
    maxWidth: 52,
    height: 60,
    borderRadius: radii.md,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pinBoxFilled: { borderColor: colors.charcoal },
  pinBoxActive: { borderColor: colors.primary, borderWidth: 2, backgroundColor: colors.primarySoft },
  pinBoxInvalid: { borderColor: colors.danger, backgroundColor: colors.dangerSoft },
  pinDot: { width: 14, height: 14, borderRadius: 7, backgroundColor: colors.charcoal },
  // Right PIN or code: green box, green dot or digit.
  boxSuccess: { borderColor: colors.success, borderWidth: 2, backgroundColor: colors.successSoft },
  dotSuccess: { backgroundColor: colors.success },
  codeDigit: { fontFamily: fonts.display, fontSize: typeScale.title, color: colors.text },
  digitSuccess: { color: colors.success },
  pinInput: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    opacity: 0,
    color: 'transparent',
  },
  notice: { borderRadius: radii.md, padding: spacing.md, gap: spacing.sm },
  noticeRow: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' },
  noticeText: { flex: 1, fontSize: typeScale.body, lineHeight: 21, fontWeight: '600' },
  hint: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  hintText: { flexShrink: 1, fontSize: typeScale.label, color: colors.textMuted, lineHeight: 18 },
  // Left-aligned like the heading and PIN boxes above it.
  divider: { alignItems: 'flex-start', marginTop: spacing.lg },
  dividerText: {
    fontSize: typeScale.caption,
    fontWeight: '700',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: colors.textMuted,
  },
  option: {
    minHeight: touch.minHeight + spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  optionPressed: { backgroundColor: colors.surfaceAlt },
  optionIcon: {
    width: 40,
    height: 40,
    borderRadius: radii.md,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionText: { flex: 1, gap: 2 },
  optionTitle: { fontSize: typeScale.body, fontWeight: '700', color: colors.text },
  optionCaption: { fontSize: typeScale.label, color: colors.textMuted, lineHeight: 18 },
  avatar: { backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: colors.primaryText, fontWeight: '800' },
}));

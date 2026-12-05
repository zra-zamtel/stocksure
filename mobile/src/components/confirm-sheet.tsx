// A yes-or-no question in the app's own look, for the few actions that ask
// first. It rises from the bottom with two full-width buttons, in place of the
// plain system pop-up. With `result` set it is instead the answer to something
// the owner just did (sent to ZRA, paid ZRA): a large status mark, the figure,
// and a short receipt of facts.
import * as Haptics from 'expo-haptics';
import type { AndroidSymbol } from 'expo-symbols';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { BottomSheet } from '@/components/big-ui';
import { Button, Card, Icon, Row } from '@/components/ui';
import { useI18n } from '@/i18n';
import { colors, fonts, iconSize, radii, spacing, themed, touch, typeScale } from '@/theme/tokens';

export interface Confirm {
  title: string;
  message: string;
  /** The money at stake, shown large. */
  amount?: string;
  /** Which thing this is about, such as the sale's network and time. */
  detail?: string;
  icon: AndroidSymbol;
  /** 'danger' for what cannot be taken back; 'success' for a result to acknowledge. */
  tone: 'danger' | 'warning' | 'success';
  confirmLabel: string;
  /** Leave out for a result with one button. */
  keepLabel?: string;
  onConfirm: () => void;
  /** The answer to something just done: centred status mark, haptic, receipt facts. */
  result?: boolean;
  /** Result only: short label and value pairs, such as the ZRA receipt number. */
  facts?: { label: string; value: string }[];
}

const toneColor = (tone: Confirm['tone']) =>
  tone === 'danger' ? colors.danger : tone === 'success' ? colors.success : colors.warning;

export function ConfirmSheet({ request, onClose }: { request: Confirm | null; onClose: () => void }) {
  const { t } = useI18n();
  // The sheet slides away after `request` goes null; keep the last one so it
  // does not empty on the way down.
  const [shown, setShown] = useState<Confirm | null>(request);
  if (request && request !== shown) setShown(request);
  const view = request ?? shown;
  // Run once the sheet has left, so whatever opens next does not overlap it.
  const confirmed = useRef<(() => void) | null>(null);
  const danger = view?.tone === 'danger';
  const success = view?.tone === 'success';

  // A result is felt as well as seen: the phone buzzes once, in the result's kind.
  useEffect(() => {
    if (!request?.result) return;
    const kind =
      request.tone === 'success'
        ? Haptics.NotificationFeedbackType.Success
        : request.tone === 'danger'
          ? Haptics.NotificationFeedbackType.Error
          : Haptics.NotificationFeedbackType.Warning;
    // Haptics are a nicety.
    Haptics.notificationAsync(kind).catch(() => undefined);
  }, [request]);

  const confirmButton = view ? (
    <Button
      label={view.confirmLabel}
      variant={danger ? 'danger' : 'primary'}
      onPress={() => {
        confirmed.current = view.onConfirm;
        onClose();
      }}
    />
  ) : null;
  const keepButton = view?.keepLabel ? <Button label={view.keepLabel} variant="secondary" onPress={onClose} /> : null;

  return (
    <BottomSheet
      visible={request !== null}
      onClose={onClose}
      onClosed={() => {
        const run = confirmed.current;
        confirmed.current = null;
        run?.();
      }}
      title={view?.title ?? ''}
      closeLabel={t('common.close')}
    >
      {view?.result ? (
        <View style={styles.body}>
          {/* Keyed by the request, so each new result plays its entrance once. */}
          <ResultHero key={`${view.title}|${view.message}|${view.amount ?? ''}`} view={view} />
          {view.facts?.length ? (
            <Card>
              {view.facts.map((fact) => (
                <Row key={fact.label} label={fact.label} value={fact.value} />
              ))}
            </Card>
          ) : null}
          {confirmButton}
          {keepButton}
        </View>
      ) : view ? (
        <View style={styles.body}>
          <View style={styles.head}>
            <View style={[styles.icon, danger ? styles.iconDanger : success ? styles.iconSuccess : styles.iconWarning]}>
              <Icon
                name={view.icon}
                size={iconSize.xl}
                color={danger ? colors.danger : success ? colors.success : colors.warning}
              />
            </View>
            <View style={styles.figures}>
              {view.amount ? <Text style={styles.amount}>{view.amount}</Text> : null}
              {view.detail ? <Text style={styles.detail}>{view.detail}</Text> : null}
              {view.amount || view.detail ? null : <Text style={styles.message}>{view.message}</Text>}
            </View>
          </View>
          {view.amount || view.detail ? <Text style={styles.message}>{view.message}</Text> : null}
          {confirmButton}
          {keepButton}
        </View>
      ) : null}
    </BottomSheet>
  );
}

const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);

/**
 * The status mark, figure and message of a result. The mark arrives just
 * after the sheet settles: from 0.9 with a small spring, never from nothing.
 * With reduced motion it only fades in.
 */
function ResultHero({ view }: { view: Confirm }) {
  const reduceMotion = useReducedMotion();
  const appear = useSharedValue(0);
  const scale = useSharedValue(reduceMotion ? 1 : 0.9);

  useEffect(() => {
    appear.value = withDelay(120, withTiming(1, { duration: 220, easing: EASE_OUT }));
    if (!reduceMotion) scale.value = withDelay(120, withSpring(1, { duration: 450, dampingRatio: 0.55 }));
  }, [appear, reduceMotion, scale]);

  const mark = useAnimatedStyle(() => ({ opacity: appear.value, transform: [{ scale: scale.value }] }));
  const color = toneColor(view.tone);
  const soft =
    view.tone === 'danger' ? styles.iconDanger : view.tone === 'success' ? styles.iconSuccess : styles.iconWarning;

  return (
    <View style={styles.hero} accessibilityLiveRegion="polite">
      <Animated.View style={[styles.halo, soft, mark]}>
        <View style={[styles.mark, { backgroundColor: color }]}>
          <Icon name={view.icon} size={iconSize.xl} color={colors.surface} />
        </View>
      </Animated.View>
      {view.amount ? <Text style={styles.heroFigure}>{view.amount}</Text> : null}
      <Text style={styles.heroMessage}>{view.message}</Text>
    </View>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    body: { gap: spacing.md },
    head: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
    icon: { width: touch.big, height: touch.big, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center' },
    iconDanger: { backgroundColor: colors.dangerSoft },
    iconWarning: { backgroundColor: colors.warningSoft },
    iconSuccess: { backgroundColor: colors.successSoft },
    figures: { flex: 1, gap: spacing.xxs },
    amount: { fontFamily: fonts.display, fontSize: typeScale.display, color: colors.text, fontVariant: ['tabular-nums'] },
    detail: { fontSize: typeScale.body, color: colors.textMuted },
    message: { fontSize: typeScale.body, color: colors.text },
    hero: { alignItems: 'center', gap: spacing.sm, paddingTop: spacing.xs },
    halo: { width: 96, height: 96, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center' },
    mark: { width: 64, height: 64, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center' },
    heroFigure: {
      fontFamily: fonts.display,
      fontSize: typeScale.display,
      color: colors.text,
      fontVariant: ['tabular-nums'],
      textAlign: 'center',
    },
    heroMessage: { fontSize: typeScale.body, color: colors.textMuted, textAlign: 'center' },
  })
);

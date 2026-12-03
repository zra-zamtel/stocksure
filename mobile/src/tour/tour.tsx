import { usePathname } from 'expo-router';
import * as Haptics from 'expo-haptics';
import Storage from 'expo-sqlite/kv-store';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AccessibilityInfo, Dimensions, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, TextLink } from '@/components/ui';
import { useI18n } from '@/i18n';
import { colors, elevation, radii, spacing, themed, typeScale } from '@/theme/tokens';
import { TourRegistryContext, type Rect, type TargetId, type TourRegistry } from './registry';
import { TOUR_FLAG, onRoute, type TourStep } from './steps';

export { TourTarget, useTourTarget } from './registry';

type TourApi = { restart: () => void };
const TourContext = createContext<TourApi | null>(null);
export const useTour = () => useContext(TourContext);

const SPRING = { damping: 20, stiffness: 180 };
const RING_PAD = spacing.xs;
const GAP = spacing.md;
// Same height the tabs layout gives the bar: 64 plus the bottom inset (at least 0) plus 10.
const TAB_BAR_BASE = 74;
const MEASURE_TRIES = 6;

function flagSet() {
  try {
    return Storage.getItemSync(TOUR_FLAG) === '1';
  } catch {
    return false;
  }
}

function haptic(kind: 'select' | 'success') {
  if (Platform.OS === 'web') return;
  try {
    const run = kind === 'select' ? Haptics.selectionAsync() : Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    void run.catch(() => undefined);
  } catch {
    // Haptics are a nicety.
  }
}

/**
 * First-run spotlight tour. Mount it around the tabs so the overlay draws above
 * the tab bar; pushed screens (the sale screen) cover it on their own.
 */
export function TourProvider({ steps, children }: { steps: TourStep[]; children: ReactNode }) {
  const { t } = useI18n();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const reduce = useReducedMotion();

  const [index, setIndex] = useState<number | null>(null);
  const [phase, setPhase] = useState<'spot' | 'explain'>('spot');
  const [paused, setPaused] = useState(false);
  const [rect, setRect] = useState<Rect | null>(null);
  const [cardHeight, setCardHeight] = useState(96);

  const step = index === null ? null : (steps[index] ?? null);
  const visible = step !== null && !paused && (phase === 'explain' || rect !== null);

  // Targets register a measure function; several can share an id (one floating
  // button per tab screen), so keep a list and use the one that is on screen.
  const targets = useRef(new Map<TargetId, Set<() => Promise<Rect | null>>>());
  const stepRef = useRef(step);
  useEffect(() => {
    stepRef.current = step;
  }, [step]);

  const measure = useCallback(async (id: TargetId) => {
    const { width, height } = Dimensions.get('window');
    const list = [...(targets.current.get(id) ?? [])].reverse();
    for (const fn of list) {
      const r = await fn();
      if (r && r.x + r.width > 0 && r.x < width && r.y + r.height > 0 && r.y < height) return r;
    }
    return null;
  }, []);

  const registry = useMemo<TourRegistry>(
    () => ({
      register: (id, fn) => {
        const set = targets.current.get(id) ?? new Set();
        set.add(fn);
        targets.current.set(id, set);
        return () => {
          set.delete(fn);
        };
      },
      layoutChanged: (id) => {
        const current = stepRef.current;
        if (current?.id !== id) return;
        void measure(id).then((r) => {
          if (r && stepRef.current?.id === id) setRect(r);
        });
      },
    }),
    [measure],
  );

  const finish = useCallback(() => {
    try {
      Storage.setItemSync(TOUR_FLAG, '1');
    } catch {
      // Worst case the tour shows once more.
    }
    setIndex(null);
    setPaused(false);
    setRect(null);
  }, []);

  const advance = useCallback(() => {
    setPhase('spot');
    setRect(null);
    if (index === null || index + 1 >= steps.length) finish();
    else setIndex(index + 1);
  }, [finish, index, steps.length]);

  // Start once Home is showing, a little after it settles.
  useEffect(() => {
    if (index !== null || pathname !== '/' || steps.length === 0 || flagSet()) return undefined;
    const timer = setTimeout(() => {
      if (!flagSet()) {
        setPhase('spot');
        setRect(null);
        setIndex(0);
      }
    }, 600);
    return () => clearTimeout(timer);
  }, [index, pathname, steps.length]);

  // Follow the user's own taps by watching where they end up. Adjusting state
  // while rendering (rather than in an effect) avoids a flash of the old step.
  const [seenPath, setSeenPath] = useState(pathname);
  if (seenPath !== pathname) {
    setSeenPath(pathname);
    if (step?.id === 'sell') {
      if (onRoute(pathname, '/sale')) setPaused(true);
      else if (paused) {
        setPaused(false);
        advance();
      }
    } else if (step?.kind === 'tap' && phase === 'spot' && step.route === pathname) {
      setPhase('explain');
    } else if (step?.kind === 'done' && step.route && onRoute(pathname, step.route)) {
      finish();
    }
  }

  // The user's own tap landed: a small success buzz.
  useEffect(() => {
    if (paused || phase === 'explain') haptic('success');
  }, [paused, phase]);

  // Find the target for the current step; skip the step if it never shows up.
  useEffect(() => {
    if (!step || paused || phase !== 'spot') return undefined;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    let tries = 0;
    const attempt = async () => {
      const r = await measure(step.id);
      if (cancelled) return;
      if (r) setRect(r);
      else if (++tries >= MEASURE_TRIES) advance();
      else timer = setTimeout(attempt, 150);
    };
    // Give a tab change a moment to finish sliding in.
    timer = setTimeout(attempt, index === 0 ? 0 : 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // advance changes with index, which is already a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step?.id, paused, phase, index]);

  // Geometry.
  const win = Dimensions.get('window');
  const hole = rect
    ? { x: rect.x - RING_PAD, y: rect.y - RING_PAD, w: rect.width + RING_PAD * 2, h: rect.height + RING_PAD * 2 }
    : null;
  const bottomLimit = win.height - Math.max(insets.bottom, 0) - spacing.sm;
  let cardTop = insets.top + spacing.md;
  if (phase === 'explain') {
    cardTop = win.height - (TAB_BAR_BASE + Math.max(insets.bottom, 0)) - spacing.md - cardHeight;
  } else if (hole) {
    const below = hole.y + hole.h + GAP;
    cardTop = below + cardHeight <= bottomLimit ? below : Math.max(insets.top + spacing.sm, hole.y - GAP - cardHeight);
  }

  const hx = useSharedValue(0);
  const hy = useSharedValue(0);
  const hw = useSharedValue(0);
  const hh = useSharedValue(0);
  const cardY = useSharedValue(0);
  const opacity = useSharedValue(1);
  const pulse = useSharedValue(1);
  const placed = useRef(false);

  const holeKey = hole ? `${hole.x},${hole.y},${hole.w},${hole.h}` : '';
  useEffect(() => {
    if (!visible) {
      placed.current = false;
      return;
    }
    const jump = reduce || !placed.current;
    if (hole) {
      const to = (v: number) => (jump ? v : withSpring(v, SPRING));
      hx.value = to(hole.x);
      hy.value = to(hole.y);
      hw.value = to(hole.w);
      hh.value = to(hole.h);
    }
    cardY.value = jump ? cardTop : withSpring(cardTop, SPRING);
    placed.current = true;
    // hole is derived from holeKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, holeKey, cardTop, reduce]);

  // Reduced motion cross-fades instead of moving.
  useEffect(() => {
    if (!reduce) {
      opacity.value = 1;
      return;
    }
    opacity.value = 0;
    if (visible) opacity.value = withTiming(1, { duration: 150 });
  }, [reduce, visible, index, phase, opacity]);

  const pulsing = visible && phase === 'spot' && step?.kind === 'tap' && !reduce;
  useEffect(() => {
    if (!pulsing) {
      cancelAnimation(pulse);
      pulse.value = 1;
      return;
    }
    pulse.value = withRepeat(withSequence(withTiming(1.04, { duration: 700 }), withTiming(1, { duration: 700 })), -1);
    return () => cancelAnimation(pulse);
  }, [pulse, pulsing]);

  const caption = step ? t(phase === 'explain' && step.explainKey ? step.explainKey : step.captionKey) : '';
  useEffect(() => {
    if (!visible || !caption) return;
    haptic('select');
    if (Platform.OS !== 'web') AccessibilityInfo.announceForAccessibility(caption);
  }, [visible, caption]);

  const dimTop = useAnimatedStyle(() => ({ top: 0, left: 0, right: 0, height: hy.value }));
  const dimBottom = useAnimatedStyle(() => ({ top: hy.value + hh.value, left: 0, right: 0, bottom: 0 }));
  const dimLeft = useAnimatedStyle(() => ({ top: hy.value, left: 0, width: hx.value, height: hh.value }));
  const dimRight = useAnimatedStyle(() => ({ top: hy.value, left: hx.value + hw.value, right: 0, height: hh.value }));
  const holeBox = useAnimatedStyle(() => ({ top: hy.value, left: hx.value, width: hw.value, height: hh.value }));
  const ring = useAnimatedStyle(() => ({ transform: [{ scale: pulse.value }] }));
  const card = useAnimatedStyle(() => ({ top: cardY.value }));
  const overlay = useAnimatedStyle(() => ({ opacity: opacity.value }));

  const restart = useCallback(() => {
    try {
      Storage.removeItemSync(TOUR_FLAG);
    } catch {
      // Nothing stored, nothing to clear.
    }
  }, []);
  const api = useMemo(() => ({ restart }), [restart]);

  const isLast = index !== null && index === steps.length - 1;
  const showNext = step && (phase === 'explain' || step.kind === 'next' || step.kind === 'done');
  const blockHole = step?.kind === 'next' && phase === 'spot';

  return (
    <TourContext.Provider value={api}>
      <TourRegistryContext.Provider value={registry}>
        {children}
        {visible && step ? (
          <Animated.View style={[styles.root, overlay]} pointerEvents="box-none">
            {phase === 'spot' ? (
              <>
                {[dimTop, dimBottom, dimLeft, dimRight].map((style, i) => (
                  <Animated.View
                    key={i}
                    style={[styles.dim, style]}
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants"
                  >
                    <Pressable style={StyleSheet.absoluteFill} accessible={false} />
                  </Animated.View>
                ))}
                {blockHole ? (
                  <Animated.View style={[styles.holeBlock, holeBox]}>
                    <Pressable style={StyleSheet.absoluteFill} accessible={false} />
                  </Animated.View>
                ) : null}
                <Animated.View pointerEvents="none" style={[styles.ringBox, holeBox]}>
                  <Animated.View style={[styles.ring, ring]} />
                </Animated.View>
              </>
            ) : null}
            <Animated.View
              style={[styles.card, card]}
              onLayout={(e) => setCardHeight(e.nativeEvent.layout.height)}
              accessibilityViewIsModal={false}
            >
              <Text style={styles.caption} accessibilityLiveRegion="polite">
                {caption}
              </Text>
              <View style={styles.actions}>
                <TextLink label={t('tour.skip')} onPress={finish} />
                {showNext ? (
                  <View style={styles.primary}>
                    <Button
                      label={t(isLast || step.kind === 'done' ? 'tour.done' : 'tour.next')}
                      onPress={() => (isLast || step.kind === 'done' ? finish() : advance())}
                    />
                  </View>
                ) : null}
              </View>
            </Animated.View>
          </Animated.View>
        ) : null}
      </TourRegistryContext.Provider>
    </TourContext.Provider>
  );
}

const styles = themed(() => StyleSheet.create({
  root: { ...StyleSheet.absoluteFill, zIndex: 1000, elevation: 1000 },
  dim: { position: 'absolute', backgroundColor: colors.scrim },
  holeBlock: { position: 'absolute' },
  ringBox: { position: 'absolute' },
  ring: {
    ...StyleSheet.absoluteFill,
    borderWidth: 2,
    borderColor: colors.primary,
    borderRadius: radii.md,
  },
  card: {
    position: 'absolute',
    left: spacing.lg,
    right: spacing.lg,
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    padding: spacing.lg,
    gap: spacing.md,
    ...elevation.raised,
  },
  caption: { fontSize: typeScale.body, color: colors.text },
  actions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  primary: { flexShrink: 1, minWidth: 120 },
}));

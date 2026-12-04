import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useShopUnsaved } from '@/components/save-shop-card';
import { Button, Icon, TextLink } from '@/components/ui';
import { useI18n } from '@/i18n';
import { formatKwacha } from '@/lib/format';
import { colors, fonts, iconSize, radii, spacing, themed, touch, typeScale } from '@/theme/tokens';

const DISC = touch.big * 2 + spacing.sm;

/**
 * After the shop's very first sale: a big green check, "Your shop is open",
 * and straight away the ask to save the shop online, so a forgotten PIN can
 * always be reset. Saving is the main button; "Later" goes to Home.
 */
export default function FirstSaleScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReducedMotion();
  const unsaved = useShopUnsaved();
  const { total } = useLocalSearchParams<{ total?: string }>();
  const amount = formatKwacha(Number(total) || 0);

  const scale = useSharedValue(reduceMotion ? 1 : 0.9);
  const opacity = useSharedValue(0);
  useEffect(() => {
    opacity.value = withTiming(1, { duration: 250 });
    if (!reduceMotion) scale.value = withSpring(1, { duration: 400, dampingRatio: 0.8 });
  }, [reduceMotion, opacity, scale]);
  const discStyle = useAnimatedStyle(() => ({ opacity: opacity.value, transform: [{ scale: scale.value }] }));

  const home = () => router.replace('/');

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={[
        styles.root,
        { paddingTop: insets.top + spacing.lg, paddingBottom: insets.bottom + spacing.lg },
      ]}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.center}>
        <Animated.View
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          style={[styles.disc, discStyle]}
        >
          <Icon name="check" size={iconSize.xl * 2} color={colors.onInverse} />
        </Animated.View>
        <View accessible accessibilityLiveRegion="polite" style={styles.summary}>
          <Text style={styles.title} accessibilityRole="header">
            {t('firstSale.title')}
          </Text>
          <Text style={styles.amount}>{t('firstSale.amount', { amount })}</Text>
        </View>
        {unsaved ? <Text style={styles.ask}>{t('firstSale.saveAsk')}</Text> : null}
      </View>

      <View style={styles.actions}>
        {unsaved ? (
          <>
            <Button label={t('saveShop.action')} icon="cloud_upload" onPress={() => router.replace('/save-shop')} />
            <View style={styles.link}>
              <TextLink label={t('saveShop.later')} onPress={home} />
            </View>
          </>
        ) : (
          <Button label={t('sale.done.finish')} icon="home" onPress={home} />
        )}
      </View>
    </ScrollView>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    scroll: { flex: 1, backgroundColor: colors.bg },
    root: { flexGrow: 1, backgroundColor: colors.bg, paddingHorizontal: spacing.lg, gap: spacing.lg },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.xl },
    disc: {
      width: DISC,
      height: DISC,
      borderRadius: radii.pill,
      backgroundColor: colors.success,
      alignItems: 'center',
      justifyContent: 'center',
    },
    summary: { alignSelf: 'stretch', alignItems: 'center', gap: spacing.sm },
    title: { fontFamily: fonts.display, fontSize: typeScale.title, color: colors.text, textAlign: 'center' },
    amount: { fontSize: typeScale.body, color: colors.textMuted, textAlign: 'center' },
    ask: { fontSize: typeScale.body, color: colors.text, textAlign: 'center', fontWeight: '600', lineHeight: 22 },
    actions: { gap: spacing.md },
    link: { alignItems: 'center' },
  })
);

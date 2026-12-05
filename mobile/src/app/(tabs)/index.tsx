import { useRouter } from 'expo-router';
import type { AndroidSymbol } from 'expo-symbols';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Defs, LinearGradient, Polygon, Rect, Stop } from 'react-native-svg';
import { FillSvg } from '@/components/fill-svg';
import { useAuth } from '@/auth/session';
import { displayName } from '@/components/auth';
import { BackupStatusButton } from '@/components/backup-status';
import type { Highlight } from '@/components/highlights';
import { PressScale, ProductTile } from '@/components/big-ui';
import { NotificationPrompt } from '@/components/notification-prompt';
import { ProfileMenu } from '@/components/profile-menu';
import { RestockSheet } from '@/components/stock/restock-sheet';
import { SaveShopCard, useSaveShopCard } from '@/components/save-shop-card';
import { PromoCarousel } from '@/components/promo-carousel';
import { SkyBanner } from '@/components/sky-banner';
import { Button, Icon, IconBadge, Pill, Screen, SectionTitle, Skeleton } from '@/components/ui';
import { profileForShop, todayLocal } from '@/core';
import {
  useDayTotals,
  useExpiring,
  useHomePulse,
  useLowStock,
  useOpenItemCount,
  usePendingExpenses,
  useProducts,
  useShop,
} from '@/db/hooks';
import type { ProductWithStock } from '@/db/repos';
import { useI18n } from '@/i18n';
import { TourTarget } from '@/tour/registry';
import { takeOpenSellOnce } from '@/lib/first-sale';
import { formatDay, formatKwacha } from '@/lib/format';
import { changeFromYesterday, SKY, skyStage } from '@/lib/sky';
import { usePhoneHour } from '@/lib/use-phone-hour';
import { colors, elevation, fonts, iconSize, radii, spacing, themed, touch, typeScale } from '@/theme/tokens';

// Today's card is always blue, in light and dark, so its text colours are fixed.
const todayInk = {
  base: '#17479F', // behind the gradient, for the first frame
  onSky: '#FFFFFF',
  onSkyMuted: '#CFE0FF',
  upOnSky: '#7BE3B0',
  edgeOnSky: 'rgba(255, 255, 255, 0.18)',
  chipOnSky: 'rgba(255, 255, 255, 0.16)',
} as const;

type Tile = { key: string; icon: AndroidSymbol; label: string; onPress: () => void };

/**
 * Home answers one question: how is today going? The money sits on a sky that
 * follows the time of day, with how it compares with yesterday; right under it
 * one slim strip of shortcuts for what is not already in the bar (Sell, Stock,
 * Money and Tax are), always in the same place; then the shop's highlights,
 * most urgent first, one card at a time. Backup and connect notices live
 * behind the cloud in the header.
 */
export default function HomeScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const { user, can } = useAuth();
  const { data: totals, initialLoading: totalsLoading } = useDayTotals();
  const { data: alerts, initialLoading: alertsLoading, reload: reloadAlerts } = useLowStock();
  const { data: products, initialLoading: productsLoading, reload: reloadProducts } = useProducts();
  // Restock happens right here in a sheet; nothing is saved until its Add button.
  const [restocking, setRestocking] = useState<{ product: ProductWithStock; variantId: string } | null>(null);
  const { data: shopRecord } = useShop();
  const { data: expiring } = useExpiring();
  const profile = profileForShop(shopRecord);
  const today = todayLocal();
  const seesProfit = can('money.insights');
  const reviews = can('expense.approve');
  const { data: claims } = usePendingExpenses(reviews ? user : null);
  const claimCount = claims?.length ?? 0;
  const { data: openCount } = useOpenItemCount(can('reconcile.resolve'));
  const managesProducts = can('products.manage');
  const saveCard = useSaveShopCard();
  const { data: pulse } = useHomePulse();
  // Items sold with no cost price would count their whole price as profit.
  const profitKnown = totals.unknownCostLines === 0;

  // Right after setup, go straight to the first sale.
  useEffect(() => {
    if (takeOpenSellOnce()) router.push('/sale/new');
  }, [router]);

  // The phone's own clock picks the sky and the greeting, and turns them as the day goes.
  const hour = usePhoneHour();
  const stage = skyStage(hour);
  const trend = changeFromYesterday(totals.salesTotal, pulse.yesterdayTotal);
  const greeting = t(
    hour < 12 ? 'home.greeting.morning' : hour < 17 ? 'home.greeting.afternoon' : 'home.greeting.evening',
  );
  const firstName = user ? displayName(user.name).split(' ')[0] : '';

  const tiles: Tile[] = [
    ...(can('expense.record')
      ? [{ key: 'spent', icon: 'wallet' as AndroidSymbol, label: t('home.tiles.spent'), onPress: () => router.push('/expense/new') }]
      : []),
    ...(managesProducts && products.length > 0
      ? [{ key: 'add', icon: 'add_box' as AndroidSymbol, label: t('home.tiles.add'), onPress: () => router.push('/product/new') }]
      : []),
    { key: 'sales', icon: 'receipt_long', label: t('home.tiles.sales'), onPress: () => router.push('/sales') },
    // Owner only. Behind the initials alone, nobody knew it was there.
    ...(seesProfit
      ? [{ key: 'insights', icon: 'bar_chart' as AndroidSymbol, label: t('home.insights.title'), onPress: () => router.push('/insights') }]
      : []),
  ];

  // What is waiting for the owner, one line each.
  const waitingLines = [
    openCount > 0 ? t(openCount === 1 ? 'home.open.one' : 'home.open.many', { count: openCount }) : null,
    claimCount > 0
      ? t(claimCount === 1 ? 'expense.review.countOne' : 'expense.review.countMany', { count: claimCount })
      : null,
  ].filter((line): line is string => line !== null);

  // The one thing to act on now: something expired or expiring beats running low.
  const urgentExpiry = profile.modules.includes('expiry') ? expiring[0] : undefined;
  const urgentStock = alerts[0];
  const productById = new Map(products.map((product) => [product.id, product]));

  const goStock = (filter: StockFilter) => router.push({ pathname: '/(tabs)/products', params: { filter } });
  const photoOf = (productId: string, label: string, size = 88) => {
    const product = productById.get(productId);
    return (
      <ProductTile id={productId} name={label} category={product?.category} photoUri={product?.photoUri} size={size} />
    );
  };
  // Running low or expiring, most urgent first, at most four cards.
  const watch: { key: string; productId: string; label: string; status: string; tone: 'danger' | 'warning'; cta: string; onPress: () => void }[] = [
    ...(profile.modules.includes('expiry') ? expiring.slice(0, 2) : []).map((item) => {
      const expired = item.expiryDate < today;
      return {
        key: `exp-${item.productId}-${item.expiryDate}`,
        productId: item.productId,
        label: item.label,
        status: expired ? t('products.expired') : t('home.alert.expires', { date: formatDay(item.expiryDate) }),
        tone: expired ? ('danger' as const) : ('warning' as const),
        cta: managesProducts ? t('home.alert.seeProduct') : t('home.alert.seeStock'),
        onPress: () => (managesProducts ? router.push(`/product/${item.productId}`) : goStock('expiring')),
      };
    }),
    ...alerts.map((item) => {
      const out = item.quantity <= 0;
      return {
        key: `low-${item.variantId}`,
        productId: item.productId,
        label: item.label,
        status: out ? t('home.alerts.out') : t('home.alerts.left', { count: item.quantity }),
        tone: 'danger' as const,
        cta: managesProducts ? t('home.alert.restock') : t('home.alert.seeStock'),
        onPress: () => {
          const product = productById.get(item.productId);
          if (managesProducts && product) setRestocking({ product, variantId: item.variantId });
          else goStock(out ? 'out' : 'low');
        },
      };
    }),
  ].slice(0, 4);
  // Rotating cards: what is selling, whether the money matches, what is running low.
  const slides: Highlight[] = [];
  if (pulse.hot) {
    const hot = pulse.hot;
    slides.push({
      key: 'hot',
      kicker: t('home.hl.hot'),
      icon: 'local_fire_department',
      title: hot.name,
      sub: t('home.hl.hotSub', { count: hot.units }),
      cta: t('home.alert.seeStock'),
      tone: 'blue',
      art: <ProductTile id={hot.productId} name={hot.name} category={hot.category} photoUri={hot.photoUri} size={88} />,
      onPress: () => router.push('/(tabs)/products'),
    });
  }
  slides.push(
    waitingLines.length > 0
      ? {
          key: 'money',
          kicker: t('home.hl.money'),
          icon: openCount > 0 ? 'help' : 'pending_actions',
          title: waitingLines.join(' · '),
          sub: openCount > 0 ? t('home.hl.moneySub') : undefined,
          cta: t('home.hl.check'),
          tone: 'amber',
          // With only staff claims waiting, go straight to them.
          onPress: () => router.push(openCount > 0 ? '/reconcile' : '/expense/review'),
        }
      : {
          key: 'money',
          kicker: t('home.hl.money'),
          icon: 'check_circle',
          title: t('money.phone.allMatched'),
          cta: t('home.hl.check'),
          tone: 'green',
          onPress: () => router.push('/reconcile'),
        },
  );
  if (watch.length > 0) {
    const first = watch[0];
    slides.push({
      key: 'stock',
      kicker: t('home.hl.stock'),
      icon: 'inventory_2',
      title: first.label,
      sub: first.status,
      cta: first.cta,
      tone: first.tone === 'danger' ? 'red' : 'amber',
      art: photoOf(first.productId, first.label, 88),
      onPress: first.onPress,
    });
  }

  return (
    <Screen>
      <SkyBanner
        stage={stage}
        greeting={greeting}
        name={firstName || t('app.name')}
        shop={shopRecord?.name ?? t('app.name')}
        dateLine={formatDay(today)}
        action={
          <View style={styles.headerActions}>
            <BackupStatusButton />
            <ProfileMenu />
          </View>
        }
      />

      <TourTarget id="home.today">
      <PressScale
        onPress={() => router.push('/sales')}
        accessibilityLabel={[
          `${t('home.today.salesToday')}: ${formatKwacha(totals.salesTotal)}`,
          trend !== null
            ? trend === 0
              ? t('home.vs.same')
              : t(trend > 0 ? 'home.vs.up' : 'home.vs.down', { pct: Math.abs(trend) })
            : null,
          t(totals.saleCount === 1 ? 'home.today.countOne' : 'home.today.countMany', { count: totals.saleCount }),
          seesProfit
            ? profitKnown
              ? `${t('home.today.profitShort')}: ${formatKwacha(totals.grossProfit)}`
              : t('home.today.profitUnknown')
            : null,
        ]
          .filter(Boolean)
          .join('. ')}
        accessibilityHint={t('home.today.seeSales')}
        style={styles.hero}
      >
        <TodayBackdrop />
        <View style={styles.heroTop}>
          <Icon name={SKY[stage].icon} size={iconSize.lg} color={todayInk.onSkyMuted} />
          <Text style={styles.heroLabel}>{t('home.today.title')}</Text>
          <Icon name="chevron_right" size={iconSize.lg} color={todayInk.onSkyMuted} />
        </View>
        {totalsLoading ? (
          <View style={styles.heroLoading} accessible accessibilityLabel={t('state.loading')}>
            <View style={styles.heroSkeleton} />
            <View style={[styles.heroSkeleton, styles.heroSkeletonSmall]} />
          </View>
        ) : (
          <>
            <Text style={styles.heroValue} numberOfLines={1} adjustsFontSizeToFit>
              {formatKwacha(totals.salesTotal)}
            </Text>
            {trend !== null ? (
              <View style={styles.trend}>
                <Icon
                  name={trend > 0 ? 'north_east' : trend < 0 ? 'south_east' : 'trending_flat'}
                  size={iconSize.sm}
                  color={trend > 0 ? todayInk.upOnSky : todayInk.onSky}
                />
                <Text style={[styles.trendText, trend > 0 && styles.trendUp]}>
                  {trend === 0
                    ? t('home.vs.same')
                    : t(trend > 0 ? 'home.vs.up' : 'home.vs.down', { pct: Math.abs(trend) })}
                </Text>
              </View>
            ) : null}
            {totals.saleCount === 0 && can('sales.record') ? (
              <View style={styles.heroStat}>
                <Icon name="south" size={iconSize.md} color={todayInk.onSky} />
                <Text style={styles.heroPrompt}>{t('home.today.firstSale')}</Text>
              </View>
            ) : null}
            <View style={styles.heroFoot}>
              <View style={styles.heroStat}>
                <Icon name="receipt_long" size={iconSize.md} color={todayInk.onSkyMuted} />
                <Text style={styles.heroMeta}>
                  {t(totals.saleCount === 1 ? 'home.today.countOne' : 'home.today.countMany', {
                    count: totals.saleCount,
                  })}
                </Text>
              </View>
              {seesProfit && !profitKnown ? (
                <Text style={styles.heroMeta}>{t('home.today.profitUnknown')}</Text>
              ) : seesProfit ? (
                <View style={styles.heroStat}>
                  <Icon
                    name="trending_up"
                    size={iconSize.md}
                    color={totals.grossProfit > 0 ? todayInk.upOnSky : todayInk.onSkyMuted}
                  />
                  <Text style={[styles.heroProfit, totals.grossProfit <= 0 && styles.heroProfitNone]}>
                    {formatKwacha(totals.grossProfit)}
                  </Text>
                </View>
              ) : null}
            </View>
          </>
        )}
      </PressScale>
      </TourTarget>

      {/* Shortcuts, one slim row right under the money, so they are always in the same place. */}
      <View style={styles.strip}>
        {tiles.map((tile) => (
          <PressScale key={tile.key} onPress={tile.onPress} accessibilityLabel={tile.label} style={styles.stripItem}>
            <View style={styles.stripCircle}>
              <Icon name={tile.icon} size={iconSize.lg} color={colors.primaryInk} />
            </View>
            <Text style={styles.stripLabel} numberOfLines={2} adjustsFontSizeToFit>
              {tile.label}
            </Text>
          </PressScale>
        ))}
      </View>

      <NotificationPrompt />

      {/* Setup comes first; once the shop has stock: its highlights, then what is running low. */}
      {saveCard.visible ? (
        <SaveShopCard onHide={saveCard.hide} />
      ) : alertsLoading || productsLoading ? (
        <Skeleton height={touch.big * 2.4} radius={radii.xl} />
      ) : products.length === 0 ? (
        <View style={styles.card}>
          <View style={styles.cardRow}>
            <IconBadge name="inventory_2" tone="primary" size={touch.big} />
            <Text style={styles.cardText}>{t('home.alert.noProducts')}</Text>
          </View>
          {managesProducts ? (
            <Button label={t('home.tiles.add')} icon="add" onPress={() => router.push('/product/new')} />
          ) : null}
        </View>
      ) : (
        <>
          <PromoCarousel slides={slides} />

          <SectionTitle>{t('home.alerts.title')}</SectionTitle>
          {watch.length === 0 ? (
            <View style={[styles.card, styles.cardRow]}>
              <IconBadge name="check_circle" tone="success" size={touch.big} />
              <Text style={[styles.cardText, styles.allGood]}>{t('home.alert.allGood')}</Text>
            </View>
          ) : (
            <View style={styles.watchGrid}>
              {watch.map((item) => (
                <PressScale
                  key={item.key}
                  onPress={item.onPress}
                  accessibilityLabel={`${item.label}. ${item.status}. ${item.cta}`}
                  style={styles.watchCard}
                >
                  {photoOf(item.productId, item.label, 64)}
                  <Text style={styles.watchName} numberOfLines={2}>
                    {item.label}
                  </Text>
                  <Pill label={item.status} tone={item.tone} />
                  <Text style={styles.watchCta} numberOfLines={1}>
                    {item.cta}
                  </Text>
                </PressScale>
              ))}
            </View>
          )}
        </>
      )}

      <RestockSheet
        product={restocking?.product ?? null}
        initialVariantId={restocking?.variantId}
        onClose={() => setRestocking(null)}
        onSaved={() => {
          // The sheet already told notifications; this only refreshes the cards.
          reloadAlerts();
          reloadProducts();
        }}
      />
    </Screen>
  );
}

type StockFilter = 'low' | 'out' | 'expiring';

/** Blue gradient with one lighter slanted shape, behind the Today card. */
function TodayBackdrop() {
  return (
    <FillSvg>
      <Defs>
        <LinearGradient id="todayBg" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor="#1F5FE0" />
          <Stop offset="1" stopColor="#0E2C5E" />
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width="100" height="100" fill="url(#todayBg)" />
      <Polygon points="58,0 100,0 100,100 38,100" fill="#FFFFFF" opacity={0.07} />
    </FillSvg>
  );
}

const styles = themed(() => StyleSheet.create({
  // Wide apart, so a thumb aiming at the cloud never opens the profile menu.
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.xl },
  hero: {
    backgroundColor: todayInk.base,
    borderRadius: radii.xl,
    padding: spacing.lg,
    gap: spacing.sm,
    // The edge keeps the card distinct from the page in dark mode; overflow
    // keeps the press ripple inside the rounded corners.
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: todayInk.edgeOnSky,
    overflow: 'hidden',
    ...elevation.raised,
  },
  heroTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  heroLabel: { flex: 1, fontFamily: fonts.display, fontSize: typeScale.heading, color: todayInk.onSkyMuted },
  heroValue: {
    fontFamily: fonts.display,
    fontSize: typeScale.money,
    lineHeight: typeScale.money + 8,
    letterSpacing: -1,
    color: todayInk.onSky,
    fontVariant: ['tabular-nums'],
  },
  trend: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xxs,
    borderRadius: radii.pill,
    backgroundColor: todayInk.chipOnSky,
  },
  trendText: { fontSize: typeScale.caption, fontWeight: '700', color: todayInk.onSky },
  trendUp: { color: todayInk.upOnSky },
  heroFoot: {
    marginTop: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.lg,
    backgroundColor: 'rgba(255, 255, 255, 0.12)', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  heroStat: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  heroMeta: { fontSize: typeScale.body, color: todayInk.onSkyMuted, fontWeight: '600' },
  heroProfit: {
    fontFamily: fonts.display,
    fontSize: typeScale.heading,
    color: todayInk.upOnSky,
    fontVariant: ['tabular-nums'],
  },
  heroProfitNone: { color: todayInk.onSkyMuted },
  heroLoading: { gap: spacing.sm, paddingVertical: spacing.xs },
  heroSkeleton: { width: '60%', height: typeScale.money, borderRadius: radii.sm, backgroundColor: todayInk.chipOnSky },
  heroSkeletonSmall: { width: '35%', height: typeScale.body },
  heroPrompt: { flex: 1, fontSize: typeScale.body, color: todayInk.onSky, fontWeight: '600' },
  strip: { flexDirection: 'row', gap: spacing.sm },
  // Round buttons with the name underneath, like the quick actions in a shop app.
  stripItem: { flex: 1, alignItems: 'center', gap: spacing.xs, minWidth: 0 },
  stripCircle: {
    width: touch.big,
    height: touch.big,
    borderRadius: touch.big / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    ...elevation.card,
  },
  stripLabel: { fontSize: typeScale.caption, fontWeight: '700', color: colors.text, textAlign: 'center' },
  allGood: { color: colors.success, fontWeight: '700' },
  watchGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  // Two to a row; minWidth keeps a card from squeezing on a narrow phone.
  watchCard: {
    flexBasis: '47%',
    flexGrow: 1,
    minWidth: 140,
    gap: spacing.xs,
    alignItems: 'flex-start',
    padding: spacing.md,
    borderRadius: radii.xl,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    overflow: 'hidden',
    ...elevation.card,
  },
  watchName: { fontSize: typeScale.body, fontWeight: '700', color: colors.text },
  watchCta: { fontSize: typeScale.label, fontWeight: '800', color: colors.primaryInk, marginTop: spacing.xxs },
  card: {
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radii.xl,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    ...elevation.card,
  },
  cardRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  cardText: { flex: 1, fontSize: typeScale.body, color: colors.text, fontWeight: '600' },
}));

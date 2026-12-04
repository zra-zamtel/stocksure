import { useRouter } from 'expo-router';
import type { AndroidSymbol } from 'expo-symbols';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, LinearGradient, Polygon, Rect, Stop } from 'react-native-svg';
import { useAuth } from '@/auth/session';
import { displayName } from '@/components/auth';
import { BackupStatusButton } from '@/components/backup-status';
import { PressScale, ProductTile } from '@/components/big-ui';
import { Highlights, type HighlightSlide } from '@/components/highlights';
import { NotificationPrompt } from '@/components/notification-prompt';
import { ProfileMenu } from '@/components/profile-menu';
import { RestockSheet } from '@/components/stock/restock-sheet';
import { SaveShopCard, useSaveShopCard } from '@/components/save-shop-card';
import { SkyBanner } from '@/components/sky-banner';
import { Button, Icon, IconBadge, Pill, Screen, Skeleton } from '@/components/ui';
import { profileForShop, todayLocal } from '@/core';
import {
  useDayTotals,
  useExpiring,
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
import { useNow } from '@/lib/use-now';
import { colors, elevation, fonts, iconSize, radii, spacing, themed, touch, typeScale } from '@/theme/tokens';

type Tile = { key: string; icon: AndroidSymbol; label: string; onPress: () => void };

/**
 * Home answers one question: how is today going? The money sits on the one
 * dark card; right under it one slim strip of shortcuts for what is not already
 * in the bar (Sell, Stock, Money and Tax are), always in the same place; then
 * the single most urgent thing to do, then what is waiting. Backup and connect
 * notices live behind the cloud in the header.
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
  // Items sold with no cost price would count their whole price as profit.
  const profitKnown = totals.unknownCostLines === 0;

  // Right after setup, go straight to the first sale.
  useEffect(() => {
    if (takeOpenSellOnce()) router.push('/sale/new');
  }, [router]);

  const now = useNow();
  const hour = now.getHours();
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

  // Rotating cards: where money, stock and tax stand right now.
  const slides: HighlightSlide[] = [
    {
      key: 'money',
      kicker: t('nav.money'),
      title: waitingLines[0] ?? t('money.phone.allMatched'),
      icon: 'payments',
      tone: waitingLines.length > 0 ? 'sun' : 'green',
      cta: t('nav.money'),
      onPress: () => router.push('/(tabs)/reconcile'),
    },
    {
      key: 'stock',
      kicker: t('home.alerts.title'),
      title: urgentExpiry
        ? urgentExpiry.label
        : urgentStock
          ? urgentStock.label
          : t('home.alert.allGood'),
      sub: urgentExpiry
        ? undefined
        : urgentStock
          ? urgentStock.quantity <= 0
            ? t('home.alerts.out')
            : t('home.alerts.left', { count: urgentStock.quantity })
          : undefined,
      icon: 'inventory_2',
      tone: urgentExpiry || urgentStock ? 'sun' : 'green',
      cta: t('nav.stock'),
      onPress: () => router.push('/(tabs)/products'),
    },
    ...(can('tax.view')
      ? [
          {
            key: 'tax',
            kicker: t('nav.tax'),
            title: t('nav.tax'),
            icon: 'account_balance' as AndroidSymbol,
            tone: 'blue' as const,
            cta: t('nav.tax'),
            onPress: () => router.push('/(tabs)/tax'),
          },
        ]
      : []),
  ];

  return (
    <Screen>
      <SkyBanner
        now={now}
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

      {/* Shortcuts, one slim row right under the money, so they are always in the same place. */}
      <View style={styles.strip}>
        {tiles.map((tile) => (
          <PressScale key={tile.key} onPress={tile.onPress} accessibilityLabel={tile.label} style={styles.stripItem}>
            <Icon name={tile.icon} size={iconSize.lg} color={colors.primaryInk} />
            <Text style={styles.stripLabel} numberOfLines={2} adjustsFontSizeToFit>
              {tile.label}
            </Text>
          </PressScale>
        ))}
      </View>

      <Highlights slides={slides} />

      <NotificationPrompt />

      {/* One thing to act on: saving the shop comes first while it is not saved. */}
      {saveCard.visible ? (
        <SaveShopCard onHide={saveCard.hide} />
      ) : alertsLoading || productsLoading ? (
        <Skeleton height={touch.big * 2} radius={radii.xl} />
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
      ) : urgentExpiry ? (
        <View style={styles.card}>
          <View style={styles.cardRow}>
            <ProductTile
              id={urgentExpiry.productId}
              name={urgentExpiry.label}
              category={productById.get(urgentExpiry.productId)?.category}
              photoUri={productById.get(urgentExpiry.productId)?.photoUri}
            />
            <View style={styles.cardBody}>
              <Text style={styles.cardTitle} numberOfLines={2}>
                {urgentExpiry.label}
              </Text>
              {urgentExpiry.expiryDate < today ? (
                <StatusLine icon="event_busy" tone="danger" label={t('products.expired')} />
              ) : (
                <StatusLine icon="event" tone="warning" label={t('home.alert.expires', { date: formatDay(urgentExpiry.expiryDate) })} />
              )}
            </View>
          </View>
          {managesProducts ? (
            <Button
              label={t('home.alert.seeProduct')}
              icon={urgentExpiry.expiryDate < today ? 'event_busy' : 'event'}
              variant="secondary"
              onPress={() => router.push(`/product/${urgentExpiry.productId}`)}
            />
          ) : (
            <SeeStockButton filter="expiring" />
          )}
          {expiring.length > 1 ? <MoreLink count={expiring.length - 1} filter="expiring" /> : null}
        </View>
      ) : urgentStock ? (
        <View style={styles.card}>
          <View style={styles.cardRow}>
            <ProductTile
              id={urgentStock.productId}
              name={urgentStock.label}
              category={productById.get(urgentStock.productId)?.category}
              photoUri={productById.get(urgentStock.productId)?.photoUri}
            />
            <View style={styles.cardBody}>
              <Text style={styles.cardTitle} numberOfLines={2}>
                {urgentStock.label}
              </Text>
              {urgentStock.quantity <= 0 ? (
                <StatusLine icon="remove_shopping_cart" tone="danger" label={t('home.alerts.out')} />
              ) : (
                <StatusLine icon="trending_down" tone="danger" label={t('home.alerts.left', { count: urgentStock.quantity })} />
              )}
            </View>
          </View>
          {managesProducts ? (
            <Button
              label={t('home.alert.restock')}
              icon="inventory"
              onPress={() => {
                const product = productById.get(urgentStock.productId);
                if (product) setRestocking({ product, variantId: urgentStock.variantId });
                else router.push(`/product/${urgentStock.productId}`);
              }}
            />
          ) : (
            <SeeStockButton filter={urgentStock.quantity <= 0 ? 'out' : 'low'} />
          )}
          {alerts.length > 1 ? <MoreLink count={alerts.length - 1} filter="low" /> : null}
        </View>
      ) : (
        <View style={[styles.card, styles.cardRow]}>
          <IconBadge name="check_circle" tone="success" size={touch.big} />
          <Text style={[styles.cardText, styles.allGood]}>{t('home.alert.allGood')}</Text>
        </View>
      )}

      {waitingLines.length > 0 ? (
        <PressScale
          // With only staff claims waiting, go straight to them.
          onPress={() => router.push(openCount > 0 ? '/reconcile' : '/expense/review')}
          accessibilityLabel={waitingLines.join('. ')}
          style={[styles.card, styles.cardRow, styles.pressCard]}
        >
          <IconBadge name={openCount > 0 ? 'help' : 'pending_actions'} tone="warning" size={touch.big} />
          <View style={styles.cardBody}>
            {waitingLines.map((line) => (
              <Text key={line} style={styles.waitingText}>
                {line}
              </Text>
            ))}
          </View>
          <Icon name="chevron_right" size={iconSize.lg} color={colors.textMuted} />
        </PressScale>
      ) : null}

      {/* Last on the page: the day's number, once the things to do are out of the way. */}
      <TourTarget id="home.today">
      <PressScale
        onPress={() => router.push('/sales')}
        accessibilityLabel={[
          `${t('home.today.salesToday')}: ${formatKwacha(totals.salesTotal)}`,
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
          <Icon name="today" size={iconSize.lg} color={colors.onInkMuted} />
          <Text style={styles.heroLabel}>{t('home.today.title')}</Text>
          <Icon name="chevron_right" size={iconSize.lg} color={colors.onInkMuted} />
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
            {totals.saleCount === 0 && can('sales.record') ? (
              <View style={styles.heroStat}>
                <Icon name="south" size={iconSize.md} color={colors.blueOnInk} />
                <Text style={styles.heroPrompt}>{t('home.today.firstSale')}</Text>
              </View>
            ) : null}
            <View style={styles.heroFoot}>
              <View style={styles.heroStat}>
                <Icon name="receipt_long" size={iconSize.md} color={colors.onInkMuted} />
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
                    color={totals.grossProfit > 0 ? colors.successOnInk : colors.onInkMuted}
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

/** Blue gradient with one lighter slanted shape, behind the Today card. */
function TodayBackdrop() {
  return (
    <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" preserveAspectRatio="none" viewBox="0 0 100 100" pointerEvents="none">
      <Defs>
        <LinearGradient id="today" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor="#1F5FE0" />
          <Stop offset="1" stopColor="#0E2C5E" />
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width="100" height="100" fill="url(#today)" />
      <Polygon points="58,0 100,0 100,100 38,100" fill="#FFFFFF" opacity={0.07} />
    </Svg>
  );
}

/** A status pill with its icon beside it, so the state never rests on colour alone. */
function StatusLine({ icon, tone, label }: { icon: AndroidSymbol; tone: 'warning' | 'danger'; label: string }) {
  return (
    <View style={styles.status}>
      <Icon name={icon} size={iconSize.md} color={tone === 'danger' ? colors.danger : colors.warning} />
      <Pill label={label} tone={tone} />
    </View>
  );
}

type StockFilter = 'low' | 'out' | 'expiring';

/** Staff cannot restock, but the card still leads somewhere: the stock list, narrowed. */
function SeeStockButton({ filter }: { filter: StockFilter }) {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <Button
      label={t('home.alert.seeStock')}
      icon="inventory_2"
      variant="secondary"
      onPress={() => router.push({ pathname: '/(tabs)/products', params: { filter } })}
    />
  );
}

/** "+N" with a stack picture: the rest of the list, opened on the same filter. */
function MoreLink({ count, filter }: { count: number; filter: StockFilter }) {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <PressScale
      onPress={() => router.push({ pathname: '/(tabs)/products', params: { filter } })}
      accessibilityLabel={t('home.alert.more', { count })}
      style={styles.more}
    >
      <Icon name="layers" size={iconSize.lg} color={colors.primaryInk} />
      <Text style={styles.moreText}>{t('home.alert.more', { count })}</Text>
      <Icon name="chevron_right" size={iconSize.md} color={colors.primaryInk} />
    </PressScale>
  );
}

const styles = themed(() => StyleSheet.create({
  // Wide apart, so a thumb aiming at the cloud never opens the profile menu.
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.xl },
  hero: {
    backgroundColor: colors.ink, // behind the gradient, for the first frame
    borderRadius: radii.xl,
    padding: spacing.lg,
    gap: spacing.sm,
    // The edge keeps the card distinct from the page in dark mode; overflow
    // keeps the press ripple inside the rounded corners.
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.inkLine,
    overflow: 'hidden',
    ...elevation.raised,
  },
  heroTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  heroLabel: { flex: 1, fontFamily: fonts.display, fontSize: typeScale.heading, color: colors.onInkMuted },
  heroValue: {
    fontFamily: fonts.display,
    fontSize: typeScale.money,
    lineHeight: typeScale.money + 8,
    letterSpacing: -1,
    color: colors.onInk,
    fontVariant: ['tabular-nums'],
  },
  heroFoot: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  heroStat: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  heroMeta: { fontSize: typeScale.body, color: colors.onInkMuted, fontWeight: '600' },
  heroProfit: {
    fontFamily: fonts.display,
    fontSize: typeScale.heading,
    color: colors.successOnInk,
    fontVariant: ['tabular-nums'],
  },
  heroProfitNone: { color: colors.onInkMuted },
  heroLoading: { gap: spacing.sm, paddingVertical: spacing.xs },
  heroSkeleton: { width: '60%', height: typeScale.money, borderRadius: radii.sm, backgroundColor: colors.inkLine },
  heroSkeletonSmall: { width: '35%', height: typeScale.body },
  pressCard: { overflow: 'hidden' },
  waitingText: { fontSize: typeScale.body, color: colors.text, fontWeight: '700' },
  heroPrompt: { flex: 1, fontSize: typeScale.body, color: colors.onInk, fontWeight: '600' },
  strip: { flexDirection: 'row', gap: spacing.sm },
  stripItem: {
    flex: 1,
    minHeight: touch.big + spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.sm,
    borderRadius: radii.lg,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  stripLabel: { fontSize: typeScale.caption, fontWeight: '700', color: colors.text, textAlign: 'center' },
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
  cardBody: { flex: 1, gap: spacing.xs, alignItems: 'flex-start' },
  cardTitle: { fontFamily: fonts.display, fontSize: typeScale.heading, color: colors.text },
  cardText: { flex: 1, fontSize: typeScale.body, color: colors.text, fontWeight: '600' },
  allGood: { color: colors.success, fontWeight: '700' },
  status: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  more: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: spacing.xs,
    minHeight: touch.big,
    paddingHorizontal: spacing.xs,
  },
  moreText: { fontSize: typeScale.body, fontWeight: '700', color: colors.primaryInk },
}));

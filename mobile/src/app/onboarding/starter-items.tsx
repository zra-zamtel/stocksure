import { useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useAuth } from '@/auth/session';
import { BottomSheet, PressScale, ProductTile } from '@/components/big-ui';
import { MoneyKeypad } from '@/components/money-keypad';
import { SETUP_STEPS, SetupStep } from '@/components/onboarding';
import { Button, Choice, FormError, Icon, IconButton, TextLink } from '@/components/ui';
import { parsePrice, profileForShop, starterItemsFor, type StarterItem } from '@/core';
import { taxRules } from '@/data/fake';
import { useProducts, useShop } from '@/db/hooks';
import { completeOnboarding, createProductWithVariants, ensureTaxPeriod } from '@/db/repos';
import { useI18n } from '@/i18n';
import { formatKwacha } from '@/lib/format';
import { markOpenSellOnce } from '@/lib/first-sale';
import { colors, radii, spacing, themed, typeScale } from '@/theme/tokens';

const TILE = 84;
const MAX_STOCK = 9999;
/** One-tap counts for the usual amounts; +/- fine-tunes. */
const QUICK_COUNTS = [5, 10, 20, 50] as const;

/**
 * Setup step 3: about 12 common items for the chosen kind of shop, as picture
 * tiles. Tapping one asks its price and how many are on hand, then adds it.
 * "Add my own" opens the full Add product form. Skipping is allowed.
 */
export default function StarterItemsScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const db = useSQLiteContext();
  const { refresh } = useAuth();
  const { data: shop } = useShop();
  const { data: products, reload } = useProducts();

  const [picked, setPicked] = useState<StarterItem | null>(null);
  const [price, setPrice] = useState('');
  // Asked, never assumed: a made-up count would run out after a sale or two.
  const [stock, setStock] = useState<number | null>(null);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);

  const items = starterItemsFor(profileForShop(shop).id);
  // An item counts as added once a product with its name exists, so the ticks
  // survive a restart and an item added through "Add my own" too.
  const added = new Map(products.map((product) => [product.name.trim().toLowerCase(), product]));
  const count = products.length;

  function open(item: StarterItem) {
    setPicked(item);
    setPrice('');
    setStock(null);
    setSheetError(null);
  }

  async function add() {
    if (!picked || adding) return;
    const parsed = parsePrice(price);
    if (!parsed.ok) {
      setSheetError(t('onboarding.items.error.price'));
      return;
    }
    if (stock === null || stock < 1) {
      setSheetError(t('onboarding.items.error.stock'));
      return;
    }
    setAdding(true);
    try {
      await createProductWithVariants(db, {
        name: t(picked.nameKey),
        category: picked.category,
        unit: picked.unit,
        variants: [{ attributes: [], buyPrice: 0, sellPrice: parsed.ngwee, openingQuantity: stock }],
      });
      reload();
      setPicked(null);
    } catch (cause) {
      setSheetError(cause instanceof Error ? cause.message : t('onboarding.account.error.generic'));
    } finally {
      setAdding(false);
    }
  }

  async function finish() {
    if (finishing) return;
    setError(null);
    setFinishing(true);
    try {
      // Create the tax period first: if the app dies before the flag is set,
      // setup resumes here and the second attempt is idempotent.
      await ensureTaxPeriod(db, taxRules);
      // Home opens the Sell screen once, with the first-sale hint.
      markOpenSellOnce();
      await completeOnboarding(db);
      await refresh();
      router.replace('/');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('onboarding.account.error.generic'));
      setFinishing(false);
    }
  }

  return (
    <SetupStep
      step={SETUP_STEPS.items}
      title={t('onboarding.items.title')}
      subtitle={t('onboarding.items.subtitle')}
      footer={
        count > 0 ? (
          <Button
            label={t('onboarding.items.finish')}
            disabled={finishing}
            loading={finishing}
            onPress={finish}
          />
        ) : (
          <TextLink label={t('onboarding.items.skip')} onPress={finish} />
        )
      }
    >
      <View style={styles.grid}>
        {items.map((item) => {
          const name = t(item.nameKey);
          const product = added.get(name.trim().toLowerCase());
          const priceShown = product?.defaultSellPrice ?? null;
          return (
            <PressScale
              key={item.id}
              selected={!!product}
              disabled={!!product}
              onPress={() => open(item)}
              accessibilityLabel={product ? `${name}. ${t('onboarding.items.added')}` : name}
              style={styles.item}
            >
              <View>
                <ProductTile id={item.id} name={name} category={item.category} size={TILE} />
                {product ? (
                  <View style={styles.badge}>
                    <Icon name="check" size={14} color={colors.primaryText} />
                  </View>
                ) : null}
              </View>
              <Text style={styles.name} numberOfLines={2}>
                {name}
              </Text>
              {priceShown !== null ? <Text style={styles.price}>{formatKwacha(priceShown)}</Text> : null}
            </PressScale>
          );
        })}
      </View>

      <TextLink
        label={t('onboarding.items.own')}
        accent
        onPress={() => router.push({ pathname: '/product/new', params: { from: 'onboarding' } })}
      />

      {error ? <FormError message={error} /> : null}

      <BottomSheet
        visible={picked !== null}
        onClose={() => setPicked(null)}
        title={picked ? t(picked.nameKey) : ''}
        closeLabel={t('common.close')}
      >
        {/* A problem replaces the question in the same line, so the keypad never
            moves under a finger that is about to tap. */}
        <Text
          style={[styles.ask, sheetError ? styles.askError : null]}
          accessibilityLiveRegion="polite"
          numberOfLines={2}
        >
          {sheetError ?? t('onboarding.items.priceAsk')}
        </Text>
        <MoneyKeypad
          value={price}
          onChange={(next) => {
            setPrice(next);
            setSheetError(null);
          }}
          label={t('onboarding.items.price')}
        />

        <View style={styles.stockRow}>
          <Text style={styles.stockLabel}>{t('onboarding.items.stock')}</Text>
          <IconButton
            name="remove"
            label={t('onboarding.items.less')}
            onPress={() => setStock((value) => (value === null ? null : Math.max(1, value - 1)))}
          />
          <Text style={styles.stockValue} accessibilityLiveRegion="polite">
            {stock ?? '–'}
          </Text>
          <IconButton
            name="add"
            label={t('onboarding.items.more')}
            onPress={() => setStock((value) => Math.min(MAX_STOCK, (value ?? 0) + 1))}
          />
        </View>
        <View style={styles.quick} accessibilityRole="radiogroup">
          {QUICK_COUNTS.map((value) => (
            <Choice
              key={value}
              label={String(value)}
              selected={stock === value}
              fit
              onPress={() => {
                setStock(value);
                setSheetError(null);
              }}
            />
          ))}
        </View>

        <Button label={t('onboarding.items.add')} disabled={adding} loading={adding} onPress={add} />
      </BottomSheet>
    </SetupStep>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, justifyContent: 'space-between' },
    item: { width: TILE + spacing.sm, alignItems: 'center', gap: spacing.xs },
    badge: {
      position: 'absolute',
      top: -6,
      right: -6,
      width: 24,
      height: 24,
      borderRadius: 12,
      backgroundColor: colors.success,
      alignItems: 'center',
      justifyContent: 'center',
    },
    name: { fontSize: typeScale.caption, color: colors.text, textAlign: 'center', fontWeight: '600' },
    price: { fontSize: typeScale.caption, color: colors.textMuted, fontVariant: ['tabular-nums'] },
    // Two lines tall either way, so a longer error never pushes the keypad.
    ask: { fontSize: typeScale.body, color: colors.textMuted, textAlign: 'center', minHeight: 44 },
    askError: { color: colors.danger, fontWeight: '600' },
    stockRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      paddingVertical: spacing.sm,
      borderRadius: radii.md,
    },
    quick: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
    stockLabel: { flex: 1, fontSize: typeScale.body, color: colors.text },
    stockValue: {
      minWidth: 40,
      textAlign: 'center',
      fontSize: typeScale.heading,
      fontWeight: '700',
      color: colors.text,
      fontVariant: ['tabular-nums'],
    },
  })
);

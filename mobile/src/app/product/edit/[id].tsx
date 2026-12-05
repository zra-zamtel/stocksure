import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { usePermissionGuard } from '@/auth/permissions';
import { ConfirmSheet, type Confirm } from '@/components/confirm-sheet';
import { Button, Card, Choice, EmptyState, Field, FormError, LoadingList, Screen, SectionTitle } from '@/components/ui';
import {
  parsePrice,
  profileForShop,
  SALE_WARNING_AGE,
  SALE_WARNING_RX,
  sanitisePriceInput,
  variantLabel,
} from '@/core';
import { useProducts, useShop } from '@/db/hooks';
import { archiveProduct, updateProduct, type ProductWithStock } from '@/db/repos';
import { useI18n } from '@/i18n';
import { goBack } from '@/lib/go-back';
import { colors, spacing, themed, typeScale } from '@/theme/tokens';

type PriceDraft = { buyPrice: string; sellPrice: string; lowStockLevel: string };

const kwacha = (ngwee: number) => (ngwee / 100).toFixed(2);

function draftsFor(product: ProductWithStock): Record<string, PriceDraft> {
  return Object.fromEntries(
    product.variants.map((variant) => [
      variant.id,
      {
        buyPrice: kwacha(variant.buyPrice),
        sellPrice: kwacha(variant.sellPrice),
        lowStockLevel: String(variant.lowStockLevel),
      },
    ])
  );
}

/**
 * Changing a product after it was added: its name, details and prices, and
 * removing it. Stock is not changed here; that is Restock on the product page.
 */
export default function EditProductScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useI18n();
  const { data: products, loading } = useProducts();
  const product = products.find((candidate) => candidate.id === id);

  if (!product) {
    return (
      <Screen back title={t('product.edit.title')}>
        {loading ? (
          <LoadingList label={t('state.loading')} count={2} />
        ) : (
          <EmptyState
            icon="inventory_2"
            title={t('state.notFound.title')}
            message={t('state.notFound.message')}
            secondary={{ label: t('common.back'), icon: 'arrow_back', onPress: () => goBack(router) }}
          />
        )}
      </Screen>
    );
  }
  // Keyed so the form starts from the product as it is once it has loaded.
  return <EditForm key={product.id} product={product} />;
}

function EditForm({ product }: { product: ProductWithStock }) {
  const { t } = useI18n();
  const db = useSQLiteContext();
  const guard = usePermissionGuard();
  const { data: shop } = useShop();
  const profile = profileForShop(shop);
  const usesSaleWarning = profile.modules.includes('saleWarning');

  const [name, setName] = useState(product.name);
  const [category, setCategory] = useState(product.category ?? '');
  const [unit, setUnit] = useState(product.unit);
  const [saleWarning, setSaleWarning] = useState(product.saleWarning ?? '');
  const [prices, setPrices] = useState(() => draftsFor(product));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);

  const several = product.variants.length > 1;
  // The shop's units, plus this product's own if it was saved under another.
  const units = profile.units.includes(unit) ? profile.units : [...profile.units, unit];

  function setPrice(variantId: string, patch: Partial<PriceDraft>) {
    setPrices((current) => ({ ...current, [variantId]: { ...current[variantId], ...patch } }));
  }

  function allowed(): boolean {
    try {
      guard('products.manage');
      return true;
    } catch {
      setError(t('permission.denied'));
      return false;
    }
  }

  async function handleSave() {
    setError(null);
    if (!allowed()) return;
    if (!name.trim()) {
      setError(t('product.ask.name'));
      return;
    }
    const variants: { id: string; buyPrice: number; sellPrice: number; lowStockLevel: number }[] = [];
    for (const variant of product.variants) {
      const draft = prices[variant.id];
      const prefix = several ? `${variantLabel('', variant)}: ` : '';
      const buy = parsePrice(draft.buyPrice);
      if (!buy.ok) {
        setError(prefix + t(`price.error.${buy.error}`, { field: t('products.buyPrice') }));
        return;
      }
      const sell = parsePrice(draft.sellPrice);
      if (!sell.ok) {
        setError(prefix + t(`price.error.${sell.error}`, { field: t('products.sellPrice') }));
        return;
      }
      const lowStockLevel = Number.parseInt(draft.lowStockLevel || '0', 10);
      variants.push({ id: variant.id, buyPrice: buy.ngwee, sellPrice: sell.ngwee, lowStockLevel });
    }
    setSaving(true);
    try {
      await updateProduct(db, {
        productId: product.id,
        name,
        category,
        unit,
        saleWarning: usesSaleWarning ? saleWarning : product.saleWarning,
        variants,
      });
      goBack(router);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('state.error.message'));
    } finally {
      setSaving(false);
    }
  }

  function askRemove() {
    setError(null);
    if (!allowed()) return;
    setConfirm({
      title: t('product.remove.title', { name: product.name }),
      message:
        product.stock > 0
          ? t('product.remove.messageStock', { count: product.stock })
          : t('product.remove.message'),
      icon: 'delete',
      tone: 'danger',
      confirmLabel: t('product.remove.confirm'),
      keepLabel: t('product.remove.keep'),
      onConfirm: () => void handleRemove(),
    });
  }

  async function handleRemove() {
    try {
      await archiveProduct(db, product.id);
      // The product page would only say "not found" now; go to the list.
      router.dismissTo('/(tabs)/products');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('state.error.message'));
    }
  }

  const footer = <Button label={t('common.save')} icon="check" disabled={saving} loading={saving} onPress={handleSave} />;

  return (
    <Screen back title={t('product.edit.title')} subtitle={product.name} footer={footer}>
      <Card>
        <Field label={t('product.new.name')} value={name} onChangeText={setName} required />
        <Field
          label={t('product.new.category')}
          value={category}
          onChangeText={setCategory}
          placeholder={profile.categories[0] ?? t('product.new.categoryPlaceholder')}
        />
        {units.length > 1 ? (
          <View style={styles.group}>
            <Text style={styles.label}>{t('product.new.unit')}</Text>
            <View style={styles.chips}>
              {units.map((option) => (
                <Choice key={option} label={option} selected={option === unit} onPress={() => setUnit(option)} />
              ))}
            </View>
          </View>
        ) : null}
        {usesSaleWarning ? (
          <View style={styles.group}>
            <Text style={styles.label}>{t('product.new.saleWarning')}</Text>
            <View style={styles.chips}>
              <Choice label={t('product.new.saleWarning.none')} selected={saleWarning === ''} onPress={() => setSaleWarning('')} />
              <Choice
                label={t('product.new.saleWarning.rx')}
                selected={saleWarning === SALE_WARNING_RX}
                onPress={() => setSaleWarning(SALE_WARNING_RX)}
              />
              <Choice
                label={t('product.new.saleWarning.age')}
                selected={saleWarning === SALE_WARNING_AGE}
                onPress={() => setSaleWarning(SALE_WARNING_AGE)}
              />
            </View>
          </View>
        ) : null}
      </Card>

      <SectionTitle>{t('product.edit.prices')}</SectionTitle>
      {product.variants.map((variant) => {
        const draft = prices[variant.id];
        return (
          <Card key={variant.id}>
            {several ? <Text style={styles.variant}>{variantLabel('', variant)}</Text> : null}
            <Field
              label={t('product.buy')}
              value={draft.buyPrice}
              onChangeText={(value) => setPrice(variant.id, { buyPrice: sanitisePriceInput(value) })}
              keyboardType="decimal-pad"
              prefix="K"
              required
            />
            <Field
              label={t('product.sell')}
              value={draft.sellPrice}
              onChangeText={(value) => setPrice(variant.id, { sellPrice: sanitisePriceInput(value) })}
              keyboardType="decimal-pad"
              prefix="K"
              required
            />
            <Field
              label={t('product.edit.lowStock')}
              value={draft.lowStockLevel}
              onChangeText={(value) => setPrice(variant.id, { lowStockLevel: value.replace(/\D/g, '') })}
              keyboardType="numeric"
            />
          </Card>
        );
      })}
      <Text style={styles.muted}>{t('product.edit.priceNote')}</Text>

      {error ? <FormError message={error} /> : null}

      <View style={styles.remove}>
        <Button label={t('product.remove.button')} icon="delete" variant="secondary" onPress={askRemove} />
      </View>

      <ConfirmSheet request={confirm} onClose={() => setConfirm(null)} />
    </Screen>
  );
}

const styles = themed(() => StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  group: { gap: spacing.sm },
  label: { fontSize: typeScale.label, color: colors.textMuted, fontWeight: '600' },
  variant: { fontSize: typeScale.body, fontWeight: '700', color: colors.text },
  muted: { fontSize: typeScale.label, color: colors.textMuted },
  remove: { marginTop: spacing.lg },
}));

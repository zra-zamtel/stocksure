// How an open item is named and how long it has been open, in plain words.
// Shared by the Money tab, the close screen and the receipt PDF.
import type { ReconcileItemKind } from '@/core';
import { daysBetween } from '@/core';

type Translate = (key: string, vars?: Record<string, string | number>) => string;

export function itemName(t: Translate, kind: ReconcileItemKind, provider: string | null | undefined): string {
  return t(kind === 'payment_no_sale' ? 'item.message' : 'item.sale', {
    provider: provider ?? t('sale.new.mobileMoney'),
  });
}

/** "Today", "1 day open" or "5 days open", from the item's local day. */
export function itemAge(t: Translate, day: string, today: string): string {
  const days = daysBetween(day, today);
  if (days <= 0) return t('item.today');
  return days === 1 ? t('item.ageOne') : t('item.ageMany', { count: days });
}

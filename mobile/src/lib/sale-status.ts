// Whether a sale's money was found, in words, with a colour and a picture. The
// sales list and the sale screen share it, so neither shows a status code.
import type { AndroidSymbol } from 'expo-symbols';
import type { Tone } from '@/components/ui';
import type { ReconcileStatus } from '@/core/types';

type StatusView = { key: string; tone: Tone; icon: AndroidSymbol };

const VIEWS: Record<ReconcileStatus, StatusView> = {
  matched: { key: 'sales.state.matched', tone: 'success', icon: 'check_circle' },
  sale_no_payment: { key: 'sales.state.saleNoPayment', tone: 'warning', icon: 'schedule' },
  payment_no_sale: { key: 'sales.state.paymentNoSale', tone: 'warning', icon: 'help' },
  unresolved: { key: 'sales.state.unresolved', tone: 'neutral', icon: 'receipt_long' },
};

export function saleStatusView(sale: { status: string; reconcileStatus: string; cashOnly: boolean }): StatusView {
  if (sale.status === 'void') return { key: 'sales.voided', tone: 'danger', icon: 'block' };
  // A cash-only sale is checked by the day's cash count, not by payment
  // messages, so "not matched yet" would mislead.
  if (sale.cashOnly && sale.reconcileStatus === 'unresolved') {
    return { key: 'sales.state.cash', tone: 'neutral', icon: 'payments' };
  }
  return VIEWS[sale.reconcileStatus as ReconcileStatus] ?? VIEWS.unresolved;
}

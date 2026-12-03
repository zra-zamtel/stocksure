import type { TargetId } from './registry';

/**
 * next: spotlight, then Next. tap: the user taps the real control; on arrival
 * at `route` an explain card shows. done: spotlight, then Done.
 */
export type TourStep = {
  id: TargetId;
  kind: 'next' | 'tap' | 'done';
  captionKey: string;
  /** Pathname that completes a tap step ('/sale' also matches '/sale/...'). */
  route?: string;
  explainKey?: string;
};

export type TourAccess = { canSell: boolean; canTax: boolean; canTaxMate: boolean };

export const TOUR_FLAG = 'stocksure.tour.done';

export function buildSteps({ canSell, canTax, canTaxMate }: TourAccess): TourStep[] {
  const steps: (TourStep | false)[] = [
    { id: 'home.today', kind: 'next', captionKey: 'tour.today' },
    canSell && { id: 'sell', kind: 'tap', captionKey: 'tour.sell', route: '/sale' },
    { id: 'stock', kind: 'tap', captionKey: 'tour.stock', route: '/products', explainKey: 'tour.stockExplain' },
    { id: 'money', kind: 'tap', captionKey: 'tour.money', route: '/reconcile', explainKey: 'tour.moneyExplain' },
    canTax && { id: 'tax', kind: 'tap', captionKey: 'tour.tax', route: '/tax', explainKey: 'tour.taxExplain' },
    canTaxMate && { id: 'taxmate', kind: 'done', captionKey: 'tour.taxmate', route: '/taxmate' },
  ];
  return steps.filter((step): step is TourStep => step !== false);
}

/** True when `pathname` is `route` or one of its children. */
export function onRoute(pathname: string, route: string) {
  return pathname === route || pathname.startsWith(`${route}/`);
}

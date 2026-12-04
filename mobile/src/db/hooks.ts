import { useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useRef, useState } from 'react';
import {
  buildInsights,
  can,
  dayAt,
  isValidIsoDate,
  localDayBounds,
  monthGrid,
  periodDays,
  previousPeriodDays,
  type InsightPeriod,
  type Insights,
  type PeriodStatement,
  type Role,
} from '@/core';
import { todayLocal } from '@/core';
import {
  dayReceipt,
  listDayHistory,
  listDrawingsForDay,
  moneyStatement,
  type Actor,
  type DayHistoryRow,
  type DayReceipt,
  listExpensesForDay,
  listPendingExpenses,
  type Expense,
  type OwnerDrawing,
  getSaleDetail,
  homePulse,
  type HomePulse,
  getShop,
  getTaxPotView,
  insightRows,
  saleDays,
  listMovements,
  listProductsWithStock,
  listSales,
  listStaff,
  expiringVariants,
  lowStockVariants,
  openQuestionCount,
  reconcileDay,
  taxSnapshot,
  totalsForDay,
  type ExpiringRow,
  type LowStockRow,
  type MovementRow,
  type ProductWithStock,
  type ReconcileDayResult,
  type SaleDetail,
  type SaleSummary,
  type ShopRecord,
  type StaffRecord,
  type TaxPotView,
  type TaxSnapshot,
  getSmartInvoiceLink,
  listSmartInvoiceReceipts,
  type SmartInvoiceLinkInfo,
  type SmartInvoiceReceipt,
} from './repos';

// A little longer than the 220ms tab transition in (tabs)/_layout.tsx.
const REFRESH_DELAY_MS = 260;

/** Cheap structural equality for the small rows these hooks return. */
function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

/**
 * Screen-level read hooks. They refresh on focus, so recording a sale on one
 * screen updates Home and Sales when you navigate back, without a global store.
 */
function useQuery<T>(
  initial: T,
  run: (db: ReturnType<typeof useSQLiteContext>) => Promise<T>,
  deps: readonly unknown[] = []
) {
  const db = useSQLiteContext();
  const [data, setData] = useState<T>(initial);
  const [loading, setLoading] = useState(true);
  // True once the first read has finished, so a refresh on refocus keeps the
  // old content on screen instead of flashing the loading placeholders again.
  const [loaded, setLoaded] = useState(false);
  // Mirrors `loaded` for the focus effect, which must not re-run when it flips.
  const loadedRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  // A literal dependency list keeps the lint rule happy; the key encodes the
  // caller's own dependencies (for example a sale id).
  const depKey = deps.map((value) => String(value)).join('|');

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      const read = () => {
        run(db)
          .then((result) => {
            if (cancelled) return;
            // Skip the re-render when a refresh brings back the same rows, which
            // is the usual case when you just flip between tabs.
            setData((current) => (sameData(current, result) ? current : result));
            setError(null);
          })
          .catch((cause: unknown) => {
            if (!cancelled) setError(cause instanceof Error ? cause.message : 'Could not read the database');
          })
          .finally(() => {
            if (!cancelled) {
              loadedRef.current = true;
              setLoading(false);
              setLoaded(true);
            }
          });
      };
      // The first read runs at once so the screen fills on its first paint. A
      // refresh on coming back waits until the tab transition has finished, so
      // the database read and re-render never land in the middle of the slide.
      if (!loadedRef.current) {
        setLoading(true);
        read();
        return () => {
          cancelled = true;
        };
      }
      const timer = setTimeout(read, REFRESH_DELAY_MS);
      return () => {
        cancelled = true;
        clearTimeout(timer);
      };
      // `run` is a fresh closure each render; tick and depKey are the reload keys.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [db, tick, depKey])
  );

  const reload = useCallback(() => setTick((value) => value + 1), []);
  return { data, loading, initialLoading: loading && !loaded, error, reload };
}

export function useProducts() {
  return useQuery<ProductWithStock[]>([], (db) => listProductsWithStock(db));
}

export function useShop() {
  return useQuery<ShopRecord | null>(null, (db) => getShop(db));
}

export function useSales() {
  return useQuery<SaleSummary[]>([], (db) => listSales(db));
}

export function useStaff() {
  return useQuery<StaffRecord[]>([], (db) => listStaff(db));
}

export function useSmartInvoice(saleId: string) {
  return useQuery<{ link: SmartInvoiceLinkInfo | null; receipts: SmartInvoiceReceipt[] }>(
    { link: null, receipts: [] },
    async (db) => ({
      link: await getSmartInvoiceLink(db),
      receipts: saleId ? await listSmartInvoiceReceipts(db, saleId) : [],
    }),
    [saleId]
  );
}

export function useSmartInvoiceLink() {
  return useQuery<SmartInvoiceLinkInfo | null>(null, (db) => getSmartInvoiceLink(db));
}

export function useSaleDetail(saleId: string) {
  return useQuery<SaleDetail | null>(null, (db) => getSaleDetail(db, saleId), [saleId]);
}

export function useMovements(variantId: string) {
  return useQuery<MovementRow[]>([], (db) => (variantId ? listMovements(db, variantId) : Promise.resolve([])), [
    variantId,
  ]);
}

export function useDayTotals() {
  return useQuery(
    { salesTotal: 0, saleCount: 0, discounts: 0, cost: 0, grossProfit: 0, unknownCostLines: 0 },
    (db) => totalsForDay(db, todayLocal())
  );
}

/** Yesterday's total and this week's best seller, for the Home sky and highlights. */
export function useHomePulse() {
  return useQuery<HomePulse>({ yesterdayTotal: 0, hot: null }, (db) => homePulse(db, todayLocal()));
}

export function useLowStock() {
  return useQuery<LowStockRow[]>([], (db) => lowStockVariants(db));
}

export function useExpiring() {
  return useQuery<ExpiringRow[]>([], (db) => expiringVariants(db, todayLocal()));
}

export function useTaxSnapshot() {
  return useQuery<TaxSnapshot>(
    { turnover: 0, yearToDate: 0, potBalance: 0, period: null, unresolvedSales: 0, atRisk: 0 },
    (db) => taxSnapshot(db)
  );
}

export function useTaxPot() {
  return useQuery<TaxPotView>(
    { turnover: 0, yearToDate: 0, potBalance: 0, period: null, unresolvedSales: 0, atRisk: 0, entries: [] },
    (db) => getTaxPotView(db)
  );
}

/**
 * Matching is idempotent, so it is safe to run every time the screen gains
 * focus: previously resolved items keep their state, and new payments appear.
 */
export function useReconciliation() {
  return useQuery<ReconcileDayResult | null>(null, (db) => reconcileDay(db));
}

/** Claims waiting for the owner; someone who cannot review gets only their own. */
export function usePendingExpenses(viewer: { id: string; role: Role } | null) {
  return useQuery<Expense[] | null>(
    null,
    async (db) => (viewer ? listPendingExpenses(db, viewer) : null),
    [viewer?.id, viewer?.role]
  );
}

/** One day's close receipt, for the owner. Null for a day that is not a date. */
export function useDayReceipt(day: string, viewer: Actor | null) {
  return useQuery<DayReceipt | null>(
    null,
    async (db) => {
      if (!viewer || !isValidIsoDate(day)) return null;
      // Today's matching runs first, so a message just in is not listed as open.
      if (day === todayLocal()) await reconcileDay(db, day);
      return dayReceipt(db, day, viewer);
    },
    [day, viewer?.id, viewer?.role]
  );
}

/** Past days, for the foot of the Money tab. */
export function useDayHistory(enabled: boolean) {
  return useQuery<DayHistoryRow[]>([], async (db) => (enabled ? listDayHistory(db) : []), [enabled]);
}

/** Everything the Money tab shows about today. */
export interface MoneyDay {
  day: string;
  reconciliation: ReconcileDayResult;
  /** Active sales today, however they were paid. */
  moneyIn: number;
  /** Today's expenses; someone who cannot review gets only their own. */
  expenses: Expense[];
  /** Claims waiting for the owner, from any day. */
  pending: Expense[];
  /** The owner's takings today. Empty for staff. */
  drawings: OwnerDrawing[];
  close: { closed: boolean; closedAt?: string };
}

export function useMoneyDay(viewer: { id: string; role: Role } | null) {
  return useQuery<MoneyDay | null>(
    null,
    async (db) => {
      if (!viewer) return null;
      const day = todayLocal();
      const reconciliation = await reconcileDay(db, day);
      return {
        day,
        reconciliation,
        moneyIn: (await totalsForDay(db, day)).salesTotal,
        expenses: await listExpensesForDay(db, day, viewer),
        pending: await listPendingExpenses(db, viewer),
        drawings: can(viewer.role, 'expense.approve') ? await listDrawingsForDay(db, day) : [],
        close: { closed: reconciliation.cash.closed, closedAt: reconciliation.cash.closedAt },
      };
    },
    [viewer?.id, viewer?.role]
  );
}

/** Open items from any day, for the Home card. Reads only. */
export function useOpenItemCount(enabled: boolean) {
  return useQuery<number>(
    0,
    async (db) => (enabled ? openQuestionCount(await reconcileDay(db, todayLocal(), 30, { save: false })) : 0),
    [enabled]
  );
}

/**
 * The number on the Money tab: open questions and staff claims waiting for the
 * owner. It only reads, because it runs while other screens are matching, and
 * `refreshKey` says when to look again.
 */
export function useOpenQuestions(viewer: { id: string; role: Role } | null, refreshKey: string) {
  const enabled = can(viewer?.role, 'reconcile.resolve');
  return useQuery<number>(
    0,
    async (db) =>
      viewer && enabled
        ? openQuestionCount(await reconcileDay(db, todayLocal(), 30, { save: false })) +
          (await listPendingExpenses(db, viewer)).length
        : 0,
    [enabled, refreshKey]
  );
}

/** Money in and out for the same days the insights cover. */
export function useMoneyStatement(period: InsightPeriod, end: string, viewer: { role: Role } | null) {
  return useQuery<PeriodStatement | null>(
    null,
    async (db) => {
      if (!viewer) return null;
      const days = periodDays(period, dayAt(end));
      return moneyStatement(db, viewer, days[0], days[days.length - 1]);
    },
    [period, end, viewer?.role]
  );
}

/** The days in a month ("2026-12") that had sales, for the calendar's dots. */
export function useSaleDays(month: string) {
  return useQuery<string[]>(
    [],
    async (db) => {
      const days = monthGrid(month).flat().filter((day): day is string => day !== null);
      return saleDays(db, days[0], days[days.length - 1]);
    },
    [month]
  );
}

/**
 * Owner insights for 1, 7 or 30 days ending on `end` (a local day), compared
 * with the same stretch just before.
 */
export function useInsights(period: InsightPeriod, end: string) {
  return useQuery<Insights | null>(
    null,
    async (db) => {
      const at = dayAt(end);
      const [since] = localDayBounds(previousPeriodDays(period, at)[0]);
      return buildInsights(await insightRows(db, since), period, at);
    },
    [period, end]
  );
}

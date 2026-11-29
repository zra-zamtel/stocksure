import type {
  ExpenseCategory,
  ExpenseStatus,
  Ngwee,
  PaidFrom,
  ReconcileItemKind,
  ResolveReason,
} from './types';

/**
 * The maths of one trading day, or a run of days: money in, money out, what is
 * left, what should be in the drawer, and what the shop earned. Pure, so every
 * screen and the receipt agree on the same figures. All amounts are ngwee.
 */

export const EXPENSE_CATEGORIES: readonly ExpenseCategory[] = [
  'stock',
  'rent',
  'transport',
  'wages',
  'airtime',
  'other',
];

export interface ExpenseFigure {
  category: ExpenseCategory;
  amount: Ngwee;
  paidFrom: PaidFrom;
  status: ExpenseStatus;
}

const sum = (rows: readonly { amount: Ngwee }[]): Ngwee => rows.reduce((total, row) => total + row.amount, 0);

export type CashStatus = 'balanced' | 'short' | 'over';

export function cashStatus(variance: Ngwee, tolerance: Ngwee = 0): CashStatus {
  if (Math.abs(variance) <= tolerance) return 'balanced';
  return variance < 0 ? 'short' : 'over';
}

/**
 * What the drawer should hold against what was counted. `cashOutCash` is
 * everything that left the drawer: cash expenses and the owner's own takings.
 */
export function cashFlow(
  openingFloat: Ngwee,
  cashSales: Ngwee,
  cashOutCash: Ngwee,
  countedCash: Ngwee,
  tolerance: Ngwee = 0
): { expected: Ngwee; variance: Ngwee; status: CashStatus } {
  const expected = openingFloat + cashSales - cashOutCash;
  const variance = countedCash - expected;
  return { expected, variance, status: cashStatus(variance, tolerance) };
}

/**
 * Cash that left the drawer. A claim the owner rejects still counts: the money
 * is gone whatever it was spent on. Mobile money never touches the drawer.
 */
export function cashPaidOut(
  expenses: readonly Pick<ExpenseFigure, 'amount' | 'paidFrom'>[],
  drawings: readonly { amount: Ngwee }[] = []
): Ngwee {
  return sum(expenses.filter((expense) => expense.paidFrom === 'cash')) + sum(drawings);
}

export function netProfit(grossProfit: Ngwee, approvedExpenses: Ngwee): Ngwee {
  return grossProfit - approvedExpenses;
}

/** Totals for the categories that were used, biggest first. */
export function expensesByCategory(
  expenses: readonly Pick<ExpenseFigure, 'category' | 'amount'>[]
): { category: ExpenseCategory; total: Ngwee }[] {
  return EXPENSE_CATEGORIES.map((category) => ({
    category,
    total: sum(expenses.filter((expense) => expense.category === category)),
  }))
    .filter((row) => row.total > 0)
    .sort((a, b) => b.total - a.total);
}

export interface PeriodStatement {
  moneyIn: Ngwee;
  /** Everything that left: every expense, whatever its review, and drawings. */
  moneyOut: Ngwee;
  left: Ngwee;
  grossProfit: Ngwee;
  /** Approved shop spending only, stock included. */
  expenses: Ngwee;
  /** The part of `expenses` that was stock, which profit does not take off again. */
  stockBought: Ngwee;
  byCategory: { category: ExpenseCategory; total: Ngwee }[];
  /** Gross profit less the approved spending that was not stock. */
  netProfit: Ngwee;
  drawings: Ngwee;
  /** Claims the owner said were not for the shop. */
  notShop: Ngwee;
  /** Claims the owner has not looked at yet. */
  waiting: Ngwee;
}

export function periodStatement({
  salesTotal,
  costOfGoods,
  expenses,
  drawings,
}: {
  salesTotal: Ngwee;
  /** Buy price of what was sold. */
  costOfGoods: Ngwee;
  expenses: readonly ExpenseFigure[];
  drawings: readonly { amount: Ngwee }[];
}): PeriodStatement {
  const withStatus = (status: ExpenseStatus) => expenses.filter((expense) => expense.status === status);
  const approved = withStatus('approved');
  // Gross profit has already taken off the buy price of what was sold, so
  // taking stock purchases off as well would count that cost twice. Stock still
  // counts as money out and as spending.
  const stockBought = sum(approved.filter((expense) => expense.category === 'stock'));
  const taken = sum(drawings);
  const moneyOut = sum(expenses) + taken;
  const grossProfit = salesTotal - costOfGoods;
  return {
    moneyIn: salesTotal,
    moneyOut,
    left: salesTotal - moneyOut,
    grossProfit,
    expenses: sum(approved),
    stockBought,
    byCategory: expensesByCategory(approved),
    netProfit: netProfit(grossProfit, sum(approved) - stockBought),
    drawings: taken,
    notShop: sum(withStatus('rejected')),
    waiting: sum(withStatus('pending')),
  };
}

/** Whole calendar days from one local day (YYYY-MM-DD) to another. */
export function daysBetween(from: string, to: string): number {
  const utc = (day: string) => {
    const [year, month, date] = day.split('-').map(Number);
    return Date.UTC(year, month - 1, date);
  };
  return Math.round((utc(to) - utc(from)) / 86_400_000);
}

// ---- Answering an open item ---------------------------------------------------

export const RESOLVE_REASONS: readonly ResolveReason[] = [
  'customer_paid',
  'wrong_number',
  'duplicate',
  'provider_charge',
  'staff_error',
  'not_a_sale',
  'other',
];

/** What answering an item with a reason does to the records behind it. */
export type ResolutionEffect = 'mark_paid' | 'pair' | 'void' | 'ignore' | 'none';

export function resolutionEffect(kind: ReconcileItemKind, reason: ResolveReason): ResolutionEffect {
  if (kind === 'payment_no_sale') {
    // Money that is really a customer's, or short by a charge, stays on file so
    // a later sale can still claim it. The rest was never a sale of this shop.
    return reason === 'duplicate' || reason === 'wrong_number' || reason === 'staff_error' || reason === 'not_a_sale'
      ? 'ignore'
      : 'none';
  }
  // A sale waiting for its money. With several messages fitting, "paid" has to
  // say which one, or the matcher would hand it to another sale too.
  if (reason === 'customer_paid') return kind === 'needs_review' ? 'pair' : 'mark_paid';
  return reason === 'duplicate' || reason === 'staff_error' || reason === 'not_a_sale' ? 'void' : 'none';
}

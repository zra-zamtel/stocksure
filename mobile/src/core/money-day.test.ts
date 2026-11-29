import { describe, expect, it } from 'vitest';
import {
  cashFlow,
  cashPaidOut,
  daysBetween,
  expensesByCategory,
  netProfit,
  periodStatement,
  resolutionEffect,
  type ExpenseFigure,
} from './money-day';

const expense = (
  amount: number,
  paidFrom: ExpenseFigure['paidFrom'] = 'cash',
  status: ExpenseFigure['status'] = 'approved',
  category: ExpenseFigure['category'] = 'transport'
): ExpenseFigure => ({ amount, paidFrom, status, category });

describe('cashFlow', () => {
  it('takes cash that was paid out from what the drawer should hold', () => {
    // K100 change + K500 cash sales - K150 spent = K450.
    expect(cashFlow(10_000, 50_000, 15_000, 45_000)).toEqual({ expected: 45_000, variance: 0, status: 'balanced' });
  });

  it('says short or over past the tolerance, and balanced within it', () => {
    expect(cashFlow(0, 10_000, 0, 9_500).status).toBe('short');
    expect(cashFlow(0, 10_000, 0, 10_500).status).toBe('over');
    expect(cashFlow(0, 10_000, 0, 9_500, 500)).toEqual({ expected: 10_000, variance: -500, status: 'balanced' });
    expect(cashFlow(0, 10_000, 0, 9_499, 500).status).toBe('short');
  });

  it('can expect less than nothing when more went out than came in', () => {
    expect(cashFlow(0, 1_000, 1_500, 0)).toEqual({ expected: -500, variance: 500, status: 'over' });
  });
});

describe('cashPaidOut', () => {
  it('counts cash expenses and drawings, not mobile money', () => {
    expect(
      cashPaidOut([expense(2_000), expense(3_000, 'mobile_money')], [{ amount: 5_000 }])
    ).toBe(7_000);
  });

  it('keeps pending and rejected claims, because the cash has already left', () => {
    expect(cashPaidOut([expense(1_000, 'cash', 'pending'), expense(500, 'cash', 'rejected')])).toBe(1_500);
  });
});

describe('profit and categories', () => {
  it('takes approved expenses off the gross profit', () => {
    expect(netProfit(49_500, 31_000)).toBe(18_500);
    expect(netProfit(1_000, 2_500)).toBe(-1_500);
  });

  it('groups by category, biggest first, leaving out unused ones', () => {
    expect(
      expensesByCategory([
        { category: 'airtime', amount: 500 },
        { category: 'rent', amount: 9_000 },
        { category: 'airtime', amount: 700 },
      ])
    ).toEqual([
      { category: 'rent', total: 9_000 },
      { category: 'airtime', total: 1_200 },
    ]);
  });
});

describe('periodStatement', () => {
  it('keeps what left apart from what counts against profit', () => {
    const statement = periodStatement({
      salesTotal: 100_000,
      costOfGoods: 60_000,
      expenses: [
        expense(10_000, 'cash', 'approved', 'rent'),
        expense(4_000, 'mobile_money', 'approved', 'airtime'),
        expense(3_000, 'cash', 'rejected'),
        expense(2_000, 'cash', 'pending'),
      ],
      drawings: [{ amount: 5_000 }],
    });
    expect(statement).toEqual({
      moneyIn: 100_000,
      moneyOut: 24_000,
      left: 76_000,
      grossProfit: 40_000,
      expenses: 14_000,
      stockBought: 0,
      byCategory: [
        { category: 'rent', total: 10_000 },
        { category: 'airtime', total: 4_000 },
      ],
      netProfit: 26_000,
      drawings: 5_000,
      notShop: 3_000,
      waiting: 2_000,
    });
  });

  it('does not take stock off profit a second time, but still counts it as money out', () => {
    // K500 of stock bought, K100 of shirts sold that cost K60.
    const statement = periodStatement({
      salesTotal: 10_000,
      costOfGoods: 6_000,
      expenses: [
        expense(50_000, 'cash', 'approved', 'stock'),
        expense(1_000, 'cash', 'approved', 'transport'),
        expense(7_000, 'cash', 'rejected', 'stock'),
      ],
      drawings: [],
    });
    expect(statement).toMatchObject({
      moneyOut: 58_000,
      left: -48_000,
      expenses: 51_000,
      stockBought: 50_000,
      grossProfit: 4_000,
      netProfit: 3_000,
      byCategory: [
        { category: 'stock', total: 50_000 },
        { category: 'transport', total: 1_000 },
      ],
    });
  });

  it('is all zeros for an empty period', () => {
    expect(periodStatement({ salesTotal: 0, costOfGoods: 0, expenses: [], drawings: [] })).toMatchObject({
      moneyIn: 0,
      moneyOut: 0,
      left: 0,
      netProfit: 0,
      byCategory: [],
    });
  });
});

describe('daysBetween', () => {
  it('counts calendar days, across months and years', () => {
    expect(daysBetween('2026-11-17', '2026-11-17')).toBe(0);
    expect(daysBetween('2026-11-29', '2026-12-01')).toBe(2);
    expect(daysBetween('2026-12-31', '2027-01-01')).toBe(1);
  });
});

describe('resolutionEffect', () => {
  it('confirms or pairs a sale that was paid', () => {
    expect(resolutionEffect('sale_no_payment', 'customer_paid')).toBe('mark_paid');
    expect(resolutionEffect('needs_review', 'customer_paid')).toBe('pair');
  });

  it('cancels a sale that should not be there', () => {
    for (const reason of ['duplicate', 'staff_error', 'not_a_sale'] as const) {
      expect(resolutionEffect('sale_no_payment', reason)).toBe('void');
    }
    expect(resolutionEffect('sale_no_payment', 'wrong_number')).toBe('none');
  });

  it('never cancels a sale for a message, and keeps a customer’s money on file', () => {
    expect(resolutionEffect('payment_no_sale', 'not_a_sale')).toBe('ignore');
    expect(resolutionEffect('payment_no_sale', 'wrong_number')).toBe('ignore');
    expect(resolutionEffect('payment_no_sale', 'customer_paid')).toBe('none');
    expect(resolutionEffect('payment_no_sale', 'provider_charge')).toBe('none');
  });
});

import { describe, expect, it } from 'vitest';
import type { DayReceipt } from '@/db/repos';
import en from '../i18n/en.json';
import { dayCloseHtml } from './day-close-pdf';

const strings = en as Record<string, string>;
const t = (key: string, vars: Record<string, string | number> = {}) =>
  (strings[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? ''));

const expense = (status: 'approved' | 'rejected', amount: number, note: string | null = null) => ({
  id: `exp-${status}`,
  category: 'transport' as const,
  amount,
  paidFrom: 'cash' as const,
  provider: null,
  note,
  spentAt: '2026-11-17T11:00:00+02:00',
  status,
  reviewedBy: 'owner-1',
  reviewedAt: '2026-11-17T17:00:00+02:00',
  createdBy: 'staff-1',
  createdByName: 'Given',
  createdAt: '2026-11-17T11:00:00+02:00',
  updatedAt: '2026-11-17T11:00:00+02:00',
});

const receipt: DayReceipt = {
  day: '2026-11-17',
  closed: true,
  closedAt: '2026-11-17T17:40:00+02:00',
  closedByName: 'Mercy',
  countedByName: 'Given',
  countedAt: '2026-11-17T17:30:00+02:00',
  countedCash: 12_000,
  note: null,
  openingFloat: 1_000,
  cashSales: 16_000,
  mobileSales: 8_000,
  expenses: [expense('approved', 2_000, '<bus>'), expense('rejected', 500)],
  drawings: [],
  drawerSales: 16_000,
  drawerOut: 2_500,
  expected: 14_500,
  difference: -2_500,
  status: 'short',
  tolerance: 0,
  accepted: [
    {
      item: {
        id: 'ri_pay',
        kind: 'sale_no_payment',
        refId: 'pay',
        day: '2026-11-17',
        status: 'accepted',
        reason: 'wrong_number',
        note: null,
        resolvedBy: 'owner-1',
        resolvedAt: '2026-11-17T17:40:00+02:00',
        createdAt: '2026-11-17T17:40:00+02:00',
        updatedAt: '2026-11-17T17:40:00+02:00',
      },
      amount: 8_000,
      provider: 'MTN',
    },
  ],
  stillOpen: [],
  changedAfter: false,
};

// formatKwacha keeps the K and the amount together with a non-breaking space.
const text = (html: string) => html.replace(/ /g, ' ');

describe('dayCloseHtml', () => {
  const html = text(dayCloseHtml(receipt, 'Mercy & Sons', t));

  it('says what was spent on the shop and what was not', () => {
    expect(html).toContain('Spent on the shop · K 20.00');
    expect(html).toContain('Not a shop expense · K 5.00');
  });

  it('shows the drawer, the difference and why an item was closed with', () => {
    expect(html).toContain('K 145.00');
    expect(html).toContain('K 25.00 is missing');
    expect(html).toContain('MTN sale · Closed with: Wrong number');
  });

  it('escapes what people typed', () => {
    expect(html).toContain('Mercy &amp; Sons');
    expect(html).toContain('&lt;bus&gt;');
    expect(html).not.toContain('<bus>');
  });

  it('never mentions a bank', () => {
    expect(html.toLowerCase()).not.toContain('bank');
  });
});

// The printable day receipt. Pure, so it can be tested without a device; the
// screen hands it to expo-print, as the Trading Record does.
import type { DayReceipt, Expense } from '@/db/repos';
import { formatDateTime, formatDay, formatKwacha, formatTime } from './format';
import { itemName } from './open-item';

type Translate = (key: string, vars?: Record<string, string | number>) => string;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const line = (label: string, value: string, strong = false) =>
  `<tr${strong ? ' class="strong"' : ''}><td>${escapeHtml(label)}</td><td>${escapeHtml(value)}</td></tr>`;

const table = (rows: string[]) => `<table><tbody>${rows.join('')}</tbody></table>`;

/** The cash result in words, the same as on screen. */
export function differenceText(t: Translate, difference: number, status: DayReceipt['status']): string {
  if (status === 'balanced') return t('money.result.correct');
  return difference < 0
    ? t('money.result.missing', { amount: formatKwacha(-difference) })
    : t('money.result.extra', { amount: formatKwacha(difference) });
}

export function dayCloseHtml(receipt: DayReceipt, shopName: string, t: Translate): string {
  const k = formatKwacha;
  const total = (rows: readonly { amount: number }[]) => rows.reduce((sum, row) => sum + row.amount, 0);

  const expenseLine = (expense: Expense) =>
    line(
      [
        t(`expense.category.${expense.category}`),
        expense.paidFrom === 'mobile_money' ? t('expense.paidFrom.mobile_money') : null,
        expense.createdByName,
        expense.note,
      ]
        .filter(Boolean)
        .join(' · '),
      k(expense.amount)
    );

  const groups = (
    [
      ['day.out.shop', receipt.expenses.filter((expense) => expense.status === 'approved')],
      ['day.out.notShop', receipt.expenses.filter((expense) => expense.status === 'rejected')],
      ['day.out.waiting', receipt.expenses.filter((expense) => expense.status === 'pending')],
    ] as const
  )
    .filter(([, rows]) => rows.length > 0)
    .map(([title, rows]) => `<h3>${escapeHtml(t(title))} · ${k(total(rows))}</h3>${table(rows.map(expenseLine))}`);
  if (receipt.drawings.length > 0) {
    groups.push(
      `<h3>${escapeHtml(t('day.out.myself'))} · ${k(total(receipt.drawings))}</h3>` +
        table(receipt.drawings.map((row) => line(row.note ?? formatTime(row.at), k(row.amount))))
    );
  }
  const moneyOut = total(receipt.expenses) + total(receipt.drawings);

  const items = [
    ...receipt.accepted.map(({ item, amount, provider }) =>
      line(
        [
          itemName(t, item.kind, provider),
          item.reason ? t('day.open.accepted', { reason: t(`reason.${item.reason}`) }) : null,
          item.note,
        ]
          .filter(Boolean)
          .join(' · '),
        k(amount)
      )
    ),
    ...receipt.stillOpen.map((item) => line(itemName(t, item.kind, item.provider), k(item.amount))),
  ];

  const status = receipt.closed
    ? t('day.closedBy', {
        time: receipt.closedAt ? formatDateTime(receipt.closedAt) : '',
        name: receipt.closedByName ?? t('staff.role.owner'),
      })
    : t('day.notClosed');

  return `<!doctype html><html><head><meta charset="utf-8">
<style>
  @page { margin: 16mm 14mm; }
  body { font-family: -apple-system, Roboto, "Segoe UI", sans-serif; color: #1E1E1C; font-size: 11pt; line-height: 1.4; }
  h1 { font-size: 17pt; margin: 0; }
  h2 { font-size: 9.5pt; text-transform: uppercase; letter-spacing: .08em; color: #6B655B; margin: 16px 0 4px; }
  h3 { font-size: 10pt; margin: 8px 0 2px; }
  .muted { color: #6B655B; font-size: 9pt; }
  table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  td { padding: 3px 0; border-bottom: 1px solid #D8CBB3; vertical-align: top; }
  td:last-child { text-align: right; white-space: nowrap; padding-left: 12px; }
  tr.strong td { font-weight: 700; }
  tr { break-inside: avoid; }
</style></head><body>
<div class="muted">StockSure · ${escapeHtml(t('day.receipt'))}</div>
<h1>${escapeHtml(shopName)}</h1>
<div><b>${formatDay(receipt.day)}</b></div>
<div class="muted">${escapeHtml(status)}${
    receipt.countedByName ? ` · ${escapeHtml(t('day.countedBy', { name: receipt.countedByName }))}` : ''
  }</div>

<h2>${escapeHtml(t('money.today.in'))}</h2>
${table([
  line(t('money.cash.sales'), k(receipt.cashSales)),
  line(t('day.in.mobile'), k(receipt.mobileSales)),
  line(t('day.total'), k(receipt.cashSales + receipt.mobileSales), true),
])}

<h2>${escapeHtml(t('money.today.out'))}</h2>
${groups.length > 0 ? groups.join('') + table([line(t('day.total'), k(moneyOut), true)]) : `<p>${escapeHtml(t('day.out.none'))}</p>`}

<h2>${escapeHtml(t('day.drawer'))}</h2>
${table([
  line(t('money.cash.change'), k(receipt.openingFloat)),
  line(t('money.cash.sales'), k(receipt.drawerSales)),
  line(t('money.cash.spent'), k(-receipt.drawerOut)),
  line(t('money.cash.shouldBe'), k(receipt.expected), true),
  line(
    t('money.cash.counted'),
    receipt.countedCash === null ? t('money.history.notCounted') : k(receipt.countedCash)
  ),
  ...(receipt.difference === null
    ? []
    : [line(t('day.difference'), differenceText(t, receipt.difference, receipt.status), true)]),
])}
${receipt.note ? `<p class="muted">${escapeHtml(receipt.note)}</p>` : ''}
${receipt.changedAfter ? `<p class="muted">${escapeHtml(t('day.afterCount'))}</p>` : ''}

<h2>${escapeHtml(t('day.open'))}</h2>
${items.length > 0 ? table(items) : `<p>${escapeHtml(t('day.open.none'))}</p>`}
</body></html>`;
}

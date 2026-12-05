import type { Role } from './types';

/**
 * The role matrix from section 3 of the scope sheet, written once. Screens use
 * it to hide a control, route guards use it to block a deep link, and actions
 * use it again before writing, so a hidden button is never the only protection.
 */
export type Permission =
  | 'sales.record'
  | 'sales.view'
  | 'stock.view'
  | 'cash.count'
  /** Write down money spent on the shop. */
  | 'expense.record'
  /** Decide whether a staff claim was a shop expense; take money for oneself. */
  | 'expense.approve'
  /** Close a day, and open it again. */
  | 'reconciliation.close'
  /** Buy prices, profit and discounts given. */
  | 'money.insights'
  | 'products.manage'
  /** Approve selling more than is on hand. */
  | 'stock.override'
  | 'sales.void'
  | 'reconcile.resolve'
  | 'tax.view'
  | 'settings.view'
  | 'staff.manage';

const GRANTS: Record<Role, readonly Permission[]> = {
  // Staff record sales at the counter; the owner manages products and stock.
  owner: [
    'sales.view',
    'stock.view',
    'cash.count',
    'expense.record',
    'expense.approve',
    'reconciliation.close',
    'money.insights',
    'products.manage',
    'stock.override',
    'sales.void',
    'reconcile.resolve',
    'tax.view',
    'settings.view',
    'staff.manage',
  ],
  staff: ['sales.record', 'sales.view', 'stock.view', 'cash.count', 'expense.record'],
};

export class PermissionError extends Error {
  constructor(public readonly permission: Permission) {
    super(`This account cannot ${permission}.`);
    this.name = 'PermissionError';
  }
}

/** Facts about the shop that change what a role may do. */
export type ShopContext = { hasStaff?: boolean };

export function can(
  role: Role | null | undefined,
  permission: Permission,
  shop: ShopContext = {}
): boolean {
  if (!role) return false;
  // An owner working alone records their own sales. Once the shop has staff,
  // selling is the staff's job and the owner manages products and stock.
  if (role === 'owner' && permission === 'sales.record') return !shop.hasStaff;
  return GRANTS[role].includes(permission);
}

/** Throws instead of silently continuing when an action bypasses the UI. */
export function assertCan(role: Role | null | undefined, permission: Permission): void {
  if (!can(role, permission)) throw new PermissionError(permission);
}

/**
 * Owner-only screens. Keeping the route name and its permission together lets
 * the navigator and the screen's own controls agree without duplicating a list.
 */
export const SCREEN_PERMISSIONS = {
  settings: 'settings.view',
  staff: 'staff.manage',
  tax: 'tax.view',
  taxPot: 'tax.view',
  // TaxMate answers from the owner's records and tax guidance; the server is owner-only too.
  taxmate: 'tax.view',
  insights: 'money.insights',
  tradingRecord: 'money.insights',
  paymentMessage: 'reconcile.resolve',
  productNew: 'products.manage',
  productEdit: 'products.manage',
  productDetail: 'products.manage',
  scan: 'products.manage',
  saleNew: 'sales.record',
  expenseNew: 'expense.record',
  expenseList: 'expense.record',
  expenseReview: 'expense.approve',
  dayClose: 'reconciliation.close',
} as const satisfies Record<string, Permission>;

export type ProtectedScreen = keyof typeof SCREEN_PERMISSIONS;

export function canAccessScreen(
  role: Role | null | undefined,
  screen: ProtectedScreen,
  shop: ShopContext = {}
): boolean {
  return can(role, SCREEN_PERMISSIONS[screen], shop);
}

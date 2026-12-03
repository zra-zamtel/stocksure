import { describe, expect, it } from 'vitest';
import {
  PermissionError,
  assertCan,
  can,
  canAccessScreen,
  type Permission,
} from './permissions';

const OWNER_ONLY: Permission[] = [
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
];

const SHARED: Permission[] = ['sales.view', 'stock.view', 'cash.count', 'expense.record'];

describe('role permission matrix', () => {
  it('lets an owner record sales only while the shop has no staff', () => {
    expect(can('staff', 'sales.record', { hasStaff: true })).toBe(true);
    expect(can('owner', 'sales.record')).toBe(true);
    expect(can('owner', 'sales.record', { hasStaff: false })).toBe(true);
    expect(can('owner', 'sales.record', { hasStaff: true })).toBe(false);
    expect(canAccessScreen('owner', 'saleNew', { hasStaff: true })).toBe(false);
    expect(canAccessScreen('staff', 'saleNew', { hasStaff: true })).toBe(true);
  });

  it('lets the owner use every other action and open every owner screen', () => {
    for (const permission of [...OWNER_ONLY, ...SHARED]) {
      expect(can('owner', permission)).toBe(true);
    }
    expect(canAccessScreen('owner', 'settings')).toBe(true);
    expect(canAccessScreen('owner', 'staff')).toBe(true);
    expect(canAccessScreen('owner', 'tax')).toBe(true);
    expect(canAccessScreen('owner', 'taxPot')).toBe(true);
    expect(canAccessScreen('owner', 'taxmate')).toBe(true);
    expect(canAccessScreen('owner', 'insights')).toBe(true);
    expect(canAccessScreen('owner', 'productNew')).toBe(true);
    expect(canAccessScreen('owner', 'productDetail')).toBe(true);
    expect(canAccessScreen('owner', 'scan')).toBe(true);
  });

  it('gives staff the counter actions only', () => {
    for (const permission of SHARED) {
      expect(can('staff', permission)).toBe(true);
    }
    for (const permission of OWNER_ONLY) {
      expect(can('staff', permission)).toBe(false);
    }
  });

  it('blocks every owner-only screen for staff, including by deep link', () => {
    expect(canAccessScreen('staff', 'settings')).toBe(false);
    expect(canAccessScreen('staff', 'staff')).toBe(false);
    expect(canAccessScreen('staff', 'taxmate')).toBe(false);
    expect(canAccessScreen('staff', 'tax')).toBe(false);
    expect(canAccessScreen('staff', 'taxPot')).toBe(false);
    expect(canAccessScreen('staff', 'insights')).toBe(false);
    expect(canAccessScreen('staff', 'paymentMessage')).toBe(false);
    expect(canAccessScreen('staff', 'productNew')).toBe(false);
    expect(canAccessScreen('staff', 'productDetail')).toBe(false);
    expect(canAccessScreen('staff', 'scan')).toBe(false);
  });

  it('lets owner and staff both write down spending, on the same screens', () => {
    for (const role of ['owner', 'staff'] as const) {
      expect(canAccessScreen(role, 'expenseNew')).toBe(true);
      expect(canAccessScreen(role, 'expenseList')).toBe(true);
    }
    expect(canAccessScreen(null, 'expenseNew')).toBe(false);
    // Only the owner decides about staff claims.
    expect(canAccessScreen('owner', 'expenseReview')).toBe(true);
    expect(canAccessScreen('staff', 'expenseReview')).toBe(false);
    // Nor can staff close a day or read its receipt.
    expect(canAccessScreen('owner', 'dayClose')).toBe(true);
    expect(canAccessScreen('staff', 'dayClose')).toBe(false);
  });

  it('treats a signed-out session as having no permission', () => {
    expect(can(null, 'sales.record')).toBe(false);
    expect(can(undefined, 'settings.view')).toBe(false);
    expect(canAccessScreen(null, 'tax')).toBe(false);
  });

  it('throws when an action checks the permission directly', () => {
    expect(() => assertCan('owner', 'sales.void')).not.toThrow();
    expect(() => assertCan('staff', 'sales.void')).toThrow(PermissionError);
  });
});

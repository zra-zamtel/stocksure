import { describe, expect, it } from 'vitest';
import { canAccessScreen } from '@/core';
import { showsFloatingAction } from './floating-action';

const onTab = { hasAction: true, tabBarHeight: 74, offBar: false, keyboardVisible: false };

describe('showsFloatingAction', () => {
  it('shows on a tab screen in the bar', () => {
    expect(showsFloatingAction(onTab)).toBe(true);
  });

  it('hides when the tabs provide no action (staff)', () => {
    // The tabs layout provides TaxMate only when the role may open it.
    expect(canAccessScreen('staff', 'taxmate')).toBe(false);
    expect(showsFloatingAction({ ...onTab, hasAction: canAccessScreen('staff', 'taxmate') })).toBe(false);
    expect(showsFloatingAction({ ...onTab, hasAction: canAccessScreen('owner', 'taxmate') })).toBe(true);
  });

  it('hides on pushed screens outside the tabs', () => {
    expect(showsFloatingAction({ ...onTab, tabBarHeight: 0 })).toBe(false);
  });

  it('hides on tab routes kept off the bar, such as Sales', () => {
    expect(showsFloatingAction({ ...onTab, offBar: true })).toBe(false);
  });

  it('hides while the keyboard is up', () => {
    expect(showsFloatingAction({ ...onTab, keyboardVisible: true })).toBe(false);
  });
});

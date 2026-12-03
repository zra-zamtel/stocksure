/**
 * Whether a screen shows the floating action (TaxMate's button): only when the
 * tabs provide one, on a screen in the tab bar (not a pushed screen, and not a
 * tab route kept off the bar), and never while the keyboard is up.
 */
export function showsFloatingAction(input: {
  hasAction: boolean;
  /** 0 outside the tabs. */
  tabBarHeight: number;
  offBar: boolean;
  keyboardVisible: boolean;
}): boolean {
  return input.hasAction && input.tabBarHeight > 0 && !input.offBar && !input.keyboardVisible;
}

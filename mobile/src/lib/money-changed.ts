// A signal that something on the Money tab was answered, so the tab bar's count
// is read again while that tab is still open.
import { useSyncExternalStore } from 'react';

let version = 0;
const listeners = new Set<() => void>();

export function moneyChanged(): void {
  version += 1;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useMoneyVersion(): number {
  return useSyncExternalStore(subscribe, () => version, () => version);
}

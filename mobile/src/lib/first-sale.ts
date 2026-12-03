import Storage from 'expo-sqlite/kv-store';

/**
 * Setup ends by opening the Sell screen once, so a new owner goes straight to
 * their first sale. Kept in memory for this run and in storage so the jump
 * also survives a restart between the last setup step and Home.
 */
const OPEN_SELL_KEY = 'stocksure.setup.openSell';
let openSellPending = false;

export function markOpenSellOnce(): void {
  openSellPending = true;
  try {
    Storage.setItemSync(OPEN_SELL_KEY, '1');
  } catch {
    // The in-memory flag still carries this run.
  }
}

/** True once after setup, then false. */
export function takeOpenSellOnce(): boolean {
  let stored = false;
  try {
    stored = Storage.getItemSync(OPEN_SELL_KEY) === '1';
    if (stored) Storage.removeItemSync(OPEN_SELL_KEY);
  } catch {
    // Storage unavailable: rely on the in-memory flag.
  }
  const pending = openSellPending || stored;
  openSellPending = false;
  return pending;
}

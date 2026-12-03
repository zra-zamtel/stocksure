import Storage from 'expo-sqlite/kv-store';
import { longestPinLength } from './pin-policy';

// How many digits each person's PIN has, so the sign-in screen can unlock as
// soon as the last digit lands instead of waiting for a button. Only the
// length is kept (never the PIN), keyed by person, on this phone only.

const KEY = 'stocksure.pinLengths';

type Lengths = Record<string, number>;

function read(): Lengths {
  try {
    const raw = Storage.getItemSync(KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? (parsed as Lengths) : {};
  } catch {
    return {};
  }
}

export function rememberPinLength(personId: string, length: number): void {
  try {
    Storage.setItemSync(KEY, JSON.stringify({ ...read(), [personId]: length }));
  } catch {
    // Without it the screen keeps its Sign in button; nothing else changes.
  }
}

/** Moves a person's remembered PIN length to their new id. */
export function renamePinLength(fromId: string, toId: string): void {
  const lengths = read();
  if (!(fromId in lengths)) return;
  const { [fromId]: length, ...rest } = lengths;
  try {
    Storage.setItemSync(KEY, JSON.stringify({ ...rest, [toId]: length }));
  } catch {
    // Without it the screen keeps its Sign in button; nothing else changes.
  }
}

export function forgetPinLengths(): void {
  try {
    Storage.removeItemSync(KEY);
  } catch {
    // Nothing to clear.
  }
}

/** The length at which sign-in checks by itself (see `longestPinLength`). */
export function autoSubmitLength(): number | null {
  return longestPinLength(read());
}

import Storage from 'expo-sqlite/kv-store';
import { PROFILE_BY_ID, type ProfileId } from '@/core';

/**
 * The kind of shop picked on the first setup screen, kept until the "Your
 * shop" step creates the shop row. Stored so a restart in between keeps it.
 */
const KEY = 'stocksure.setup.profile';

export function readSetupProfile(): ProfileId | null {
  try {
    const value = Storage.getItemSync(KEY);
    return value && value in PROFILE_BY_ID ? (value as ProfileId) : null;
  } catch {
    return null;
  }
}

export function storeSetupProfile(profileId: ProfileId): void {
  try {
    Storage.setItemSync(KEY, profileId);
  } catch {
    // The choice still travels in memory for this run.
  }
}

export function clearSetupProfile(): void {
  try {
    Storage.removeItemSync(KEY);
  } catch {
    // A stale choice only pre-selects a tile next time.
  }
}

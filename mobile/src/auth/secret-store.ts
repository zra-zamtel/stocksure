import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/**
 * Keeps the owner's login tokens. On phones that is the device's secure store.
 * On the web there is no secure store, so the token goes in the browser's
 * session storage: it survives a reload, and is cleared when the tab closes.
 * (Local storage would keep it after the browser closes, which we avoid.)
 */

type Key = string;
export interface SecretBackend {
  setItemAsync(key: Key, value: string): Promise<void>;
  getItemAsync(key: Key): Promise<string | null>;
  deleteItemAsync(key: Key): Promise<void>;
}

/** Browser session storage, or null where there is none (server-side rendering). */
export function sessionBackend(
  storage: Pick<Storage, 'setItem' | 'getItem' | 'removeItem'> | undefined = typeof window !== 'undefined'
    ? window.sessionStorage
    : undefined
): SecretBackend | null {
  if (!storage) return null;
  return {
    async setItemAsync(key, value) {
      storage.setItem(key, value);
    },
    async getItemAsync(key) {
      return storage.getItem(key);
    },
    async deleteItemAsync(key) {
      storage.removeItem(key);
    },
  };
}

export function createSecretStore(
  native: SecretBackend,
  web: () => SecretBackend | null,
  isWeb: boolean
): SecretBackend {
  // Picked on each call, so a missing browser store is an error only when used.
  const active = (): SecretBackend => {
    const backend = isWeb ? web() : native;
    if (!backend) throw new Error('No place to keep sign-in tokens on this device');
    return backend;
  };
  return {
    async setItemAsync(key, value) {
      return active().setItemAsync(key, value);
    },
    async getItemAsync(key) {
      return active().getItemAsync(key);
    },
    async deleteItemAsync(key) {
      return active().deleteItemAsync(key);
    },
  };
}

export const SecretStore = createSecretStore(
  {
    setItemAsync: (key, value) => SecureStore.setItemAsync(key, value),
    getItemAsync: (key) => SecureStore.getItemAsync(key),
    deleteItemAsync: (key) => SecureStore.deleteItemAsync(key),
  },
  () => sessionBackend(),
  Platform.OS === 'web'
);

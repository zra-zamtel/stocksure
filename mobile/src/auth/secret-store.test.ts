import { describe, expect, it, vi } from 'vitest';
import { createSecretStore, sessionBackend } from './secret-store';

// Native modules are not available to unit tests; the store logic is what is tested.
vi.mock('expo-secure-store', () => ({ setItemAsync: vi.fn(), getItemAsync: vi.fn(), deleteItemAsync: vi.fn() }));
vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));


function memoryStorage() {
  const map = new Map<string, string>();
  return {
    setItem: (k: string, v: string) => void map.set(k, v),
    getItem: (k: string) => map.get(k) ?? null,
    removeItem: (k: string) => void map.delete(k),
  };
}

describe('sessionBackend', () => {
  it('keeps a token after a reload, which is a new read of the same session storage', async () => {
    const storage = memoryStorage();
    await sessionBackend(storage)!.setItemAsync('stocksure.deviceToken', 'abc');
    // A reload reads the same session storage again.
    expect(await sessionBackend(storage)!.getItemAsync('stocksure.deviceToken')).toBe('abc');
  });

  it('forgets a token when deleted', async () => {
    const storage = memoryStorage();
    const backend = sessionBackend(storage)!;
    await backend.setItemAsync('k', 'v');
    await backend.deleteItemAsync('k');
    expect(await backend.getItemAsync('k')).toBeNull();
  });

  it('is unavailable without browser storage', () => {
    expect(sessionBackend(undefined)).toBeNull();
  });
});

describe('createSecretStore', () => {
  const native = { setItemAsync: async () => {}, getItemAsync: async () => 'native', deleteItemAsync: async () => {} };
  const web = { setItemAsync: async () => {}, getItemAsync: async () => 'web', deleteItemAsync: async () => {} };

  it('uses the device store on phones and session storage on the web', async () => {
    expect(await createSecretStore(native, () => web, false).getItemAsync('k')).toBe('native');
    expect(await createSecretStore(native, () => web, true).getItemAsync('k')).toBe('web');
  });

  it('fails loudly rather than silently losing the token when no store exists', async () => {
    const none = createSecretStore(native, () => null, true);
    await expect(none.getItemAsync('k')).rejects.toThrow('No place to keep sign-in tokens');
  });
});

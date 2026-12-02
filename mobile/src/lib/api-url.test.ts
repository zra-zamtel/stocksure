import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.doUnmock('react-native');
  vi.doUnmock('expo-constants');
  vi.resetModules();
});

async function baseUrlFor(platform: 'android' | 'ios' | 'web', configuredUrl: string) {
  vi.resetModules();
  vi.stubEnv('EXPO_PUBLIC_API_URL', configuredUrl);
  vi.doMock('react-native', () => ({ Platform: { OS: platform } }));
  vi.doMock('expo-constants', () => ({
    default: { expoConfig: { hostUri: '192.168.1.20:8081' } },
  }));
  return (await import('./api')).API_BASE_URL;
}

describe('API base URL', () => {
  it('uses the Expo machine address for localhost on a native device', async () => {
    await expect(baseUrlFor('ios', 'http://localhost:8000')).resolves.toBe('http://192.168.1.20:8000');
  });

  it('keeps localhost for the web browser', async () => {
    await expect(baseUrlFor('web', 'http://localhost:8000')).resolves.toBe('http://localhost:8000');
  });

  it('preserves an explicitly configured remote backend URL', async () => {
    await expect(baseUrlFor('android', 'https://api.example.com/')).resolves.toBe('https://api.example.com');
  });
});

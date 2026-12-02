import { describe, expect, it, vi } from 'vitest';
import { probeInternetReachability, shouldShowOfflineSignInHint } from './network';

describe('probeInternetReachability', () => {
  it('returns true when the health endpoint responds', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    await expect(probeInternetReachability('https://api.example.com/', fetchMock)).resolves.toBe(
      true
    );
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.example.com/api/health/',
      expect.objectContaining({ method: 'GET', cache: 'no-store' })
    );
  });

  it('returns false when the network request fails', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('Network request failed'));
    await expect(probeInternetReachability('https://api.example.com', fetchMock)).resolves.toBe(
      false
    );
  });

  it('returns false when the probe times out and aborts', async () => {
    const fetchMock = vi.fn(
      (_url: string, init?: { signal?: AbortSignal }) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new Error('Aborted'));
          });
        })
    );
    await expect(
      probeInternetReachability('https://api.example.com', fetchMock, 10)
    ).resolves.toBe(false);
  });
});

describe('shouldShowOfflineSignInHint', () => {
  it('shows the hint only when offline and online unlock is not required', () => {
    expect(shouldShowOfflineSignInHint(true, false)).toBe(true);
    expect(shouldShowOfflineSignInHint(false, false)).toBe(false);
    expect(shouldShowOfflineSignInHint(true, true)).toBe(false);
    expect(shouldShowOfflineSignInHint(false, true)).toBe(false);
  });
});

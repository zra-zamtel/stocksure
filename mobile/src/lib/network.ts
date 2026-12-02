const REACHABILITY_TIMEOUT_MS = 3_000;

export type FetchLike = (
  input: string,
  init?: { method?: string; signal?: AbortSignal; cache?: RequestCache }
) => Promise<Response>;

/**
 * Checks whether the backend/network is reachable from this device.
 * Any HTTP response means the device has network connectivity; a network error
 * or timeout returns false.
 */
export async function probeInternetReachability(
  baseUrl: string,
  fetchFn: FetchLike = fetch,
  timeoutMs: number = REACHABILITY_TIMEOUT_MS
): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const url = `${baseUrl.replace(/\/+$/, '')}/api/health/`;

  try {
    await fetchFn(url, { method: 'GET', signal: controller.signal, cache: 'no-store' });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Shows the "Signing in works without internet" hint on the PIN sign-in screen
 * only when the device detects it has no internet and PIN sign-in is not
 * blocked by an online-unlock requirement.
 */
export function shouldShowOfflineSignInHint(
  isOffline: boolean,
  onlineRequired: boolean
): boolean {
  return !onlineRequired && isOffline;
}

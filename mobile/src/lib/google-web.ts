/**
 * "Continue with Google" in the browser. The whole page goes to Google's
 * sign-in page, and Google sends it back to this site's root with an ID token
 * in the URL fragment. The server then checks the token exactly as it does
 * for Android.
 *
 * A full-page redirect, not a popup: the browser database (expo-sqlite) needs
 * the site to be cross-origin isolated (Cross-Origin-Opener-Policy:
 * same-origin), which cuts a popup off from the page that opened it once the
 * popup visits Google.
 *
 * Because the page reloads, what was being done ("login" or "save-shop") is
 * kept in sessionStorage with the state, and the result waits there until the
 * app is ready to use it (GoogleReturn in the root layout).
 *
 * No client secret is involved: the token is asked for directly
 * (response_type=id_token), so nothing secret lives in the app or the server.
 * Google Cloud must list this site's origin under the Web client's
 * "Authorized JavaScript origins", and the origin with a trailing slash under
 * "Authorized redirect URIs".
 */

const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';

/** Where Google sends the popup back to: this site's root. */
export function googleRedirectUri(origin: string): string {
  return `${origin.replace(/\/+$/, '')}/`;
}

export function googleAuthUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
  nonce: string;
}): string {
  const params = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    response_type: 'id_token',
    scope: 'openid email profile',
    state: input.state,
    nonce: input.nonce,
    // Always show the account list, so a shared computer can pick another account.
    prompt: 'select_account',
  });
  return `${AUTH_ENDPOINT}?${params.toString()}`;
}

export type GoogleRedirect =
  | { type: 'token'; idToken: string }
  | { type: 'cancelled' }
  | { type: 'error'; error: string };

/**
 * Reads the URL Google sent the popup back to. The state must be the one this
 * window sent, so a token meant for another sign-in is never used.
 */
export function readGoogleRedirect(url: string, expectedState: string): GoogleRedirect {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { type: 'error', error: 'bad-url' };
  }
  // The token comes back in the fragment; errors can come in either part.
  const params = new URLSearchParams(parsed.hash.replace(/^#/, ''));
  parsed.searchParams.forEach((value, key) => {
    if (!params.has(key)) params.set(key, value);
  });
  const error = params.get('error');
  if (error === 'access_denied') return { type: 'cancelled' };
  if (error) return { type: 'error', error };
  if (params.get('state') !== expectedState) return { type: 'error', error: 'state-mismatch' };
  const idToken = params.get('id_token');
  if (!idToken) return { type: 'error', error: 'no-token' };
  return { type: 'token', idToken };
}

/** A random string for state and nonce, from the browser's crypto. */
export function randomToken(bytes = 16): string {
  const values = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(values);
  return Array.from(values, (value) => value.toString(16).padStart(2, '0')).join('');
}

export type GoogleIntent = 'login' | 'save-shop';

/** What came back from Google, kept until the app can use it. */
export type GoogleReturn = { intent: GoogleIntent } & GoogleRedirect;

const PENDING_KEY = 'stocksure.googlePending';
const RETURN_KEY = 'stocksure.googleReturn';

type KeyValueStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function sessionStore(): KeyValueStore | null {
  return typeof window !== 'undefined' && window.sessionStorage ? window.sessionStorage : null;
}

/** Sends the whole page to Google's account picker. */
export function startGoogleRedirect(intent: GoogleIntent, clientId: string): void {
  const store = sessionStore();
  if (!store) throw new Error('google-redirect-unavailable');
  const state = randomToken();
  store.setItem(PENDING_KEY, JSON.stringify({ state, intent }));
  store.removeItem(RETURN_KEY);
  window.location.assign(
    googleAuthUrl({ clientId, redirectUri: googleRedirectUri(window.location.origin), state, nonce: randomToken() })
  );
}

/**
 * Run once when the page loads: if Google just sent the page back, keep the
 * result for the app and take the token out of the address bar.
 */
export function captureGoogleReturn(
  href: string = typeof window !== 'undefined' ? window.location.href : '',
  store: KeyValueStore | null = sessionStore(),
  clearAddress: () => void = () => window.history.replaceState(null, '', '/')
): void {
  if (!store) return;
  const raw = store.getItem(PENDING_KEY);
  if (!raw || !/[#?&](state|id_token|error)=/.test(href)) return;
  store.removeItem(PENDING_KEY);
  let pending: { state: string; intent: GoogleIntent };
  try {
    pending = JSON.parse(raw);
  } catch {
    return;
  }
  const result: GoogleReturn = { intent: pending.intent, ...readGoogleRedirect(href, pending.state) };
  store.setItem(RETURN_KEY, JSON.stringify(result));
  clearAddress();
}

/** The waiting Google result, if any, without using it up. */
export function peekGoogleReturn(store: KeyValueStore | null = sessionStore()): GoogleReturn | null {
  const raw = store?.getItem(RETURN_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as GoogleReturn;
  } catch {
    store?.removeItem(RETURN_KEY);
    return null;
  }
}

/** Marks the waiting Google result as used. */
export function clearGoogleReturn(store: KeyValueStore | null = sessionStore()): void {
  store?.removeItem(RETURN_KEY);
}

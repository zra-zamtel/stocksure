/**
 * "Continue with Google" in the browser. Google's sign-in page opens in a
 * popup and, after the owner picks an account, sends the popup back to this
 * site's root with an ID token in the URL fragment. The root layout hands that
 * URL back to this window (WebBrowser.maybeCompleteAuthSession) and closes the
 * popup. The server then checks the token exactly as it does for Android.
 *
 * No client secret is involved: the token is asked for directly
 * (response_type=id_token), so nothing secret lives in the app or the server.
 * Google Cloud must list this site's origin under the Web client's
 * "Authorized JavaScript origins" and "Authorized redirect URIs".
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

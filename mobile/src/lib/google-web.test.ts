import { describe, expect, it } from 'vitest';
import {
  captureGoogleReturn,
  clearGoogleReturn,
  googleAuthUrl,
  googleRedirectUri,
  peekGoogleReturn,
  randomToken,
  readGoogleRedirect,
} from './google-web';

describe('googleAuthUrl', () => {
  it('asks Google for an ID token for this site, with the account list', () => {
    const url = new URL(
      googleAuthUrl({ clientId: 'web.apps', redirectUri: 'http://localhost:8081/', state: 's1', nonce: 'n1' })
    );
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(url.searchParams.get('client_id')).toBe('web.apps');
    expect(url.searchParams.get('redirect_uri')).toBe('http://localhost:8081/');
    expect(url.searchParams.get('response_type')).toBe('id_token');
    expect(url.searchParams.get('scope')).toBe('openid email profile');
    expect(url.searchParams.get('state')).toBe('s1');
    expect(url.searchParams.get('nonce')).toBe('n1');
    expect(url.searchParams.get('prompt')).toBe('select_account');
  });
});

describe('googleRedirectUri', () => {
  it('is the site root', () => {
    expect(googleRedirectUri('https://stocksure.pages.dev')).toBe('https://stocksure.pages.dev/');
    expect(googleRedirectUri('http://localhost:8081/')).toBe('http://localhost:8081/');
  });
});

describe('readGoogleRedirect', () => {
  it('returns the token when the state matches', () => {
    expect(readGoogleRedirect('http://localhost:8081/#state=s1&id_token=abc.def.ghi', 's1')).toEqual({
      type: 'token',
      idToken: 'abc.def.ghi',
    });
  });

  it('refuses a token sent for another sign-in', () => {
    expect(readGoogleRedirect('http://localhost:8081/#state=other&id_token=abc', 's1')).toEqual({
      type: 'error',
      error: 'state-mismatch',
    });
  });

  it('treats a closed consent as cancelled', () => {
    expect(readGoogleRedirect('http://localhost:8081/?error=access_denied&state=s1', 's1')).toEqual({
      type: 'cancelled',
    });
  });

  it('passes other Google errors on', () => {
    expect(readGoogleRedirect('http://localhost:8081/#error=invalid_request', 's1')).toEqual({
      type: 'error',
      error: 'invalid_request',
    });
  });

  it('needs a token', () => {
    expect(readGoogleRedirect('http://localhost:8081/#state=s1', 's1')).toEqual({ type: 'error', error: 'no-token' });
  });
});

describe('randomToken', () => {
  it('is hex and differs each time', () => {
    const a = randomToken();
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(randomToken()).not.toBe(a);
  });
});

function memoryStore() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
}

describe('captureGoogleReturn', () => {
  it('keeps the token and what it was for, and clears the address bar', () => {
    const store = memoryStore();
    store.setItem('stocksure.googlePending', JSON.stringify({ state: 's1', intent: 'save-shop' }));
    let cleared = false;
    captureGoogleReturn('https://x.pages.dev/#state=s1&id_token=tok', store, () => {
      cleared = true;
    });
    expect(cleared).toBe(true);
    expect(peekGoogleReturn(store)).toEqual({ intent: 'save-shop', type: 'token', idToken: 'tok' });
    expect(store.getItem('stocksure.googlePending')).toBeNull();
    clearGoogleReturn(store);
    expect(peekGoogleReturn(store)).toBeNull();
  });

  it('ignores a page load that is not a return from Google', () => {
    const store = memoryStore();
    store.setItem('stocksure.googlePending', JSON.stringify({ state: 's1', intent: 'login' }));
    captureGoogleReturn('https://x.pages.dev/sign-in', store, () => {
      throw new Error('should not clear');
    });
    expect(peekGoogleReturn(store)).toBeNull();
    expect(store.getItem('stocksure.googlePending')).not.toBeNull();
  });

  it('ignores a token nobody asked for', () => {
    const store = memoryStore();
    captureGoogleReturn('https://x.pages.dev/#state=s1&id_token=tok', store, () => undefined);
    expect(peekGoogleReturn(store)).toBeNull();
  });

  it('keeps a state mismatch as an error', () => {
    const store = memoryStore();
    store.setItem('stocksure.googlePending', JSON.stringify({ state: 's1', intent: 'login' }));
    captureGoogleReturn('https://x.pages.dev/#state=evil&id_token=tok', store, () => undefined);
    expect(peekGoogleReturn(store)).toEqual({ intent: 'login', type: 'error', error: 'state-mismatch' });
  });
});

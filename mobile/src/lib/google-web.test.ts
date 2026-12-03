import { describe, expect, it } from 'vitest';
import { googleAuthUrl, googleRedirectUri, randomToken, readGoogleRedirect } from './google-web';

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

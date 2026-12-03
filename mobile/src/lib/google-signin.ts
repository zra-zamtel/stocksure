import { isRunningInExpoGo } from 'expo';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';
import { googleAuthUrl, googleRedirectUri, randomToken, readGoogleRedirect } from './google-web';

/**
 * "Continue with Google": saving the shop online, or signing in to a saved
 * one. On Android, Credential Manager (through react-native-nitro-google-signin)
 * shows the account picker; in the browser, Google's page opens in a popup
 * (see google-web.ts). Both hand back a Google ID token whose audience is the
 * Web client ID, and the server checks it the same way.
 *
 * Android needs a development or EAS build: the native module is not in Expo
 * Go, so it is loaded only when used.
 */

/** The StockSure project's Web client ID (not a secret). */
export const GOOGLE_WEB_CLIENT_ID =
  process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim() ||
  '710665168517-gs513tk7g35370l41pk9giu3ct27gcfa.apps.googleusercontent.com';

/**
 * Whether this build can show Google's account picker: the browser, and
 * Android development or release builds. Expo Go has no native module for it,
 * and iOS is not set up yet.
 */
export const GOOGLE_SIGN_IN_AVAILABLE =
  Platform.OS === 'web' || (Platform.OS === 'android' && !isRunningInExpoGo());

export type GoogleSignInProblem =
  /** Not on this build (Expo Go, iOS for now). */
  | 'unavailable'
  /** The browser blocked Google's popup. */
  | 'popup-blocked'
  /** Google Play services missing or out of date. */
  | 'no-play-services'
  /** Package name, SHA-1 or client ID do not match the Google Cloud setup. */
  | 'misconfigured'
  | 'failed';

export class GoogleSignInFailure extends Error {
  constructor(public readonly problem: GoogleSignInProblem, message?: string) {
    super(message ?? `google-${problem}`);
    this.name = 'GoogleSignInFailure';
  }
}

type Module = typeof import('react-native-nitro-google-signin');

let loaded: Module | null = null;
let configured = false;

function load(): Module {
  if (!GOOGLE_SIGN_IN_AVAILABLE) throw new GoogleSignInFailure('unavailable');
  if (!loaded) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      loaded = require('react-native-nitro-google-signin') as Module;
    } catch {
      throw new GoogleSignInFailure('unavailable');
    }
  }
  if (!configured) {
    loaded.GoogleOneTapSignIn.configure({ webClientId: GOOGLE_WEB_CLIENT_ID });
    configured = true;
  }
  return loaded;
}

/**
 * Asks the owner to pick a Google account. Returns its ID token, or null when
 * they close the picker. Throws GoogleSignInFailure for anything else.
 */
export async function pickGoogleAccount(): Promise<string | null> {
  if (Platform.OS === 'web') return pickGoogleAccountInBrowser();
  const google = load();
  const { GoogleOneTapSignIn, isCancelledResponse, isErrorWithCode, isNoSavedCredentialFoundResponse, isSuccessResponse, statusCodes } =
    google;
  try {
    await GoogleOneTapSignIn.checkPlayServices();
    // A saved account first, then the account picker, then the full sign-in.
    let response = await GoogleOneTapSignIn.signIn();
    if (isNoSavedCredentialFoundResponse(response)) response = await GoogleOneTapSignIn.createAccount();
    if (isNoSavedCredentialFoundResponse(response)) response = await GoogleOneTapSignIn.presentExplicitSignIn();
    if (isCancelledResponse(response)) return null;
    if (isSuccessResponse(response) && response.data.idToken) return response.data.idToken;
    throw new GoogleSignInFailure('failed');
  } catch (cause) {
    if (cause instanceof GoogleSignInFailure) throw cause;
    if (isErrorWithCode(cause)) {
      if (cause.code === statusCodes.SIGN_IN_CANCELLED) return null;
      if (cause.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) throw new GoogleSignInFailure('no-play-services');
      if (cause.code === statusCodes.DEVELOPER_ERROR) throw new GoogleSignInFailure('misconfigured');
    }
    throw new GoogleSignInFailure('failed', cause instanceof Error ? cause.message : undefined);
  }
}

async function pickGoogleAccountInBrowser(): Promise<string | null> {
  if (typeof window === 'undefined') throw new GoogleSignInFailure('unavailable');
  const redirectUri = googleRedirectUri(window.location.origin);
  const state = randomToken();
  const url = googleAuthUrl({ clientId: GOOGLE_WEB_CLIENT_ID, redirectUri, state, nonce: randomToken() });
  let result: WebBrowser.WebBrowserAuthSessionResult;
  try {
    result = await WebBrowser.openAuthSessionAsync(url, redirectUri);
  } catch (cause) {
    if ((cause as { code?: string })?.code === 'ERR_WEB_BROWSER_BLOCKED') throw new GoogleSignInFailure('popup-blocked');
    throw new GoogleSignInFailure('failed', cause instanceof Error ? cause.message : undefined);
  }
  if (result.type !== 'success') return null;
  const redirect = readGoogleRedirect(result.url, state);
  if (redirect.type === 'cancelled') return null;
  if (redirect.type === 'error') {
    // redirect_uri_mismatch and origin errors mean Google Cloud does not list this site yet.
    throw new GoogleSignInFailure(
      /redirect|origin|unauthorized_client|invalid_client/.test(redirect.error) ? 'misconfigured' : 'failed',
      redirect.error
    );
  }
  return redirect.idToken;
}

/** Forgets the picked account on this phone, so the next save asks again. */
export async function forgetGoogleAccount(): Promise<void> {
  if (Platform.OS === 'web') return; // The browser asks every time (prompt=select_account).
  try {
    await load().GoogleOneTapSignIn.signOut();
  } catch {
    // Nothing to forget, or no module on this build.
  }
}

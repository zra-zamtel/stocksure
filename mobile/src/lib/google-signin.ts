import { isRunningInExpoGo } from 'expo';
import { Platform } from 'react-native';
import { type ApiErrorCode, ApiError } from './api';
import { startGoogleRedirect, type GoogleIntent } from './google-web';

/**
 * "Continue with Google": saving the shop online, or signing in to a saved
 * one. On Android, Credential Manager (through react-native-nitro-google-signin)
 * shows the account picker; in the browser the whole page goes to Google and
 * comes back (see google-web.ts). Both hand back a Google ID token whose audience is the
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

/** The browser left for Google's page; the result arrives after it comes back. */
export const GOOGLE_REDIRECTING = Symbol('google-redirecting');

/**
 * Asks the owner to pick a Google account. Returns its ID token, or null when
 * they close the picker. In the browser the page goes to Google instead and
 * this returns GOOGLE_REDIRECTING. Throws GoogleSignInFailure for anything else.
 */
export async function pickGoogleAccount(intent: GoogleIntent): Promise<string | null | typeof GOOGLE_REDIRECTING> {
  if (Platform.OS === 'web') {
    try {
      startGoogleRedirect(intent, GOOGLE_WEB_CLIENT_ID);
    } catch {
      throw new GoogleSignInFailure('unavailable');
    }
    return GOOGLE_REDIRECTING;
  }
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

/** Turns Google's error from the redirect into the failure the screens explain. */
export function googleRedirectFailure(error: string): GoogleSignInFailure {
  // redirect_uri_mismatch and origin errors mean Google Cloud does not list this site yet.
  return new GoogleSignInFailure(
    /redirect|origin|unauthorized_client|invalid_client/.test(error) ? 'misconfigured' : 'failed',
    error
  );
}

const PROBLEMS: readonly GoogleSignInProblem[] = ['unavailable', 'no-play-services', 'misconfigured', 'failed'];

/**
 * A Google result that failed after the browser came back is shown on the
 * screen it started from, which gets the error as a route parameter.
 */
export function googleErrorParam(cause: unknown): string {
  if (cause instanceof GoogleSignInFailure) return cause.problem;
  if (cause instanceof ApiError) return cause.code;
  return 'failed';
}

export function googleErrorFromParam(param: string): GoogleSignInFailure | ApiError {
  return (PROBLEMS as readonly string[]).includes(param)
    ? new GoogleSignInFailure(param as GoogleSignInProblem)
    : new ApiError(param as ApiErrorCode, '');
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

import { isRunningInExpoGo } from 'expo';
import { Platform } from 'react-native';

/**
 * "Continue with Google" for saving the shop online. Android's Credential
 * Manager (through react-native-nitro-google-signin) shows the account
 * picker and hands back a Google ID token, which the server checks before it
 * creates the account. The token's audience is the Web client ID.
 *
 * Needs a development or EAS build: the native module is not in Expo Go or
 * the browser, so it is loaded only when used, and only on Android.
 */

/** The StockSure project's Web client ID (not a secret). */
export const GOOGLE_WEB_CLIENT_ID =
  process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim() ||
  '710665168517-gs513tk7g35370l41pk9giu3ct27gcfa.apps.googleusercontent.com';

/**
 * Whether this build can show Google's account picker: Android development or
 * release builds. Expo Go has no native module for it, and the browser and iOS
 * are not set up yet.
 */
export const GOOGLE_SIGN_IN_AVAILABLE =
  Platform.OS === 'android' && !isRunningInExpoGo();

export type GoogleSignInProblem =
  /** Not on this build (Expo Go, the browser, iOS for now). */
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

/**
 * Asks the owner to pick a Google account. Returns its ID token, or null when
 * they close the picker. Throws GoogleSignInFailure for anything else.
 */
export async function pickGoogleAccount(): Promise<string | null> {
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

/** Forgets the picked account on this phone, so the next save asks again. */
export async function forgetGoogleAccount(): Promise<void> {
  try {
    await load().GoogleOneTapSignIn.signOut();
  } catch {
    // Nothing to forget, or no module on this build.
  }
}

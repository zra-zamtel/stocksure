import Storage from 'expo-sqlite/kv-store';
import {
  clearEmailPending,
  markEmailPending,
  readEmailPending,
  type EmailPending,
} from '@/lib/email-verify-store';
import { pendingCount, rememberShopOwnerId, restoreFromServer, shopOwnerId } from '@/db/sync';
import { wipeLocalShop } from '@/db/wipe';
import { markHandedOver } from '@/lib/hand-over-store';
import { NOTIFICATION_STORAGE_KEYS } from '@/notifications/store';
import { SecretStore as SecureStore } from './secret-store';
import { useSQLiteContext } from 'expo-sqlite';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  can as roleCan,
  newId,
  isValidPhone,
  normalisePhone,
  type Permission,
  type ProfileId,
  type Role,
} from '@/core';
import {
  completeOnboarding,
  createOwner,
  getOnboardingState,
  getOwner,
  listIdentities,
  listStaff,
  markStaffFirstSignIn,
  rekeyOwner,
  saveShopDetails,
  updateOwnerPhone,
  updateOwnerPinHash,
  upsertOwnerFromServer,
  upsertStaffFromServer,
  type OnboardingState,
  type OwnerRecord,
} from '@/db/repos';
import {
  ApiError,
  changeEmailOnServer,
  deleteAccountOnServer,
  confirmPinResetOnServer,
  loginOwnerOnServer,
  refreshDeviceTokenOnServer,
  registerOwnerOnServer,
  confirmPasswordResetOnServer,
  requestEmailCodeOnServer,
  requestPasswordResetOnServer,
  requestPinResetOnServer,
  setOwnerDevicePinOnServer,
  signInWithGoogleOnServer,
  loginWithGoogleOnServer,
  verifyEmailCodeOnServer,
  verifyStaffSignInOnServer,
  type EmailChangeResult,
  type EmailCodeRequestResult,
  type OwnerSession,
  type PinResetRequestResult,
} from '@/lib/api';
import { GOOGLE_REDIRECTING, pickGoogleAccount } from '@/lib/google-signin';
import { hashPin, verifyPin } from '@/lib/pin';
import { forgetPinLengths, rememberPinLength, renamePinLength } from '@/lib/pin-length';
import { clearPinGuard, pinGuardStatus, recordWrongPin, type GuardStatus } from '@/lib/pin-guard';

export type SessionUser = {
  id: string;
  name: string;
  phone: string;
  role: Role;
};

export type OnboardingRoute = '/onboarding/shop' | '/onboarding/finish';

/**
 * `onVerified` runs once the PIN or code is known to be right and before the
 * session changes (which swaps the screen), so the screen can show it went
 * green first. It is awaited.
 */
export type Verified = { onVerified?: () => Promise<void> | void };

type SignInResult =
  | 'ok'
  | 'wrong-pin'
  | 'no-account'
  | 'ambiguous-pin'
  | 'first-sign-in-offline'
  | 'locked-out'
  /** The owner's PIN was one-time; the staff member must choose their own. */
  | 'choose-pin'
  /** Too many wrong PINs: wait before trying again. */
  | 'pin-locked'
  /** Far too many wrong PINs: this phone needs the owner's email sign-in. */
  | 'online-required';

/** A staff member who signed in with the owner's one-time PIN. */
export type StaffPinChange = { phone: string; pin: string; name: string };

export type PendingOwner = {
  owner: OwnerSession['owner'];
  deviceToken: string;
  refresh?: string;
};

type AuthValue = {
  status: 'loading' | 'ready' | 'error';
  error: string | null;
  user: SessionUser | null;
  /** Enough to welcome the owner back without keeping the PIN hash in memory. */
  ownerPreview: { name: string; phone: string; email?: string } | null;
  /** The owner row, kept for screens that predate staff accounts. */
  hasOwner: boolean;
  /** Anyone who can unlock this phone: the owner or a staff member. */
  hasAccount: boolean;
  hasShop: boolean;
  /** An owner restored a phone account but the shop data has not arrived yet. */
  shopRestorePending: boolean;
  /** Set until a new owner types the 6-digit code emailed at sign-up. */
  emailPending: EmailPending | null;
  /**
   * Pulls the shop from the server onto a phone that has none. Afterwards the
   * phone either has the shop or, when the server holds none yet, carries on
   * with owner setup. Throws when the server cannot be reached.
   */
  restoreShop: () => Promise<void>;
  /** Email login succeeded; this phone still needs a local PIN. */
  pendingOwner: PendingOwner | null;
  /** Bearer token for owner-only online calls such as adding staff. */
  deviceToken: string | null;
  /**
   * Swaps the stored refresh key for a new device key after a 401. Returns the
   * new key, or null when the session is truly over and only an email sign-in
   * can reconnect the phone. Throws ApiError('offline') when there is no signal.
   */
  renewDeviceToken: () => Promise<string | null>;
  onboardingComplete: boolean;
  nextOnboardingRoute: OnboardingRoute;
  /** The one permission check used by controls, actions and route guards. */
  can: (permission: Permission) => boolean;
  /**
   * Setup's "Your shop" step: creates the shop and its owner on this phone,
   * with no server call, and signs the owner in. The shop works at once;
   * saving it online comes later (saveShopOnline).
   */
  createShopOnPhone: (input: {
    shopName: string;
    town: string;
    profileId: ProfileId;
    language: 'en' | 'ny';
    usesBarcodes: boolean;
    name: string;
    phone: string;
    pin: string;
  }) => Promise<void>;
  /**
   * "Save your shop": registers the owner already on this phone online, with
   * the same owner ID, so everything recorded so far can upload. The emailed
   * code confirms the address afterwards.
   */
  saveShopOnline: (input: { email: string; password: string }) => Promise<void>;
  /** "Save your shop" with Google. 'cancelled' when the owner closed the account picker. */
  /** In the browser the page goes to Google ('redirecting'); the root layout finishes with the returned token. */
  saveShopWithGoogle: (returnedToken?: string) => Promise<'saved' | 'cancelled' | 'redirecting'>;
  /** Before the shop is saved: gives the owner another phone number. */
  changeUnsavedPhone: (phone: string) => Promise<void>;
  /**
   * Before the shop is saved: clears this phone's shop and everything in it,
   * so the owner can sign in to a shop that is already online. No PIN: the
   * owner is signed in, and the screen asks first.
   */
  discardUnsavedShop: () => Promise<void>;
  signIn: (pin: string, options?: Verified) => Promise<SignInResult>;
  /** How long the PIN stays locked after wrong tries, and whether email sign-in is now required. */
  pinLock: () => Promise<GuardStatus>;
  /** A staff member's first sign-in on a phone that does not know them yet. */
  signInStaff: (input: { phone: string; pin: string; newPin?: string }) => Promise<'ok' | 'choose-pin'>;
  /** Set while a staff member must replace the owner's one-time PIN. */
  staffPinChange: StaffPinChange | null;
  cancelStaffPinChange: () => void;
  beginOwnerLogin: (input: { email: string; password: string }) => Promise<void>;
  /**
   * Signs in with Google to a shop already saved online with that address;
   * this phone then needs a PIN. 'cancelled' when the account picker closed;
   * 'redirecting' when the browser went to Google (see GoogleReturn).
   */
  beginOwnerGoogleLogin: (returnedToken?: string) => Promise<'signed-in' | 'cancelled' | 'redirecting'>;
  /** Signs in with the emailed confirmation code; this phone then needs a PIN. */
  beginOwnerEmailCode: (input: { email: string; code: string }, options?: Verified) => Promise<void>;
  /** Confirms the email of the owner already signed in on this phone. */
  confirmOwnerEmail: (input: { email: string; code: string }, options?: Verified) => Promise<void>;
  requestOwnerEmailCode: (email: string, phone?: string) => Promise<EmailCodeRequestResult>;
  /**
   * Fixes a mistyped sign-up email before it is confirmed and emails a fresh
   * code to the new address. This phone then remembers the new address.
   */
  changeOwnerEmail: (email: string) => Promise<EmailChangeResult>;
  /**
   * Reconnects this phone to the owner's online account with an emailed code,
   * without leaving the current screen or setting a new PIN. Throws
   * OwnerMismatchError when the code belongs to a different owner account.
   */
  connectOwnerDevice: (input: { email: string; code: string }, options?: Verified) => Promise<string>;
  requestOwnerPasswordReset: (email: string) => Promise<EmailCodeRequestResult>;
  /** Sets a new password with the emailed code; this phone then needs a PIN. */
  beginOwnerPasswordReset: (input: { email: string; code: string; password: string }) => Promise<void>;
  completeDeviceSetup: (input: { pin: string }) => Promise<void>;
  cancelOwnerLogin: () => void;
  requestPinResetCode: () => Promise<PinResetRequestResult>;
  resetPin: (input: { code: string; pin: string }) => Promise<void>;
  signOut: () => void;
  /**
   * Clears this phone for someone else, after the owner's PIN. Refuses while
   * any change is still waiting to upload, because those would be lost.
   * Everything already uploaded stays on the owner's account.
   */
  handOverPhone: (pin: string, options?: { discardUnsaved?: boolean }) => Promise<void>;
  /**
   * Deletes the owner's online account after their PIN, then clears this
   * phone. Refuses while changes wait to upload: the tax record must be whole.
   */
  deleteAccount: (pin: string) => Promise<void>;
  refresh: () => Promise<void>;
};

/** Hand-over refused: 'pin' for a wrong owner PIN, 'pending' while changes wait to upload. */
export class HandOverError extends Error {
  constructor(public readonly reason: 'pin' | 'pending' | 'not-owner') {
    super(`hand-over-${reason}`);
    this.name = 'HandOverError';
  }
}

/** The staff member works for another owner's shop than the one on this phone. */
export class StaffWrongShopError extends Error {
  constructor(public readonly otherOwnerName: string) {
    super('staff-wrong-shop');
    this.name = 'StaffWrongShopError';
  }
}

/** The emailed code is valid but signs in a different owner than this phone's. */
export class OwnerMismatchError extends Error {
  constructor() {
    super('owner-mismatch');
    this.name = 'OwnerMismatchError';
  }
}

const emptyOnboarding: OnboardingState = {
  hasShop: false,
  onboardingComplete: false,
  hasProducts: false,
};

const RESTORE_KEY = 'stocksure.shopRestorePending';

function readRestorePending(): boolean {
  try {
    return Storage.getItemSync(RESTORE_KEY) === '1';
  } catch {
    return false;
  }
}

function storeRestorePending(pending: boolean): void {
  try {
    if (pending) Storage.setItemSync(RESTORE_KEY, '1');
    else Storage.removeItemSync(RESTORE_KEY);
  } catch {
    // The in-memory flag still drives this run.
  }
}

const DEVICE_TOKEN_KEY = 'stocksure.deviceToken';
const REFRESH_TOKEN_KEY = 'stocksure.refreshToken';

/** The access key lasts hours; the refresh key (when the server sent one) renews it. */
async function storeDeviceToken(token: string, refresh?: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(DEVICE_TOKEN_KEY, token);
    if (refresh) await SecureStore.setItemAsync(REFRESH_TOKEN_KEY, refresh);
  } catch {
    // Without secure storage, online calls work until the app closes.
  }
}

/**
 * Everything this phone keeps outside SQLite about the shop and its people.
 * Language and theme stay: they describe the phone, not the shop.
 */
const SHOP_STORAGE_KEYS = [
  RESTORE_KEY,
  'stocksure.emailPending',
  'stocksure.pinGuard',
  'stocksure.start.reconcile',
  'stocksure.start.tax',
  'stocksure.start.hidden',
  'stocksure.setup.profile',
  'stocksure.setup.openSell',
  'stocksure.saveShop.hiddenOn',
  // Alert switches, the one-time Home card and which low items were announced.
  ...NOTIFICATION_STORAGE_KEYS,
];

async function forgetShopOutsideDatabase(): Promise<void> {
  for (const key of SHOP_STORAGE_KEYS) {
    try {
      Storage.removeItemSync(key);
    } catch {
      // A key that cannot be removed is reset by the next owner's setup.
    }
  }
  for (const key of [DEVICE_TOKEN_KEY, REFRESH_TOKEN_KEY]) {
    try {
      await SecureStore.deleteItemAsync(key);
    } catch {
      // Without secure storage nothing was kept there.
    }
  }
}

async function readRefreshToken(): Promise<string | null> {
  try {
    return (await SecureStore.getItemAsync(REFRESH_TOKEN_KEY)) ?? null;
  } catch {
    return null;
  }
}

async function readDeviceToken(): Promise<string | null> {
  try {
    return (await SecureStore.getItemAsync(DEVICE_TOKEN_KEY)) ?? null;
  } catch {
    return null;
  }
}

const AuthContext = createContext<AuthValue | null>(null);

/**
 * A new shop and its owner are made on the phone, with no internet; saving the
 * shop online comes after the first sale and registers that same owner, so
 * everything recorded before uploads under it. The PIN unlocks the phone in
 * airplane mode. Staff work the same way; their first sign-in on a phone is
 * checked online before the local row is trusted.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const db = useSQLiteContext();
  const [status, setStatus] = useState<AuthValue['status']>('loading');
  const [error, setError] = useState<string | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [ownerPreview, setOwnerPreview] = useState<AuthValue['ownerPreview']>(null);
  const [hasAccount, setHasAccount] = useState(false);
  const [hasShop, setHasShop] = useState(false);
  // Whether any staff member exists; an owner with none records their own sales.
  const [hasStaff, setHasStaff] = useState(false);
  const [staffPinChange, setStaffPinChange] = useState<StaffPinChange | null>(null);
  const [shopRestorePending, setShopRestorePending] = useState(false);
  const [emailPending, setEmailPending] = useState<EmailPending | null>(readEmailPending);
  const [pendingOwner, setPendingOwner] = useState<PendingOwner | null>(null);
  const [deviceToken, setDeviceToken] = useState<string | null>(null);
  const [onboarding, setOnboarding] = useState<OnboardingState>(emptyOnboarding);
  const refresh = useCallback(async () => {
    try {
      const [owner, identities, state, staff] = await Promise.all([
        getOwner(db),
        listIdentities(db),
        getOnboardingState(db),
        listStaff(db),
      ]);
      setHasStaff(staff.some((person) => person.role === 'staff'));
      setOwnerPreview(
        owner ? { name: owner.name, phone: owner.phone, email: owner.email } : null
      );
      setDeviceToken(owner ? await readDeviceToken() : null);
      setHasAccount(identities.length > 0);
      setHasShop(state.hasShop);
      if (state.hasShop) {
        // The shop is here, so any "waiting for restore" flag is finished.
        storeRestorePending(false);
        setShopRestorePending(false);
      } else {
        setShopRestorePending(readRestorePending());
      }
      setOnboarding(state);
      setStatus('ready');
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not read the local database');
      setStatus('error');
    }
  }, [db]);

  useEffect(() => {
    // The first read is the external-system sync this effect exists for. The
    // linter cannot see that refresh() only sets state after its async reads.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh]);

  const createShopOnPhone = useCallback(
    async (input: {
      shopName: string;
      town: string;
      profileId: ProfileId;
      language: 'en' | 'ny';
      usesBarcodes: boolean;
      name: string;
      phone: string;
      pin: string;
    }) => {
      const phone = normalisePhone(input.phone);
      const pinHash = await hashPin(input.pin);
      // The shop first: saving it again updates the same row, so if the app
      // dies before the owner exists, setup simply runs this step again.
      await saveShopDetails(db, {
        name: input.shopName,
        town: input.town,
        profileId: input.profileId,
        language: input.language,
        usesBarcodes: input.usesBarcodes,
      });
      const owner = await createOwner(db, {
        id: newId('owner'),
        name: input.name.trim(),
        phone,
        pinHash,
      });
      rememberPinLength(owner.id, input.pin.length);
      setOwnerPreview({ name: owner.name, phone: owner.phone, email: owner.email });
      setUser({ id: owner.id, name: owner.name, phone: owner.phone, role: 'owner' });
      await refresh();
    },
    [db, refresh]
  );

  /**
   * The phone's owner now has an online account. The server numbers its
   * owners itself, so take its id everywhere before the first upload: then
   * reconnecting, staff sign-in and email sign-in on this phone all recognise
   * the same owner. Returns the email the account uses.
   */
  const adoptOnlineAccount = useCallback(
    async (owner: OwnerRecord, session: OwnerSession, email: string) => {
      const serverId = String(session.owner.id);
      await rekeyOwner(db, owner.id, serverId);
      const saved = session.owner.email ?? email;
      await upsertOwnerFromServer(db, {
        id: serverId,
        name: owner.name,
        phone: owner.phone,
        email: saved,
        pinHash: owner.pinHash,
      });
      renamePinLength(owner.id, serverId);
      await storeDeviceToken(session.deviceToken, session.refresh);
      setDeviceToken(session.deviceToken);
      setUser((current) => (current && current.id === owner.id ? { ...current, id: serverId } : current));
      setOwnerPreview({ name: owner.name, phone: owner.phone, email: saved });
      return saved;
    },
    [db]
  );

  const saveShopOnline = useCallback(
    async (input: { email: string; password: string }) => {
      const owner = await getOwner(db);
      if (!owner) throw new Error('No owner account is stored on this phone');
      const email = input.email.trim().toLowerCase();

      // The phone's own owner ID goes up, so a retry after a lost response gets
      // the same account back and every queued row belongs to it.
      const session = await registerOwnerOnServer({
        id: owner.id,
        name: owner.name,
        phone: owner.phone,
        email,
        password: input.password,
        pinHash: owner.pinHash,
      });
      const saved = await adoptOnlineAccount(owner, session, email);
      // Older servers do not say; they always attempted the email.
      markEmailPending(saved, session.verificationSent !== false);
      setEmailPending({ email: saved, sent: session.verificationSent !== false });
    },
    [adoptOnlineAccount, db]
  );

  const saveShopWithGoogle = useCallback(async (returnedToken?: string): Promise<'saved' | 'cancelled' | 'redirecting'> => {
    const owner = await getOwner(db);
    if (!owner) throw new Error('No owner account is stored on this phone');
    const idToken = returnedToken ?? (await pickGoogleAccount('save-shop'));
    if (idToken === GOOGLE_REDIRECTING) return 'redirecting';
    if (!idToken) return 'cancelled';
    const session = await signInWithGoogleOnServer({
      idToken,
      id: owner.id,
      name: owner.name,
      phone: owner.phone,
      pinHash: owner.pinHash,
    });
    // Google has already proved the address: no emailed code to type.
    await adoptOnlineAccount(owner, session, session.owner.email ?? '');
    return 'saved';
  }, [adoptOnlineAccount, db]);

  const changeUnsavedPhone = useCallback(
    async (input: string) => {
      const owner = await getOwner(db);
      if (!owner || owner.email) throw new Error('Only a shop not yet saved online can change its number here');
      if (!isValidPhone(input)) throw new Error('phone-invalid');
      const phone = normalisePhone(input);
      await updateOwnerPhone(db, owner.id, phone);
      setOwnerPreview({ name: owner.name, phone, email: owner.email });
      setUser((current) => (current && current.id === owner.id ? { ...current, phone } : current));
    },
    [db]
  );

  const signIn = useCallback(
    async (pin: string, options?: Verified): Promise<SignInResult> => {
      const identities = await listIdentities(db);
      if (identities.length === 0) return 'no-account';

      // Too many wrong PINs in a row lock the PIN, so it cannot be guessed. A
      // shop never saved online has no account to unlock it with, so it only waits.
      const owner = await getOwner(db);
      const mode = owner && !owner.email ? 'offline' : 'online';
      const guard = await pinGuardStatus(mode);
      if (guard.requiresOnline) return 'online-required';
      if (guard.remainingMs > 0) return 'pin-locked';
      const wrongPin = async (): Promise<SignInResult> => {
        const after = await recordWrongPin(mode);
        if (after.requiresOnline) return 'online-required';
        return after.remainingMs > 0 ? 'pin-locked' : 'wrong-pin';
      };

      const matches = [];
      for (const identity of identities) {
        if (await verifyPin(pin, identity.pinHash)) matches.push(identity);
      }
      if (matches.length === 0) return wrongPin();
      if (matches.length > 1) return 'ambiguous-pin';

      const matched = matches[0];
      if (matched.role === 'staff' && !matched.firstSignedInAt) {
        try {
          // The scope sheet makes this the one online moment for a staff
          // member. After it succeeds the local flag lets later sign-ins work
          // in airplane mode.
          const server = await verifyStaffSignInOnServer(matched.phone, pin);
          if (server.mustChangePin) {
            setStaffPinChange({ phone: matched.phone, pin, name: matched.name });
            return 'choose-pin';
          }
          await markStaffFirstSignIn(db, matched.id);
        } catch (cause) {
          if (cause instanceof ApiError && cause.code === 'offline') {
            return 'first-sign-in-offline';
          }
          if (cause instanceof ApiError && cause.code === 'unauthorized') {
            return wrongPin();
          }
          if (cause instanceof ApiError && cause.code === 'too-many-attempts') {
            return 'locked-out';
          }
          throw cause;
        }
      }

      clearPinGuard();
      rememberPinLength(matched.id, pin.length);
      await options?.onVerified?.();
      setUser({ id: matched.id, name: matched.name, phone: matched.phone, role: matched.role });
      await refresh();
      return 'ok';
    },
    [db, refresh]
  );

  const pinLock = useCallback(async () => {
    const owner = await getOwner(db);
    return pinGuardStatus(owner && !owner.email ? 'offline' : 'online');
  }, [db]);

  const signInStaff = useCallback(
    async (input: { phone: string; pin: string; newPin?: string }): Promise<'ok' | 'choose-pin'> => {
      const phone = normalisePhone(input.phone);
      // The PIN this phone will keep: the staff member's own once chosen.
      const finalPin = input.newPin ?? input.pin;

      // Two people on one phone must have different PINs, or a later PIN-only
      // sign-in cannot tell them apart. Checked before the server changes it.
      if (input.newPin) {
        const identities = await listIdentities(db);
        for (const identity of identities) {
          if (identity.phone !== phone && (await verifyPin(finalPin, identity.pinHash))) {
            throw new Error('That PIN already unlocks someone else on this phone. Choose another.');
          }
        }
      }

      const server = await verifyStaffSignInOnServer(phone, input.pin, input.newPin);
      // This phone holds one shop. A staff member of another shop must not
      // sign in here: their sales would be recorded and uploaded as this shop's.
      const expectedOwner = await shopOwnerId(db);
      if (expectedOwner && server.owner.id && server.owner.id !== expectedOwner) {
        throw new StaffWrongShopError(server.owner.name);
      }
      if (server.mustChangePin) {
        setStaffPinChange({ phone, pin: input.pin, name: server.staff.name });
        return 'choose-pin';
      }

      const identities = await listIdentities(db);
      for (const identity of identities) {
        if (identity.id !== server.staff.id && (await verifyPin(finalPin, identity.pinHash))) {
          throw new Error('That PIN already unlocks someone else on this phone. Choose another.');
        }
      }

      const pinHash = await hashPin(finalPin);
      const staff = await upsertStaffFromServer(db, {
        id: server.staff.id,
        name: server.staff.name,
        phone: server.staff.phone,
        pinHash,
      });
      await markStaffFirstSignIn(db, staff.id);
      if (!expectedOwner && server.owner.id) await rememberShopOwnerId(db, server.owner.id);
      setStaffPinChange(null);
      clearPinGuard();
      rememberPinLength(staff.id, finalPin.length);
      setUser({ id: staff.id, name: staff.name, phone: staff.phone, role: 'staff' });
      setStatus('ready');
      setError(null);
      await refresh();
      return 'ok';
    },
    [db, refresh]
  );

  const beginOwnerLogin = useCallback(
    async (input: { email: string; password: string }) => {
      const session = await loginOwnerOnServer({
        email: input.email.trim().toLowerCase(),
        password: input.password,
      });
      // A password sign-in only succeeds for a confirmed email.
      clearEmailPending();
      setEmailPending(null);
      setPendingOwner({ owner: session.owner, deviceToken: session.deviceToken, refresh: session.refresh });
      setStatus('ready');
      setError(null);
    },
    []
  );

  const startOwnerSession = useCallback((session: OwnerSession) => {
    // Any accepted code proves the inbox, so the email is confirmed now.
    clearEmailPending();
    setEmailPending(null);
    setPendingOwner({ owner: session.owner, deviceToken: session.deviceToken, refresh: session.refresh });
    setStatus('ready');
    setError(null);
  }, []);

  const beginOwnerGoogleLogin = useCallback(async (returnedToken?: string): Promise<'signed-in' | 'cancelled' | 'redirecting'> => {
    const idToken = returnedToken ?? (await pickGoogleAccount('login'));
    if (idToken === GOOGLE_REDIRECTING) return 'redirecting';
    if (!idToken) return 'cancelled';
    startOwnerSession(await loginWithGoogleOnServer(idToken));
    return 'signed-in';
  }, [startOwnerSession]);

  const requestOwnerEmailCode = useCallback(
    async (email: string, phone?: string) =>
      requestEmailCodeOnServer(email.trim().toLowerCase(), phone),
    []
  );

  const beginOwnerEmailCode = useCallback(
    async (input: { email: string; code: string }, options?: Verified) => {
      const session = await verifyEmailCodeOnServer(input.email.trim().toLowerCase(), input.code);
      await options?.onVerified?.();
      startOwnerSession(session);
    },
    [startOwnerSession]
  );

  const confirmOwnerEmail = useCallback(
    async (input: { email: string; code: string }, options?: Verified) => {
      const session = await verifyEmailCodeOnServer(input.email.trim().toLowerCase(), input.code);
      await options?.onVerified?.();
      clearEmailPending();
      setEmailPending(null);
      // The code also returns a fresh device key. Keep it when it is for the
      // owner on this phone, so online actions work without another sign-in.
      const owner = await getOwner(db);
      if (owner && owner.id === session.owner.id) {
        await storeDeviceToken(session.deviceToken, session.refresh);
        setDeviceToken(session.deviceToken);
      }
    },
    [db]
  );

  const connectOwnerDevice = useCallback(
    async (input: { email: string; code: string }, options?: Verified) => {
      const session = await verifyEmailCodeOnServer(input.email.trim().toLowerCase(), input.code);
      const owner = await getOwner(db);
      if (!owner || owner.id !== session.owner.id) throw new OwnerMismatchError();
      await options?.onVerified?.();
      clearEmailPending();
      setEmailPending(null);
      await storeDeviceToken(session.deviceToken, session.refresh);
      setDeviceToken(session.deviceToken);
      return session.deviceToken;
    },
    [db]
  );

  const requestOwnerPasswordReset = useCallback(
    async (email: string) => requestPasswordResetOnServer(email.trim().toLowerCase()),
    []
  );

  const beginOwnerPasswordReset = useCallback(
    async (input: { email: string; code: string; password: string }) => {
      startOwnerSession(
        await confirmPasswordResetOnServer({
          email: input.email.trim().toLowerCase(),
          code: input.code,
          password: input.password,
        })
      );
    },
    [startOwnerSession]
  );

  const completeDeviceSetup = useCallback(
    async (input: { pin: string }) => {
      if (!pendingOwner) throw new Error('Sign in with your email first');

      // If this phone already had the owner but the PIN was forgotten, the
      // shop data (and any unfinished onboarding) is still here. Only a truly
      // new phone needs to wait for a restore.
      const existingOwner = await getOwner(db);
      if (existingOwner && existingOwner.id !== pendingOwner.owner.id) {
        throw new Error(
          'This phone already belongs to another shop. Its owner can clear it in Settings, under Hand over this phone, or use another phone.'
        );
      }
      const identities = await listIdentities(db);
      for (const identity of identities) {
        if (identity.role === 'staff' && (await verifyPin(input.pin, identity.pinHash))) {
          throw new Error('That PIN already unlocks a staff member on this phone. Choose another.');
        }
      }

      const pinHash = await hashPin(input.pin);
      await setOwnerDevicePinOnServer({
        deviceToken: pendingOwner.deviceToken,
        pinHash,
      });
      const owner = await upsertOwnerFromServer(db, {
        id: pendingOwner.owner.id,
        name: pendingOwner.owner.name,
        phone: pendingOwner.owner.phone,
        email: pendingOwner.owner.email,
        pinHash,
      });
      await storeDeviceToken(pendingOwner.deviceToken, pendingOwner.refresh);
      setDeviceToken(pendingOwner.deviceToken);
      // Signing in online proves it is the owner, so the PIN opens again.
      clearPinGuard();
      rememberPinLength(owner.id, input.pin.length);

      const state = await getOnboardingState(db);
      const restorePending = existingOwner === null && !state.hasShop;
      storeRestorePending(restorePending);
      setShopRestorePending(restorePending);

      setPendingOwner(null);
      setOwnerPreview({ name: owner.name, phone: owner.phone, email: owner.email });
      setHasAccount(true);
      setUser({ id: owner.id, name: owner.name, phone: owner.phone, role: 'owner' });
      await refresh();
    },
    [db, pendingOwner, refresh]
  );

  const restoreShop = useCallback(async () => {
    if (!deviceToken) throw new ApiError('unauthorized', 'Sign in with your email again to restore the shop.');
    await restoreFromServer(db, deviceToken);
    // Whatever the server held is now here. A shop that already has products was
    // set up and in use on the old phone (older builds never synced the "setup
    // finished" flag), so it opens on Home instead of repeating setup. If the
    // server held no shop (the account was just created and setup never
    // finished), owner setup takes over from here.
    const restored = await getOnboardingState(db);
    if (restored.hasShop && !restored.onboardingComplete && restored.hasProducts) {
      await completeOnboarding(db);
    }
    storeRestorePending(false);
    setShopRestorePending(false);
    await refresh();
  }, [db, deviceToken, refresh]);

  const cancelOwnerLogin = useCallback(() => setPendingOwner(null), []);

  const requestPinResetCode = useCallback(async () => {
    const owner = await getOwner(db);
    if (!owner) throw new Error('No owner account is stored on this phone');
    return requestPinResetOnServer(owner.phone);
  }, [db]);

  const resetPin = useCallback(
    async (input: { code: string; pin: string }) => {
      const owner = await getOwner(db);
      if (!owner) throw new Error('No owner account is stored on this phone');

      // Sign-in matches a PIN against everyone on the phone. A new owner PIN
      // must not collide with a staff PIN, or the next unlock is ambiguous.
      const identities = await listIdentities(db);
      for (const identity of identities) {
        if (identity.id !== owner.id && (await verifyPin(input.pin, identity.pinHash))) {
          throw new Error('That PIN already unlocks a staff member on this phone. Choose another.');
        }
      }

      const pinHash = await hashPin(input.pin);
      await confirmPinResetOnServer({ phone: owner.phone, code: input.code, pinHash });
      await updateOwnerPinHash(db, owner.id, pinHash);
      // The reset code proved it is the owner, so the PIN opens again.
      clearPinGuard();
      rememberPinLength(owner.id, input.pin.length);

      setOwnerPreview({ name: owner.name, phone: owner.phone, email: owner.email });
      setUser({ id: owner.id, name: owner.name, phone: owner.phone, role: 'owner' });
      await refresh();
    },
    [db, refresh]
  );

  // The server rotates the refresh key and blacklists the old one, so two
  // screens renewing at once must share one request or the second would fail.
  const renewing = useRef<Promise<string | null> | null>(null);
  const renewDeviceToken = useCallback((): Promise<string | null> => {
    if (renewing.current) return renewing.current;
    renewing.current = (async () => {
      const stored = await readRefreshToken();
      if (!stored) return null;
      try {
        const next = await refreshDeviceTokenOnServer(stored);
        await storeDeviceToken(next.access, next.refresh);
        setDeviceToken(next.access);
        return next.access;
      } catch (cause) {
        if (cause instanceof ApiError && cause.code === 'unauthorized') return null;
        throw cause;
      }
    })().finally(() => {
      renewing.current = null;
    });
    return renewing.current;
  }, []);

  const changeOwnerEmail = useCallback(
    async (email: string) => {
      const owner = await getOwner(db);
      if (!owner) throw new Error('No owner account is stored on this phone');
      const next = email.trim().toLowerCase();
      let token = deviceToken ?? (await readDeviceToken());
      if (!token) token = await renewDeviceToken();
      if (!token) throw new ApiError('unauthorized', 'Sign in with your email again.');
      let result: EmailChangeResult;
      try {
        result = await changeEmailOnServer({ deviceToken: token, email: next });
      } catch (cause) {
        // The sign-up key lasts hours; renew it once and try again.
        if (!(cause instanceof ApiError && cause.code === 'unauthorized')) throw cause;
        const renewed = await renewDeviceToken();
        if (!renewed) throw cause;
        result = await changeEmailOnServer({ deviceToken: renewed, email: next });
      }
      const saved = result.owner.email ?? next;
      await upsertOwnerFromServer(db, {
        id: owner.id,
        name: owner.name,
        phone: owner.phone,
        email: saved,
        pinHash: owner.pinHash,
      });
      markEmailPending(saved, result.verificationSent);
      setEmailPending({ email: saved, sent: result.verificationSent });
      setOwnerPreview({ name: owner.name, phone: owner.phone, email: saved });
      return result;
    },
    [db, deviceToken, renewDeviceToken]
  );

  const signOut = useCallback(() => setUser(null), []);

  /** Wipes the shop and resets the session to a new install. */
  const clearShop = useCallback(async () => {
    await wipeLocalShop(db);
    await forgetShopOutsideDatabase();
    clearPinGuard();
    forgetPinLengths();
    setPendingOwner(null);
    setStaffPinChange(null);
    setEmailPending(null);
    setDeviceToken(null);
    setUser(null);
  }, [db]);

  const handOverPhone = useCallback(
    async (pin: string, options?: { discardUnsaved?: boolean }) => {
      const owner = await getOwner(db);
      if (!owner || user?.role !== 'owner') throw new HandOverError('not-owner');
      if (!(await verifyPin(pin, owner.pinHash))) throw new HandOverError('pin');
      // A shop never saved online can be cleared with what it holds, once the
      // owner has been told it is lost. Anything else must upload first.
      const discarding = options?.discardUnsaved === true && !owner.email;
      // Checked last, right before clearing: a sale recorded on another tab a
      // moment ago must not be wiped before it uploads.
      if (!discarding && (await pendingCount(db)) > 0) throw new HandOverError('pending');

      await clearShop();
      markHandedOver();
      await refresh();
    },
    [clearShop, db, refresh, user?.role]
  );

  const deleteAccount = useCallback(
    async (pin: string) => {
      const owner = await getOwner(db);
      if (!owner || user?.role !== 'owner') throw new HandOverError('not-owner');
      if (!(await verifyPin(pin, owner.pinHash))) throw new HandOverError('pin');
      if ((await pendingCount(db)) > 0) throw new HandOverError('pending');
      let token = deviceToken ?? (await readDeviceToken());
      if (!token) token = await renewDeviceToken();
      if (!token) throw new ApiError('unauthorized', 'Sign in with your email again.');
      try {
        await deleteAccountOnServer(token);
      } catch (cause) {
        if (!(cause instanceof ApiError && cause.code === 'unauthorized')) throw cause;
        const renewed = await renewDeviceToken();
        if (!renewed) throw cause;
        await deleteAccountOnServer(renewed);
      }
      await clearShop();
      await refresh();
    },
    [clearShop, db, deviceToken, refresh, renewDeviceToken, user?.role]
  );

  const discardUnsavedShop = useCallback(async () => {
    const owner = await getOwner(db);
    if (!owner || user?.role !== 'owner' || owner.email) throw new HandOverError('not-owner');
    await clearShop();
    await refresh();
  }, [clearShop, db, refresh, user?.role]);

  const value = useMemo<AuthValue>(() => {
    const nextOnboardingRoute: OnboardingRoute = onboarding.hasShop
      ? '/onboarding/finish'
      : '/onboarding/shop';

    return {
      status,
      error,
      user,
      ownerPreview,
      hasOwner: ownerPreview !== null,
      hasAccount,
      hasShop,
      shopRestorePending,
      emailPending,
      restoreShop,
      pendingOwner,
      deviceToken,
      onboardingComplete: onboarding.onboardingComplete,
      nextOnboardingRoute,
      can: (permission) => roleCan(user?.role, permission, { hasStaff }),
      createShopOnPhone,
      saveShopOnline,
      saveShopWithGoogle,
      changeUnsavedPhone,
      discardUnsavedShop,
      signIn,
      pinLock,
      signInStaff,
      staffPinChange,
      cancelStaffPinChange: () => setStaffPinChange(null),
      beginOwnerLogin,
      beginOwnerGoogleLogin,
      beginOwnerEmailCode,
      confirmOwnerEmail,
      connectOwnerDevice,
      requestOwnerEmailCode,
      changeOwnerEmail,
      requestOwnerPasswordReset,
      beginOwnerPasswordReset,
      completeDeviceSetup,
      cancelOwnerLogin,
      requestPinResetCode,
      resetPin,
      signOut,
      handOverPhone,
      deleteAccount,
      refresh,
      renewDeviceToken,
    };
  }, [
    handOverPhone,
    deleteAccount,
    renewDeviceToken,
    beginOwnerLogin,
    beginOwnerGoogleLogin,
    beginOwnerEmailCode,
    beginOwnerPasswordReset,
    cancelOwnerLogin,
    changeOwnerEmail,
    confirmOwnerEmail,
    connectOwnerDevice,
    completeDeviceSetup,
    deviceToken,
    error,
    hasAccount,
    hasShop,
    hasStaff,
    onboarding,
    ownerPreview,
    pendingOwner,
    refresh,
    createShopOnPhone,
    saveShopOnline,
    saveShopWithGoogle,
    changeUnsavedPhone,
    discardUnsavedShop,
    requestOwnerEmailCode,
    requestOwnerPasswordReset,
    requestPinResetCode,
    resetPin,
    shopRestorePending,
    emailPending,
    restoreShop,
    signIn,
    pinLock,
    signInStaff,
    signOut,
    staffPinChange,
    status,
    user,
  ]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider');
  return value;
}

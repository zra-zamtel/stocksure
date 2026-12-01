import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import * as AuthSession from 'expo-auth-session';
import * as Google from 'expo-auth-session/providers/google';
import * as WebBrowser from 'expo-web-browser';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { useRouter } from 'expo-router';
import { useAuth } from '@/auth/session';
import { Notice } from '@/components/auth';
import { Logo, SetupStep } from '@/components/onboarding';
import { Button, TextLink } from '@/components/ui';
import { useI18n } from '@/i18n';
import { ApiError, type ApiErrorCode } from '@/lib/api';
import { spacing } from '@/theme/tokens';

WebBrowser.maybeCompleteAuthSession();

const WEB_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim() ?? '';
const IOS_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID?.trim() ?? '';
type NativeGoogleSignin = typeof import('@react-native-google-signin/google-signin').GoogleSignin;

const ERROR_KEYS: Partial<Record<ApiErrorCode, string>> = {
  offline: 'auth.google.error.offline',
  timeout: 'auth.google.error.timeout',
  'google-account-not-found': 'auth.google.error.accountNotFound',
  'google-not-configured': 'auth.google.error.notConfigured',
  'google-invalid-token': 'auth.google.error.invalidToken',
  server: 'auth.google.error.server',
};

function errorKey(cause: unknown): string {
  return cause instanceof ApiError
    ? ERROR_KEYS[cause.code] ?? 'auth.google.error.server'
    : 'auth.google.error.server';
}

export default function GoogleSignInScreen() {
  if (!WEB_CLIENT_ID || (Platform.OS === 'ios' && !IOS_CLIENT_ID)) return <GoogleNotConfigured />;
  if (
    (Platform.OS === 'android' || Platform.OS === 'ios')
    && Constants.executionEnvironment === ExecutionEnvironment.StoreClient
  ) return <GoogleRequiresDevelopmentBuild />;
  if (Platform.OS === 'android' || Platform.OS === 'ios') return <NativeGoogleLogin />;
  return <WebGoogleLogin />;
}

function GoogleNotConfigured() {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <SetupStep
      eyebrow={t('auth.google.eyebrow')}
      title={t('auth.google.title')}
      subtitle={t('auth.google.subtitle')}
      hero={<Logo />}
      onBack={() => router.back()}
      backLabel={t('common.back')}
      footer={<Button label={t('common.back')} variant="secondary" onPress={() => router.back()} />}
    >
      <Notice tone="warning">{t('auth.google.error.clientNotConfigured')}</Notice>
    </SetupStep>
  );
}

function GoogleRequiresDevelopmentBuild() {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <SetupStep
      eyebrow={t('auth.google.eyebrow')}
      title={t('auth.google.title')}
      subtitle={t('auth.google.subtitle')}
      hero={<Logo />}
      onBack={() => router.back()}
      backLabel={t('common.back')}
      footer={<Button label={t('common.back')} variant="secondary" onPress={() => router.back()} />}
    >
      <Notice tone="warning">{t('auth.google.error.devBuildRequired')}</Notice>
    </SetupStep>
  );
}

function NativeGoogleLogin() {
  const { t } = useI18n();
  const router = useRouter();
  const { beginOwnerGoogleIdTokenLogin, hasAccount } = useAuth();
  const [googleSignin, setGoogleSignin] = useState<NativeGoogleSignin | null>(null);
  const [moduleMissing, setModuleMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    void import('@react-native-google-signin/google-signin')
      .then(({ GoogleSignin }) => {
        GoogleSignin.configure({ webClientId: WEB_CLIENT_ID, iosClientId: IOS_CLIENT_ID || undefined });
        if (mounted) setGoogleSignin(GoogleSignin);
      })
      .catch(() => {
        if (mounted) setModuleMissing(true);
      });
    return () => { mounted = false; };
  }, []);

  async function chooseAccount() {
    if (busy || !googleSignin) return;
    setBusy(true);
    setError(null);
    try {
      if (Platform.OS === 'android') await googleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
      // Sign out of StockSure's Google session first so the native account chooser appears every time.
      await googleSignin.signOut();
      const result = await googleSignin.signIn();
      if (result.type === 'cancelled') return;
      const idToken = result.data.idToken;
      if (!idToken) throw new Error('Google did not return an ID token.');
      const loginResult = await beginOwnerGoogleIdTokenLogin(idToken);
      router.replace(loginResult === 'connected' ? '/' : '/set-phone-pin');
    } catch (cause) {
      const code = (cause as { code?: string })?.code;
      if (code === 'SIGN_IN_CANCELLED') return;
      setError(errorKey(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <GoogleScreenFrame
      action={busy ? t('auth.google.working') : t('auth.google.action')}
      disabled={busy || !googleSignin}
      busy={busy}
      onAction={() => void chooseAccount()}
      onBack={() => router.back()}
    >
      {moduleMissing
        ? <Notice tone="warning">{t('auth.google.error.devBuildRequired')}</Notice>
        : error ? <Notice tone="error">{t(error)}</Notice> : null}
      {error === 'auth.google.error.accountNotFound' && !hasAccount ? (
        <TextLink accent label={t('auth.google.signUp')} onPress={() => router.replace('/onboarding/account')} />
      ) : null}
    </GoogleScreenFrame>
  );
}

function WebGoogleLogin() {
  const { t } = useI18n();
  const router = useRouter();
  const { beginOwnerGoogleLogin, hasAccount } = useAuth();
  const handled = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [request, response, promptAsync] = Google.useAuthRequest(
    {
      webClientId: WEB_CLIENT_ID,
      selectAccount: true,
      responseType: AuthSession.ResponseType.Code,
      shouldAutoExchangeCode: false,
      usePKCE: true,
    }
  );

  useEffect(() => {
    if (!response || response.type !== 'success' || handled.current) return;
    const code = response.params.code;
    handled.current = true;
    void (async () => {
      if (!code || !request?.codeVerifier || !request.redirectUri) {
        setError('auth.google.error.provider');
        setBusy(false);
        return;
      }
      try {
        const loginResult = await beginOwnerGoogleLogin({
          code,
          codeVerifier: request.codeVerifier,
          redirectUri: request.redirectUri,
          clientId: WEB_CLIENT_ID,
        });
        router.replace(loginResult === 'connected' ? '/' : '/set-phone-pin');
      } catch (cause) {
        setError(errorKey(cause));
      } finally {
        setBusy(false);
      }
    })();
  }, [beginOwnerGoogleLogin, request, response, router]);

  async function chooseAccount() {
    if (busy || !request) return;
    setBusy(true);
    setError(null);
    handled.current = false;
    try {
      const result = await promptAsync();
      if (result.type === 'cancel' || result.type === 'dismiss') setBusy(false);
      else if (result.type === 'error') {
        setBusy(false);
        setError('auth.google.error.provider');
      }
    } catch {
      setBusy(false);
      setError('auth.google.error.provider');
    }
  }

  return (
    <GoogleScreenFrame
      action={busy ? t('auth.google.working') : t('auth.google.action')}
      disabled={!request || busy}
      busy={busy}
      onAction={() => void chooseAccount()}
      onBack={() => router.back()}
    >
      {error ? <Notice tone="error">{t(error)}</Notice> : null}
      {error === 'auth.google.error.accountNotFound' && !hasAccount ? (
        <TextLink accent label={t('auth.google.signUp')} onPress={() => router.replace('/onboarding/account')} />
      ) : null}
    </GoogleScreenFrame>
  );
}

function GoogleScreenFrame({
  action,
  disabled,
  busy,
  onAction,
  onBack,
  children,
}: {
  action: string;
  disabled: boolean;
  busy: boolean;
  onAction: () => void;
  onBack: () => void;
  children: React.ReactNode;
}) {
  const { t } = useI18n();
  return (
    <SetupStep
      eyebrow={t('auth.google.eyebrow')}
      title={t('auth.google.title')}
      subtitle={t('auth.google.subtitle')}
      hero={<Logo />}
      onBack={onBack}
      backLabel={t('common.back')}
      footer={
        <Button
          label={action}
          icon="account_circle"
          disabled={disabled}
          loading={busy}
          onPress={onAction}
        />
      }
    >
      <View style={styles.content}>{children}</View>
    </SetupStep>
  );
}

const styles = StyleSheet.create({ content: { gap: spacing.md } });

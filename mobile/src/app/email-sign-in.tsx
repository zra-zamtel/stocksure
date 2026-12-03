import { useLocalSearchParams, useRouter } from 'expo-router';
import { goBack } from '@/lib/go-back';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useAuth } from '@/auth/session';
import { GoogleMark } from '@/components/google-mark';
import { CODE_LENGTH, CodeBoxes, Notice, successBeat } from '@/components/auth';
import { SetupStep } from '@/components/onboarding';
import { Button, Field, TextLink } from '@/components/ui';
import { isValidEmail } from '@/core';
import { useI18n } from '@/i18n';
import { ApiError, type ApiErrorCode } from '@/lib/api';
import {
  GOOGLE_SIGN_IN_AVAILABLE,
  GoogleSignInFailure,
  googleErrorFromParam,
  type GoogleSignInProblem,
} from '@/lib/google-signin';
import { colors, spacing, themed, typeScale } from '@/theme/tokens';

const API_ERROR_KEYS: Partial<Record<ApiErrorCode, string>> = {
  offline: 'auth.email.error.offline',
  'invalid-credentials': 'auth.email.error.invalidCredentials',
  'invalid-code': 'auth.code.error.invalid',
  'expired-code': 'auth.code.error.expired',
  'too-many-attempts': 'auth.code.error.tooMany',
  validation: 'auth.email.error.validation',
  server: 'auth.email.error.server',
  'google-no-account': 'auth.google.error.noAccount',
  'google-invalid': 'auth.google.error.failed',
  'google-unavailable': 'auth.google.error.server',
};

const GOOGLE_PROBLEM_KEYS: Record<GoogleSignInProblem, string> = {
  unavailable: 'auth.google.error.unavailable',
  'no-play-services': 'saveShop.google.error.playServices',
  misconfigured: 'auth.google.error.misconfigured',
  failed: 'auth.google.error.failed',
};

/**
 * - password: email + password.
 * - confirm: the password was right but the email is unconfirmed; the server
 *   emailed a 6-digit code, and entering it signs the owner in.
 * - reset: forgot password; email a code, then set a new password with it.
 */
type Step = 'password' | 'confirm' | 'reset-request' | 'reset-confirm';

const MIN_PASSWORD = 8;

export default function EmailSignInScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const {
    beginOwnerLogin,
    beginOwnerGoogleLogin,
    beginOwnerEmailCode,
    hasOwner,
    beginOwnerPasswordReset,
    ownerPreview,
    requestOwnerPasswordReset,
  } = useAuth();

  // In the browser, a Google sign-in that failed after the page came back
  // from Google lands here with the reason.
  const { googleError } = useLocalSearchParams<{ googleError?: string }>();
  const [returnedGoogleError] = useState(() => (googleError ? googleErrorFromParam(googleError) : null));
  const [step, setStep] = useState<Step>('password');
  const [email, setEmail] = useState(ownerPreview?.email ?? '');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(() =>
    returnedGoogleError ? describe(returnedGoogleError) : null
  );
  const [emailError, setEmailError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [newPasswordError, setNewPasswordError] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [demoCode, setDemoCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [verified, setVerified] = useState(false);
  // Google found no saved shop for the account: offer to start one.
  const [googleNoShop, setGoogleNoShop] = useState(
    () => returnedGoogleError instanceof ApiError && returnedGoogleError.code === 'google-no-account'
  );
  // Bumped on a wrong code, which shakes the boxes.
  const [shakeKey, setShakeKey] = useState(0);

  const reveal = { show: t('common.showTyped'), hide: t('common.hideTyped') };
  const cleanEmail = email.trim().toLowerCase();

  function goTo(next: Step) {
    setStep(next);
    setError(null);
    setEmailError(null);
    setPasswordError(null);
    setNewPasswordError(null);
    setCodeError(null);
    setInfo(null);
    setDemoCode(null);
    setCode('');
  }

  function describe(cause: unknown): string {
    if (cause instanceof GoogleSignInFailure) return t(GOOGLE_PROBLEM_KEYS[cause.problem]);
    if (cause instanceof ApiError) {
      return t(API_ERROR_KEYS[cause.code] ?? 'auth.email.error.server');
    }
    return cause instanceof Error ? cause.message : t('auth.email.error.server');
  }

  function checkEmail(): boolean {
    if (!isValidEmail(email)) {
      setEmailError(t('auth.email.error.emailInvalid'));
      return false;
    }
    return true;
  }

  async function run(task: () => Promise<void>) {
    if (busy) return;
    setError(null);
    setCodeError(null);
    setBusy(true);
    try {
      await task();
    } catch (cause) {
      setVerified(false);
      if (cause instanceof ApiError && (cause.code === 'invalid-code' || cause.code === 'expired-code')) {
        setCodeError(describe(cause));
        setShakeKey((key) => key + 1);
        setCode('');
      } else {
        setError(describe(cause));
      }
    } finally {
      setBusy(false);
    }
  }

  // Show it once, then take it out of the address.
  useEffect(() => {
    if (googleError) router.setParams({ googleError: undefined });
  }, [googleError, router]);

  function handleGoogleSignIn() {
    setGoogleNoShop(false);
    void run(async () => {
      try {
        const result = await beginOwnerGoogleLogin();
        if (result === 'cancelled') return;
        // The page is leaving for Google: keep the button busy until it goes.
        if (result === 'redirecting') return new Promise<void>(() => undefined);
      } catch (cause) {
        if (cause instanceof ApiError && cause.code === 'google-no-account') setGoogleNoShop(true);
        throw cause;
      }
      router.replace('/set-phone-pin');
    });
  }

  function handlePasswordSignIn() {
    if (!checkEmail()) return;
    if (!password) {
      setPasswordError(t('auth.email.error.passwordRequired'));
      return;
    }
    void run(async () => {
      try {
        await beginOwnerLogin({ email, password });
        router.replace('/set-phone-pin');
      } catch (cause) {
        if (!(cause instanceof ApiError) || cause.code !== 'email-unverified') throw cause;
        if (!cause.details.verificationSent) {
          setError(t('auth.email.error.verifyNotSent'));
          return;
        }
        // Re-entering the password sends a fresh code, so "resend" reuses this.
        goTo('confirm');
        setInfo(t('auth.code.sentConfirm', { email: cleanEmail }));
        setDemoCode(cause.details.demoCode ?? null);
      }
    });
  }

  function handleConfirmCode(value = code) {
    if (value.length !== CODE_LENGTH) return;
    void run(async () => {
      await beginOwnerEmailCode(
        { email, code: value },
        {
          onVerified: async () => {
            setVerified(true);
            await successBeat();
          },
        }
      );
      router.replace('/set-phone-pin');
    });
  }

  function handleResetRequest() {
    if (!checkEmail()) return;
    void run(async () => {
      const result = await requestOwnerPasswordReset(email);
      goTo('reset-confirm');
      setInfo(t('auth.code.sentReset', { email: cleanEmail }));
      setDemoCode(result.demoCode ?? null);
    });
  }

  function handleResetConfirm() {
    if (newPassword.length < MIN_PASSWORD) {
      setNewPasswordError(t('auth.code.error.passwordShort'));
      return;
    }
    void run(async () => {
      await beginOwnerPasswordReset({ email, code, password: newPassword });
      router.replace('/set-phone-pin');
    });
  }

  const codeReady = code.length === CODE_LENGTH;
  const footer = {
    password: (
      <Button
        label={busy ? t('auth.email.signingIn') : t('auth.email.action')}
        loading={busy}
        disabled={busy || email.trim() === '' || password === ''}
        onPress={handlePasswordSignIn}
      />
    ),
    // The sixth digit sends the code; the button is there while it is checked
    // or to try again after a network error.
    confirm:
      busy || (error && codeReady) ? (
        <Button
          label={busy ? t('auth.code.checking') : t('common.retry')}
          loading={busy}
          disabled={busy || !codeReady || verified}
          onPress={() => handleConfirmCode()}
        />
      ) : null,
    'reset-request': (
      <Button
        label={busy ? t('auth.code.sending') : t('auth.code.sendReset')}
        loading={busy}
        disabled={busy || email.trim() === ''}
        onPress={handleResetRequest}
      />
    ),
    'reset-confirm': (
      <Button
        label={busy ? t('auth.code.checking') : t('auth.code.resetAction')}
        loading={busy}
        disabled={busy || !codeReady || newPassword === ''}
        onPress={handleResetConfirm}
      />
    ),
  }[step];

  const resetting = step === 'reset-request' || step === 'reset-confirm';

  // Confirming an email checks the code on its own, so the sixth digit sends
  // it. A password reset needs the new password too, so that one waits.
  const codeField = (
    <CodeBoxes
      label={t('auth.code.label')}
      value={code}
      onChange={(value) => {
        setCode(value);
        if (codeError) setCodeError(null);
      }}
      onComplete={step === 'confirm' ? handleConfirmCode : undefined}
      error={codeError}
      shakeKey={shakeKey}
      success={verified}
      disabled={busy}
    />
  );

  return (
    <SetupStep
      eyebrow={t('auth.email.eyebrow')}
      title={resetting ? t('auth.code.resetTitle') : t('auth.email.title')}
      subtitle={resetting ? t('auth.code.resetSubtitle') : t('auth.email.subtitle')}
      onBack={() => (step === 'password' ? goBack(router) : goTo('password'))}
      backLabel={t('common.back')}
      footer={footer}
    >
      {info ? <Notice tone="success">{info}</Notice> : null}

      {demoCode ? (
        <Notice tone="warning">
          {`${t('auth.reset.demoCode', { code: demoCode })}\n${t('auth.code.demoNote')}`}
        </Notice>
      ) : null}

      {step === 'password' && GOOGLE_SIGN_IN_AVAILABLE ? (
        <>
          <Button
            label={t('saveShop.google.action')}
            leading={<GoogleMark />}
            variant="secondary"
            disabled={busy}
            onPress={handleGoogleSignIn}
          />
          <View style={styles.or} accessibilityRole="text">
            <View style={styles.rule} />
            <Text style={styles.orText}>{t('saveShop.google.or')}</Text>
            <View style={styles.rule} />
          </View>
        </>
      ) : null}

      <View style={styles.fields}>
        {step === 'password' || step === 'reset-request' ? (
          <Field
            label={t('auth.email.email')}
            value={email}
            onChangeText={(value) => {
              setEmail(value);
              if (emailError) setEmailError(null);
            }}
            error={emailError}
            autoComplete="email"
            textContentType="emailAddress"
            placeholder="you@example.com"
            keyboardType="email-address"
            icon="mail"
            required
          />
        ) : null}

        {step === 'password' ? (
          <Field
            label={t('auth.email.password')}
            value={password}
            onChangeText={(value) => {
              setPassword(value);
              if (passwordError) setPasswordError(null);
            }}
            error={passwordError}
            autoComplete="current-password"
            textContentType="password"
            placeholder="••••••••"
            icon="lock"
            secureTextEntry
            revealLabels={reveal}
            required
          />
        ) : null}

        {step === 'confirm' || step === 'reset-confirm' ? codeField : null}

        {step === 'reset-confirm' ? (
          <Field
            label={t('auth.code.newPassword')}
            value={newPassword}
            onChangeText={(value) => {
              setNewPassword(value);
              if (newPasswordError) setNewPasswordError(null);
            }}
            error={newPasswordError}
            autoComplete="new-password"
            textContentType="newPassword"
            placeholder="••••••••"
            icon="lock"
            secureTextEntry
            revealLabels={reveal}
            required
          />
        ) : null}
      </View>

      {step === 'password' ? (
        <View style={styles.end}>
          <TextLink accent label={t('auth.email.forgotPassword')} onPress={() => goTo('reset-request')} />
        </View>
      ) : null}

      {step === 'confirm' || step === 'reset-confirm' ? (
        <View style={styles.center}>
          <TextLink
            accent
            lead={t('auth.reset.noCode')}
            label={t('auth.reset.resend')}
            onPress={step === 'confirm' ? handlePasswordSignIn : handleResetRequest}
          />
        </View>
      ) : null}

      {error ? <Notice tone="error">{error}</Notice> : null}
      {googleNoShop && !hasOwner ? (
        // A new owner sets up the shop first, then saves it with Google.
        <View style={styles.center}>
          <TextLink accent label={t('auth.google.startShop')} onPress={() => router.replace('/onboarding/start')} />
        </View>
      ) : null}
    </SetupStep>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    fields: { gap: spacing.md },
    end: { alignItems: 'flex-end', marginTop: -spacing.sm },
    center: { alignItems: 'center' },
    or: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    rule: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
    orText: { fontSize: typeScale.label, color: colors.textMuted },
  })
);

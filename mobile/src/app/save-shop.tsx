import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { useAuth } from '@/auth/session';
import { GoogleMark } from '@/components/google-mark';
import { Notice } from '@/components/auth';
import { ConfirmSheet, type Confirm } from '@/components/confirm-sheet';
import { SetupStep } from '@/components/onboarding';
import { Button, Field, FormError, HelpTip, TextLink } from '@/components/ui';
import { formatPhone, isValidEmail, isValidPassword, isValidPhone } from '@/core';
import { countSales } from '@/db/repos';
import { useI18n } from '@/i18n';
import { ApiError, type ApiErrorCode } from '@/lib/api';
import {
  GOOGLE_SIGN_IN_AVAILABLE,
  GoogleSignInFailure,
  googleErrorFromParam,
  type GoogleSignInProblem,
} from '@/lib/google-signin';
import { colors, spacing, themed, typeScale } from '@/theme/tokens';


const GOOGLE_PROBLEM_KEYS: Record<GoogleSignInProblem, string> = {
  unavailable: 'saveShop.google.error.unavailable',
  'no-play-services': 'saveShop.google.error.playServices',
  misconfigured: 'auth.google.error.misconfigured',
  failed: 'saveShop.google.error.failed',
};

type FieldName = 'email' | 'password' | 'phone';

const API_ERROR_FIELDS: Partial<Record<ApiErrorCode, FieldName>> = {
  'duplicate-email': 'email',
};

const API_ERROR_KEYS: Partial<Record<ApiErrorCode, string>> = {
  offline: 'saveShop.error.offline',
  'duplicate-email': 'onboarding.account.error.duplicateEmail',
  'account-conflict': 'onboarding.account.error.accountConflict',
  'google-taken': 'saveShop.google.error.taken',
  'google-invalid': 'saveShop.google.error.failed',
  'google-unavailable': 'saveShop.google.error.server',
  validation: 'onboarding.account.error.validation',
  server: 'onboarding.account.error.server',
};

/**
 * Saves the shop online with an email and password. The name, phone and PIN
 * are already on the phone, so only these two are asked. Afterwards the
 * emailed code confirms the address, and everything recorded so far uploads.
 */
export default function SaveShopScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const db = useSQLiteContext();
  const { saveShopOnline, saveShopWithGoogle, changeUnsavedPhone, discardUnsavedShop, ownerPreview } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // The phone number already has a shop online: offer another number, or that shop.
  const [phoneTaken, setPhoneTaken] = useState<string | null>(null);
  const [newPhone, setNewPhone] = useState('');
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  // In the browser, saving with Google that failed after the page came back
  // from Google lands here with the reason.
  const { googleError } = useLocalSearchParams<{ googleError?: string }>();
  useEffect(() => {
    if (!googleError) return;
    explain(googleErrorFromParam(googleError));
    router.setParams({ googleError: undefined });
    // explain only sets this screen's state; run once per returned error.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [googleError]);
  const phoneRef = useRef<ComponentRef<typeof TextInput>>(null);
  const emailRef = useRef<ComponentRef<typeof TextInput>>(null);
  const passwordRef = useRef<ComponentRef<typeof TextInput>>(null);

  async function submit() {
    if (saving) return;
    setError(null);
    const next: Partial<Record<FieldName, string>> = {};
    if (!email.trim()) next.email = t('onboarding.account.error.emailRequired');
    else if (!isValidEmail(email)) next.email = t('onboarding.account.error.emailInvalid');
    if (!isValidPassword(password)) next.password = t('onboarding.account.error.passwordInvalid');
    if (phoneTaken !== null && !isValidPhone(newPhone)) next.phone = t('onboarding.account.error.phoneInvalid');
    setErrors(next);
    if (next.phone || next.email || next.password) {
      (next.phone ? phoneRef : next.email ? emailRef : passwordRef).current?.focus();
      return;
    }

    setSaving(true);
    try {
      if (phoneTaken !== null) await changeUnsavedPhone(newPhone);
      await saveShopOnline({ email, password });
      // The gate shows the emailed-code screen next.
      router.replace('/');
    } catch (cause) {
      explain(cause);
      setSaving(false);
    }
  }

  const reveal = { show: t('common.showTyped'), hide: t('common.hideTyped') };

  /** Shared by both ways of saving: a taken number, or any other refusal. */
  function explain(cause: unknown) {
    if (cause instanceof GoogleSignInFailure) {
      setError(t(GOOGLE_PROBLEM_KEYS[cause.problem]));
    } else if (cause instanceof ApiError && cause.code === 'duplicate-phone') {
      if (phoneTaken === null) {
        setPhoneTaken(ownerPreview?.phone ?? '');
      } else {
        // The other number has a shop too.
        setErrors({ phone: t('saveShop.taken.alsoTaken') });
        phoneRef.current?.focus();
      }
    } else if (cause instanceof ApiError) {
      const message = t(API_ERROR_KEYS[cause.code] ?? 'onboarding.account.error.server');
      const field = API_ERROR_FIELDS[cause.code];
      if (field) setErrors({ [field]: message });
      else setError(message);
    } else {
      setError(cause instanceof Error ? cause.message : t('onboarding.account.error.generic'));
    }
  }

  async function saveWithGoogle() {
    if (saving) return;
    setError(null);
    if (phoneTaken !== null && !isValidPhone(newPhone)) {
      setErrors({ phone: t('onboarding.account.error.phoneInvalid') });
      phoneRef.current?.focus();
      return;
    }
    setSaving(true);
    try {
      if (phoneTaken !== null) await changeUnsavedPhone(newPhone);
      const result = await saveShopWithGoogle();
      if (result === 'cancelled') {
        setSaving(false);
        return;
      }
      // The page is leaving for Google; the root layout finishes when it comes back.
      if (result === 'redirecting') return;
      // Google proved the address, so there is no code to type: back to Home.
      router.replace('/');
    } catch (cause) {
      explain(cause);
      setSaving(false);
    }
  }

  async function askOpenOtherShop() {
    const sales = await countSales(db).catch(() => 0);
    setConfirm({
      title: t('saveShop.taken.openTitle'),
      message: t(sales === 1 ? 'saveShop.taken.openMessageOne' : 'saveShop.taken.openMessage', {
        count: sales,
        phone: formatPhone(phoneTaken ?? ''),
      }),
      icon: 'warning',
      tone: 'danger',
      confirmLabel: t('saveShop.taken.openConfirm'),
      keepLabel: t('saveShop.taken.keep'),
      onConfirm: () => {
        void discardUnsavedShop()
          .then(() => router.replace('/email-sign-in'))
          .catch(() => setError(t('handOver.error.generic')));
      },
    });
  }

  return (
    <SetupStep
      title={t('saveShop.title')}
      subtitle={t('saveShop.subtitle')}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))}
      backLabel={t('common.back')}
      footer={
        <Button
          label={t(phoneTaken !== null ? 'saveShop.taken.action' : 'saveShop.action')}
          disabled={saving}
          loading={saving}
          onPress={submit}
        />
      }
    >
      {phoneTaken !== null ? (
        <Notice tone="warning">{t('saveShop.taken.text', { phone: formatPhone(phoneTaken) })}</Notice>
      ) : null}

      <View style={styles.fields}>
        {phoneTaken !== null ? (
          <Field
            label={t('saveShop.taken.newPhone')}
            value={newPhone}
            onChangeText={(value) => {
              setNewPhone(value);
              setErrors((current) => ({ ...current, phone: undefined }));
            }}
            error={errors.phone}
            placeholder="97 123 4567"
            keyboardType="phone-pad"
            prefix="+260"
            inputRef={phoneRef}
            autoComplete="tel"
            textContentType="telephoneNumber"
            required
          />
        ) : null}
        {GOOGLE_SIGN_IN_AVAILABLE ? (
          <>
            <Button
              label={t('saveShop.google.action')}
              leading={<GoogleMark />}
              variant="secondary"
              disabled={saving}
              onPress={() => void saveWithGoogle()}
            />
            <View style={styles.or} accessibilityRole="text">
              <View style={styles.rule} />
              <Text style={styles.orText}>{t('saveShop.google.or')}</Text>
              <View style={styles.rule} />
            </View>
          </>
        ) : null}
        <Field
          label={t('onboarding.account.email')}
          value={email}
          onChangeText={(value) => {
            setEmail(value);
            setErrors((current) => ({ ...current, email: undefined }));
          }}
          hint={t('onboarding.account.hint.email')}
          error={errors.email}
          placeholder="you@example.com"
          keyboardType="email-address"
          inputRef={emailRef}
          autoComplete="email"
          textContentType="emailAddress"
          icon="mail"
          required
        />
        <Field
          label={t('onboarding.account.password')}
          value={password}
          onChangeText={(value) => {
            setPassword(value);
            setErrors((current) => ({ ...current, password: undefined }));
          }}
          hint={t('onboarding.account.hint.password')}
          error={errors.password}
          placeholder={t('onboarding.account.passwordHint')}
          icon="lock"
          secureTextEntry
          inputRef={passwordRef}
          autoComplete="new-password"
          textContentType="newPassword"
          revealLabels={reveal}
          required
        />
      </View>

      <HelpTip icon="wifi">{t('saveShop.note')}</HelpTip>

      {error ? <FormError message={error} /> : null}

      {phoneTaken !== null ? (
        <View style={styles.links}>
          <TextLink
            lead={t('saveShop.taken.otherLead')}
            label={t('saveShop.taken.openLink')}
            onPress={() => void askOpenOtherShop()}
          />
        </View>
      ) : null}

      <ConfirmSheet request={confirm} onClose={() => setConfirm(null)} />
    </SetupStep>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    fields: { gap: spacing.md },
    links: { alignItems: 'center' },
    or: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    rule: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
    orText: { fontSize: typeScale.label, color: colors.textMuted },
  })
);

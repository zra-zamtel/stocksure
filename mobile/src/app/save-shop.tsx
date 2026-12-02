import { useRouter } from 'expo-router';
import { useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { useAuth } from '@/auth/session';
import { SetupStep } from '@/components/onboarding';
import { Button, Field, FormError, HelpTip } from '@/components/ui';
import { isValidEmail, isValidPassword } from '@/core';
import { useI18n } from '@/i18n';
import { ApiError, type ApiErrorCode } from '@/lib/api';
import { spacing } from '@/theme/tokens';

type FieldName = 'email' | 'password';

const API_ERROR_FIELDS: Partial<Record<ApiErrorCode, FieldName>> = {
  'duplicate-email': 'email',
};

const API_ERROR_KEYS: Partial<Record<ApiErrorCode, string>> = {
  offline: 'saveShop.error.offline',
  'duplicate-phone': 'saveShop.error.phoneTaken',
  'duplicate-email': 'onboarding.account.error.duplicateEmail',
  'account-conflict': 'onboarding.account.error.accountConflict',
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
  const { saveShopOnline } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const emailRef = useRef<ComponentRef<typeof TextInput>>(null);
  const passwordRef = useRef<ComponentRef<typeof TextInput>>(null);

  async function submit() {
    if (saving) return;
    setError(null);
    const next: Partial<Record<FieldName, string>> = {};
    if (!email.trim()) next.email = t('onboarding.account.error.emailRequired');
    else if (!isValidEmail(email)) next.email = t('onboarding.account.error.emailInvalid');
    if (!isValidPassword(password)) next.password = t('onboarding.account.error.passwordInvalid');
    setErrors(next);
    if (next.email || next.password) {
      (next.email ? emailRef : passwordRef).current?.focus();
      return;
    }

    setSaving(true);
    try {
      await saveShopOnline({ email, password });
      // The gate shows the emailed-code screen next.
      router.replace('/');
    } catch (cause) {
      if (cause instanceof ApiError) {
        const message = t(API_ERROR_KEYS[cause.code] ?? 'onboarding.account.error.server');
        const field = API_ERROR_FIELDS[cause.code];
        if (field) setErrors({ [field]: message });
        else setError(message);
      } else {
        setError(cause instanceof Error ? cause.message : t('onboarding.account.error.generic'));
      }
      setSaving(false);
    }
  }

  const reveal = { show: t('common.showTyped'), hide: t('common.hideTyped') };

  return (
    <SetupStep
      title={t('saveShop.title')}
      subtitle={t('saveShop.subtitle')}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))}
      backLabel={t('common.back')}
      footer={<Button label={t('saveShop.action')} disabled={saving} loading={saving} onPress={submit} />}
    >
      <View style={styles.fields}>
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
    </SetupStep>
  );
}

const styles = StyleSheet.create({
  fields: { gap: spacing.md },
});

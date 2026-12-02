import { useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { useAuth } from '@/auth/session';
import { SETUP_STEPS, SetupStep } from '@/components/onboarding';
import { Button, Field, FormError } from '@/components/ui';
import {
  MAX_PIN_LENGTH,
  PROFILE_BY_ID,
  isValidPhone,
  isValidPin,
  normalisePin,
  type ProfileId,
} from '@/core';
import { useI18n } from '@/i18n';
import { clearSetupProfile, readSetupProfile } from '@/lib/setup-draft';
import { spacing } from '@/theme/tokens';

type FieldName = 'shopName' | 'name' | 'phone' | 'pin';
const ORDER: FieldName[] = ['shopName', 'name', 'phone', 'pin'];

/**
 * Setup step 2: one short screen that makes the shop and its owner on this
 * phone. No email, no password and no internet: saving the shop online is
 * asked right after the first sale.
 */
export default function YourShopScreen() {
  const { t, language } = useI18n();
  const router = useRouter();
  const { createShopOnPhone } = useAuth();
  const { profile: profileParam } = useLocalSearchParams<{ profile?: string }>();

  const [shopName, setShopName] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState('');
  const [town, setTown] = useState('');
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const shopNameRef = useRef<ComponentRef<typeof TextInput>>(null);
  const nameRef = useRef<ComponentRef<typeof TextInput>>(null);
  const phoneRef = useRef<ComponentRef<typeof TextInput>>(null);
  const pinRef = useRef<ComponentRef<typeof TextInput>>(null);

  // Typing in a box clears its own message, so the owner sees the fix land.
  const edit = (field: FieldName, set: (value: string) => void) => (value: string) => {
    set(value);
    if (errors[field]) setErrors((current) => ({ ...current, [field]: undefined }));
  };

  async function submit() {
    if (saving) return;
    setError(null);
    const next: Partial<Record<FieldName, string>> = {};
    if (!shopName.trim()) next.shopName = t('onboarding.shop.error.nameRequired');
    if (!name.trim()) next.name = t('onboarding.account.error.nameRequired');
    if (!isValidPhone(phone)) next.phone = t('onboarding.account.error.phoneInvalid');
    if (!isValidPin(pin)) next.pin = t('onboarding.account.error.pinInvalid');
    setErrors(next);
    const first = ORDER.find((field) => next[field]);
    if (first) {
      ({ shopName: shopNameRef, name: nameRef, phone: phoneRef, pin: pinRef })[first].current?.focus();
      setError(t('onboarding.account.error.checkFields'));
      return;
    }

    // The route carries the choice; storage covers a restart in between.
    const chosen = profileParam && profileParam in PROFILE_BY_ID ? (profileParam as ProfileId) : readSetupProfile();
    const profile = PROFILE_BY_ID[chosen ?? 'general'];
    setSaving(true);
    try {
      await createShopOnPhone({
        shopName,
        town,
        profileId: profile.id,
        language,
        usesBarcodes: profile.barcodesDefault,
        name,
        phone,
        pin,
      });
      clearSetupProfile();
      // The gate sends the new owner to the last step.
      router.replace('/');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('onboarding.account.error.generic'));
      setSaving(false);
    }
  }

  const reveal = { show: t('common.showTyped'), hide: t('common.hideTyped') };

  return (
    <SetupStep
      step={SETUP_STEPS.shop}
      title={t('onboarding.yourShop.title')}
      subtitle={t('onboarding.yourShop.subtitle')}
      onBack={() => router.back()}
      backLabel={t('common.back')}
      footer={<Button label={t('common.next')} disabled={saving} loading={saving} onPress={submit} />}
    >
      <View style={styles.fields}>
        <Field
          label={t('onboarding.shop.name')}
          value={shopName}
          onChangeText={edit('shopName', setShopName)}
          error={errors.shopName}
          placeholder="Mwila's Shop"
          inputRef={shopNameRef}
          icon="storefront"
          autoCapitalize="words"
          required
        />
        <Field
          label={t('onboarding.account.name')}
          value={name}
          onChangeText={edit('name', setName)}
          error={errors.name}
          placeholder="Mwila Phiri"
          inputRef={nameRef}
          autoComplete="name"
          textContentType="name"
          icon="person"
          autoCapitalize="words"
          required
        />
        <Field
          label={t('onboarding.account.phone')}
          value={phone}
          onChangeText={edit('phone', setPhone)}
          error={errors.phone}
          placeholder="97 123 4567"
          keyboardType="phone-pad"
          prefix="+260"
          inputRef={phoneRef}
          autoComplete="tel"
          textContentType="telephoneNumber"
          required
        />
        <Field
          label={t('onboarding.account.pin')}
          value={pin}
          onChangeText={edit('pin', (value) => setPin(normalisePin(value)))}
          hint={t('onboarding.account.hint.pin')}
          error={errors.pin}
          placeholder="••••"
          keyboardType="numeric"
          icon="dialpad"
          secureTextEntry
          inputRef={pinRef}
          autoComplete="off"
          revealLabels={reveal}
          maxLength={MAX_PIN_LENGTH}
          required
        />
        <Field
          label={t('onboarding.yourShop.town')}
          value={town}
          onChangeText={setTown}
          placeholder="Lusaka"
          icon="location_on"
          autoCapitalize="words"
        />
      </View>

      {error ? <FormError message={error} /> : null}
    </SetupStep>
  );
}

const styles = StyleSheet.create({
  fields: { gap: spacing.md },
});

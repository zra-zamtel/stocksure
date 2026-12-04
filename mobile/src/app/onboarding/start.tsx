import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { AndroidSymbol } from 'expo-symbols';
import { Notice } from '@/components/auth';
import { Logo, OptionCard, OptionGrid, SETUP_STEPS, SetupStep } from '@/components/onboarding';
import { Button, TextLink } from '@/components/ui';
import { PROFILES, type ProfileId } from '@/core';
import { LANGUAGE_LABELS, useI18n, type Language } from '@/i18n';
import { consumeHandedOver } from '@/lib/hand-over-store';
import { readSetupProfile, storeSetupProfile } from '@/lib/setup-draft';
import { colors, radii, spacing, themed, touch, typeScale } from '@/theme/tokens';

/**
 * Setup step 1: what the shop sells, as picture tiles. The language switch sits
 * at the top of this screen rather than on a screen of its own. People who
 * already have a shop sign in from here.
 */
export default function StartScreen() {
  const { t, language, setLanguage } = useI18n();
  const router = useRouter();
  // Read once: right after a hand-over, say the phone was cleared.
  const [handedOver] = useState(consumeHandedOver);
  const [profileId, setProfileId] = useState<ProfileId | null>(readSetupProfile);
  const [error, setError] = useState<string | null>(null);

  function next() {
    if (!profileId) {
      setError(t('onboarding.start.error.pick'));
      return;
    }
    storeSetupProfile(profileId);
    router.push({ pathname: '/onboarding/your-shop', params: { profile: profileId } });
  }

  return (
    <SetupStep
      step={SETUP_STEPS.sell}
      title={t('onboarding.start.title')}
      subtitle={t('onboarding.start.subtitle')}
      hero={
        <View style={styles.hero}>
          <Logo size={36} />
          <View style={styles.languages} accessibilityRole="radiogroup">
            {(Object.keys(LANGUAGE_LABELS) as Language[]).map((code) => {
              const selected = language === code;
              return (
                <Pressable
                  key={code}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected }}
                  onPress={() => setLanguage(code)}
                  style={[styles.language, selected && styles.languageOn]}
                >
                  <Text style={[styles.languageText, selected && styles.languageTextOn]}>
                    {LANGUAGE_LABELS[code]}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      }
      footer={<Button label={t('common.next')} onPress={next} />}
    >
      {handedOver ? <Notice tone="success">{t('handOver.done')}</Notice> : null}

      <OptionGrid>
        {PROFILES.map((profile) => (
          <OptionCard
            key={profile.id}
            icon={profile.icon as AndroidSymbol}
            title={t(profile.nameKey)}
            caption={t(profile.captionKey)}
            selected={profileId === profile.id}
            onPress={() => {
              setProfileId(profile.id);
              setError(null);
            }}
          />
        ))}
      </OptionGrid>
      {error ? (
        <Text accessibilityLiveRegion="polite" style={styles.error}>
          {error}
        </Text>
      ) : null}

      <View style={styles.links}>
        <TextLink
          lead={t('onboarding.account.haveAccount')}
          label={t('onboarding.account.signInShort')}
          onPress={() => router.push('/email-sign-in')}
        />
        <TextLink label={t('onboarding.account.staff')} onPress={() => router.push('/staff-sign-in')} />
      </View>
    </SetupStep>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    hero: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
    languages: {
      flexDirection: 'row',
      backgroundColor: colors.surfaceAlt,
      borderRadius: radii.pill,
      padding: 3,
    },
    language: {
      minHeight: touch.minHeight,
      paddingHorizontal: spacing.md,
      borderRadius: radii.pill,
      alignItems: 'center',
      justifyContent: 'center',
    },
    languageOn: { backgroundColor: colors.surface },
    languageText: { fontSize: typeScale.label, fontWeight: '700', color: colors.textMuted },
    languageTextOn: { color: colors.text },
    error: { fontSize: typeScale.label, color: colors.danger },
    links: { alignItems: 'center' },
  })
);

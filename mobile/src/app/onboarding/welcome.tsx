import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { Logo, SetupStep } from '@/components/onboarding';
import { Button, TextLink } from '@/components/ui';
import { useI18n } from '@/i18n';
import { spacing } from '@/theme/tokens';

/**
 * The first screen on a new phone, right after the splash: make a shop, or sign
 * in to one that already exists. Making a shop leads on to the kind of shop it is.
 */
export default function WelcomeScreen() {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <SetupStep
      title={t('welcome.title')}
      subtitle={t('splash.tagline')}
      hero={<Logo size={44} align="start" />}
      footer={<Button label={t('welcome.create')} onPress={() => router.push('/onboarding/start')} />}
    >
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

const styles = StyleSheet.create({
  // TextLink pads its sides; pull it back so it lines up with the title.
  links: { gap: spacing.sm, alignItems: 'flex-start', marginLeft: -spacing.sm },
});

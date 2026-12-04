import { useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useAuth } from '@/auth/session';
import { ErrorState } from '@/components/ui';
import { taxRules } from '@/data/fake';
import { completeOnboarding, ensureTaxPeriod } from '@/db/repos';
import { useI18n } from '@/i18n';
import { colors, themed } from '@/theme/tokens';

/**
 * The end of setup, with nothing to fill in: once the shop exists this opens
 * its tax period, marks setup done and goes Home. Items are added later, from
 * Stock or while selling. The gate also sends a phone here if it stopped
 * between making the shop and finishing.
 */
export default function FinishSetupScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const db = useSQLiteContext();
  const { refresh } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        // Tax period first: if the app dies before the flag is set, the next
        // run lands here again and both steps are safe to repeat.
        await ensureTaxPeriod(db, taxRules);
        await completeOnboarding(db);
        await refresh();
        if (live) router.replace('/');
      } catch (cause) {
        if (live) setError(cause instanceof Error ? cause.message : t('onboarding.account.error.generic'));
      }
    })();
    return () => {
      live = false;
    };
  }, [attempt, db, refresh, router, t]);

  return (
    <View style={styles.centred}>
      {error ? (
        <ErrorState
          title={t('state.error.title')}
          message={t('state.error.message')}
          detail={error}
          retryLabel={t('common.retry')}
          onRetry={() => {
            setError(null);
            setAttempt((n) => n + 1);
          }}
        />
      ) : (
        <ActivityIndicator color={colors.primary} />
      )}
    </View>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    centred: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, backgroundColor: colors.bg },
  })
);

import { MaterialSymbols_400Regular } from '@expo-google-fonts/material-symbols/400Regular';
import { SpaceGrotesk_700Bold, useFonts } from '@expo-google-fonts/space-grotesk';
import {
  DarkTheme,
  DefaultTheme,
  Stack,
  ThemeProvider,
  router,
  usePathname,
  useRootNavigationState,
  type Href,
} from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useGateRoute } from '@/auth/gate';
import { AuthProvider, useAuth } from '@/auth/session';
import { AnimatedSplash } from '@/components/animated-splash';
import { Button } from '@/components/ui';
import { canAccessScreen } from '@/core';
import { DatabaseProvider } from '@/db/provider';
import { I18nProvider, useI18n } from '@/i18n';
import { googleErrorParam, googleRedirectFailure } from '@/lib/google-signin';
import { captureGoogleReturn, clearGoogleReturn, peekGoogleReturn } from '@/lib/google-web';
import { NotificationsProvider } from '@/notifications/provider';
import { colors, spacing, themed, typeScale, useScheme } from '@/theme/tokens';

// The database is initialised once here, before any screen renders, so screens
// can read real data on their very first paint instead of a loading flicker.
// "Continue with Google" in the browser: Google sends the page back here with
// a token in the address. Keep it before the router reads the address, and
// take it out of the address bar. GoogleReturn finishes the job.
if (Platform.OS === 'web') captureGoogleReturn();

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <DatabaseProvider>
        <I18nProvider>
          <AuthProvider>
            <NotificationsProvider>
              <ThemedStatusBar />
              <AppShell />
            </NotificationsProvider>
          </AuthProvider>
        </I18nProvider>
      </DatabaseProvider>
    </SafeAreaProvider>
  );
}

/**
 * The animated splash sits on top of the app until the session and the brand
 * font are ready and the animation has played, then fades away and unmounts.
 */
function ThemedStatusBar() {
  const scheme = useScheme();
  return <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />;
}

/**
 * Redraws every screen when the theme changes (from Settings or the phone's
 * own dark mode), then puts the owner back on the screen they were on. Auth,
 * data and the splash sit above this, so nothing is lost or replayed.
 */
function ThemedNavigator() {
  const scheme = useScheme();
  const pathname = usePathname();
  const lastPath = useRef(pathname);
  const shownScheme = useRef(scheme);

  useEffect(() => {
    lastPath.current = pathname;
  }, [pathname]);

  useEffect(() => {
    if (shownScheme.current === scheme) return;
    shownScheme.current = scheme;
    const path = lastPath.current;
    if (!path || path === '/') return;
    // Wait a frame so the fresh navigator has mounted before going back.
    requestAnimationFrame(() => router.replace(path as Href));
  }, [scheme]);

  const navigationTheme = useMemo(() => {
    const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        background: colors.bg,
        card: colors.surface,
        text: colors.text,
        border: colors.border,
        primary: colors.primary,
      },
    };
  }, [scheme]);

  return (
    <ThemeProvider value={navigationTheme}>
      <RootNavigator key={scheme} />
    </ThemeProvider>
  );
}

/**
 * Finishes "Continue with Google" after the browser comes back from Google.
 * Signing in goes on to choosing a PIN. Saving the shop waits until the owner
 * has unlocked with their PIN (a reload locks the app), then saves and opens
 * Home. A refusal goes back to the screen it started from, which explains it.
 */
function useGoogleReturn() {
  const { status, user, beginOwnerGoogleLogin, saveShopWithGoogle } = useAuth();
  const navigationReady = Boolean(useRootNavigationState()?.key);
  const running = useRef(false);

  useEffect(() => {
    if (Platform.OS !== 'web' || status === 'loading' || !navigationReady || running.current) return;
    const result = peekGoogleReturn();
    if (!result) return;
    if (result.intent === 'save-shop' && !user) return;
    running.current = true;
    clearGoogleReturn();
    const from = result.intent === 'login' ? '/email-sign-in' : '/save-shop';
    const fail = (cause: unknown) => router.replace({ pathname: from, params: { googleError: googleErrorParam(cause) } });

    if (result.type === 'cancelled') {
      router.replace(from);
      running.current = false;
      return;
    }
    if (result.type === 'error') {
      fail(googleRedirectFailure(result.error));
      running.current = false;
      return;
    }
    void (async () => {
      try {
        if (result.intent === 'login') {
          await beginOwnerGoogleLogin(result.idToken);
          router.replace('/set-phone-pin');
        } else {
          await saveShopWithGoogle(result.idToken);
          router.replace('/');
        }
      } catch (cause) {
        fail(cause);
      } finally {
        running.current = false;
      }
    })();
  }, [status, user, navigationReady, beginOwnerGoogleLogin, saveShopWithGoogle]);
}

function AppShell() {
  const { status } = useAuth();
  useGoogleReturn();
  // Re-render on a theme change so the shell's own background follows it.
  useScheme();
  // Both fonts load before the splash lifts, so no icon or heading paints blank.
  const [fontsLoaded, fontError] = useFonts({ SpaceGrotesk_700Bold, MaterialSymbols_400Regular });
  const [splashDone, setSplashDone] = useState(false);
  const finishSplash = useCallback(() => setSplashDone(true), []);
  const ready = status !== 'loading' && (fontsLoaded || fontError !== null);

  return (
    <View style={styles.shell}>
      <ThemedNavigator />
      {splashDone ? null : <AnimatedSplash ready={ready} onDone={finishSplash} />}
    </View>
  );
}

/**
 * A first run sees the two setup screens: what you sell and your shop. Items
 * are added later. No account or internet is needed for any of them. Once an account exists the app is
 * always locked on a cold start, and the setup screens stay open until the shop
 * is finished. Owner-only screens are protected here, so a staff member cannot
 * reach one by deep link, while the same permission matrix hides their controls.
 */
function RootNavigator() {
  const { t } = useI18n();
  const {
    status,
    error,
    user,
    pendingOwner,
    hasOwner,
    hasAccount,
    hasShop,
    shopRestorePending,
    emailPending,
    onboardingComplete,
    refresh,
    can,
    deviceToken,
    ownerPreview,
  } = useAuth();
  // Where a screen goes when its guard turns off, e.g. straight to sign-in on
  // sign-out, instead of the navigator's anchor "/" (see auth/gate.ts).
  const gate = useGateRoute();

  if (status === 'loading') {
    return (
      <View style={styles.centred}>
        <ActivityIndicator color={colors.primary} />
        <Text style={styles.muted}>{t('app.name')}</Text>
      </View>
    );
  }

  if (status === 'error') {
    return (
      <View style={styles.centred}>
        <Text style={styles.errorTitle}>{t('auth.databaseError')}</Text>
        <Text style={styles.muted}>{error}</Text>
        <Button label={t('common.retry')} onPress={() => void refresh()} />
      </View>
    );
  }

  const signedIn = user !== null;
  const isOwner = user?.role === 'owner';
  const ownerOnly = signedIn && onboardingComplete;

  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
      <Stack.Screen name="index" />
      {/* Open in every state: a signed-in owner taps the link to confirm their email. */}

      <Stack.Protected redirectTo={gate} guard={!hasAccount && pendingOwner === null}>
        <Stack.Screen name="onboarding/start" />
        <Stack.Screen name="onboarding/your-shop" />
      </Stack.Protected>

      <Stack.Protected redirectTo={gate} guard={!signedIn}>
        <Stack.Screen name="email-sign-in" />
        <Stack.Screen name="staff-sign-in" />
      </Stack.Protected>

      <Stack.Protected redirectTo={gate} guard={pendingOwner !== null && !signedIn}>
        <Stack.Screen name="set-phone-pin" />
      </Stack.Protected>

      <Stack.Protected redirectTo={gate} guard={hasAccount && !signedIn && pendingOwner === null}>
        <Stack.Screen name="sign-in" />
      </Stack.Protected>

      <Stack.Protected redirectTo={gate} guard={hasOwner && !signedIn && pendingOwner === null}>
        <Stack.Screen name="pin-reset" />
      </Stack.Protected>

      <Stack.Protected redirectTo={gate} guard={signedIn && isOwner && emailPending !== null}>
        <Stack.Screen name="onboarding/verify-email" />
      </Stack.Protected>

      <Stack.Protected
        redirectTo={gate}
        guard={signedIn && isOwner && !onboardingComplete && !shopRestorePending}
      >
        <Stack.Screen name="onboarding/shop" />
        <Stack.Screen name="onboarding/finish" />
      </Stack.Protected>

      <Stack.Protected
        redirectTo={gate}
        guard={
          signedIn &&
          ((user?.role === 'staff' && (!hasShop || !onboardingComplete)) ||
            (!hasShop && shopRestorePending))
        }
      >
        <Stack.Screen name="shop-pending" />
      </Stack.Protected>

      <Stack.Protected redirectTo={gate} guard={signedIn && canAccessScreen(user?.role, 'productNew')}>
        <Stack.Screen name="product/new" />
      </Stack.Protected>

      <Stack.Protected redirectTo={gate} guard={signedIn && canAccessScreen(user?.role, 'productDetail')}>
        <Stack.Screen name="product/[id]" />
      </Stack.Protected>

      <Stack.Protected redirectTo={gate} guard={signedIn && canAccessScreen(user?.role, 'productEdit')}>
        <Stack.Screen name="product/edit/[id]" />
      </Stack.Protected>

      <Stack.Protected redirectTo={gate} guard={signedIn && canAccessScreen(user?.role, 'scan')}>
        <Stack.Screen name="scan" />
      </Stack.Protected>

      <Stack.Protected redirectTo={gate} guard={signedIn && onboardingComplete && can('sales.record')}>
        <Stack.Screen name="sale/new" />
      </Stack.Protected>

      <Stack.Protected redirectTo={gate} guard={signedIn && onboardingComplete && can('expense.record')}>
        <Stack.Screen name="expense/new" />
        <Stack.Screen name="expense/list" />
      </Stack.Protected>

      <Stack.Protected redirectTo={gate} guard={ownerOnly && canAccessScreen(user?.role, 'expenseReview')}>
        <Stack.Screen name="expense/review" />
      </Stack.Protected>

      <Stack.Protected redirectTo={gate} guard={ownerOnly && canAccessScreen(user?.role, 'dayClose')}>
        <Stack.Screen name="day/[day]" />
      </Stack.Protected>

      <Stack.Protected redirectTo={gate} guard={ownerOnly && canAccessScreen(user?.role, 'taxmate')}>
        <Stack.Screen name="taxmate" />
      </Stack.Protected>

      <Stack.Protected redirectTo={gate} guard={signedIn && onboardingComplete}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="sales" />
        <Stack.Screen name="sale/[id]" />
        {/* Owner and staff both count cash. */}
        <Stack.Screen name="cash-count" />
        <Stack.Screen name="first-sale" />
      </Stack.Protected>

      {/* Only while the shop has never been saved online (no email on the phone). */}
      <Stack.Protected
        redirectTo={gate}
        guard={ownerOnly && isOwner && !deviceToken && !ownerPreview?.email && emailPending === null}
      >
        <Stack.Screen name="save-shop" />
      </Stack.Protected>

      <Stack.Protected redirectTo={gate} guard={ownerOnly && canAccessScreen(user?.role, 'settings')}>
        <Stack.Screen name="settings" />
        <Stack.Screen name="drawer-change" />
        <Stack.Screen name="smart-invoice" />
        <Stack.Screen name="hand-over" />
        <Stack.Screen name="delete-account" />
        <Stack.Screen name="ussd-pin" />
      </Stack.Protected>

      <Stack.Protected redirectTo={gate} guard={ownerOnly && canAccessScreen(user?.role, 'staff')}>
        <Stack.Screen name="staff" />
      </Stack.Protected>

      <Stack.Protected redirectTo={gate} guard={ownerOnly && canAccessScreen(user?.role, 'paymentMessage')}>
        <Stack.Screen name="payment-message" />
      </Stack.Protected>

      <Stack.Protected redirectTo={gate} guard={ownerOnly && canAccessScreen(user?.role, 'insights')}>
        <Stack.Screen name="insights" />
      </Stack.Protected>

      <Stack.Protected redirectTo={gate} guard={ownerOnly && canAccessScreen(user?.role, 'tradingRecord')}>
        <Stack.Screen name="trading-record" />
      </Stack.Protected>

      <Stack.Protected redirectTo={gate} guard={ownerOnly && canAccessScreen(user?.role, 'taxPot')}>
        <Stack.Screen name="tax/pay" />
        <Stack.Screen name="tax/register" />
      </Stack.Protected>
    </Stack>
  );
}

const styles = themed(() => StyleSheet.create({
  shell: { flex: 1, backgroundColor: colors.bg },
  centred: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    padding: spacing.xl,
    backgroundColor: colors.bg,
  },
  muted: { fontSize: typeScale.label, color: colors.textMuted, textAlign: 'center' },
  errorTitle: { fontSize: typeScale.heading, fontWeight: '700', color: colors.text, textAlign: 'center' },
}));

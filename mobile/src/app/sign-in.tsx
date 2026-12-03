import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useAuth } from '@/auth/session';
import { Avatar, displayName, Hint, Notice, OptionRow, PinBoxes, SectionDivider, successBeat } from '@/components/auth';
import { Logo, SetupStep } from '@/components/onboarding';
import { Button, TextLink } from '@/components/ui';
import { useI18n } from '@/i18n';
import { shouldShowOfflineSignInHint } from '@/lib/network';
import { autoSubmitLength } from '@/lib/pin-length';
import { waitLabelParts, type GuardStatus } from '@/lib/pin-guard';
import { useDeviceOffline } from '@/lib/use-device-offline';
import { colors, spacing, themed, typeScale } from '@/theme/tokens';

export default function SignInScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const isOffline = useDeviceOffline();
  const { ownerPreview, signIn, pinLock, onboardingComplete, hasOwner, shopRestorePending } = useAuth();
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pinError, setPinError] = useState<string | null>(null);
  const [shakeKey, setShakeKey] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  // Right PIN: the boxes go green for a moment before the shop opens.
  const [verified, setVerified] = useState(false);
  // Too many wrong PINs lock the PIN for a while, and finally until the owner
  // signs in with email. The countdown below is for display only; every
  // attempt is checked again against the phone's own clock.
  const [lockEndsAt, setLockEndsAt] = useState<number | null>(null);
  const [onlineRequired, setOnlineRequired] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  // Once the last digit of the PIN lands it is checked straight away; the
  // button is then only for waiting, or for trying again after an error.
  const [autoLength] = useState(autoSubmitLength);

  const applyLock = useCallback((status: GuardStatus) => {
    setOnlineRequired(status.requiresOnline);
    const current = Date.now();
    setNow(current);
    setLockEndsAt(status.remainingMs > 0 ? current + status.remainingMs : null);
  }, []);

  // A lock survives closing the app, so check it when the screen opens.
  useEffect(() => {
    void pinLock().then(applyLock);
  }, [pinLock, applyLock]);

  useEffect(() => {
    if (lockEndsAt === null) return;
    const timer = setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= lockEndsAt) setLockEndsAt(null);
    }, 1000);
    return () => clearInterval(timer);
  }, [lockEndsAt]);

  const waitMs = lockEndsAt === null ? 0 : Math.max(0, lockEndsAt - now);
  const locked = onlineRequired || waitMs > 0;
  const wait = waitLabelParts(waitMs);
  const showOfflineNote = shouldShowOfflineSignInHint(isOffline, onlineRequired);

  async function handleSignIn(value = pin) {
    if (submitting || locked || value.length < 4) return;
    setError(null);
    setPinError(null);
    setSubmitting(true);
    try {
      const result = await signIn(value, {
        onVerified: async () => {
          setVerified(true);
          await successBeat();
        },
      });
      if (result === 'wrong-pin') {
        setPinError(t('auth.signIn.wrongPin'));
        setShakeKey((key) => key + 1);
        setPin('');
        return;
      }
      if (result === 'pin-locked' || result === 'online-required') {
        applyLock(await pinLock());
        setShakeKey((key) => key + 1);
        setPin('');
        return;
      }
      if (result === 'no-account') {
        setError(t('auth.signIn.noOwner'));
        return;
      }
      if (result === 'ambiguous-pin') {
        setError(t('auth.signIn.ambiguousPin'));
        return;
      }
      if (result === 'first-sign-in-offline') {
        setError(t('auth.signIn.firstSignInOffline'));
        return;
      }
      if (result === 'choose-pin') {
        router.push('/staff-sign-in');
        return;
      }
      if (result === 'locked-out') {
        setError(t('auth.signIn.lockedOut'));
        return;
      }
      // The index gate sends a finished shop to the tabs and an unfinished one
      // back to the setup screen it stopped on.
      router.replace('/');
    } catch (cause) {
      setVerified(false);
      setError(cause instanceof Error ? cause.message : t('auth.signIn.failed'));
    } finally {
      setSubmitting(false);
    }
  }

  const name = ownerPreview ? displayName(ownerPreview.name) : null;

  return (
    <SetupStep
      eyebrow={t('auth.signIn.title')}
      title={name ?? t('auth.signIn.title')}
      subtitle={t('auth.signIn.subtitle')}
      hero={name ? <Avatar name={name} /> : <Logo />}
      footer={
        // With auto-check on, the button shows only while checking, or to try
        // again after something other than a wrong PIN (which clears the boxes).
        !verified && (autoLength === null || submitting || (error && pin.length >= 4)) ? (
          <Button
            label={t(error && !submitting ? 'common.retry' : 'auth.signIn.action')}
            loading={submitting}
            disabled={pin.length < 4 || submitting || locked}
            disabledOpacity={0.75}
            onPress={() => void handleSignIn()}
          />
        ) : undefined
      }
    >
      <View style={styles.pinBlock}>
        <PinBoxes
          label={t('auth.signIn.pin')}
          value={pin}
          onChange={(value) => {
            setPin(value);
            if (error) setError(null);
            if (pinError) setPinError(null);
            if (autoLength !== null && value.length === autoLength && value.length > pin.length) {
              void handleSignIn(value);
            }
          }}
          error={pinError}
          invalid={(Boolean(error) || Boolean(pinError) || locked) && pin.length === 0}
          shakeKey={shakeKey}
          success={verified}
          onSubmit={() => void handleSignIn()}
          disabled={locked}
        />
        {hasOwner ? (
          <View style={styles.forgot}>
            {ownerPreview?.email ? (
              <TextLink accent label={t('auth.signIn.forgotPin')} onPress={() => router.push('/pin-reset')} />
            ) : (
              // Not saved online yet: no code can be sent, and wrong tries only make you wait.
              <Text style={styles.unsavedNote}>{t('auth.signIn.unsavedPin')}</Text>
            )}
            {name ? (
              // On a phone the staff share, the next person needs a way in
              // that is not under someone else's name.
              <TextLink
                label={t('auth.signIn.notYou', { name })}
                onPress={() => router.push('/staff-sign-in')}
              />
            ) : null}
          </View>
        ) : null}
      </View>

      {onlineRequired ? (
        <Notice tone="warning">{t('auth.signIn.onlineRequired')}</Notice>
      ) : waitMs > 0 ? (
        <Notice tone="warning">
          {t('auth.signIn.pinLocked', { time: t(`auth.signIn.wait.${wait.unit}`, { count: wait.count }) })}
        </Notice>
      ) : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
      {hasOwner && !onboardingComplete && !shopRestorePending ? (
        <Notice tone="info">{t('auth.signIn.setupContinues')}</Notice>
      ) : null}
      {showOfflineNote ? <Hint icon="wifi_off">{t('auth.signIn.offlineNote')}</Hint> : null}

      <SectionDivider label={t('auth.signIn.otherWays')} />
      <View style={styles.options}>
        <OptionRow
          icon="mail"
          title={t('auth.signIn.emailOption')}
          onPress={() => router.push('/email-sign-in')}
        />
      </View>
    </SetupStep>
  );
}

const styles = themed(() => StyleSheet.create({
  pinBlock: { gap: spacing.xs },
  forgot: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginLeft: -spacing.sm,
  },
  options: { gap: spacing.sm },
  unsavedNote: {
    flex: 1,
    fontSize: typeScale.label,
    color: colors.textMuted,
    lineHeight: 18,
    marginLeft: spacing.sm,
  },
}));

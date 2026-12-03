import { useRouter } from 'expo-router';
import { useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { OwnerMismatchError, useAuth } from '@/auth/session';
import { useSync } from '@/db/use-sync';
import { useI18n } from '@/i18n';
import { ApiError, type ApiErrorCode } from '@/lib/api';
import { colors, elevation, fonts, iconSize, radii, spacing, themed, touch, typeScale } from '@/theme/tokens';
import { CODE_LENGTH, CodeBoxes, Notice, successBeat } from './auth';
import { Button, Card, Field, Icon, IconBadge, IconButton, TextLink } from './ui';

// Hidden for the rest of this app session once the owner closes it.
let reminderDismissed = false;

const ERROR_KEYS: Partial<Record<ApiErrorCode, string>> = {
  offline: 'connect.error.offline',
  'invalid-code': 'auth.code.error.invalid',
  'expired-code': 'auth.code.error.expired',
  'too-many-attempts': 'auth.code.error.tooMany',
  validation: 'auth.code.error.invalid',
};

/**
 * Reconnects this phone to the owner's online account in place: the email is
 * filled in, one tap sends a 6-digit code, typing the sixth digit finishes.
 * No password, no new PIN and no leaving the screen.
 */
export function ConnectDevice({
  onConnected,
  lead,
  bare,
}: {
  /** Runs once the phone is connected, e.g. to finish adding a staff member. */
  onConnected?: (deviceToken: string) => void;
  /** One short line under the title that says why this is needed here. */
  lead?: string;
  /** Without its own card, for a sheet or panel that already has one. */
  bare?: boolean;
}) {
  const { t } = useI18n();
  const { ownerPreview, requestOwnerEmailCode, connectOwnerDevice } = useAuth();
  const [email, setEmail] = useState(ownerPreview?.email ?? '');
  const [code, setCode] = useState('');
  const [phase, setPhase] = useState<'email' | 'sending' | 'code' | 'checking' | 'done'>('email');
  const [error, setError] = useState<string | null>(null);
  const [demoCode, setDemoCode] = useState<string | null>(null);
  const [verified, setVerified] = useState(false);
  const [shakeKey, setShakeKey] = useState(0);

  function explain(cause: unknown, fallback: string): string {
    if (cause instanceof OwnerMismatchError) return t('connect.error.mismatch');
    if (cause instanceof ApiError) return t(ERROR_KEYS[cause.code] ?? fallback);
    return t(fallback);
  }

  async function send() {
    if (!email.trim() || phase === 'sending' || phase === 'checking') return;
    const back = phase === 'code' ? 'code' : 'email';
    setPhase('sending');
    setError(null);
    setCode('');
    try {
      const result = await requestOwnerEmailCode(email, ownerPreview?.phone);
      setDemoCode(result.demoCode ?? null);
      setPhase('code');
    } catch (cause) {
      setError(explain(cause, 'connect.error.send'));
      setPhase(back);
    }
  }

  async function confirm(value = code) {
    if (value.length !== CODE_LENGTH || phase === 'checking') return;
    setPhase('checking');
    setError(null);
    try {
      const token = await connectOwnerDevice(
        { email, code: value },
        {
          onVerified: async () => {
            setVerified(true);
            await successBeat();
          },
        }
      );
      setPhase('done');
      onConnected?.(token);
    } catch (cause) {
      setVerified(false);
      setError(explain(cause, 'auth.code.error.invalid'));
      setShakeKey((key) => key + 1);
      setCode('');
      setPhase('code');
    }
  }

  if (phase === 'done') return <Notice tone="success">{t('connect.done')}</Notice>;

  const askingCode = phase === 'code' || phase === 'checking';

  const content = (
    <>
      <View style={styles.head}>
        <IconBadge name="cloud_sync" tone="primary" size={44} />
        <View style={styles.flex}>
          <Text style={styles.title}>{t('connect.title')}</Text>
          <Text style={styles.lead}>{lead ?? t('connect.whyShort')}</Text>
        </View>
      </View>

      {askingCode ? (
        <>
          <View style={styles.sentTo}>
            <Text style={styles.lead}>{t('connect.sentTo')}</Text>
            <View style={styles.emailRow}>
              <Text style={styles.email} numberOfLines={1} ellipsizeMode="middle">
                {email.trim()}
              </Text>
              <TextLink accent label={t('connect.change')} onPress={() => setPhase('email')} />
            </View>
          </View>
          {demoCode ? <Notice tone="info">{`${demoCode} · ${t('auth.code.demoNote')}`}</Notice> : null}
          <CodeBoxes
            label={t('auth.code.label')}
            value={code}
            onChange={(next) => {
              setCode(next);
              setError(null);
            }}
            // The sixth digit submits, so there is nothing else to tap.
            onComplete={(next) => void confirm(next)}
            shakeKey={shakeKey}
            success={verified}
            disabled={phase === 'checking'}
          />
          {phase === 'checking' && !verified ? (
            <Button label={t('auth.code.checking')} loading disabled onPress={() => undefined} />
          ) : null}
          <TextLink label={t('verify.resend')} onPress={() => void send()} />
        </>
      ) : (
        <>
          <Field
            label={t('connect.email')}
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            icon="mail"
          />
          <Button
            label={phase === 'sending' ? t('auth.code.sending') : t('connect.send')}
            icon="send"
            loading={phase === 'sending'}
            disabled={!email.trim()}
            onPress={() => void send()}
          />
        </>
      )}

      {error ? <Notice tone="error">{error}</Notice> : null}
    </>
  );

  return bare ? <View style={styles.stack}>{content}</View> : <Card style={styles.stack}>{content}</Card>;
}

/** The connect steps in a bottom sheet, so a screen keeps its own layout. */
export function ConnectSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <Pressable style={styles.flex} onPress={onClose} accessible={false} />
        <View accessibilityViewIsModal style={[styles.sheet, { paddingBottom: insets.bottom + spacing.xl }]}>
          <View style={styles.grabber} />
          <ConnectDevice bare onConnected={() => setTimeout(onClose, 900)} />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/**
 * A small warning row, like the backup one, for a screen that needs the phone
 * connected (asking for mobile money, Smart Invoice, a trading record). It
 * replaces the full connect form inline: one line, and the steps open in a
 * sheet when tapped. Settings keeps the full form.
 */
export function ConnectNotice({ title, onConnected }: { title: string; onConnected?: () => void }) {
  const { t } = useI18n();
  const { deviceToken, ownerPreview } = useAuth();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  // Never saved online: there is no account to reconnect to, so save it first.
  const unsaved = !deviceToken && !ownerPreview?.email;
  // Stay mounted while the sheet is open: connecting sets the key mid-sheet,
  // and the sheet must still close properly and report back.
  if (deviceToken && !open) return null;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}. ${t(unsaved ? 'saveShop.card.title' : 'connect.tapToConnect')}`}
        onPress={() => (unsaved ? router.push('/save-shop') : setOpen(true))}
        android_ripple={{ color: colors.ripple }}
        style={({ pressed }) => [styles.reminder, pressed && styles.reminderPressed]}
      >
        <Icon name="cloud_off" size={iconSize.md} color={colors.warning} />
        <View style={styles.flex}>
          <Text style={styles.reminderTitle}>{title}</Text>
          <Text style={styles.reminderText}>{t(unsaved ? 'saveShop.card.title' : 'connect.tapToConnect')}</Text>
        </View>
        <Icon name="chevron_right" size={iconSize.md} color={colors.warning} />
      </Pressable>
      <ConnectSheet
        visible={open}
        onClose={() => {
          setOpen(false);
          onConnected?.();
        }}
      />
    </>
  );
}

/**
 * One slim line on Home for an owner whose phone is not connected, because
 * without the key nothing is backed up. Tapping it opens the sheet; the cross
 * hides it until the app is opened again.
 */
export function ConnectReminder({ dismissible = true }: { dismissible?: boolean } = {}) {
  const { t } = useI18n();
  const { user, deviceToken, ownerPreview } = useAuth();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(reminderDismissed);

  if (user?.role !== 'owner' || deviceToken || (dismissible && hidden)) return null;
  // Never saved online: there is no account to reconnect to yet.
  const unsaved = !ownerPreview?.email;

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          unsaved
            ? `${t('saveShop.card.title')}. ${t('saveShop.card.text')}`
            : `${t('connect.short')}. ${t('connect.tapToConnect')}`
        }
        onPress={() => (unsaved ? router.push('/save-shop') : setOpen(true))}
        android_ripple={{ color: colors.ripple }}
        style={({ pressed }) => [styles.reminder, pressed && styles.reminderPressed]}
      >
        <Icon name="cloud_off" size={iconSize.md} color={colors.warning} />
        <View style={styles.flex}>
          <Text style={styles.reminderTitle}>{t(unsaved ? 'saveShop.card.title' : 'connect.short')}</Text>
          <Text style={styles.reminderText}>{t(unsaved ? 'saveShop.card.text' : 'connect.tapToConnect')}</Text>
        </View>
        {dismissible ? (
          <IconButton
            name="close"
            label={t('connect.later')}
            onPress={() => {
              reminderDismissed = true;
              setHidden(true);
            }}
          />
        ) : (
          <Icon name="chevron_right" size={iconSize.md} color={colors.warning} />
        )}
      </Pressable>
      <ConnectSheet visible={open} onClose={() => setOpen(false)} />
    </>
  );
}

/**
 * Says in plain words why changes are not uploading, with the one thing that
 * fixes it. Shown on Home and in Settings so a stuck backup is never only at
 * the bottom of a settings page.
 */
export function SyncProblemBanner() {
  const { t } = useI18n();
  const { user } = useAuth();
  const sync = useSync();
  const [open, setOpen] = useState(false);
  const problem = sync.problem;
  if (!problem || (problem === 'offline' && sync.pending === 0)) return null;

  const owner = user?.role === 'owner';
  const count = sync.pending;
  const title = problem === 'expired' ? t('sync.problem.expired.title') : t('sync.problem.title');
  const text =
    problem === 'expired'
      ? owner
        ? t('sync.problem.expired.owner', { count })
        : t('sync.problem.expired.staff', { count })
      : problem === 'offline'
        ? t('sync.problem.offline', { count })
        : t('sync.problem.server', { count });
  const action =
    problem === 'expired'
      ? owner
        ? t('sync.problem.expired.action')
        : null
      : sync.busy
        ? t('sync.syncing')
        : t('sync.problem.retry');
  const onPress =
    problem === 'expired'
      ? owner
        ? () => setOpen(true)
        : undefined
      : () => {
          if (!sync.busy) void sync.syncNow();
        };

  return (
    <>
      <Pressable
        accessibilityRole={onPress ? 'button' : 'text'}
        accessibilityLabel={`${title}. ${text}${action ? `. ${action}` : ''}`}
        accessibilityLiveRegion="polite"
        disabled={!onPress}
        onPress={onPress}
        android_ripple={onPress ? { color: colors.ripple } : undefined}
        style={({ pressed }) => [styles.reminder, pressed && styles.reminderPressed]}
      >
        <Icon name={problem === 'offline' ? 'cloud_off' : 'sync_problem'} size={iconSize.md} color={colors.warning} />
        <View style={styles.flex}>
          <Text style={styles.reminderTitle}>{title}</Text>
          <Text style={styles.reminderText}>{text}</Text>
          {action ? <Text style={styles.reminderAction}>{action}</Text> : null}
        </View>
        {onPress ? <Icon name="chevron_right" size={iconSize.md} color={colors.warning} /> : null}
      </Pressable>
      <ConnectSheet
        visible={open}
        onClose={() => {
          setOpen(false);
          // Connected or not, try again: a fresh key uploads straight away.
          void sync.syncNow();
        }}
      />
    </>
  );
}

const styles = themed(() => StyleSheet.create({
  flex: { flex: 1 },
  stack: { gap: spacing.lg },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  title: { fontFamily: fonts.display, fontSize: typeScale.heading, color: colors.text },
  lead: { fontSize: typeScale.label, lineHeight: 19, color: colors.textMuted },
  sentTo: { gap: 2 },
  emailRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  email: { flexShrink: 1, fontSize: typeScale.body, fontWeight: '700', color: colors.text },
  backdrop: { flex: 1, backgroundColor: 'rgba(30, 30, 28, 0.45)' },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.md,
    ...elevation.raised,
  },
  grabber: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: radii.pill,
    backgroundColor: colors.border,
    marginBottom: spacing.lg,
  },
  reminder: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: touch.minHeight + spacing.md,
    paddingLeft: spacing.lg,
    paddingRight: spacing.md,
    borderRadius: radii.lg,
    backgroundColor: colors.warningSoft,
    overflow: 'hidden',
  },
  reminderPressed: { opacity: 0.85 },
  reminderTitle: { fontSize: typeScale.body, fontWeight: '700', color: colors.warning },
  reminderText: { fontSize: typeScale.label, color: colors.text },
  reminderAction: { marginTop: 2, fontSize: typeScale.label, fontWeight: '700', color: colors.warning },
}));

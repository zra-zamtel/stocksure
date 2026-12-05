import { useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { useAuth } from '@/auth/session';
import { Notice } from '@/components/auth';
import { ConnectNotice } from '@/components/connect-device';
import { Button, Card, Choice, Field, Icon, Pill, Row, SectionTitle } from '@/components/ui';
import { useShop } from '@/db/hooks';
import { saveSmartInvoiceLink } from '@/db/repos';
import { useSyncRenewing } from '@/db/use-sync';
import { useI18n } from '@/i18n';
import {
  ApiError,
  connectSmartInvoiceOnServer,
  getSmartInvoiceStatusOnServer,
  sendSmartInvoiceNowOnServer,
  setSmartInvoicePracticeOffline,
  type SmartInvoiceStatus,
  withDeviceTokenRetry,
} from '@/lib/api';
import { formatDateTime, formatDay } from '@/lib/format';
import { colors, radii, spacing, themed, typeScale } from '@/theme/tokens';

type Connected = Extract<SmartInvoiceStatus, { connected: true }>;

/**
 * ZRA Smart Invoice, the StockSure way, shown on its own screen. On their own,
 * a trader would have to apply for a VSDC, wait for approval and install
 * software. Here they type their TPIN once and StockSure sends every sale for
 * them.
 *
 * Practice mode: the server talks to a simulated VSDC until ZRA certifies
 * StockSure, and every screen says so.
 */
export function SmartInvoicePanel() {
  const { t } = useI18n();
  const db = useSQLiteContext();
  const { deviceToken, renewDeviceToken } = useAuth();
  const syncRenewing = useSyncRenewing();
  const { data: shop } = useShop();
  const [status, setStatus] = useState<SmartInvoiceStatus | null>(null);
  const [tpin, setTpin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Which stage of a send (1-4) or of connecting (1-3) is under way, for the pipeline.
  const [sendPhase, setSendPhase] = useState<number | null>(null);
  const [connectPhase, setConnectPhase] = useState<number | null>(null);
  const busyRef = useRef(false);
  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  const describe = useCallback(
    (cause: unknown) => {
      if (cause instanceof ApiError) {
        if (cause.code === 'offline') return t('si.error.offline');
        if (cause.code === 'unauthorized') return t('si.error.signIn');
        if (cause.code === 'validation') return cause.message;
      }
      return t('si.error.server');
    },
    [t]
  );

  /** One online call, renewing an expired device key once before giving up. */
  const withKey = useCallback(
    <T,>(token: string, call: (key: string) => Promise<T>): Promise<T> =>
      withDeviceTokenRetry(token, renewDeviceToken, call),
    [renewDeviceToken]
  );

  const load = useCallback(async (quiet = false) => {
    if (!deviceToken || !shop) return;
    try {
      const next = await withKey(deviceToken, (key) =>
        getSmartInvoiceStatusOnServer({ deviceToken: key, shopId: shop.id })
      );
      setStatus(next);
      setError(null);
    } catch (cause) {
      // A background refresh that misses is not worth an error.
      if (!quiet) setError(describe(cause));
    }
  }, [deviceToken, describe, shop, withKey]);

  useFocusEffect(
    useCallback(() => {
      if (shop?.tpin) setTpin((current) => current || shop.tpin || '');
      void load();
      // Keep the page alive: pick up sales and receipts while it is open.
      const id = setInterval(() => {
        if (!busyRef.current) void load(true);
      }, 5000);
      return () => clearInterval(id);
    }, [load, shop])
  );

  async function connect() {
    if (busy) return;
    if (!deviceToken || !shop) {
      // The connect panel above is already showing for a missing key.
      if (!shop) setError(t('si.error.signIn'));
      return;
    }
    const digits = tpin.replace(/\D/g, '');
    if (digits.length !== 10) {
      setError(t('si.error.tpin'));
      return;
    }
    setBusy(true);
    setError(null);
    setConnectPhase(0);
    try {
      // Make sure the server has every sale before it sends them on.
      await syncRenewing(deviceToken).catch(() => undefined);
      await pause(700);
      setConnectPhase(1);
      const next = await withKey(deviceToken, (key) =>
        connectSmartInvoiceOnServer({ deviceToken: key, shopId: shop.id, tpin: digits })
      );
      await pause(700);
      setConnectPhase(2);
      if (next.connected) {
        await saveSmartInvoiceLink(db, {
          tpin: next.tpin,
          sdcId: next.sdcId,
          connectedAt: next.connectedAt,
          simulated: next.simulated,
        });
        // Bring the ZRA receipt numbers down to this phone.
        await syncRenewing(deviceToken).catch(() => undefined);
      }
      await pause(500);
      setConnectPhase(3);
      await pause(900);
      setStatus(next);
    } catch (cause) {
      setError(describe(cause));
    } finally {
      setConnectPhase(null);
      setBusy(false);
    }
  }

  async function sendNow() {
    if (busy) return;
    // The connect panel above is already showing for a missing key.
    if (!deviceToken) return;
    setBusy(true);
    setError(null);
    setSendPhase(1);
    try {
      // Up first, so the server has every sale; then send; then bring the
      // receipt numbers down. Each stage shows on the pipeline as it happens.
      await syncRenewing(deviceToken);
      await pause(700);
      setSendPhase(2);
      if (shop) {
        setStatus(
          await withKey(deviceToken, (key) => sendSmartInvoiceNowOnServer({ deviceToken: key, shopId: shop.id }))
        );
      }
      await pause(700);
      setSendPhase(3);
      await syncRenewing(deviceToken);
      await pause(600);
      setSendPhase(4);
      await pause(1600);
    } catch (cause) {
      setError(describe(cause));
    } finally {
      setSendPhase(null);
      setBusy(false);
    }
  }

  /** Practice only: make ZRA stop answering, or come back and take what waited. */
  async function setOffline(zraOffline: boolean) {
    if (busy || !deviceToken || !shop) return;
    setBusy(true);
    setError(null);
    try {
      setStatus(
        await withKey(deviceToken, (key) =>
          setSmartInvoicePracticeOffline({ deviceToken: key, shopId: shop.id, zraOffline })
        )
      );
      if (!zraOffline) await syncRenewing(deviceToken).catch(() => undefined);
    } catch (cause) {
      setError(describe(cause));
    } finally {
      setBusy(false);
    }
  }

  const connected = status?.connected ? (status as Connected) : null;
  /** A short beat between stages so each one can be seen; skipped once a real (not practice) link is live. */
  const pause = (ms: number) =>
    connected && !connected.simulated ? Promise.resolve() : new Promise<void>((resolve) => setTimeout(resolve, ms));

  return (
    <>
      <Notice tone="warning" icon="science">
        {t('si.practice')}
      </Notice>

      {/* Smart Invoice talks to the server, so an unconnected phone reconnects
          right here; the status reloads by itself once the key is saved. */}
      {deviceToken ? null : <ConnectNotice title={t('connect.forSmartInvoice')} />}

      {connected ? (
        <>
          <Notice tone="success">{t('si.connected', { name: connected.taxpayerName })}</Notice>
          <Pipeline
            title={t('si.pipe.title')}
            steps={sendSteps(connected, sendPhase, t)}
            live={
              sendPhase
                ? t(['', 'si.pipe.live.saving', 'si.pipe.live.sending', 'si.pipe.live.receipts', 'si.pipe.live.done'][sendPhase])
                : connected.waitingCount > 0 && !connected.zraOffline
                  ? t('si.waitingHint')
                  : t('si.pipe.live.idle')
            }
          />
          <View style={styles.stats}>
            <Stat value={connected.sentCount} label={t('si.stat.sent')} tone="success" />
            <Stat value={connected.waitingCount} label={t('si.stat.waiting')} tone="warning" />
            <Stat value={connected.refundCount} label={t('si.stat.refunds')} tone="neutral" />
          </View>
          {connected.zraOffline ? <Notice tone="warning">{t('si.offlineOn')}</Notice> : null}
          {connected.waitingCount > 0 && !connected.zraOffline ? (
            <Notice tone="info">{t('si.waitingHint')}</Notice>
          ) : null}
          {connected.failedCount > 0 ? (
            <Notice tone="warning">{t('si.failed', { count: connected.failedCount })}</Notice>
          ) : null}

          <SectionTitle>{t('si.details')}</SectionTitle>
          <Card>
            <Row label={t('si.tpin')} value={connected.tpin} />
            <Row label={t('si.device')} value={connected.sdcId} />
            <Row label={t('si.branch')} value={connected.branchId} />
            <Row label={t('si.since')} value={formatDay(connected.connectedAt)} />
            <Row
              label={t('si.lastSent')}
              value={connected.lastSentAt ? formatDateTime(connected.lastSentAt) : t('common.notYet')}
            />
          </Card>
          <Text style={styles.muted}>{t('si.receiptHint')}</Text>
          <Button
            label={busy ? t('si.sending') : t('si.sendNow')}
            disabled={busy}
            onPress={() => void sendNow()}
          />

          {connected.simulated ? (
            <>
              <SectionTitle>{t('si.practiceTitle')}</SectionTitle>
              <Choice
                kind="checkbox"
                icon="cloud_off"
                label={t('si.offlineSwitch')}
                selected={Boolean(connected.zraOffline)}
                onPress={() => void setOffline(!connected.zraOffline)}
              />
              <Text style={styles.muted}>{t('si.offlineHint')}</Text>
            </>
          ) : null}
        </>
      ) : deviceToken ? (
        // Not connected yet: three steps, the tax number, one button. Without
        // a device key the connect card above is the only thing to do.
        <>
          {connectPhase !== null ? (
            <Pipeline
              title={t('si.pipe.c.title')}
              steps={connectSteps(connectPhase, t)}
              live={connectPhase >= 3 ? t('si.pipe.c.done') : t('si.connecting')}
            />
          ) : null}
          <Card>
            <Step n={1} text={t('si.step1')} />
            <Step n={2} text={t('si.step2')} />
            <Step n={3} text={t('si.step3')} />
          </Card>
          <Field
            label={t('si.tpin')}
            value={tpin}
            onChangeText={setTpin}
            placeholder={t('si.tpinPlaceholder')}
            keyboardType="numeric"
            maxLength={12}
            icon="badge"
            required
          />
          <Button
            label={busy ? t('si.connecting') : t('si.connect')}
            disabled={busy}
            onPress={() => void connect()}
          />
        </>
      ) : null}

      {error ? <Notice tone="error">{error}</Notice> : null}
    </>
  );
}

type StepState = 'done' | 'active' | 'pending';
type PipeStep = { key: string; title: string; state: StepState; pill?: { label: string; tone: 'success' | 'warning' | 'neutral' } };
type Translate = (key: string, vars?: Record<string, string | number>) => string;

/** Where a sale stands on its way to ZRA. During a send, the stage under way; otherwise what the counts say. */
function sendSteps(c: Connected, phase: number | null, t: Translate): PipeStep[] {
  const waiting = c.waitingCount > 0;
  let signed: StepState = 'done';
  let sent: StepState;
  let receipt: StepState;
  if (phase) {
    signed = phase === 1 ? 'active' : 'done';
    sent = phase === 2 ? 'active' : phase > 2 ? 'done' : 'pending';
    receipt = phase === 3 ? 'active' : phase === 4 ? 'done' : 'pending';
  } else {
    sent = waiting ? 'active' : c.sentCount > 0 ? 'done' : 'pending';
    receipt = c.sentCount > 0 ? 'done' : 'pending';
  }
  return [
    { key: 'recorded', title: t('si.pipe.recorded'), state: 'done' },
    { key: 'signed', title: t('si.pipe.signed'), state: signed },
    {
      key: 'sent',
      title: t('si.pipe.sent'),
      state: sent,
      pill: !phase && waiting ? { label: t('si.pipe.waitingPill', { count: c.waitingCount }), tone: 'warning' } : undefined,
    },
    {
      key: 'receipt',
      title: t('si.pipe.receipt'),
      state: receipt,
      pill: c.sentCount > 0 ? { label: t('si.pipe.receiptsPill', { count: c.sentCount }), tone: 'success' } : undefined,
    },
  ];
}

function connectSteps(phase: number, t: Translate): PipeStep[] {
  const state = (i: number): StepState => (phase > i ? 'done' : phase === i ? 'active' : 'pending');
  return [
    { key: 'check', title: t('si.pipe.c.check'), state: state(0) },
    { key: 'register', title: t('si.pipe.c.register'), state: state(1) },
    { key: 'link', title: t('si.pipe.c.link'), state: state(2) },
  ];
}

function Pipeline({ title, steps, live }: { title: string; steps: PipeStep[]; live: string }) {
  return (
    <Card>
      <Text style={styles.pipeTitle}>{title}</Text>
      {steps.map((step, i) => (
        <View key={step.key} style={styles.pipeRow}>
          <View style={styles.pipeRail}>
            <StepDot state={step.state} />
            {i < steps.length - 1 ? <View style={[styles.pipeLine, step.state === 'done' && styles.pipeLineDone]} /> : null}
          </View>
          <View style={styles.pipeBody}>
            <Text style={[styles.pipeText, step.state === 'pending' && styles.pipePending]}>{step.title}</Text>
            {step.pill ? <Pill label={step.pill.label} tone={step.pill.tone} /> : null}
          </View>
        </View>
      ))}
      <Text style={styles.pipeLive} accessibilityLiveRegion="polite">
        {live}
      </Text>
    </Card>
  );
}

/** Done = a green tick; under way = a blue dot that breathes; not yet = an empty ring. */
function StepDot({ state }: { state: StepState }) {
  const reduce = useReducedMotion();
  const glow = useSharedValue(1);
  useEffect(() => {
    if (state === 'active' && !reduce) {
      glow.value = withRepeat(withSequence(withTiming(0.3, { duration: 650 }), withTiming(1, { duration: 650 })), -1);
    } else {
      cancelAnimation(glow);
      glow.value = 1;
    }
    return () => cancelAnimation(glow);
  }, [glow, reduce, state]);
  const pulse = useAnimatedStyle(() => ({ opacity: glow.value }));
  if (state === 'done') {
    return (
      <View style={[styles.dot, styles.dotDone]}>
        <Icon name="check" size={16} color={colors.primaryText} />
      </View>
    );
  }
  return (
    <View style={[styles.dot, state === 'active' ? styles.dotActive : styles.dotPending]}>
      {state === 'active' ? <Animated.View style={[styles.dotCore, pulse]} /> : null}
    </View>
  );
}

function Step({ n, text }: { n: number; text: string }) {
  return (
    <View style={styles.step}>
      <View style={styles.stepNo}>
        <Text style={styles.stepNoText}>{n}</Text>
      </View>
      <Text style={styles.stepText}>{text}</Text>
    </View>
  );
}

function Stat({ value, label, tone }: { value: number; label: string; tone: 'success' | 'warning' | 'neutral' }) {
  return (
    <Card style={styles.stat}>
      <Text style={[styles.statValue, tone === 'success' && { color: colors.success }]}>{value}</Text>
      <Pill label={label} tone={tone} />
    </Card>
  );
}

const styles = themed(() => StyleSheet.create({
  step: { flexDirection: 'row', gap: spacing.md, alignItems: 'center', paddingVertical: spacing.xs },
  stepNo: {
    width: 28,
    height: 28,
    borderRadius: radii.pill,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepNoText: { fontWeight: '800', color: colors.primaryInk },
  stepText: { flex: 1, fontSize: typeScale.body, color: colors.text },
  pipeTitle: { fontSize: typeScale.body, fontWeight: '800', color: colors.text, marginBottom: spacing.sm },
  pipeRow: { flexDirection: 'row', gap: spacing.md },
  pipeRail: { alignItems: 'center', width: 26 },
  pipeLine: { flex: 1, width: 2, minHeight: 18, backgroundColor: colors.border, marginVertical: 2 },
  pipeLineDone: { backgroundColor: colors.success },
  pipeBody: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, minHeight: 26, paddingBottom: spacing.md },
  pipeText: { flex: 1, fontSize: typeScale.body, fontWeight: '600', color: colors.text },
  pipePending: { color: colors.textMuted, fontWeight: '500' },
  pipeLive: { marginTop: spacing.xs, fontSize: typeScale.label, color: colors.textMuted },
  dot: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  dotDone: { backgroundColor: colors.success },
  dotActive: { borderWidth: 2, borderColor: colors.primary, backgroundColor: colors.primarySoft },
  dotCore: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.primary },
  dotPending: { borderWidth: 2, borderColor: colors.border },
  stats: { flexDirection: 'row', gap: spacing.sm },
  stat: { flex: 1, alignItems: 'center', gap: spacing.xs },
  statValue: { fontSize: typeScale.title, fontWeight: '800', color: colors.text },
  muted: { fontSize: typeScale.label, color: colors.textMuted },
}));

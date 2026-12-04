import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '@/auth/session';
import { ConnectNotice } from '@/components/connect-device';
import { Icon, IconButton, Screen } from '@/components/ui';
import {
  appendTaxMateMessage,
  createTaxMateConversation,
  listTaxMateConversations,
  loadTaxMateMessages,
  type LocalTaxMateConversation,
  type LocalTaxMateSuggestion,
} from '@/db/repos';
import { useI18n } from '@/i18n';
import { ApiError, askTaxMateOnServer, withDeviceTokenRetry, type TaxMateReply } from '@/lib/api';
import { taxMatePreviewReply } from '@/lib/taxmate-preview';
import { TAXMATE_STEP_DELAY_MS, type TaxMateStep } from '@/lib/taxmate-progress';
import { colors, radii, spacing, themed, touch, typeScale } from '@/theme/tokens';

/**
 * TaxMate: questions about the shop's records and reviewed tax guidance.
 *
 * Every reply is written by the server from reviewed answers and the shop's
 * synced records (backend taxmate/services.py), so the figures are in the
 * reply text itself and no separate figures card repeats them. Chats are kept
 * on this phone only. Opened from the floating button on the tabs.
 */

type ChatMessage = {
  role: 'user' | 'assistant';
  content: string;
  suggestions?: LocalTaxMateSuggestion[];
  /** Set on a failed send that can be tried again. */
  retryQuestion?: string;
};

type About = Pick<TaxMateReply, 'disclaimer' | 'official_channel' | 'data_notice' | 'language_note'>;

const PREVIEW_MODE = __DEV__ && process.env.EXPO_PUBLIC_TAXMATE_PREVIEW === '1';
const STARTERS = ['taxmate.starter.sales', 'taxmate.starter.stock', 'taxmate.starter.due'] as const;

export default function TaxMateScreen() {
  const { t, language } = useI18n();
  const db = useSQLiteContext();
  const { deviceToken, renewDeviceToken, user } = useAuth();
  const ownerId = user?.id ?? null;

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<LocalTaxMateConversation[]>([]);
  const [ready, setReady] = useState(false);
  const [question, setQuestion] = useState('');
  const [sending, setSending] = useState(false);
  const [step, setStep] = useState<TaxMateStep>('reading');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [about, setAbout] = useState<About | null>(null);
  const sendingRef = useRef(false);
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);

  const greeting: ChatMessage = { role: 'assistant', content: t('taxmate.greeting') };

  useEffect(() => {
    if (!ownerId) return;
    let cancelled = false;
    void (async () => {
      try {
        const existing = await listTaxMateConversations(db, ownerId);
        const active = existing[0]?.id ?? (await createTaxMateConversation(db, ownerId));
        const stored = await loadTaxMateMessages(db, ownerId, active);
        if (cancelled) return;
        setConversationId(active);
        setMessages(stored);
        setConversations(await listTaxMateConversations(db, ownerId));
      } catch {
        if (!cancelled) setMessages([{ role: 'assistant', content: t('taxmate.historyFailed') }]);
      } finally {
        if (!cancelled) setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
    // t only changes with the language; the chat itself does not reload for it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, ownerId]);

  async function remember(message: ChatMessage) {
    if (!ownerId || !conversationId) return;
    try {
      await appendTaxMateMessage(db, ownerId, conversationId, message);
      setConversations(await listTaxMateConversations(db, ownerId));
    } catch {
      // The chat stays usable on screen even if this phone could not save it.
    }
  }

  async function openConversation(id: string) {
    if (!ownerId) return;
    setConversationId(id);
    setMessages(await loadTaxMateMessages(db, ownerId, id));
    setHistoryOpen(false);
  }

  async function newConversation() {
    if (!ownerId) return;
    const id = await createTaxMateConversation(db, ownerId);
    setConversationId(id);
    setMessages([]);
    setConversations(await listTaxMateConversations(db, ownerId));
    setHistoryOpen(false);
  }

  function errorText(cause: unknown): { text: string; canRetry: boolean } {
    if (cause instanceof ApiError) {
      if (cause.code === 'offline') return { text: t('taxmate.error.offline'), canRetry: true };
      if (cause.code === 'unauthorized') return { text: t('taxmate.error.signIn'), canRetry: false };
    }
    return { text: t('taxmate.error.server'), canRetry: true };
  }

  async function send(text = question) {
    const prompt = text.trim();
    if (!prompt || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setStep('reading');
    const stepTimer = setTimeout(() => setStep('working'), TAXMATE_STEP_DELAY_MS);
    const history = messages.slice(-8).map(({ role, content }) => ({ role, content }));
    const asked: ChatMessage = { role: 'user', content: prompt };
    setMessages((current) => [...current, asked]);
    setQuestion('');
    requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
    void remember(asked);
    try {
      const reply = PREVIEW_MODE
        ? taxMatePreviewReply(prompt)
        : await withDeviceTokenRetry(deviceToken, renewDeviceToken, (token) =>
            askTaxMateOnServer({ question: prompt, language, history, deviceToken: token })
          );
      setAbout({
        disclaimer: reply.disclaimer,
        official_channel: reply.official_channel,
        data_notice: reply.data_notice,
        language_note: reply.language_note,
      });
      const answer: ChatMessage = {
        role: 'assistant',
        content: reply.language_note ? `${reply.answer}\n\n${reply.language_note}` : reply.answer,
        suggestions: reply.suggested_topics?.length ? reply.suggested_topics : reply.related,
      };
      setMessages((current) => [...current, answer]);
      void remember(answer);
    } catch (cause) {
      const { text: failure, canRetry } = errorText(cause);
      // A failed send is shown but not saved: the question can simply be asked again.
      setMessages((current) => [...current, { role: 'assistant', content: failure, ...(canRetry ? { retryQuestion: prompt } : {}) }]);
    } finally {
      clearTimeout(stepTimer);
      sendingRef.current = false;
      setSending(false);
      requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
    }
  }

  const shown = messages.length ? messages : [greeting];
  const canSend = ready && !sending && question.trim().length > 0;

  return (
    <Screen
      back
      offBar
      scroll={false}
      title={t('taxmate.title')}
      action={<IconButton name="history" label={t('taxmate.history')} onPress={() => setHistoryOpen(true)} />}
      footer={
        <View style={styles.composer}>
          <TextInput
            accessibilityLabel={t('taxmate.placeholder')}
            value={question}
            onChangeText={setQuestion}
            placeholder={t('taxmate.placeholder')}
            placeholderTextColor={colors.textMuted}
            multiline
            submitBehavior="blurAndSubmit"
            returnKeyType="send"
            onSubmitEditing={() => void send()}
            maxLength={500}
            editable={!sending}
            style={styles.input}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('taxmate.send')}
            accessibilityState={{ disabled: !canSend, busy: sending }}
            disabled={!canSend}
            onPress={() => void send()}
            style={({ pressed }) => [styles.send, (pressed || !canSend) && styles.sendMuted]}
          >
            {sending ? <ActivityIndicator color={colors.primaryText} /> : <Icon name="send" color={colors.primaryText} />}
          </Pressable>
        </View>
      }
    >
      {PREVIEW_MODE ? <Text style={styles.preview}>{t('taxmate.preview')}</Text> : <ConnectNotice title={t('taxmate.connect')} />}

      <ScrollView ref={scrollRef} contentContainerStyle={styles.thread} keyboardShouldPersistTaps="handled">
        {shown.map((message, index) => (
          <View key={`${index}-${message.role}`} style={[styles.row, message.role === 'user' && styles.userRow]}>
            <View
              accessible
              accessibilityLabel={`${message.role === 'user' ? t('ussd.you') : t('taxmate.title')}: ${message.content}`}
              style={[styles.bubble, message.role === 'user' ? styles.userBubble : styles.assistantBubble]}
            >
              <Text style={[styles.text, message.role === 'user' && styles.userText]}>{message.content}</Text>
            </View>
            {message.retryQuestion && index === shown.length - 1 && !sending ? (
              <Chip icon="refresh" label={t('common.retry')} onPress={() => void send(message.retryQuestion)} />
            ) : null}
            {message.role === 'assistant' && message.suggestions?.length ? (
              <View style={styles.chips}>
                {message.suggestions.map((suggestion) => (
                  <Chip
                    key={`${index}-${suggestion.id}`}
                    label={suggestion.question}
                    disabled={sending}
                    onPress={() => void send(suggestion.question)}
                  />
                ))}
              </View>
            ) : null}
          </View>
        ))}

        {sending ? (
          <View style={styles.progress} accessibilityLiveRegion="polite">
            <ActivityIndicator color={colors.primaryInk} />
            <Text style={styles.progressText}>
              {t(step === 'reading' ? 'taxmate.progress.reading' : 'taxmate.progress.working')}
            </Text>
          </View>
        ) : null}

        {messages.length === 0 ? (
          <View style={styles.chips}>
            {STARTERS.map((key) => (
              <Chip key={key} label={t(key)} disabled={sending || !ready} onPress={() => void send(t(key))} />
            ))}
          </View>
        ) : null}

        <Pressable accessibilityRole="button" onPress={() => setAboutOpen(true)} style={styles.aboutLink}>
          <Icon name="info" color={colors.textMuted} />
          <Text style={styles.aboutText}>{t('taxmate.guidance')}</Text>
        </Pressable>
      </ScrollView>

      <Sheet visible={historyOpen} title={t('taxmate.history')} onClose={() => setHistoryOpen(false)} closeLabel={t('common.close')}>
        <Pressable accessibilityRole="button" onPress={() => void newConversation()} style={styles.newChat}>
          <Icon name="add" color={colors.primaryInk} />
          <Text style={styles.newChatText}>{t('taxmate.newChat')}</Text>
        </Pressable>
        {!ready ? <Text style={styles.aboutBody}>{t('taxmate.loading')}</Text> : null}
        {conversations.map((item) => (
          <Pressable
            key={item.id}
            accessibilityRole="button"
            accessibilityState={{ selected: item.id === conversationId }}
            onPress={() => void openConversation(item.id)}
            style={styles.historyItem}
          >
            <Icon name="chat" color={colors.textMuted} />
            <Text numberOfLines={2} style={styles.historyText}>
              {item.title || t('taxmate.newChat')}
            </Text>
            {item.id === conversationId ? <Icon name="check" color={colors.primaryInk} /> : null}
          </Pressable>
        ))}
      </Sheet>

      <Sheet visible={aboutOpen} title={t('taxmate.about')} onClose={() => setAboutOpen(false)} closeLabel={t('common.close')}>
        <Text style={styles.aboutHeading}>{t('taxmate.about.uses')}</Text>
        <Text style={styles.aboutBody}>{t('taxmate.about.usesBody')}</Text>
        <Text style={styles.aboutHeading}>{t('taxmate.about.data')}</Text>
        <Text style={styles.aboutBody}>{about?.data_notice ?? t('taxmate.about.dataBody')}</Text>
        <Text style={styles.aboutBody}>{t('taxmate.about.noSecrets')}</Text>
        <Text style={styles.aboutHeading}>{t('taxmate.about.guidance')}</Text>
        <Text style={styles.aboutBody}>{about?.disclaimer ?? t('taxmate.about.guidanceBody')}</Text>
        {about?.official_channel ? <Text style={styles.aboutBody}>{about.official_channel}</Text> : null}
      </Sheet>
    </Screen>
  );
}

function Chip({
  label,
  icon,
  disabled,
  onPress,
}: {
  label: string;
  icon?: 'refresh';
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.chip, pressed && styles.chipPressed, disabled && styles.chipDisabled]}
    >
      {icon ? <Icon name={icon} color={colors.textMuted} /> : null}
      <Text style={styles.chipText}>{label}</Text>
    </Pressable>
  );
}

function Sheet({
  visible,
  title,
  closeLabel,
  onClose,
  children,
}: {
  visible: boolean;
  title: string;
  closeLabel: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal
      visible={visible}
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.overlay}>
        <Pressable
          style={styles.scrim}
          onPress={onClose}
          accessible={false}
          importantForAccessibility="no"
        />
        <View
          accessibilityViewIsModal
          style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.lg }]}
        >
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle} accessibilityRole="header">
              {title}
            </Text>
            <IconButton name="close" label={closeLabel} onPress={onClose} />
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sheetBody}>
            {children}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    preview: { color: colors.textMuted, fontSize: typeScale.label, marginBottom: spacing.sm },
    progress: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xs },
    progressText: { color: colors.textMuted, fontSize: typeScale.label },
    thread: { gap: spacing.md, paddingBottom: spacing.lg },
    row: { alignItems: 'flex-start', gap: spacing.xs },
    userRow: { alignItems: 'flex-end' },
    bubble: { maxWidth: '88%', borderRadius: radii.lg, padding: spacing.md },
    assistantBubble: { backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
    userBubble: { backgroundColor: colors.primary },
    text: { color: colors.text, fontSize: typeScale.body, lineHeight: 23 },
    userText: { color: colors.primaryText },
    chips: { gap: spacing.xs, alignItems: 'flex-start', maxWidth: '88%' },
    chip: {
      minHeight: touch.minHeight,
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radii.pill,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.xs,
    },
    chipPressed: { backgroundColor: colors.surfaceAlt },
    chipDisabled: { opacity: 0.55 },
    chipText: { color: colors.text, fontSize: typeScale.label },
    aboutLink: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: touch.minHeight, marginTop: spacing.sm },
    aboutText: { flex: 1, color: colors.textMuted, fontSize: typeScale.label },
    composer: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm },
    input: {
      flex: 1,
      minHeight: touch.minHeight,
      maxHeight: 120,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radii.lg,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      color: colors.text,
      backgroundColor: colors.surface,
      fontSize: typeScale.body,
    },
    send: {
      width: touch.minHeight,
      height: touch.minHeight,
      borderRadius: radii.pill,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.primary,
    },
    sendMuted: { opacity: 0.55 },
    overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.scrim },
    scrim: { ...StyleSheet.absoluteFill },
    sheet: {
      maxHeight: '80%',
      backgroundColor: colors.surface,
      borderTopLeftRadius: radii.xl,
      borderTopRightRadius: radii.xl,
      padding: spacing.lg,
    },
    sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    sheetTitle: { color: colors.text, fontSize: typeScale.heading, fontWeight: '700' },
    sheetBody: { gap: spacing.sm, paddingBottom: spacing.lg },
    newChat: {
      minHeight: touch.minHeight,
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radii.md,
      paddingHorizontal: spacing.md,
    },
    newChatText: { color: colors.primaryInk, fontSize: typeScale.body, fontWeight: '600' },
    historyItem: {
      minHeight: touch.minHeight,
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      paddingHorizontal: spacing.sm,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    historyText: { flex: 1, color: colors.text, fontSize: typeScale.body },
    aboutHeading: { color: colors.text, fontSize: typeScale.label, fontWeight: '700', marginTop: spacing.sm },
    aboutBody: { color: colors.textMuted, fontSize: typeScale.body, lineHeight: 22 },
  })
);

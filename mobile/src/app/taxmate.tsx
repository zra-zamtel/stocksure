import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSQLiteContext } from 'expo-sqlite';
import { useAuth } from '@/auth/session';
import { ConnectNotice } from '@/components/connect-device';
import { NavigationMenu } from '@/components/navigation-menu';
import { Card, Icon, IconButton, Screen } from '@/components/ui';
import { askTaxMateOnServer, withDeviceTokenRetry, type TaxMateMessage, type TaxMateReply } from '@/lib/api';
import { taxMatePreviewReply } from '@/lib/taxmate-preview';
import { useI18n } from '@/i18n';
import { formatKwacha } from '@/lib/format';
import { requestedTaxMateStats, type TaxMateStatSection } from '@/lib/taxmate-stats';
import { colors, radii, spacing, themed, touch, typeScale } from '@/theme/tokens';
import { appendTaxMateMessage, createTaxMateConversation, listTaxMateConversations, loadTaxMateMessages, type LocalTaxMateConversation } from '@/db/repos';

type ChatMessage = TaxMateMessage & {
  context?: TaxMateReply['shop_context'];
  suggestions?: { id: number; question: string }[];
  retryQuestion?: string;
};

type TaxMateInfo = Pick<TaxMateReply, 'disclaimer' | 'official_channel' | 'data_notice'> & {
  language_note?: string;
};

const PREVIEW_MODE = __DEV__ && process.env.EXPO_PUBLIC_TAXMATE_PREVIEW === '1';

const INITIAL_INFO: TaxMateInfo = {
  disclaimer: 'TaxMate offers planning guidance, not an official ZRA assessment or tax advice.',
  official_channel: 'Confirm tax decisions with ZRA through its official channels.',
  data_notice: PREVIEW_MODE
    ? 'Preview mode runs on this device. It does not contact the backend, Groq, or your shop records.'
    : 'TaxMate uses synced shop summaries. Unsynced sales are not included.',
};

const STARTERS = [
  'How are my sales looking this month?',
  'What does verified sales mean?',
  'How can I prepare for tax?',
];

function contextForRequestedStats(
  context: TaxMateReply['shop_context'],
  sections: TaxMateStatSection[],
  question: string
): TaxMateReply['shop_context'] | undefined {
  if (!context?.available || sections.length === 0) return undefined;
  const selected: NonNullable<TaxMateReply['shop_context']> = {
    available: true,
    requested_stats: sections,
  };
  if (sections.includes('sales')) Object.assign(selected, {
    sales_period: context.sales_period,
    verified_sales_zmw: context.verified_sales_zmw,
    unmatched_or_unverified_sales_zmw: context.unmatched_or_unverified_sales_zmw,
    sales_counted_for_estimate_zmw: context.sales_counted_for_estimate_zmw,
    year_to_date_sales_zmw: context.year_to_date_sales_zmw,
    sales_by_month: context.sales_by_month,
    sales_by_day: context.sales_by_day,
  });
  if (sections.includes('stock')) selected.stock = context.stock;
  if (sections.includes('cash')) Object.assign(selected, {
    cash_sales_this_period_zmw: context.cash_sales_this_period_zmw,
    cash_closes: context.cash_closes,
  });
  if (sections.includes('payments')) Object.assign(selected, {
    payments_this_period: context.payments_this_period,
    payments_by_month: context.payments_by_month,
  });
  if (sections.includes('tax_paid') || sections.includes('tax_estimate')) {
    const periodNames = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
    const lowerQuestion = question.toLowerCase();
    const month = periodNames.find((name) => lowerQuestion.includes(name));
    const year = lowerQuestion.match(/\b20\d{2}\b/)?.[0];
      const hasExplicitPeriod = Boolean(month || year);
    let periods = context.tax_periods ?? [];
    if (month || year) periods = periods.filter((period) => (!month || period.period.toLowerCase().includes(month)) && (!year || period.period.includes(year)));
    else periods = periods.slice(0, 1);
    if (sections.includes('tax_paid')) selected.tax_periods = periods.map(({ period, paid }) => ({ period, paid }));
    if (sections.includes('tax_estimate')) {
      if (!hasExplicitPeriod) selected.estimated_tax_zmw = context.estimated_tax_zmw;
      selected.tax_periods = periods.map(({ period, estimated_tax_zmw }) => ({ period, estimated_tax_zmw }));
      selected.warnings = context.warnings;
    }
  }
  return selected;
}

export default function TaxMateScreen() {
  const { deviceToken, renewDeviceToken, user } = useAuth();
  const db = useSQLiteContext();
  const { language } = useI18n();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<LocalTaxMateConversation[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyReady, setHistoryReady] = useState(!user?.id);
  const [question, setQuestion] = useState('');
  const [sending, setSending] = useState(false);
  const [activeTab, setActiveTab] = useState<'chat' | 'info'>('chat');
  const [info, setInfo] = useState<TaxMateInfo>(INITIAL_INFO);
  const sendingRef = useRef(false);

  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;
    void (async () => {
      try {
        const existing = await listTaxMateConversations(db, user.id);
        if (cancelled) return;
        let active = existing[0];
        if (!active) {
          const id = await createTaxMateConversation(db, user.id);
          active = { id, title: 'New chat', updatedAt: new Date().toISOString() };
        }
        const stored = await loadTaxMateMessages(db, user.id, active.id);
        if (cancelled) return;
        setConversationId(active.id);
        setMessages(stored.length ? stored : [{ role: 'assistant', content: 'Hi! Ask me about your shopâ€™s sales, stock or tax records.' }]);
        setConversations(await listTaxMateConversations(db, user.id));
      } catch {
        if (!cancelled) setMessages([{ role: 'assistant', content: 'Chat history could not load. You can still ask a question.' }]);
      } finally {
        if (!cancelled) setHistoryReady(true);
      }
    })();
    return () => { cancelled = true; };
  }, [db, user?.id]);

  async function selectConversation(id: string) {
    if (!user) return;
    const stored = await loadTaxMateMessages(db, user.id, id);
    setConversationId(id);
    setMessages(stored);
    setHistoryOpen(false);
    setActiveTab('chat');
  }

  async function newConversation() {
    if (!user) return;
    const id = await createTaxMateConversation(db, user.id);
    const greeting = { role: 'assistant' as const, content: 'Hi! Ask me about your shopâ€™s sales, stock or tax records.' };
    setConversationId(id);
    setMessages([greeting]);
    await appendTaxMateMessage(db, user.id, id, greeting);
    setConversations(await listTaxMateConversations(db, user.id));
    setHistoryOpen(false);
    setActiveTab('chat');
  }

  async function send(text = question) {
    const prompt = text.trim();
    if (!prompt || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    const history = messages.slice(-8).map(({ role, content }) => ({ role, content }));
    setMessages((current) => [...current, { role: 'user', content: prompt }]);
    setQuestion('');
    if (user && conversationId) {
      try { await appendTaxMateMessage(db, user.id, conversationId, { role: 'user', content: prompt }); } catch { /* Keep chat usable if local persistence fails. */ }
    }
    try {
      if (PREVIEW_MODE) {
        const reply = taxMatePreviewReply(prompt);
        setInfo({
          disclaimer: reply.disclaimer,
          official_channel: reply.official_channel,
          data_notice: reply.data_notice ?? INITIAL_INFO.data_notice,
          language_note: reply.language_note,
        });
        const assistantMessage: ChatMessage = {
          role: 'assistant',
          content: reply.answer,
          suggestions: reply.suggested_topics,
        };
        setMessages((current) => [...current, assistantMessage]);
        if (user && conversationId) { try { await appendTaxMateMessage(db, user.id, conversationId, assistantMessage); } catch { /* Keep chat usable if local history cannot be written. */ } }
        if (user) setConversations(await listTaxMateConversations(db, user.id));
        return;
      }

      const reply: TaxMateReply = await withDeviceTokenRetry(
        deviceToken,
        renewDeviceToken,
        (token) => askTaxMateOnServer({ question: prompt, language, history, deviceToken: token })
      );
      setInfo({
        disclaimer: reply.disclaimer,
        official_channel: reply.official_channel,
        data_notice: reply.data_notice ?? INITIAL_INFO.data_notice,
        language_note: reply.language_note,
      });
      const assistantMessage: ChatMessage = {
        role: 'assistant',
        content: reply.answer,
        context: contextForRequestedStats(reply.shop_context, requestedTaxMateStats(prompt), prompt),
        suggestions: reply.suggested_topics?.length ? reply.suggested_topics : reply.related,
      };
      setMessages((current) => [...current, assistantMessage]);
      if (user && conversationId) { try { await appendTaxMateMessage(db, user.id, conversationId, assistantMessage); } catch { /* Keep chat usable if local history cannot be written. */ } }
      if (user) setConversations(await listTaxMateConversations(db, user.id));
    } catch (error) {
      const message = error instanceof Error ? error.message : 'TaxMate could not connect. Please try again.';
      const displayMessage = message.toLowerCase().includes('session expired')
        ? 'Reconnect your account above, then send your question again.'
        : message;
      const lowerMessage = displayMessage.toLowerCase();
      const canRetry = lowerMessage.includes('could not reach the service') || lowerMessage.includes('service took too long to respond');
      const assistantMessage: ChatMessage = {
        role: 'assistant',
        content: displayMessage,
        ...(canRetry ? { retryQuestion: prompt } : {}),
      };
      setMessages((current) => [...current, assistantMessage]);
      if (user && conversationId) { try { await appendTaxMateMessage(db, user.id, conversationId, assistantMessage); } catch { /* Preserve the visible error if local storage is unavailable. */ } }
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  return (
    <Screen
      leading={<NavigationMenu />}
      action={<IconButton name="smart_toy" label="TaxMate chat history" onPress={() => setHistoryOpen(true)} />}
      footer={activeTab === 'chat' ? (
        <View style={styles.composer}>
          <TextInput
            accessibilityLabel="Ask TaxMate a question"
            value={question}
            onChangeText={setQuestion}
            placeholder="Ask about your sales or taxÃ¢â‚¬Â¦"
            placeholderTextColor={colors.textMuted}
            multiline
            blurOnSubmit
            returnKeyType="send"
            onSubmitEditing={() => void send()}
            maxLength={500}
            editable={!sending}
            style={styles.input}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send message"
            disabled={sending || !historyReady || !question.trim()}
            onPress={() => void send()}
            style={({ pressed }) => [styles.send, (pressed || sending || !historyReady || !question.trim()) && styles.sendMuted]}
          >
            {sending ? <ActivityIndicator color={colors.primaryText} /> : <Text style={styles.sendText}>Send</Text>}
          </Pressable>
        </View>
      ) : undefined}
    >
      <Modal visible={historyOpen} transparent animationType="slide" onRequestClose={() => setHistoryOpen(false)}>
        <View style={styles.historyOverlay}>
          <Pressable style={styles.historyScrim} onPress={() => setHistoryOpen(false)} />
          <View style={styles.historyPanel}>
            <View style={styles.historyHeader}>
              <Text style={styles.historyTitle}>TaxMate chats</Text>
              <IconButton name="close" label="Close chat history" onPress={() => setHistoryOpen(false)} />
            </View>
            <Pressable accessibilityRole="button" onPress={() => void newConversation()} style={styles.newChat}>
              <Icon name="add" color={colors.primaryInk} /><Text style={styles.newChatText}>New chat</Text>
            </Pressable>
            <ScrollView keyboardShouldPersistTaps="handled">
              {conversations.map((item) => (
                <Pressable key={item.id} accessibilityRole="button" onPress={() => void selectConversation(item.id)} style={styles.historyItem}>
                  <Icon name="chat" color={colors.textMuted} /><Text numberOfLines={2} style={styles.historyItemText}>{item.title}</Text>
                  {item.id === conversationId ? <Icon name="check" color={colors.primaryInk} /> : null}
                </Pressable>
              ))}
              {!historyReady ? <Text style={styles.infoText}>Loading chatsâ€¦</Text> : null}
            </ScrollView>
          </View>
        </View>
      </Modal>
      <View style={styles.tabs} accessibilityRole="tablist">
        <Tab label="Chat" icon="chat" selected={activeTab === 'chat'} onPress={() => setActiveTab('chat')} />
        <Tab label="Info" icon="info" selected={activeTab === 'info'} onPress={() => setActiveTab('info')} />
      </View>

      {activeTab === 'info' ? (
        <View style={styles.infoContent}>
          <InfoSection title="What TaxMate uses">
            <Text style={styles.infoText}>Reviewed tax guidance and synced summaries of sales, product stock levels, payment methods, cash closes and tax-period status. Sales and other changes still waiting to sync are not included.</Text>
          </InfoSection>
          <InfoSection title="AI and your data">
            <Text style={styles.infoText}>{info.data_notice}</Text>
            <Text style={styles.infoText}>Never include passwords, PINs or your TPIN in a message.</Text>
          </InfoSection>
          <InfoSection title="Tax guidance">
            <Text style={styles.infoText}>{info.disclaimer}</Text>
            <Text style={styles.infoText}>{info.official_channel}</Text>
            {info.language_note ? <Text style={styles.infoText}>{info.language_note}</Text> : null}
          </InfoSection>
        </View>
      ) : (
        <>
          {PREVIEW_MODE ? (
            <Text style={styles.previewLabel}>Frontend preview Ã‚Â· no live shop data</Text>
          ) : null}
          {!PREVIEW_MODE ? <ConnectNotice title="Reconnect your account to use TaxMate" /> : null}
          {messages.map((message, index) => (
            <View key={`${index}-${message.role}`} style={[styles.messageRow, message.role === 'user' && styles.userRow]}>
              <View style={[styles.bubble, message.role === 'user' ? styles.userBubble : styles.assistantBubble]}>
                <Text style={[styles.messageText, message.role === 'user' && styles.userMessageText]}>{message.content}</Text>
                {message.context?.available && message.context.requested_stats?.length ? (
                  <View style={styles.facts}>
                    <Text style={styles.factHeading}>Requested synced records</Text>
                    <Fact label="Sales counted" value={message.context.sales_counted_for_estimate_zmw} />
                    <Fact label="Verified" value={message.context.verified_sales_zmw} />
                    <Fact label="Not yet verified" value={message.context.unmatched_or_unverified_sales_zmw} />
                    {message.context.requested_stats.includes('tax_estimate') && message.context.estimated_tax_zmw ? <Fact label="Planning estimate" value={message.context.estimated_tax_zmw} /> : null}
                    {message.context.requested_stats.includes('tax_estimate') && !message.context.estimated_tax_zmw ? message.context.tax_periods?.map((period) => period.estimated_tax_zmw ? <Fact key={`${index}-estimate-${period.period}`} label={`${period.period} planning estimate`} value={period.estimated_tax_zmw} /> : null) : null}
                    {message.context.stock ? <Text style={styles.factWarning}>Stock: {message.context.stock.units_on_hand} units across {message.context.stock.variant_count} variants; {message.context.stock.low_or_out_of_stock_variants} low or out of stock.</Text> : null}
                    {message.context.stock?.items?.slice(0, 5).map((item, itemIndex) => <QuantityFact key={`${index}-stock-${itemIndex}`} label={`${item.product}${item.variant ? ` Â· ${item.variant}` : ''} in stock`} value={item.units_on_hand} />)}
                    {(message.context.stock?.items?.length ?? 0) > 5 || message.context.stock?.items_truncated ? <Text style={styles.factWarning}>Showing the first 5 synced stock items; ask about a specific product for its level.</Text> : null}
                    {message.context.sales_by_month?.slice(-3).map((period) => <Fact key={`${index}-month-${period.month}`} label={`${period.month} sales (${period.sale_count})`} value={period.total_zmw} />)}
                    {message.context.payments_by_month?.slice(-4).map((payment, paymentIndex) => <Fact key={`${index}-period-payment-${paymentIndex}`} label={`${payment.month} ${payment.method}${payment.provider ? ` Â· ${payment.provider}` : ''} (${payment.payment_count})`} value={payment.total_zmw} />)}
                    {message.context.cash_sales_this_period_zmw ? <Fact label="Cash payments this period" value={message.context.cash_sales_this_period_zmw} /> : null}
                    {message.context.payments_this_period?.map((payment, paymentIndex) => <Fact key={`${index}-payment-${paymentIndex}`} label={`${payment.method}${payment.provider ? ` Â· ${payment.provider}` : ''}`} value={payment.total_zmw} />)}
                    {message.context.cash_closes?.[0] ? <Text style={styles.factWarning}>Latest cash close ({message.context.cash_closes[0].day}): counted {message.context.cash_closes[0].counted_cash_zmw === null ? 'not recorded' : formatKwacha(Number(message.context.cash_closes[0].counted_cash_zmw) * 100)}, expected {formatKwacha(Number(message.context.cash_closes[0].expected_drawer_cash_zmw) * 100)}.</Text> : null}
                    {message.context.requested_stats.includes('tax_paid') ? message.context.tax_periods?.map((period) => <Text key={`${index}-tax-${period.period}`} style={styles.factWarning}>{period.period} tax: {period.paid ? 'marked paid' : 'not marked paid'}.</Text>) : null}
                    {message.context.requested_stats.includes('tax_estimate') && message.context.warnings?.length ? <Text style={styles.factWarning}>{message.context.warnings[0]}</Text> : null}
                  </View>
                ) : null}
              </View>
              {message.retryQuestion && index === messages.length - 1 && !sending ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Retry sending the previous message"
                  onPress={() => void send(message.retryQuestion)}
                  style={({ pressed }) => [styles.retry, pressed && styles.starterPressed]}
                >
                  <Icon name="refresh" size={14} color={colors.textMuted} />
                  <Text style={styles.retryText}>Retry</Text>
                </Pressable>
              ) : null}
              {message.role === 'assistant' && message.suggestions?.length ? (
                <View style={styles.replySuggestions}>
                  {message.suggestions.map((suggestion) => (
                    <Pressable
                      key={`${index}-${suggestion.id}`}
                      accessibilityRole="button"
                      accessibilityLabel={`Ask TaxMate: ${suggestion.question}`}
                      disabled={sending}
                      onPress={() => void send(suggestion.question)}
                      style={({ pressed }) => [styles.starter, pressed && styles.starterPressed, sending && styles.suggestionDisabled]}
                    >
                      <Text style={styles.starterText}>{suggestion.question}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
            </View>
          ))}

          {messages.length === 1 ? (
            <View style={styles.starters}>
              {STARTERS.map((starter) => (
                <Pressable key={starter} disabled={sending} onPress={() => void send(starter)} style={({ pressed }) => [styles.starter, pressed && styles.starterPressed, sending && styles.suggestionDisabled]}>
                  <Text style={styles.starterText}>{starter}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </>
      )}
    </Screen>
  );
}

function Tab({
  label,
  icon,
  selected,
  onPress,
}: {
  label: string;
  icon: 'chat' | 'info';
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.tab, selected && styles.activeTab]}
    >
      <Icon name={icon} size={18} color={selected ? colors.primaryInk : colors.textMuted} />
      <Text style={[styles.tabText, selected && styles.activeTabText]}>{label}</Text>
    </Pressable>
  );
}

function InfoSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card style={styles.infoSection}>
      <Text style={styles.infoTitle}>{title}</Text>
      {children}
    </Card>
  );
}

function Fact({ label, value }: { label: string; value?: string }) {
  if (value === undefined) return null;
  return (
    <View style={styles.factRow}>
      <Text style={styles.factLabel}>{label}</Text>
      <Text style={styles.factValue}>{formatKwacha(Number(value) * 100)}</Text>
    </View>
  );
}

function QuantityFact({ label, value }: { label: string; value: number }) {
  return <View style={styles.factRow}><Text style={styles.factLabel}>{label}</Text><Text style={styles.factValue}>{value}</Text></View>;
}

const styles = themed(() => StyleSheet.create({
  tabs: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.lg, padding: 4, backgroundColor: colors.surfaceAlt, borderRadius: radii.pill },
  tab: { flex: 1, minHeight: touch.minHeight - 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, borderRadius: radii.pill },
  activeTab: { backgroundColor: colors.surface },
  tabText: { color: colors.textMuted, fontSize: typeScale.label, fontWeight: '600' },
  activeTabText: { color: colors.primaryInk },
  infoContent: { gap: spacing.sm },
  infoSection: { gap: spacing.sm },
  infoTitle: { color: colors.text, fontSize: typeScale.label, fontWeight: '700' },
  infoText: { color: colors.textMuted, fontSize: typeScale.body, lineHeight: 22 },
  previewLabel: { color: colors.textMuted, fontSize: typeScale.caption, marginBottom: spacing.sm },
  messageRow: { flexDirection: 'column', alignItems: 'flex-start', marginBottom: spacing.md },
  userRow: { alignItems: 'flex-end' },
  bubble: { maxWidth: '88%', borderRadius: radii.lg, padding: spacing.md },
  assistantBubble: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  userBubble: { backgroundColor: colors.primary },
  messageText: { color: colors.text, fontSize: typeScale.body, lineHeight: 23 },
  userMessageText: { color: colors.primaryText },
  facts: { marginTop: spacing.md, paddingTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  factHeading: { color: colors.textMuted, fontSize: typeScale.caption, marginBottom: spacing.sm },
  factRow: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md, marginBottom: spacing.xs },
  factLabel: { color: colors.textMuted, fontSize: typeScale.caption },
  factValue: { color: colors.text, fontSize: typeScale.caption, fontWeight: '700' },
  factWarning: { color: colors.warning, fontSize: typeScale.caption, lineHeight: 17, marginTop: spacing.xs },
  starters: { gap: spacing.sm, marginTop: spacing.xs, marginBottom: spacing.lg },
  replySuggestions: { gap: spacing.xs, marginLeft: spacing.sm, maxWidth: '88%', marginBottom: spacing.md },
  retry: { minHeight: 28, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 4, marginLeft: spacing.sm, paddingHorizontal: spacing.xs, borderRadius: radii.pill },
  retryText: { color: colors.textMuted, fontSize: typeScale.caption },
  suggestionDisabled: { opacity: 0.55 },
  starter: { alignSelf: 'flex-start', borderWidth: 1, borderColor: colors.border, borderRadius: radii.pill, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  starterPressed: { backgroundColor: colors.surfaceAlt },
  starterText: { color: colors.text, fontSize: typeScale.caption },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm },
  input: { flex: 1, maxHeight: 110, minHeight: touch.minHeight, borderWidth: 1, borderColor: colors.border, borderRadius: radii.lg, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, color: colors.text, backgroundColor: colors.surface, fontSize: typeScale.body },
  send: { minWidth: 60, height: touch.minHeight, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary, paddingHorizontal: spacing.md },
  sendMuted: { opacity: 0.55 },
  sendText: { color: colors.primaryText, fontSize: typeScale.label, fontWeight: '700' },
  historyOverlay: { flex: 1, justifyContent: 'flex-start', backgroundColor: colors.scrim },
  historyScrim: { ...StyleSheet.absoluteFill },
  historyPanel: { marginTop: 55, marginHorizontal: spacing.md, maxHeight: '80%', backgroundColor: colors.surface, borderRadius: radii.lg, padding: spacing.md },
  historyHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  historyTitle: { color: colors.text, fontSize: typeScale.heading, fontWeight: '700' },
  newChat: { minHeight: touch.minHeight, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderWidth: 1, borderColor: colors.border, borderRadius: radii.md, paddingHorizontal: spacing.md, marginBottom: spacing.sm },
  newChatText: { color: colors.primaryInk, fontSize: typeScale.body, fontWeight: '600' },
  historyItem: { minHeight: touch.minHeight, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  historyItemText: { flex: 1, color: colors.text, fontSize: typeScale.body },
}));

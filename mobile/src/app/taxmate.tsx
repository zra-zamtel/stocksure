import { useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useAuth } from '@/auth/session';
import { ConnectNotice } from '@/components/connect-device';
import { NavigationMenu } from '@/components/navigation-menu';
import { Card, Icon, Screen } from '@/components/ui';
import { ApiError, askTaxMateOnServer, type TaxMateMessage, type TaxMateReply } from '@/lib/api';
import { taxMatePreviewReply } from '@/lib/taxmate-preview';
import { useI18n } from '@/i18n';
import { formatKwacha } from '@/lib/format';
import { colors, radii, spacing, themed, touch, typeScale } from '@/theme/tokens';

type ChatMessage = TaxMateMessage & {
  context?: TaxMateReply['shop_context'];
  suggestions?: { id: number; question: string }[];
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

export default function TaxMateScreen() {
  const { deviceToken, renewDeviceToken } = useAuth();
  const { language } = useI18n();
  const [messages, setMessages] = useState<ChatMessage[]>([
    { role: 'assistant', content: 'Hi! Ask me about your shop’s synced sales or tax records.' },
  ]);
  const [question, setQuestion] = useState('');
  const [sending, setSending] = useState(false);
  const [activeTab, setActiveTab] = useState<'chat' | 'info'>('chat');
  const [info, setInfo] = useState<TaxMateInfo>(INITIAL_INFO);
  const sendingRef = useRef(false);

  async function send(text = question) {
    const prompt = text.trim();
    if (!prompt || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    const history = messages.slice(-8).map(({ role, content }) => ({ role, content }));
    setMessages((current) => [...current, { role: 'user', content: prompt }]);
    setQuestion('');
    try {
      if (PREVIEW_MODE) {
        const reply = taxMatePreviewReply(prompt);
        setInfo({
          disclaimer: reply.disclaimer,
          official_channel: reply.official_channel,
          data_notice: reply.data_notice ?? INITIAL_INFO.data_notice,
          language_note: reply.language_note,
        });
        setMessages((current) => [...current, {
          role: 'assistant',
          content: reply.answer,
          suggestions: reply.suggested_topics,
        }]);
        return;
      }

      const activeToken = deviceToken ?? await renewDeviceToken();
      if (!activeToken) {
        throw new Error('Your sign-in session expired. Reconnect to use TaxMate.');
      }
      let reply: TaxMateReply;
      try {
        reply = await askTaxMateOnServer({ question: prompt, language, history, deviceToken: activeToken });
      } catch (error) {
        if (!(error instanceof ApiError && error.code === 'unauthorized')) throw error;
        const renewedToken = await renewDeviceToken();
        if (!renewedToken) {
          throw new Error('Your sign-in session expired. Reconnect to use TaxMate.');
        }
        reply = await askTaxMateOnServer({ question: prompt, language, history, deviceToken: renewedToken });
      }
      setInfo({
        disclaimer: reply.disclaimer,
        official_channel: reply.official_channel,
        data_notice: reply.data_notice ?? INITIAL_INFO.data_notice,
        language_note: reply.language_note,
      });
      setMessages((current) => [...current, {
        role: 'assistant',
        content: reply.answer,
        context: reply.shop_context,
        suggestions: reply.suggested_topics?.length ? reply.suggested_topics : reply.related,
      }]);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'TaxMate could not connect. Please try again.';
      const displayMessage = message.toLowerCase().includes('session expired')
        ? 'Reconnect your account above, then send your question again.'
        : message;
      setMessages((current) => [...current, { role: 'assistant', content: displayMessage }]);
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  return (
    <Screen
      title="TaxMate"
      leading={<NavigationMenu />}
      footer={activeTab === 'chat' ? (
        <View style={styles.composer}>
          <TextInput
            accessibilityLabel="Ask TaxMate a question"
            value={question}
            onChangeText={setQuestion}
            placeholder="Ask about your sales or tax…"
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
            disabled={sending || !question.trim()}
            onPress={() => void send()}
            style={({ pressed }) => [styles.send, (pressed || sending || !question.trim()) && styles.sendMuted]}
          >
            {sending ? <ActivityIndicator color={colors.primaryText} /> : <Text style={styles.sendText}>Send</Text>}
          </Pressable>
        </View>
      ) : undefined}
    >
      <View style={styles.tabs} accessibilityRole="tablist">
        <Tab label="Chat" icon="chat" selected={activeTab === 'chat'} onPress={() => setActiveTab('chat')} />
        <Tab label="Info" icon="info" selected={activeTab === 'info'} onPress={() => setActiveTab('info')} />
      </View>

      {activeTab === 'info' ? (
        <View style={styles.infoContent}>
          <InfoSection title="What TaxMate uses">
            <Text style={styles.infoText}>Reviewed tax guidance and aggregate sales totals synced for your shop. Sales still waiting to sync are not included.</Text>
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
            <Text style={styles.previewLabel}>Frontend preview · no live shop data</Text>
          ) : null}
          {!PREVIEW_MODE ? <ConnectNotice title="Reconnect your account to use TaxMate" /> : null}
          {messages.map((message, index) => (
            <View key={`${index}-${message.role}`} style={[styles.messageRow, message.role === 'user' && styles.userRow]}>
              <View style={[styles.bubble, message.role === 'user' ? styles.userBubble : styles.assistantBubble]}>
                <Text style={[styles.messageText, message.role === 'user' && styles.userMessageText]}>{message.content}</Text>
                {message.context?.available ? (
                  <View style={styles.facts}>
                    <Text style={styles.factHeading}>Synced records · {message.context.sales_period}</Text>
                    <Fact label="Sales counted" value={message.context.sales_counted_for_estimate_zmw} />
                    <Fact label="Verified" value={message.context.verified_sales_zmw} />
                    <Fact label="Not yet verified" value={message.context.unmatched_or_unverified_sales_zmw} />
                    {message.context.estimated_tax_zmw ? <Fact label="Planning estimate" value={message.context.estimated_tax_zmw} /> : null}
                    {message.context.warnings?.length ? <Text style={styles.factWarning}>{message.context.warnings[0]}</Text> : null}
                  </View>
                ) : null}
              </View>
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
  suggestionDisabled: { opacity: 0.55 },
  starter: { alignSelf: 'flex-start', borderWidth: 1, borderColor: colors.border, borderRadius: radii.pill, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  starterPressed: { backgroundColor: colors.surfaceAlt },
  starterText: { color: colors.text, fontSize: typeScale.caption },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm },
  input: { flex: 1, maxHeight: 110, minHeight: touch.minHeight, borderWidth: 1, borderColor: colors.border, borderRadius: radii.lg, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, color: colors.text, backgroundColor: colors.surface, fontSize: typeScale.body },
  send: { minWidth: 60, height: touch.minHeight, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary, paddingHorizontal: spacing.md },
  sendMuted: { opacity: 0.55 },
  sendText: { color: colors.primaryText, fontSize: typeScale.label, fontWeight: '700' },
}));

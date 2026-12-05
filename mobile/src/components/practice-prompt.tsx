// Practice mode stand-in for the mobile money prompt that pops up on the
// payer's own phone. Used by request to pay (the customer's prompt) and by Pay
// ZRA (the owner's Zamtel Money prompt). It never asks for a PIN: in real use
// the PIN is typed into the operator's prompt, never into StockSure.
import { StyleSheet, Text, View } from 'react-native';
import type { Provider } from '@/core';
import { useI18n } from '@/i18n';
import { formatKwacha } from '@/lib/format';
import { colors, radii, spacing, themed, typeScale } from '@/theme/tokens';
import { WALLET_NAMES } from './network-mark';
import { Button, Icon } from './ui';

export function PracticePrompt({
  provider,
  amount,
  payee,
  detail,
  busy,
  onAnswer,
}: {
  provider: Provider;
  /** Ngwee the payer is asked for. */
  amount: number;
  /** Who gets the money, e.g. the shop or "ZRA". */
  payee: string;
  /** A line under the question, e.g. the PRN. */
  detail?: string;
  busy?: boolean;
  onAnswer: (approve: boolean) => void;
}) {
  const { t } = useI18n();
  return (
    <View style={styles.wrap}>
      <View style={styles.tag}>
        <Icon name="smartphone" size={16} color={colors.textMuted} />
        <Text style={styles.tagText}>{t('practicePrompt.tag')}</Text>
      </View>
      <View style={styles.prompt} accessibilityLiveRegion="polite">
        <Text style={styles.wallet}>{WALLET_NAMES[provider]}</Text>
        <Text style={styles.question}>
          {t('practicePrompt.question', { amount: formatKwacha(amount), payee })}
        </Text>
        {detail ? <Text style={styles.detail}>{detail}</Text> : null}
        <View style={styles.buttons}>
          <View style={styles.button}>
            <Button label={t('practicePrompt.decline')} variant="secondary" disabled={busy} onPress={() => onAnswer(false)} />
          </View>
          <View style={styles.button}>
            <Button label={t('practicePrompt.approve')} icon="check" loading={busy} disabled={busy} onPress={() => onAnswer(true)} />
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    wrap: { gap: spacing.xs, alignSelf: 'stretch' },
    tag: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
    tagText: { flex: 1, fontSize: typeScale.label, color: colors.warning, fontWeight: '700' },
    prompt: {
      gap: spacing.sm,
      padding: spacing.lg,
      borderRadius: radii.lg,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surfaceAlt,
    },
    wallet: { fontSize: typeScale.label, fontWeight: '800', color: colors.textMuted, textTransform: 'uppercase' },
    question: { fontSize: typeScale.body, fontWeight: '700', color: colors.text },
    detail: { fontSize: typeScale.label, color: colors.textMuted },
    buttons: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
    button: { flex: 1 },
  })
);

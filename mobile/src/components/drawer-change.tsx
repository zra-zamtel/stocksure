// The change left in the drawer, set where cash is counted: a row showing the
// amount, which opens a field to change it. A count adds it to the cash sales.
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { usePermissionGuard } from '@/auth/permissions';
import { Button, Field, Icon } from '@/components/ui';
import { parsePrice, PermissionError, type Ngwee } from '@/core';
import { saveCashFloat } from '@/db/repos';
import { useI18n } from '@/i18n';
import { formatKwacha } from '@/lib/format';
import { colors, fonts, iconSize, spacing, themed, touch, typeScale } from '@/theme/tokens';

export function DrawerChange({ amount, onSaved }: { amount: Ngwee; onSaved: () => void }) {
  const { t } = useI18n();
  const db = useSQLiteContext();
  const guard = usePermissionGuard();
  // null while showing the amount; the typed text while changing it.
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(text: string) {
    const typed = text.trim();
    // An empty drawer is a fine answer, though a price of zero is not.
    const parsed = parsePrice(typed);
    const empty = typed === '' || (!parsed.ok && parsed.error === 'zero');
    if (!parsed.ok && !empty) return setError(t('money.drawer.invalid'));

    setSaving(true);
    try {
      guard('settings.view');
      await saveCashFloat(db, parsed.ok ? parsed.ngwee : 0);
      onSaved();
      setDraft(null);
    } catch (cause) {
      setError(
        cause instanceof PermissionError
          ? t('permission.denied')
          : cause instanceof Error
            ? cause.message
            : t('reconcile.error')
      );
    } finally {
      setSaving(false);
    }
  }

  if (draft === null) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${t('money.drawer.label')}: ${formatKwacha(amount)}`}
        onPress={() => {
          setError(null);
          setDraft(amount ? String(amount / 100) : '');
        }}
        style={({ pressed }) => [styles.divided, styles.row, pressed && styles.pressed]}
      >
        <Icon name="savings" size={iconSize.lg} color={colors.textMuted} />
        <Text style={styles.label}>{t('money.drawer.label')}</Text>
        <Text style={styles.value}>{formatKwacha(amount)}</Text>
        <Icon name="edit" size={iconSize.md} color={colors.primaryInk} />
      </Pressable>
    );
  }

  return (
    <View style={[styles.divided, styles.editor]}>
      <Field
        label={t('money.drawer.label')}
        value={draft}
        onChangeText={setDraft}
        keyboardType="decimal-pad"
        placeholder="0"
        autoFocus
      />
      <Text style={styles.hint}>{t('money.drawer.hint')}</Text>
      {error ? (
        <Text style={styles.error} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
      <View style={styles.row}>
        <View style={styles.half}>
          <Button label={t('common.cancel')} variant="secondary" onPress={() => setDraft(null)} />
        </View>
        <View style={styles.half}>
          <Button label={t('common.save')} loading={saving} onPress={() => void save(draft)} />
        </View>
      </View>
    </View>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    divided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: spacing.md },
    row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: touch.minHeight },
    pressed: { opacity: 0.6 },
    label: { flex: 1, fontSize: typeScale.body, color: colors.textMuted },
    value: { fontFamily: fonts.display, fontSize: typeScale.body, color: colors.text, fontVariant: ['tabular-nums'] },
    editor: { gap: spacing.sm },
    half: { flex: 1 },
    hint: { fontSize: typeScale.label, color: colors.textMuted },
    error: { fontSize: typeScale.body, color: colors.danger, fontWeight: '600' },
  })
);

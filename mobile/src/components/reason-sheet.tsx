// "Why?" for an open item: the reasons as big choices, a note if wanted, then Save.
import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { BottomSheet } from '@/components/big-ui';
import { Button, Choice, Field, TextLink } from '@/components/ui';
import type { ResolveReason } from '@/core';
import { useI18n } from '@/i18n';
import { colors, spacing, themed, typeScale } from '@/theme/tokens';

export interface ReasonRequest {
  /** Which thing this is about, such as "MTN sale · K 80.00". */
  detail: string;
  reasons: readonly ResolveReason[];
  /** The reason already picked, when changing it. */
  current?: ResolveReason;
  onSave: (reason: ResolveReason, note: string) => void;
}

export function ReasonSheet({ request, onClose }: { request: ReasonRequest | null; onClose: () => void }) {
  const { t } = useI18n();
  // The sheet slides away after `request` goes null; keep the last one so it
  // does not empty on the way down.
  const [shown, setShown] = useState<ReasonRequest | null>(null);
  const [reason, setReason] = useState<ResolveReason | null>(null);
  const [note, setNote] = useState('');
  const [noteOpen, setNoteOpen] = useState(false);
  if (request && request !== shown) {
    setShown(request);
    setReason(request.current ?? null);
    setNote('');
    setNoteOpen(false);
  }
  const view = request ?? shown;
  // Run once the sheet has left, so a confirm sheet does not overlap it.
  const saved = useRef<(() => void) | null>(null);

  return (
    <BottomSheet
      visible={request !== null}
      onClose={onClose}
      onClosed={() => {
        const run = saved.current;
        saved.current = null;
        run?.();
      }}
      title={t('reason.title')}
      closeLabel={t('common.close')}
    >
      {view ? (
        <View style={styles.body}>
          <Text style={styles.detail}>{view.detail}</Text>
          <View style={styles.choices}>
            {view.reasons.map((option) => (
              <View key={option} style={styles.choice}>
                <Choice label={t(`reason.${option}`)} selected={reason === option} onPress={() => setReason(option)} />
              </View>
            ))}
          </View>
          {noteOpen ? (
            <Field
              label={t('reconcile.cash.note')}
              value={note}
              onChangeText={setNote}
              placeholder={t('common.optional')}
              maxLength={255}
            />
          ) : (
            <TextLink accent label={t('money.cash.addNote')} onPress={() => setNoteOpen(true)} />
          )}
          <Button
            label={t('common.save')}
            icon="check"
            disabled={!reason}
            onPress={() => {
              if (!reason) return;
              saved.current = () => view.onSave(reason, note);
              onClose();
            }}
          />
        </View>
      ) : null}
    </BottomSheet>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    body: { gap: spacing.md },
    detail: { fontSize: typeScale.body, color: colors.textMuted },
    // Two across, so all the reasons and Save fit on a small phone.
    choices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
    choice: { flexBasis: '45%', flexGrow: 1 },
  })
);

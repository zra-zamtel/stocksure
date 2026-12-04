// A yes-or-no question in the app's own look, for the few actions that ask
// first. It rises from the bottom with two full-width buttons, in place of the
// plain system pop-up.
import type { AndroidSymbol } from 'expo-symbols';
import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { BottomSheet } from '@/components/big-ui';
import { Button, Icon } from '@/components/ui';
import { useI18n } from '@/i18n';
import { colors, fonts, iconSize, radii, spacing, themed, touch, typeScale } from '@/theme/tokens';

export interface Confirm {
  title: string;
  message: string;
  /** The money at stake, shown large. */
  amount?: string;
  /** Which thing this is about, such as the sale's network and time. */
  detail?: string;
  icon: AndroidSymbol;
  /** 'danger' for what cannot be taken back; 'success' for a result to acknowledge. */
  tone: 'danger' | 'warning' | 'success';
  confirmLabel: string;
  /** Leave out for a result with one button. */
  keepLabel?: string;
  onConfirm: () => void;
}

export function ConfirmSheet({ request, onClose }: { request: Confirm | null; onClose: () => void }) {
  const { t } = useI18n();
  // The sheet slides away after `request` goes null; keep the last one so it
  // does not empty on the way down.
  const [shown, setShown] = useState<Confirm | null>(request);
  if (request && request !== shown) setShown(request);
  const view = request ?? shown;
  // Run once the sheet has left, so whatever opens next does not overlap it.
  const confirmed = useRef<(() => void) | null>(null);
  const danger = view?.tone === 'danger';
  const success = view?.tone === 'success';

  return (
    <BottomSheet
      visible={request !== null}
      onClose={onClose}
      onClosed={() => {
        const run = confirmed.current;
        confirmed.current = null;
        run?.();
      }}
      title={view?.title ?? ''}
      closeLabel={t('common.close')}
    >
      {view ? (
        <View style={styles.body}>
          <View style={styles.head}>
            <View style={[styles.icon, danger ? styles.iconDanger : success ? styles.iconSuccess : styles.iconWarning]}>
              <Icon
                name={view.icon}
                size={iconSize.xl}
                color={danger ? colors.danger : success ? colors.success : colors.warning}
              />
            </View>
            <View style={styles.figures}>
              {view.amount ? <Text style={styles.amount}>{view.amount}</Text> : null}
              {view.detail ? <Text style={styles.detail}>{view.detail}</Text> : null}
              {view.amount || view.detail ? null : <Text style={styles.message}>{view.message}</Text>}
            </View>
          </View>
          {view.amount || view.detail ? <Text style={styles.message}>{view.message}</Text> : null}
          <Button
            label={view.confirmLabel}
            variant={danger ? 'danger' : 'primary'}
            onPress={() => {
              confirmed.current = view.onConfirm;
              onClose();
            }}
          />
          {view.keepLabel ? <Button label={view.keepLabel} variant="secondary" onPress={onClose} /> : null}
        </View>
      ) : null}
    </BottomSheet>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    body: { gap: spacing.md },
    head: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
    icon: { width: touch.big, height: touch.big, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center' },
    iconDanger: { backgroundColor: colors.dangerSoft },
    iconWarning: { backgroundColor: colors.warningSoft },
    iconSuccess: { backgroundColor: colors.successSoft },
    figures: { flex: 1, gap: spacing.xxs },
    amount: { fontFamily: fonts.display, fontSize: typeScale.display, color: colors.text, fontVariant: ['tabular-nums'] },
    detail: { fontSize: typeScale.body, color: colors.textMuted },
    message: { fontSize: typeScale.body, color: colors.text },
  })
);

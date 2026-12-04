import { useRouter } from 'expo-router';
import { goBack } from '@/lib/go-back';
import { useSQLiteContext } from 'expo-sqlite';
import { useRef, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { usePermissionGuard } from '@/auth/permissions';
import { Notice } from '@/components/auth';
import { MoneyKeypad } from '@/components/money-keypad';
import { Button, LoadingList, Screen } from '@/components/ui';
import { PermissionError, toNgwee } from '@/core';
import { useShop } from '@/db/hooks';
import { saveCashFloat } from '@/db/repos';
import { useI18n } from '@/i18n';
import { colors, themed, typeScale } from '@/theme/tokens';

/** The change kept in the drawer, typed on the same big number pad as a cash count. */
export default function DrawerChangeScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const db = useSQLiteContext();
  const guard = usePermissionGuard();
  const { data: shop, initialLoading } = useShop();
  // null until a key is pressed, so the saved amount shows first.
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  if (!shop) {
    return (
      <Screen title={t('money.drawer.label')} back>
        {initialLoading ? <LoadingList label={t('state.loading')} count={2} /> : null}
      </Screen>
    );
  }

  const amount = draft ?? (shop.cashFloat ? String(shop.cashFloat / 100) : '');

  async function save() {
    if (busyRef.current || busy) return;
    busyRef.current = true;
    setBusy(true);
    setProblem(null);
    try {
      guard('settings.view');
      // Nothing typed means the drawer starts empty.
      await saveCashFloat(db, toNgwee(Number.parseFloat(amount) || 0));
      goBack(router);
    } catch (cause) {
      setProblem(
        cause instanceof PermissionError
          ? t('permission.denied')
          : cause instanceof Error
            ? cause.message
            : t('reconcile.error')
      );
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <Screen
      title={t('money.drawer.label')}
      back
      footer={<Button label={t('common.save')} icon="save" loading={busy} onPress={() => void save()} />}
    >
      <Text style={styles.hint}>{t('money.drawer.hint')}</Text>
      <MoneyKeypad
        value={amount}
        onChange={(next) => {
          setProblem(null);
          setDraft(next);
        }}
        label={t('money.drawer.label')}
        disabled={busy}
      />
      {problem ? <Notice tone="error">{problem}</Notice> : null}
    </Screen>
  );
}

const styles = themed(() => StyleSheet.create({
  hint: { fontSize: typeScale.body, color: colors.textMuted },
}));

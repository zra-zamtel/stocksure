import { useRouter } from 'expo-router';
import { goBack } from '@/lib/go-back';
import { useSQLiteContext } from 'expo-sqlite';
import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { usePermissionGuard } from '@/auth/permissions';
import { useAuth } from '@/auth/session';
import { Notice } from '@/components/auth';
import { CategoryTiles } from '@/components/expense-category';
import { MoneyKeypad } from '@/components/money-keypad';
import { Button, Choice, Field, Icon, Screen, SectionTitle, TextLink } from '@/components/ui';
import { PermissionError, toNgwee, type ExpenseCategory, type Ngwee, type PaidFrom, type Provider } from '@/core';
import { useShop } from '@/db/hooks';
import { createExpense, createOwnerDrawing, DayClosedError } from '@/db/repos';
import { useSyncRenewing } from '@/db/use-sync';
import { useI18n } from '@/i18n';
import { formatKwacha } from '@/lib/format';
import { moneyChanged } from '@/lib/money-changed';
import { colors, fonts, iconSize, spacing, themed, typeScale } from '@/theme/tokens';

type Purpose = 'shop' | 'myself';
const NETWORKS: readonly Provider[] = ['MTN', 'Airtel', 'Zamtel'];

/**
 * Money going out, on one screen: how much, what for, and how it was paid.
 * The owner is first asked whether it was for the shop or for themselves;
 * staff only ever write down shop spending.
 */
export default function NewExpenseScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const db = useSQLiteContext();
  const { user, can, deviceToken } = useAuth();
  const guard = usePermissionGuard();
  const sync = useSyncRenewing();
  const { data: shop } = useShop();
  const isOwner = can('expense.approve');

  const [purpose, setPurpose] = useState<Purpose>('shop');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState<ExpenseCategory | null>(null);
  const [paidFrom, setPaidFrom] = useState<PaidFrom>('cash');
  const [picked, setPicked] = useState<Provider | null>(null);
  const [note, setNote] = useState('');
  const [noteOpen, setNoteOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [saved, setSaved] = useState<{ amount: Ngwee; purpose: Purpose } | null>(null);

  const forShop = purpose === 'shop';
  const networks = NETWORKS.filter((network) => shop?.providers.includes(network));
  // With one network there is nothing to ask.
  const provider = networks.length === 1 ? networks[0] : picked;

  function startAgain() {
    setSaved(null);
    setAmount('');
    setCategory(null);
    setPaidFrom('cash');
    setPicked(null);
    setNote('');
    setNoteOpen(false);
  }

  async function save() {
    if (busyRef.current || busy) return;
    // Checked on press: a greyed-out button would not say what is missing.
    const typed = Number.parseFloat(amount);
    if (!Number.isFinite(typed) || typed <= 0) {
      setProblem(t('expense.error.amount'));
      return;
    }
    if (forShop && !category) {
      setProblem(t('expense.error.category'));
      return;
    }
    if (!user) return;
    busyRef.current = true;
    setBusy(true);
    setProblem(null);
    try {
      guard(forShop ? 'expense.record' : 'expense.approve');
      const value = toNgwee(typed);
      if (forShop) {
        await createExpense(db, user, {
          category: category!,
          amount: value,
          paidFrom,
          provider: provider ?? undefined,
          note,
        });
      } else {
        await createOwnerDrawing(db, user, { amount: value, note });
      }
      setSaved({ amount: value, purpose });
      moneyChanged();
      // Send it now so the owner's phone can see it. Offline, it waits in the queue.
      if (deviceToken) void sync(deviceToken).catch(() => undefined);
    } catch (cause) {
      setProblem(
        cause instanceof PermissionError
          ? t('permission.denied')
          : cause instanceof DayClosedError
            ? t('money.dayClosed')
            : t('expense.error.save')
      );
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  if (saved) {
    return (
      <Screen
        title={t('expense.list.title')}
        footer={<Button label={t('money.cash.done')} icon="check" onPress={() => goBack(router)} />}
      >
        <View style={styles.row} accessibilityLiveRegion="polite">
          <Icon name="check_circle" size={iconSize.xl} color={colors.success} />
          <Text style={styles.done}>
            {t(saved.purpose === 'shop' ? 'expense.saved' : 'expense.saved.mine', { amount: formatKwacha(saved.amount) })}
          </Text>
        </View>
        {isOwner ? null : <Text style={styles.hint}>{t('expense.saved.waiting')}</Text>}
        <Button label={t('expense.another')} icon="add" variant="secondary" onPress={startAgain} />
      </Screen>
    );
  }

  return (
    <Screen
      title={t('expense.title')}
      back
      footer={<Button label={t('common.save')} icon="save" loading={busy} onPress={() => void save()} />}
    >
      {isOwner ? (
        <View style={styles.choices}>
          <Choice
            icon="storefront"
            label={t('expense.purpose.shop')}
            selected={forShop}
            onPress={() => {
              setProblem(null);
              setPurpose('shop');
            }}
          />
          <Choice
            icon="person"
            label={t('expense.purpose.myself')}
            selected={!forShop}
            onPress={() => {
              setProblem(null);
              setPurpose('myself');
            }}
          />
          {forShop ? null : <Text style={styles.hint}>{t('expense.myself.hint')}</Text>}
        </View>
      ) : null}

      <MoneyKeypad
        value={amount}
        onChange={(next) => {
          setProblem(null);
          setAmount(next);
        }}
        label={t('expense.amount')}
        disabled={busy}
      />

      {forShop ? (
        <>
          <SectionTitle>{t('expense.category')}</SectionTitle>
          <CategoryTiles
            selected={category}
            onSelect={(next) => {
              setProblem(null);
              setCategory(next);
            }}
            disabled={busy}
          />

          <SectionTitle>{t('expense.paidFrom')}</SectionTitle>
          <View style={styles.choices}>
            <Choice
              icon="payments"
              label={t('expense.paidFrom.cash')}
              selected={paidFrom === 'cash'}
              onPress={() => setPaidFrom('cash')}
            />
            <Choice
              icon="smartphone"
              label={t('expense.paidFrom.mobile_money')}
              selected={paidFrom === 'mobile_money'}
              onPress={() => setPaidFrom('mobile_money')}
            />
          </View>

          {paidFrom === 'mobile_money' && networks.length > 1 ? (
            <>
              <Text style={styles.hint}>{t('expense.network')}</Text>
              <View style={styles.networks}>
                {networks.map((network) => (
                  <View key={network} style={styles.network}>
                    <Choice
                      label={network}
                      selected={picked === network}
                      onPress={() => setPicked((current) => (current === network ? null : network))}
                    />
                  </View>
                ))}
              </View>
            </>
          ) : null}
        </>
      ) : null}

      {problem ? <Notice tone="error">{problem}</Notice> : null}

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
    </Screen>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    choices: { gap: spacing.sm },
    networks: { flexDirection: 'row', gap: spacing.sm },
    network: { flex: 1 },
    row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    done: { flex: 1, fontFamily: fonts.display, fontSize: typeScale.title, color: colors.text },
    hint: { fontSize: typeScale.body, color: colors.textMuted },
  })
);

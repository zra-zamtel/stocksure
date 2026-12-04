import { router, useLocalSearchParams } from 'expo-router';
import { goBack } from '@/lib/go-back';
import { useSQLiteContext } from 'expo-sqlite';
import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { usePermissionGuard } from '@/auth/permissions';
import { useAuth } from '@/auth/session';
import { ConfirmSheet, type Confirm } from '@/components/confirm-sheet';
import { Button, Card, Choice, EmptyState, ErrorState, Field, LoadingList, Pill, Row, Screen, SectionTitle } from '@/components/ui';
import { useSaleDetail } from '@/db/hooks';
import { voidSale, type VoidCode } from '@/db/repos';
import { SmartInvoiceCard } from '@/components/smart-invoice-card';
import { useI18n } from '@/i18n';
import { formatDateTime, formatKwacha } from '@/lib/format';
import { saleStatusView } from '@/lib/sale-status';
import { colors, spacing, themed, typeScale } from '@/theme/tokens';

const VOID_CODES: VoidCode[] = ['wrong_amount', 'wrong_items', 'other'];

export default function SaleScreen() {
  const { t } = useI18n();
  const db = useSQLiteContext();
  const { can } = useAuth();
  const guard = usePermissionGuard();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: sale, loading, error, reload } = useSaleDetail(id);
  const seesMoney = can('money.insights');
  const canVoid = can('sales.void');

  const [reason, setReason] = useState('');
  const [voidCode, setVoidCode] = useState<VoidCode | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const submittingRef = useRef(false);

  if (loading && !sale) {
    return (
      <Screen back title={t('sales.title')}>
        <LoadingList label={t('state.loading')} hero count={2} />
      </Screen>
    );
  }

  if (error) {
    return (
      <Screen back title={t('sales.title')}>
        <ErrorState
          title={t('state.error.title')}
          message={t('state.error.message')}
          detail={error}
          retryLabel={t('common.retry')}
          onRetry={reload}
        />
      </Screen>
    );
  }

  if (!sale) {
    return (
      <Screen back title={t('sales.title')}>
        <EmptyState
          icon="receipt_long"
          title={t('state.notFound.title')}
          message={t('state.notFound.message')}
          secondary={{ label: t('common.back'), icon: 'arrow_back', onPress: () => goBack(router) }}
        />
      </Screen>
    );
  }

  async function handleVoid() {
    if (submittingRef.current || submitting) return;
    setSubmitError(null);
    try {
      guard('sales.void');
    } catch {
      setSubmitError(t('permission.denied'));
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const picked = voidCode ? t(`sales.voidCode.${voidCode}`) : '';
      const said = [picked, reason.trim()].filter(Boolean).join(': ');
      await voidSale(db, sale!.id, said || 'No reason given', voidCode ?? undefined);
      setReason('');
      setVoidCode(null);
      reload();
    } catch (cause) {
      setSubmitError(cause instanceof Error ? cause.message : 'Could not void the sale');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  function askVoid() {
    if (submittingRef.current || submitting || !sale) return;
    const picked = voidCode ? t(`sales.voidCode.${voidCode}`) : '';
    const detail = [picked, reason.trim()].filter(Boolean).join(': ') || formatDateTime(sale.createdAt);
    setConfirm({
      title: t('sales.voidConfirm.title'),
      message: t('sales.voidConfirm.message'),
      amount: formatKwacha(sale.total),
      detail,
      icon: 'cancel',
      tone: 'danger',
      confirmLabel: t('sales.voidConfirm.confirm'),
      keepLabel: t('sales.voidConfirm.keep'),
      onConfirm: () => void handleVoid(),
    });
  }

  const status = saleStatusView({
    status: sale.status,
    reconcileStatus: sale.reconcileStatus,
    cashOnly: sale.payments.length > 0 && sale.payments.every((payment) => payment.method === 'cash'),
  });

  return (
    <Screen back
      title={`${t('sales.title')} · ${sale.createdAt.slice(11, 16)}`}
      subtitle={formatDateTime(sale.createdAt)}
    >
      <Card>
        <View style={styles.statusRow}>
          <Text style={styles.muted}>{t('sales.status')}</Text>
          <Pill label={t(status.key)} tone={status.tone} />
        </View>
        {seesMoney ? (
          <>
            <Row label={t('sale.new.subtotal')} value={formatKwacha(sale.subtotal)} />
            <Row label={t('sale.new.discounts')} value={formatKwacha(sale.discountTotal)} />
          </>
        ) : null}
        <Row label={t('sales.total')} value={formatKwacha(sale.total)} emphasis />
        <Row label={t('sale.recordedBy')} value={sale.recordedByName} />
        {sale.status === 'void' && sale.voidReason ? (
          <Text style={styles.muted}>
            {t('sales.voidReason')}: {sale.voidReason}
          </Text>
        ) : null}
      </Card>

      <SectionTitle>{t('sales.items')}</SectionTitle>
      <Card>
        {sale.lines.map((line) => (
          <Row
            key={line.id}
            label={`${line.label} × ${line.quantity}`}
            value={formatKwacha(line.finalPrice)}
          />
        ))}
      </Card>

      <SectionTitle>{t('sales.payment')}</SectionTitle>
      <Card>
        {sale.payments.map((payment) => (
          <Row
            key={payment.id}
            label={payment.provider ?? (payment.method === 'cash' ? t('sale.new.cash') : t('sale.new.mobileMoney'))}
            value={formatKwacha(payment.amount)}
          />
        ))}
        {sale.payments.length === 0 ? <EmptyState message={t('reconcile.saleNoPayment')} /> : null}
      </Card>

      <SmartInvoiceCard saleId={sale.id} />

      {sale.status === 'active' && canVoid ? (
        <>
          <SectionTitle>{t('sales.void')}</SectionTitle>
          <Card>
            {/* The choice becomes ZRA's refund reason when Smart Invoice is on. */}
            <Text style={styles.muted}>{t('sales.voidReason')}</Text>
            <View style={styles.codes}>
              {VOID_CODES.map((code) => (
                <Choice
                  key={code}
                  fit
                  label={t(`sales.voidCode.${code}`)}
                  selected={voidCode === code}
                  onPress={() => setVoidCode(voidCode === code ? null : code)}
                />
              ))}
            </View>
            <Field
              label={t('sales.voidNote')}
              value={reason}
              onChangeText={setReason}
              placeholder={t('common.optional')}
            />
            <Button
              label={t('sales.void')}
              variant="danger"
              disabled={submitting}
              loading={submitting}
              onPress={askVoid}
            />
            {submitError ? <Text style={styles.error}>{submitError}</Text> : null}
          </Card>
        </>
      ) : null}
      <ConfirmSheet request={confirm} onClose={() => setConfirm(null)} />
    </Screen>
  );
}

const styles = themed(() => StyleSheet.create({
  codes: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  statusRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  muted: { fontSize: typeScale.label, color: colors.textMuted },
  error: { fontSize: typeScale.label, color: colors.danger, fontWeight: '600' },
}));

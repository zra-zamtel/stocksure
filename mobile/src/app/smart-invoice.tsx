import { useRouter } from 'expo-router';
import { goBack } from '@/lib/go-back';
import { SmartInvoicePanel } from '@/components/smart-invoice-panel';
import { IconButton, Screen } from '@/components/ui';
import { useI18n } from '@/i18n';

/** Smart Invoice: set it up and see what was sent. Opened from Tax and Settings. */
export default function SmartInvoiceScreen() {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <Screen
      title={t('si.title')}
      subtitle={t('si.subtitle')}
      action={<IconButton name="close" label={t('common.back')} onPress={() => goBack(router)} />}
    >
      <SmartInvoicePanel />
    </Screen>
  );
}

import Storage from 'expo-sqlite/kv-store';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useAuth } from '@/auth/session';
import { todayLocal } from '@/core';
import { useI18n } from '@/i18n';
import { colors, spacing, themed, touch, typeScale } from '@/theme/tokens';
import { Button, Card, IconBadge, IconButton } from './ui';

const HIDDEN_ON_KEY = 'stocksure.saveShop.hiddenOn';

/** True while this phone's shop has never been saved online. */
export function useShopUnsaved(): boolean {
  const { user, deviceToken, ownerPreview } = useAuth();
  // An owner who saved has an email on the phone; one who only lost the
  // connection reconnects through the cloud in the header instead.
  return user?.role === 'owner' && !deviceToken && !ownerPreview?.email;
}

function hiddenToday(): boolean {
  try {
    return Storage.getItemSync(HIDDEN_ON_KEY) === todayLocal();
  } catch {
    return false;
  }
}

/** Whether Home shows the card now, and a way to hide it until tomorrow. */
export function useSaveShopCard(): { visible: boolean; hide: () => void } {
  const unsaved = useShopUnsaved();
  const [hidden, setHidden] = useState(hiddenToday);
  return {
    visible: unsaved && !hidden,
    hide: () => {
      try {
        Storage.setItemSync(HIDDEN_ON_KEY, todayLocal());
      } catch {
        // Hidden for this session only.
      }
      setHidden(true);
    },
  };
}

/**
 * "Save your shop" on Home, until the shop is saved online. It comes back
 * every day; the close button hides it until tomorrow.
 */
export function SaveShopCard({ onHide }: { onHide: () => void }) {
  const { t } = useI18n();
  const router = useRouter();

  return (
    <Card>
      <View style={styles.row}>
        <IconBadge name="cloud_upload" tone="primary" size={touch.big} />
        <View style={styles.body}>
          <Text style={styles.title}>{t('saveShop.card.title')}</Text>
          <Text style={styles.text}>{t('saveShop.card.text')}</Text>
        </View>
        <IconButton name="close" label={t('saveShop.later')} onPress={onHide} />
      </View>
      <Button label={t('saveShop.action')} icon="cloud_upload" onPress={() => router.push('/save-shop')} />
    </Card>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginBottom: spacing.md },
    body: { flex: 1, gap: 2 },
    title: { fontSize: typeScale.body, fontWeight: '700', color: colors.text },
    text: { fontSize: typeScale.label, color: colors.textMuted },
  })
);

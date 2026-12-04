import { useLocalSearchParams, useRouter } from 'expo-router';
import { goBack } from '@/lib/go-back';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BarcodeScanner } from '@/components/barcode-scanner';
import { findVariantByBarcode } from '@/db/repos';
import { colors, radii, spacing, themed, typeScale } from '@/theme/tokens';

export default function ScanScreen() {
  const router = useRouter();
  const db = useSQLiteContext();
  const insets = useSafeAreaInsets();
  const { from } = useLocalSearchParams<{ from?: string }>();
  const [error, setError] = useState<string | null>(null);

  async function handleScanned(code: string) {
    try {
      const match = await findVariantByBarcode(db, code);
      if (match) {
        router.replace(`/product/${match.productId}`);
      } else {
        router.replace({
          pathname: '/product/new',
          params: from ? { barcode: code, from } : { barcode: code },
        });
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not read that barcode');
    }
  }

  return (
    <>
      <BarcodeScanner onScanned={handleScanned} onClose={() => goBack(router)} />
      {error ? (
        <View
          accessibilityRole="alert"
          style={[styles.errorWrap, { bottom: Math.max(insets.bottom, spacing.md) + spacing.xl }]}
        >
          <Text style={styles.error}>{error}</Text>
        </View>
      ) : null}
    </>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    errorWrap: {
      position: 'absolute',
      left: spacing.xl,
      right: spacing.xl,
      backgroundColor: colors.dangerSoft,
      borderRadius: radii.md,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
    },
    error: { color: colors.danger, fontSize: typeScale.label, fontWeight: '700', textAlign: 'center' },
  })
);

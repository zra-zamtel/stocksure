import { useRouter } from 'expo-router';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { Button, Card, Icon, Screen, SectionTitle, TextLink } from '@/components/ui';
import { useI18n } from '@/i18n';
import { colors, iconSize, radii, spacing, themed, typeScale } from '@/theme/tokens';

const PACRA_URL = 'https://www.pacra.org.zm';
const ZRA_TAX_ONLINE_URL = 'https://portal.zra.org.zm';

/** The steps, in order. Keys under pacra.step.<n>.title / .body. */
const STEPS = [1, 2, 3, 4] as const;

/**
 * The way to PACRA, for a shop StockSure has no TPIN for. Registering a
 * business name with PACRA is what gets most small traders a TPIN: ZRA sends
 * it by email once PACRA has registered the business. Then the owner comes
 * back to Pay ZRA and types it in.
 *
 * Fees and steps change, so the screen sends owners to PACRA's own site for
 * the current fee instead of quoting one.
 */
export default function RegisterBusinessScreen() {
  const { t } = useI18n();
  const router = useRouter();

  return (
    <Screen
      back
      title={t('pacra.title')}
      subtitle={t('pacra.subtitle')}
      footer={
        <Button
          label={t('pacra.haveTpin')}
          icon="badge"
          onPress={() => router.replace({ pathname: '/tax/pay', params: { haveTpin: '1' } })}
        />
      }
    >
      <Text style={styles.lead}>{t('pacra.why')}</Text>

      <SectionTitle>{t('pacra.bring')}</SectionTitle>
      <Card>
        {(['nrc', 'phone', 'email', 'name'] as const).map((item) => (
          <View key={item} style={styles.bring}>
            <Icon name="check" size={iconSize.md} color={colors.success} />
            <Text style={styles.bringText}>{t(`pacra.bring.${item}`)}</Text>
          </View>
        ))}
      </Card>

      <SectionTitle>{t('pacra.steps')}</SectionTitle>
      {STEPS.map((n) => (
        <View key={n} style={styles.step}>
          <View style={styles.stepNo}>
            <Text style={styles.stepNoText}>{n}</Text>
          </View>
          <View style={styles.stepText}>
            <Text style={styles.stepTitle}>{t(`pacra.step.${n}.title`)}</Text>
            <Text style={styles.stepBody}>{t(`pacra.step.${n}.body`)}</Text>
          </View>
        </View>
      ))}

      <Button
        label={t('pacra.openPacra')}
        icon="open_in_new"
        variant="secondary"
        onPress={() => void Linking.openURL(PACRA_URL)}
      />
      <TextLink label={t('pacra.openZra')} onPress={() => void Linking.openURL(ZRA_TAX_ONLINE_URL)} />
      <Text style={styles.caption}>{t('pacra.check')}</Text>
    </Screen>
  );
}

const styles = themed(() => StyleSheet.create({
  lead: { fontSize: typeScale.body, color: colors.text },
  bring: { flexDirection: 'row', gap: spacing.sm, alignItems: 'center', paddingVertical: spacing.xxs },
  bringText: { flex: 1, fontSize: typeScale.body, color: colors.text },
  step: { flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start' },
  stepNo: {
    width: 28,
    height: 28,
    borderRadius: radii.pill,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepNoText: { fontWeight: '800', color: colors.primaryInk },
  stepText: { flex: 1, gap: spacing.xxs },
  stepTitle: { fontSize: typeScale.body, fontWeight: '700', color: colors.text },
  stepBody: { fontSize: typeScale.label, color: colors.textMuted },
  caption: { fontSize: typeScale.caption, color: colors.textMuted },
}));

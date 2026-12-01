import { useState } from 'react';
import { useRouter, type Href } from 'expo-router';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '@/auth/session';
import { Icon, IconButton } from '@/components/ui';
import { useI18n } from '@/i18n';
import { colors, radii, spacing, touch, typeScale } from '@/theme/tokens';

type MenuLink = { label: string; icon: 'home' | 'inventory_2' | 'receipt_long' | 'fact_check' | 'account_balance' | 'chat' | 'settings'; href: Href };

export function NavigationMenu() {
  const { t } = useI18n();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user, can } = useAuth();
  const [open, setOpen] = useState(false);

  if (!user) return null;

  const links: MenuLink[] = [
    { label: t('nav.home'), icon: 'home', href: '/(tabs)' },
    { label: t('nav.products'), icon: 'inventory_2', href: '/(tabs)/products' },
    { label: t('nav.sales'), icon: 'receipt_long', href: '/(tabs)/sell' },
    { label: t('nav.reconcile'), icon: 'fact_check', href: '/(tabs)/reconcile' },
    ...(can('tax.view')
      ? [
          { label: t('nav.tax'), icon: 'account_balance' as const, href: '/(tabs)/tax' as Href },
        ]
      : []),
    ...(can('settings.view')
      ? [{ label: t('nav.settings'), icon: 'settings' as const, href: '/settings' as Href }]
      : []),
    // Keep the entry visible for testing; the backend still restricts chat to owners.
    { label: 'TaxMate', icon: 'chat', href: '/taxmate' },
  ];

  function navigate(href: Href) {
    setOpen(false);
    router.push(href);
  }

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('menu.open')}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [styles.trigger, pressed && styles.pressed]}
      >
        <Icon name="menu" color={colors.text} />
      </Pressable>

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <View style={styles.overlay}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('common.close')}
            style={styles.scrim}
            onPress={() => setOpen(false)}
          />
          <View style={[styles.panel, { paddingTop: insets.top + spacing.md, paddingBottom: insets.bottom + spacing.md }]}>
            <View style={styles.header}>
              <View style={styles.brandMark}><Text style={styles.brandLetter}>S.</Text></View>
              <Text style={styles.brandName}>StockSure</Text>
              <View style={styles.close}><IconButton name="close" label={t('common.close')} onPress={() => setOpen(false)} /></View>
            </View>
            <Text style={styles.section}>{t('menu.navigation')}</Text>
            <View style={styles.links}>
              {links.map((link) => (
                <Pressable
                  key={link.href.toString()}
                  accessibilityRole="button"
                  onPress={() => navigate(link.href)}
                  style={({ pressed }) => [styles.link, pressed && styles.linkPressed]}
                >
                  <Icon name={link.icon} color={colors.textMuted} />
                  <Text style={styles.linkText}>{link.label}</Text>
                </Pressable>
              ))}
            </View>
            <View style={styles.footer}><Text style={styles.footerText}>{user.name}</Text></View>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  trigger: { width: touch.minWidth, height: touch.minHeight, alignItems: 'center', justifyContent: 'center', borderRadius: radii.pill },
  pressed: { opacity: 0.65 },
  overlay: { flex: 1, flexDirection: 'row', backgroundColor: 'rgba(30,30,28,0.38)' },
  scrim: { ...StyleSheet.absoluteFill },
  panel: { width: 300, maxWidth: '86%', backgroundColor: colors.surface, paddingHorizontal: spacing.lg, elevation: 12, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 20, shadowOffset: { width: 4, height: 0 } },
  header: { minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border, paddingBottom: spacing.md },
  brandMark: { width: 40, height: 40, borderRadius: radii.md, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary },
  brandLetter: { color: colors.primaryText, fontWeight: '800', fontSize: typeScale.heading },
  brandName: { flex: 1, fontSize: typeScale.heading, fontWeight: '800', color: colors.text },
  close: { marginRight: -spacing.sm },
  section: { marginTop: spacing.xl, marginBottom: spacing.sm, fontSize: typeScale.caption, fontWeight: '700', letterSpacing: 0.7, textTransform: 'uppercase', color: colors.textMuted },
  links: { gap: spacing.xxs },
  link: { minHeight: touch.minHeight, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.md, borderRadius: radii.md },
  linkPressed: { backgroundColor: colors.surfaceAlt },
  linkText: { color: colors.text, fontSize: typeScale.body, fontWeight: '600' },
  footer: { marginTop: 'auto', paddingTop: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  footerText: { color: colors.textMuted, fontSize: typeScale.label },
});

import { useState } from 'react';
import { useRouter, type Href } from 'expo-router';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '@/auth/session';
import { Icon, IconButton } from '@/components/ui';
import { useI18n } from '@/i18n';
import { colors, radii, spacing, themed, touch, typeScale } from '@/theme/tokens';

type MenuLink = {
  label: string;
  icon: 'home' | 'inventory_2' | 'receipt_long' | 'fact_check' | 'account_balance' | 'chat' | 'settings' | 'monitoring' | 'groups';
  href: Href;
};

type MenuSection = { title: string; links: MenuLink[] };

export function NavigationMenu() {
  const { t } = useI18n();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user, can } = useAuth();
  const [open, setOpen] = useState(false);

  if (!user) return null;

  const sections: MenuSection[] = [
    {
      title: t('menu.business'),
      links: [
        { label: t('nav.home'), icon: 'home', href: '/(tabs)' },
        ...(can('sales.view') ? [{ label: t('nav.sales'), icon: 'receipt_long' as const, href: '/sales' as Href }] : []),
        ...(can('stock.view') ? [{ label: t('nav.products'), icon: 'inventory_2' as const, href: '/(tabs)/products' as Href }] : []),
        ...(can('cash.count') ? [{ label: t('nav.reconcile'), icon: 'fact_check' as const, href: '/(tabs)/reconcile' as Href }] : []),
        ...(can('tax.view') ? [{ label: t('nav.tax'), icon: 'account_balance' as const, href: '/(tabs)/tax' as Href }] : []),
      ],
    },
    {
      title: t('menu.reports'),
      links: can('money.insights')
        ? [{ label: t('insights.title'), icon: 'monitoring', href: '/insights' }]
        : [],
    },
    {
      title: t('menu.assistant'),
      // Keep the entry visible for testing; the backend still restricts chat to owners.
      links: [{ label: 'TaxMate', icon: 'chat', href: '/taxmate' }],
    },
    {
      title: t('menu.account'),
      links: [
        ...(can('settings.view') ? [{ label: t('nav.settings'), icon: 'settings' as const, href: '/settings' as Href }] : []),
        ...(can('staff.manage') ? [{ label: t('nav.staff'), icon: 'groups' as const, href: '/staff' as Href }] : []),
      ],
    },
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
            <ScrollView
              style={styles.sections}
              contentContainerStyle={styles.sectionsContent}
              showsVerticalScrollIndicator={false}
            >
              {sections.filter((section) => section.links.length > 0).map((section) => (
                <View key={section.title} style={styles.sectionGroup}>
                  <Text style={styles.section}>{section.title}</Text>
                  <View style={styles.links}>
                    {section.links.map((link) => (
                      <Pressable
                        key={link.href.toString()}
                        accessibilityRole="button"
                        accessibilityLabel={link.label}
                        onPress={() => navigate(link.href)}
                        style={({ pressed }) => [styles.link, pressed && styles.linkPressed]}
                      >
                        <Icon name={link.icon} color={colors.textMuted} />
                        <Text style={styles.linkText}>{link.label}</Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              ))}
            </ScrollView>
            <View style={styles.footer}><Text style={styles.footerText}>{user.name}</Text></View>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = themed(() => StyleSheet.create({
  trigger: { width: touch.minWidth, height: touch.minHeight, alignItems: 'center', justifyContent: 'center', borderRadius: radii.pill },
  pressed: { opacity: 0.65 },
  overlay: { flex: 1, flexDirection: 'row', backgroundColor: colors.scrim },
  scrim: { ...StyleSheet.absoluteFill },
  panel: { width: 300, maxWidth: '86%', backgroundColor: colors.surface, paddingHorizontal: spacing.lg, elevation: 12, shadowColor: colors.text, shadowOpacity: 0.2, shadowRadius: 20, shadowOffset: { width: 4, height: 0 } },
  header: { minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border, paddingBottom: spacing.md },
  brandMark: { width: 40, height: 40, borderRadius: radii.md, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary },
  brandLetter: { color: colors.primaryText, fontWeight: '800', fontSize: typeScale.heading },
  brandName: { flex: 1, fontSize: typeScale.heading, fontWeight: '800', color: colors.text },
  close: { marginRight: -spacing.sm },
  sections: { flex: 1 },
  sectionsContent: { paddingBottom: spacing.md },
  sectionGroup: { marginTop: spacing.lg },
  section: { marginBottom: spacing.xs, fontSize: typeScale.caption, fontWeight: '700', letterSpacing: 0.7, textTransform: 'uppercase', color: colors.textMuted },
  links: { gap: spacing.xxs },
  link: { minHeight: touch.minHeight, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.md, borderRadius: radii.md },
  linkPressed: { backgroundColor: colors.surfaceAlt },
  linkText: { color: colors.text, fontSize: typeScale.body, fontWeight: '600' },
  footer: { marginTop: 'auto', paddingTop: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  footerText: { color: colors.textMuted, fontSize: typeScale.label },
}));

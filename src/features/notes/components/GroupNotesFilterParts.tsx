import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Spacing, Typography, useTheme } from '@/theme';

/**
 * 群笔记页(群主「笔记管理」和成员「群笔记」)共用的城市分组标题。
 */

const s = StyleSheet.create({
  sectionTitle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.xs,
    paddingTop: Spacing.sm,
  },
  sectionCity: { ...Typography.body, fontWeight: '700' },
  sectionCount: { ...Typography.small },
});

interface CitySectionTitleProps {
  city: string | null;
  count: number;
}

export function CitySectionTitle({ city, count }: CitySectionTitleProps) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const label = city ?? t('chat.groupManagement.noCity', { defaultValue: '未填城市' });
  return (
    <View style={s.sectionTitle} accessibilityRole="header">
      <Text style={[s.sectionCity, { color: colors.text }]}>{label}</Text>
      <Text style={[s.sectionCount, { color: colors.textSecondary }]}>{count}</Text>
    </View>
  );
}

/** 只有一组且没填城市时不画标题,免得整页只顶着一个「未填城市」。 */
export function shouldShowCityTitles(sections: readonly { city: string | null }[]): boolean {
  return sections.some((section) => section.city !== null);
}

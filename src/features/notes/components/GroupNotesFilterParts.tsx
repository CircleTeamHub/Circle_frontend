import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Radius, Spacing, Typography, useTheme } from '@/theme';

/**
 * 群笔记页(群主「笔记管理」和成员「群笔记」)共用的搜索框和城市分组标题。
 */

const s = StyleSheet.create({
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Radius.full,
    paddingHorizontal: Spacing.md,
    height: 44,
    gap: Spacing.sm,
  },
  searchInput: { flex: 1, ...Typography.bodyRegular },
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

interface GroupNoteSearchFieldProps {
  value: string;
  onChangeText: (value: string) => void;
}

export function GroupNoteSearchField({ value, onChangeText }: GroupNoteSearchFieldProps) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const placeholder = t('chat.groupManagement.searchNotesPlaceholder', {
    defaultValue: '搜索标题、城市、地址或内容',
  });
  return (
    <View style={[s.searchWrap, { backgroundColor: colors.surface }]}>
      <Ionicons name="search-outline" size={16} color={colors.textSecondary} />
      <TextInput
        style={[s.searchInput, { color: colors.text }]}
        placeholder={placeholder}
        placeholderTextColor={colors.textSecondary}
        value={value}
        onChangeText={onChangeText}
        clearButtonMode="while-editing"
        returnKeyType="search"
        accessibilityLabel={placeholder}
        testID="group-notes-search"
      />
    </View>
  );
}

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

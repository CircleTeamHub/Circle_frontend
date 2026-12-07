import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, TextInput, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Radius, Spacing, Typography, useTheme } from '@/theme';

/** 按标题、城市、地址、正文搜笔记的输入框(群笔记页、已下架页共用),配 filterNotesByQuery。 */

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
});

interface NoteSearchFieldProps {
  value: string;
  onChangeText: (value: string) => void;
}

export function NoteSearchField({ value, onChangeText }: NoteSearchFieldProps) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const placeholder = t('notes.searchByPlacePlaceholder', {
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
        testID="note-search"
      />
    </View>
  );
}

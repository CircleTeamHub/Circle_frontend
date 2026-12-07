import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import {
  BottomSheetModal,
  BottomSheetScrollView,
  BottomSheetTextInput,
} from '@/components/ui/bottom-sheet-modal';
import {
  AUTO_REPLY_KEYWORD_MAX_LENGTH,
  AUTO_REPLY_TEXT_MAX_LENGTH,
  type AutoReplyDraft,
} from '@/features/chat/group-auto-messages';
import { Radius, Spacing, Typography, useTheme } from '@/theme';

interface AutoReplyRuleFormProps {
  visible: boolean;
  /** 打开时的初始值;父组件换 key 重置表单。 */
  initial: AutoReplyDraft;
  isEditing: boolean;
  saving: boolean;
  /** 已本地化的校验/保存错误。 */
  error: string | null;
  onCancel: () => void;
  onSubmit: (draft: AutoReplyDraft) => void;
}

const s = StyleSheet.create({
  sheet: { borderTopLeftRadius: Radius.xl, borderTopRightRadius: Radius.xl },
  header: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.sm,
  },
  headerButton: { minWidth: 64, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  title: { ...Typography.body, flex: 1, textAlign: 'center' },
  content: { paddingHorizontal: Spacing.lg, gap: Spacing.sm },
  label: { ...Typography.caption, fontWeight: '700' },
  field: { borderRadius: Radius.lg, paddingHorizontal: Spacing.md, paddingVertical: Spacing.sm },
  input: { ...Typography.bodyRegular, minHeight: 32, paddingVertical: Spacing.xs },
  multiline: { minHeight: 96, textAlignVertical: 'top' },
  counter: { ...Typography.small, alignSelf: 'flex-end' },
  message: { ...Typography.small, lineHeight: 18 },
});

/** 新增/编辑一条关键词规则的底部面板;校验与保存由父组件处理。 */
export function AutoReplyRuleForm({
  visible,
  initial,
  isEditing,
  saving,
  error,
  onCancel,
  onSubmit,
}: AutoReplyRuleFormProps) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [keyword, setKeyword] = useState(initial.keyword);
  const [replyText, setReplyText] = useState(initial.replyText);
  const d = useMemo(() => ({
    sheet: { backgroundColor: colors.background, paddingBottom: insets.bottom + Spacing.lg },
    title: { color: colors.text },
    cancel: { ...Typography.body, color: colors.textSecondary },
    save: { ...Typography.body, color: saving ? colors.textSecondary : colors.primary },
    label: { color: colors.textSecondary },
    field: { backgroundColor: colors.surface },
    input: { color: colors.text },
    counter: { color: colors.textSecondary },
    error: { color: colors.error },
  }), [colors, insets.bottom, saving]);

  return (
    <BottomSheetModal visible={visible} onClose={saving ? () => undefined : onCancel} sheetStyle={[s.sheet, d.sheet]}>
      <View style={s.header}>
        <Pressable style={s.headerButton} accessibilityRole="button" disabled={saving} onPress={onCancel}>
          <Text style={d.cancel}>{t('common.cancel', { defaultValue: '取消' })}</Text>
        </Pressable>
        <Text style={[s.title, d.title]} numberOfLines={1}>
          {isEditing
            ? t('groupAutoMessages.editRule', { defaultValue: '编辑规则' })
            : t('groupAutoMessages.addRule', { defaultValue: '添加规则' })}
        </Text>
        <Pressable
          testID="auto-reply-form-save"
          style={s.headerButton}
          accessibilityRole="button"
          disabled={saving}
          onPress={() => onSubmit({ keyword, replyText })}
        >
          {saving ? (
            <ActivityIndicator color={colors.primary} />
          ) : (
            <Text style={d.save}>{t('common.save', { defaultValue: '保存' })}</Text>
          )}
        </Pressable>
      </View>
      <BottomSheetScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        <Text style={[s.label, d.label]}>
          {t('groupAutoMessages.keywordLabel', { defaultValue: '关键词' })}
        </Text>
        <View style={[s.field, d.field]}>
          <TextInput
            testID="auto-reply-form-keyword"
            style={[s.input, d.input]}
            value={keyword}
            onChangeText={setKeyword}
            placeholder={t('groupAutoMessages.keywordPlaceholder', { defaultValue: '例如：价格' })}
            placeholderTextColor={colors.textSecondary}
            maxLength={AUTO_REPLY_KEYWORD_MAX_LENGTH}
            editable={!saving}
            autoFocus={!isEditing}
          />
        </View>
        <Text style={[s.counter, d.counter]}>{`${keyword.length}/${AUTO_REPLY_KEYWORD_MAX_LENGTH}`}</Text>
        <Text style={[s.label, d.label]}>
          {t('groupAutoMessages.replyLabel', { defaultValue: '回复内容' })}
        </Text>
        <View style={[s.field, d.field]}>
          <BottomSheetTextInput
            testID="auto-reply-form-reply"
            style={[s.input, s.multiline, d.input]}
            value={replyText}
            onChangeText={setReplyText}
            placeholder={t('groupAutoMessages.replyPlaceholder', { defaultValue: '成员发送含关键词的消息时自动回复' })}
            placeholderTextColor={colors.textSecondary}
            maxLength={AUTO_REPLY_TEXT_MAX_LENGTH}
            multiline
            editable={!saving}
          />
        </View>
        <Text style={[s.counter, d.counter]}>{`${replyText.length}/${AUTO_REPLY_TEXT_MAX_LENGTH}`}</Text>
        {error ? <Text style={[s.message, d.error]}>{error}</Text> : null}
      </BottomSheetScrollView>
    </BottomSheetModal>
  );
}

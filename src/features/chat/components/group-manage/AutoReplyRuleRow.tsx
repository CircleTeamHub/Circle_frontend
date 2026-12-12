import { memo, useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import type { ChatGroupAutoReplyRuleDto } from '@/chat-core/protocol';
import { Spacing, Typography, useTheme } from '@/theme';

interface AutoReplyRuleRowProps {
  rule: ChatGroupAutoReplyRuleDto;
  disabled: boolean;
  onEdit: (rule: ChatGroupAutoReplyRuleDto) => void;
  onDelete: (rule: ChatGroupAutoReplyRuleDto) => void;
}

const s = StyleSheet.create({
  row: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingLeft: Spacing.md,
  },
  body: { flex: 1, paddingVertical: Spacing.md, gap: Spacing.xs },
  keyword: { ...Typography.body },
  reply: { ...Typography.small },
  delete: { width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
});

/** 一条关键词规则:点整行编辑,右侧垃圾桶删除。 */
export const AutoReplyRuleRow = memo(function AutoReplyRuleRow({
  rule,
  disabled,
  onEdit,
  onDelete,
}: AutoReplyRuleRowProps) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const d = useMemo(() => ({
    keyword: { color: colors.text },
    reply: { color: colors.textSecondary },
  }), [colors]);

  return (
    <View style={s.row}>
      <Pressable
        testID={`auto-reply-rule-${rule.id}`}
        style={s.body}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityHint={t('groupAutoMessages.editRule', { defaultValue: '编辑规则' })}
        onPress={() => onEdit(rule)}
      >
        <Text style={[s.keyword, d.keyword]} numberOfLines={1}>{rule.keyword}</Text>
        <Text style={[s.reply, d.reply]} numberOfLines={2}>{rule.replyText}</Text>
      </Pressable>
      <Pressable
        testID={`auto-reply-delete-${rule.id}`}
        style={s.delete}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={t('groupAutoMessages.deleteRuleNamed', {
          keyword: rule.keyword,
          defaultValue: '删除规则：{{keyword}}',
        })}
        onPress={() => onDelete(rule)}
      >
        <Ionicons name="trash-outline" size={20} color={colors.danger} />
      </Pressable>
    </View>
  );
});

import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import { NavHeader } from '@/components/ui/nav-header';
import { replaceGroupAutoReplies } from '@/chat-core/api';
import type { ChatGroupAutoReplyRuleDto } from '@/chat-core/protocol';
import { AutoReplyRuleForm } from '@/features/chat/components/group-manage/AutoReplyRuleForm';
import { AutoReplyRuleRow } from '@/features/chat/components/group-manage/AutoReplyRuleRow';
import {
  AUTO_REPLY_MAX_RULES,
  type AutoReplyDraft,
  buildAutoReplyPayload,
  findAutoReplyDraftError,
} from '@/features/chat/group-auto-messages';
import { useGroupAutoMessages } from '@/features/chat/hooks/use-group-auto-messages';
import { ApiError } from '@/services/api/api-error';
import { getApiErrorMessage } from '@/services/api/errors';
import { reportHandledFailure } from '@/observability/report-failure';
import { useAuthStore } from '@/stores/authStore';
import { Radius, Spacing, Typography, useTheme } from '@/theme';

interface EditorState {
  /** 每次打开递增,作为表单 key 重置草稿。 */
  key: number;
  editingId: string | null;
  initial: AutoReplyDraft;
}

const EMPTY_RULES: ChatGroupAutoReplyRuleDto[] = [];

const s = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingHorizontal: Spacing.lg, paddingTop: Spacing.md, gap: 0 },
  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: Spacing.xs, paddingBottom: Spacing.sm },
  first: { borderTopLeftRadius: Radius.xl, borderTopRightRadius: Radius.xl },
  last: { borderBottomLeftRadius: Radius.xl, borderBottomRightRadius: Radius.xl },
  separator: { height: StyleSheet.hairlineWidth, marginLeft: Spacing.md },
  empty: { borderRadius: Radius.xl, padding: Spacing.lg, alignItems: 'center' },
  footer: { paddingTop: Spacing.sm, paddingHorizontal: Spacing.xs, gap: Spacing.md },
  banner: { borderRadius: Radius.lg, padding: Spacing.md, flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  bannerText: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: Spacing.lg, gap: Spacing.md },
  headerAction: { minWidth: 48, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  headerActionDisabled: { opacity: 0.4 },
  retry: { minHeight: 44, paddingHorizontal: Spacing.md, alignItems: 'center', justifyContent: 'center' },
});

/** 分隔线两侧留白也要是卡片底色,否则缩进处露出页面底色。 */
function RuleSeparator() {
  const { colors } = useTheme();
  const d = useMemo(() => ({
    wrap: { backgroundColor: colors.surface },
    line: { backgroundColor: colors.divider },
  }), [colors]);
  return (
    <View style={d.wrap}>
      <View style={[s.separator, d.line]} />
    </View>
  );
}

export default function GroupAutoReplyScreen() {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const { t } = useTranslation();
  const params = useLocalSearchParams<{ conversationID?: string }>();
  const conversationID = typeof params.conversationID === 'string' ? params.conversationID : '';
  const { settings, loading, loadError, reload, applySettings } = useGroupAutoMessages(conversationID);
  const rules = settings?.autoReplies ?? EMPTY_RULES;
  const replyRevision = settings?.replyRevision;
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const canAdd = replyRevision !== undefined && !saving && rules.length < AUTO_REPLY_MAX_RULES;

  const d = useMemo(() => ({
    container: { backgroundColor: colors.background, paddingTop: insets.top },
    content: { paddingBottom: insets.bottom + Spacing.xl },
    sectionTitle: { color: colors.textSecondary, ...Typography.caption, fontWeight: '700' as const },
    row: { backgroundColor: colors.surface },
    muted: { color: colors.textSecondary, ...Typography.bodyRegular },
    footnote: { color: colors.textSecondary, ...Typography.small, lineHeight: 18 },
    error: { color: colors.error, ...Typography.small, lineHeight: 18 },
    retryText: { color: colors.primary, ...Typography.body },
  }), [colors, insets.bottom, insets.top]);

  /** 整表 PUT;成功用服务端回包覆盖本地列表。 */
  const persist = useCallback(async (
    payload: AutoReplyDraft[],
    revision: string | undefined,
  ): Promise<string | null> => {
    const fallback = t('groupAutoMessages.replySaveFailed', { defaultValue: '自动回复保存失败' });
    if (revision === undefined) return fallback;
    const epoch = useAuthStore.getState().sessionEpoch;
    setSaving(true);
    try {
      const next = await replaceGroupAutoReplies(conversationID, payload, revision);
      if (useAuthStore.getState().sessionEpoch === epoch) applySettings(next);
      return null;
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        if (useAuthStore.getState().sessionEpoch === epoch) await reload();
        return t('groupAutoMessages.replyConflict', {
          defaultValue: '规则已被其他管理员更新，请确认后重新保存。',
        });
      }
      reportHandledFailure('groupAutoMessages', 'saveReplies', error);
      return getApiErrorMessage(error, fallback);
    } finally {
      setSaving(false);
    }
  }, [applySettings, conversationID, reload, t]);

  const openEditor = useCallback((rule: ChatGroupAutoReplyRuleDto | null) => {
    setFormError(null);
    setEditor((current) => ({
      key: (current?.key ?? 0) + 1,
      editingId: rule?.id ?? null,
      initial: { keyword: rule?.keyword ?? '', replyText: rule?.replyText ?? '' },
    }));
  }, []);

  const closeEditor = useCallback(() => setEditor(null), []);

  const handleSubmit = useCallback(async (draft: AutoReplyDraft) => {
    if (!editor || saving) return;
    if (editor.editingId !== null && !rules.some((rule) => rule.id === editor.editingId)) {
      setFormError(t('groupAutoMessages.ruleChanged', {
        defaultValue: '这条规则已修改或删除，请关闭编辑后查看最新规则。',
      }));
      return;
    }
    const invalid = findAutoReplyDraftError(draft, rules, editor.editingId);
    if (invalid) {
      setFormError(
        invalid === 'keywordRequired'
          ? t('groupAutoMessages.errors.keywordRequired', { defaultValue: '请填写关键词' })
          : invalid === 'replyRequired'
            ? t('groupAutoMessages.errors.replyRequired', { defaultValue: '请填写回复内容' })
            : t('groupAutoMessages.errors.keywordDuplicate', { defaultValue: '已有相同的关键词' }),
      );
      return;
    }
    setFormError(null);
    const failure = await persist(buildAutoReplyPayload(rules, draft, editor.editingId), replyRevision);
    if (failure) setFormError(failure);
    else {
      setEditor(null);
      setListError(null);
    }
  }, [editor, persist, replyRevision, rules, saving, t]);

  const handleDelete = useCallback((rule: ChatGroupAutoReplyRuleDto) => {
    Alert.alert(
      t('groupAutoMessages.deleteTitle', { defaultValue: '删除这条自动回复？' }),
      rule.keyword,
      [
        { text: t('common.cancel', { defaultValue: '取消' }), style: 'cancel' },
        {
          text: t('common.delete', { defaultValue: '删除' }),
          style: 'destructive',
          onPress: () => {
            setListError(null);
            const payload = rules
              .filter((item) => item.id !== rule.id)
              .map(({ keyword, replyText }) => ({ keyword, replyText }));
            void persist(payload, replyRevision).then(setListError);
          },
        },
      ],
    );
  }, [persist, replyRevision, rules, t]);

  const header = (
    <View style={s.sectionHeader}>
      <Text style={d.sectionTitle}>{t('groupAutoMessages.rulesSection', { defaultValue: '关键词规则' })}</Text>
      <Text style={d.sectionTitle}>{`${rules.length}/${AUTO_REPLY_MAX_RULES}`}</Text>
    </View>
  );
  const footer = (
    <View style={s.footer}>
      <Text style={d.footnote}>
        {t('groupAutoMessages.replyHint', {
          defaultValue: '成员发送的消息包含关键词时，群主会自动回复对应内容；同一关键词 30 秒内最多回复一次。',
        })}
      </Text>
      {listError ? (
        <View style={[s.banner, d.row]}>
          <Ionicons name="alert-circle" size={20} color={colors.error} />
          <Text style={[s.bannerText, d.error]}>{listError}</Text>
        </View>
      ) : null}
    </View>
  );

  const addLabel = t('groupAutoMessages.addRule', { defaultValue: '添加规则' });
  let body: ReactNode;
  if (settings === null) {
    body = loading ? (
      <View style={s.center}><ActivityIndicator color={colors.primary} /></View>
    ) : (
      <View style={s.center}>
        <Text style={d.error}>{loadError}</Text>
        <Pressable style={s.retry} accessibilityRole="button" onPress={() => void reload()}>
          <Text style={d.retryText}>{t('common.retry', { defaultValue: '重试' })}</Text>
        </Pressable>
      </View>
    );
  } else {
    body = (
      <FlatList
        testID="group-auto-reply-list"
        data={rules}
        keyExtractor={(item) => item.id}
        contentContainerStyle={[s.content, d.content]}
        ListHeaderComponent={header}
        ListFooterComponent={footer}
        ListEmptyComponent={
          <View style={[s.empty, d.row]}>
            <Text style={d.muted}>{t('groupAutoMessages.empty', { defaultValue: '还没有自动回复规则' })}</Text>
          </View>
        }
        ItemSeparatorComponent={RuleSeparator}
        renderItem={({ item, index }) => (
          <View style={[d.row, index === 0 ? s.first : null, index === rules.length - 1 ? s.last : null]}>
            <AutoReplyRuleRow rule={item} disabled={saving} onEdit={openEditor} onDelete={handleDelete} />
          </View>
        )}
      />
    );
  }

  return (
    <View style={[s.container, d.container]}>
      <NavHeader
        title={t('groupAutoMessages.replyTitle', { defaultValue: '关键词自动回复' })}
        rightSlot={
          <Pressable
            testID="group-auto-reply-add"
            style={[s.headerAction, canAdd ? null : s.headerActionDisabled]}
            disabled={!canAdd}
            accessibilityRole="button"
            accessibilityLabel={addLabel}
            accessibilityState={{ disabled: !canAdd }}
            onPress={() => openEditor(null)}
          >
            <Ionicons name="add" size={24} color={canAdd ? colors.primary : colors.textSecondary} />
          </Pressable>
        }
      />
      {body}
      {editor ? (
        <AutoReplyRuleForm
          key={editor.key}
          visible
          initial={editor.initial}
          isEditing={editor.editingId !== null}
          saving={saving}
          error={formError}
          onCancel={closeEditor}
          onSubmit={handleSubmit}
        />
      ) : null}
    </View>
  );
}

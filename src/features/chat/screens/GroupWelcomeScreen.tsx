import { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import { KeyboardAvoidingContainer } from '@/components/ui/keyboard-avoiding-container';
import { NavHeader } from '@/components/ui/nav-header';
import { updateGroupWelcomeText } from '@/chat-core/api';
import { GROUP_WELCOME_MAX_LENGTH } from '@/features/chat/group-auto-messages';
import { useGroupAutoMessages } from '@/features/chat/hooks/use-group-auto-messages';
import { getApiErrorMessage } from '@/services/api/errors';
import { reportHandledFailure } from '@/observability/report-failure';
import { useAuthStore } from '@/stores/authStore';
import { Radius, Spacing, Typography, useTheme } from '@/theme';

// 版式对齐私信自动回复页:分区标题 + 圆角卡片 + 卡片外脚注。
const s = StyleSheet.create({
  container: { flex: 1 },
  section: { gap: Spacing.sm },
  card: { borderRadius: Radius.xl, overflow: 'hidden' },
  input: {
    minHeight: 140,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
    textAlignVertical: 'top',
  },
  footnote: {
    paddingHorizontal: Spacing.xs,
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: Spacing.md,
  },
  footnoteText: { flex: 1 },
  banner: {
    borderRadius: Radius.lg,
    padding: Spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  bannerText: { flex: 1 },
  loadingRow: { minHeight: 24, alignItems: 'center', justifyContent: 'center' },
  headerAction: { minWidth: 48, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  headerActionDisabled: { opacity: 0.4 },
  retry: { minHeight: 32, paddingHorizontal: Spacing.sm, alignItems: 'center', justifyContent: 'center' },
});

export default function GroupWelcomeScreen() {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const { t } = useTranslation();
  const navigation = useNavigation();
  const params = useLocalSearchParams<{ conversationID?: string }>();
  const conversationID = typeof params.conversationID === 'string' ? params.conversationID : '';
  const { settings, loading, loadError, reload, applySettings } = useGroupAutoMessages(conversationID);
  // null = 还没动过,显示服务端值;这样加载回来不需要 effect 去同步输入框。
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const serverText = settings?.welcomeText ?? '';
  const text = draft ?? serverText;
  const canSave = settings !== null && !saving && text.trim() !== serverText;

  const d = useMemo(() => ({
    container: { backgroundColor: colors.background, paddingTop: insets.top },
    content: {
      paddingHorizontal: Spacing.lg,
      paddingTop: Spacing.md,
      paddingBottom: insets.bottom + Spacing.xl,
      gap: Spacing.lg,
    },
    sectionTitle: { color: colors.textSecondary, ...Typography.caption, fontWeight: '700' as const },
    card: { backgroundColor: colors.surface },
    input: { color: colors.text, ...Typography.bodyRegular },
    footnote: { color: colors.textSecondary, ...Typography.small, lineHeight: 18 },
    error: { color: colors.error, ...Typography.small, lineHeight: 18 },
    banner: { backgroundColor: colors.surface },
    retryText: { color: colors.primary, ...Typography.caption, fontWeight: '600' as const },
    save: { ...Typography.body, color: canSave ? colors.primary : colors.textSecondary },
  }), [canSave, colors, insets.bottom, insets.top]);

  const handleSave = useCallback(async () => {
    if (!canSave) return;
    const epoch = useAuthStore.getState().sessionEpoch;
    setSaving(true);
    setSaveError(null);
    try {
      const next = await updateGroupWelcomeText(conversationID, text.trim());
      if (useAuthStore.getState().sessionEpoch !== epoch) return;
      applySettings(next);
      // 保存中用户可能已先返回;router.back() 退的是当前聚焦页，不判断会把上一页也退掉。
      if (navigation.isFocused()) router.back();
    } catch (error) {
      reportHandledFailure('groupAutoMessages', 'saveWelcome', error);
      setSaveError(getApiErrorMessage(
        error,
        t('groupAutoMessages.welcomeSaveFailed', { defaultValue: '欢迎语保存失败' }),
      ));
    } finally {
      setSaving(false);
    }
  }, [applySettings, canSave, conversationID, navigation, t, text]);

  const error = saveError ?? (settings === null ? loadError : null);
  const saveLabel = t('common.save', { defaultValue: '保存' });

  return (
    <KeyboardAvoidingContainer style={[s.container, d.container]}>
      <NavHeader
        title={t('groupAutoMessages.welcomeTitle', { defaultValue: '入群欢迎语' })}
        rightSlot={
          <Pressable
            testID="group-welcome-save"
            style={[s.headerAction, canSave ? null : s.headerActionDisabled]}
            disabled={!canSave}
            accessibilityRole="button"
            accessibilityLabel={saveLabel}
            accessibilityState={{ disabled: !canSave }}
            onPress={() => void handleSave()}
          >
            <Text style={d.save}>{saveLabel}</Text>
          </Pressable>
        }
      />
      <ScrollView
        contentContainerStyle={d.content}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <View style={s.section}>
          <Text style={d.sectionTitle}>
            {t('groupAutoMessages.welcomeSection', { defaultValue: '欢迎语内容' })}
          </Text>
          <View style={[s.card, d.card]}>
            <TextInput
              testID="group-welcome-input"
              style={[s.input, d.input]}
              value={text}
              onChangeText={setDraft}
              placeholder={t('groupAutoMessages.welcomePlaceholder', {
                defaultValue: '例如：欢迎加入本群，请先阅读群公告',
              })}
              placeholderTextColor={colors.textSecondary}
              multiline
              maxLength={GROUP_WELCOME_MAX_LENGTH}
              editable={settings !== null && !saving}
            />
          </View>
          <View style={s.footnote}>
            <Text style={[s.footnoteText, d.footnote]}>
              {t('groupAutoMessages.welcomeHint', {
                defaultValue: '新成员进群后，群主会自动 @ 对方发送这条欢迎语。留空即关闭。',
              })}
            </Text>
            <Text style={d.footnote}>{`${text.length}/${GROUP_WELCOME_MAX_LENGTH}`}</Text>
          </View>
        </View>

        {loading || saving ? (
          <View style={s.loadingRow}>
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : null}

        {error ? (
          <View style={[s.banner, d.banner]}>
            <Ionicons name="alert-circle" size={20} color={colors.error} />
            <Text style={[s.bannerText, d.error]}>{error}</Text>
            {settings === null && !loading ? (
              <Pressable style={s.retry} accessibilityRole="button" onPress={() => void reload()}>
                <Text style={d.retryText}>{t('common.retry', { defaultValue: '重试' })}</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingContainer>
  );
}

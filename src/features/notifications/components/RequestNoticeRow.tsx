import { memo, useCallback } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Avatar } from '@/components/ui/avatar';
import { GroupChatAvatar } from '@/components/ui/group-chat-avatar';
import { MemberName } from '@/components/ui/member-name';
import { Radius, Spacing, Typography, useTheme } from '@/theme';
import { formatRelativeTime } from '@/features/discover/utils/relative-time';
import type { RequestNotice } from '@/features/notifications/utils/request-notice-rows';

interface Props {
  notice: RequestNotice;
  busy: boolean;
  onOpen: (notice: RequestNotice) => void;
  onAct: (notice: RequestNotice) => void;
}

const AVATAR = 48;

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.md, paddingVertical: Spacing.md, paddingHorizontal: Spacing.sm },
  avatarWrap: { position: 'relative' },
  unreadDot: { position: 'absolute', top: -1, right: -1, width: 10, height: 10, borderRadius: 5, borderWidth: 2 },
  body: { flex: 1, gap: Spacing.xs },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  title: { flex: 1, fontSize: 16, lineHeight: 22, fontWeight: '700' },
  time: { ...Typography.tiny },
  bottomRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  summary: { flex: 1, fontSize: 14, lineHeight: 20 },
  note: { alignSelf: 'flex-start', maxWidth: '100%', borderRadius: Radius.sm, paddingHorizontal: Spacing.sm, paddingVertical: Spacing.xs, marginTop: Spacing.xs },
  noteText: { fontSize: 13, lineHeight: 18 },
  button: { minWidth: 56, height: 28, borderRadius: Radius.full, paddingHorizontal: Spacing.md, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontSize: 13, fontWeight: '600' },
  chip: { height: 24, borderRadius: Radius.full, paddingHorizontal: Spacing.sm, alignItems: 'center', justifyContent: 'center' },
  chipText: { fontSize: 12 },
});

/**
 * 好友申请 / 入群邀请在通知里的一行:头像 + 名字 + 时间;下面一句「发生了什么」,右侧
 * 要么是「接受 / 同意」按钮,要么是结果标签(已添加、已加入、已过期…);有留言再单独一块。
 */
export const RequestNoticeRow = memo(function RequestNoticeRow({ notice, busy, onOpen, onAct }: Props) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const handleOpen = useCallback(() => onOpen(notice), [notice, onOpen]);
  const handleAct = useCallback(() => { if (!busy) onAct(notice); }, [busy, notice, onAct]);
  const actionLabel = notice.action === 'approve'
    ? t('notifications.notice.request.approve')
    : t('notifications.notice.request.accept');

  return (
    <Pressable
      style={s.row}
      onPress={handleOpen}
      // Web 上 role=button 是真 <button>,里面还有「接受」按钮就成了 button 套 button。
      accessibilityRole={Platform.OS === 'web' ? undefined : 'button'}
      accessibilityLabel={`${notice.title}, ${notice.summary}`}
      testID={`request-notice-${notice.id}`}
    >
      <View style={s.avatarWrap}>
        {notice.kind === 'friend' ? (
          <Avatar size={AVATAR} name={notice.title} uri={notice.avatarUrl ?? undefined} />
        ) : (
          <GroupChatAvatar size={AVATAR} name={notice.title} uri={notice.avatarUrl} />
        )}
        {notice.unread ? (
          <View style={[s.unreadDot, { backgroundColor: colors.error, borderColor: colors.background }]} />
        ) : null}
      </View>
      <View style={s.body}>
        <View style={s.topRow}>
          {notice.kind === 'friend' ? (
            <MemberName name={notice.title} userId={notice.userId} numberOfLines={1} style={[s.title, { color: colors.text }]} />
          ) : (
            <Text numberOfLines={1} style={[s.title, { color: colors.text }]}>{notice.title}</Text>
          )}
          <Text style={[s.time, { color: colors.textSecondary }]}>{formatRelativeTime(notice.createdAt, t)}</Text>
        </View>
        <View style={s.bottomRow}>
          <Text numberOfLines={2} style={[s.summary, { color: colors.textSecondary }]}>{notice.summary}</Text>
          {notice.action ? (
            <Pressable
              style={[s.button, { backgroundColor: colors.primary, opacity: busy ? 0.6 : 1 }]}
              // 不用 disabled:被禁用时触摸会落到整行,提交途中点一下就跳走了。
              onPress={handleAct}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={actionLabel}
              accessibilityState={{ disabled: busy, busy }}
              testID={`request-notice-action-${notice.id}`}
            >
              {busy ? (
                <ActivityIndicator size="small" color={colors.white} />
              ) : (
                <Text style={[s.buttonText, { color: colors.white }]}>{actionLabel}</Text>
              )}
            </Pressable>
          ) : notice.status ? (
            <View style={[s.chip, { backgroundColor: colors.surface }]}>
              <Text style={[s.chipText, { color: colors.textSecondary }]}>{notice.status}</Text>
            </View>
          ) : null}
        </View>
        {notice.note ? (
          <View style={[s.note, { backgroundColor: colors.surface }]}>
            <Text numberOfLines={2} style={[s.noteText, { color: colors.textSecondary }]}>{notice.note}</Text>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
});

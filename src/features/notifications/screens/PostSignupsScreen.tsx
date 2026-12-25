import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter, useSegments } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { useChatStore } from '@/chat-core/store';
import { selectConversations } from '@/chat-core/conversation-selectors';
import { useScreenLive } from '@/hooks/use-screen-live';
import { useStoreWhileActive } from '@/hooks/use-store-while-active';
import { mapChatConversationToUI } from '@/chat-core/mappers';
import { MemberName } from '@/components/ui/member-name';
import { Divider } from '@/components/ui/divider';
import { KeyboardAvoidingContainer } from '@/components/ui/keyboard-avoiding-container';
import { UserIconRow } from '@/components/ui/user-icon-row';
import { keyboardDismissOnDragProps } from '@/components/ui/keyboard-dismiss';
import { Spacing, useTheme } from '@/theme';
import { formatRelativeTime } from '@/features/discover/utils/relative-time';
import {
  fetchMyPostSignups,
  fetchMyPlazaPost,
  markMyPostSignupsRead,
  submitPostCollaborationRecognitions,
  updateMyPlazaPost,
} from '@/services/api/plaza';
import { getApiErrorMessage } from '@/services/api/errors';
import { ensureDirectConversation } from '@/chat-core/client';
import { PlazaPostCard } from '@/features/discover/components/plaza-post-card';
import { useDiscoverStore } from '@/features/discover/store/use-discover-store';
import {
  getChatDetailHref,
  getUserProfileHref,
  getNotificationCenterHref,
  getUserProfileScopeFromSegments,
} from '@/features/user/utils/routes';
import { useNotificationCenterStore } from '@/features/notifications/store/use-notification-center-store';
import { markMatchingTargetNotificationsRead } from '@/features/notifications/utils/seen-target';
import { useTabBadgeStore } from '@/stores/tabBadgeStore';
import { useAuthStore } from '@/stores/authStore';
import type { CirclePlazaPost, Conversation, PostSignupItem } from '@/types';
import { reportHandledFailure } from '@/observability/report-failure';
import { usePullRefresh } from '@/hooks/use-pull-refresh';
import { useNavigationLock } from '@/hooks/use-navigation-lock';
import { SignupLikeButton } from '@/features/notifications/components/SignupLikeButton';

export default function PostSignupsScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const segments = useSegments();
  const scope = getUserProfileScopeFromSegments(segments);
  const { colors } = useTheme();
  const { t } = useTranslation();
  const mountedRef = useRef(true);
  const signupLoadRef = useRef(0);
  const chatLock = useNavigationLock();
  const { postId } = useLocalSearchParams<{ postId: string }>();

  const [signups, setSignups] = useState<PostSignupItem[]>([]);
  const [post, setPost] = useState<CirclePlazaPost | null>(null);
  const [postLoadFailed, setPostLoadFailed] = useState(false);
  const [editContent, setEditContent] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [recognitionOpen, setRecognitionOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  // 正在提交的点赞。可以连着点几个人(后端串行并卡住 3 人上限),在途的也先占名额。
  const [likingIds, setLikingIds] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadPost = useCallback(async () => {
    if (!postId) return;
    setPostLoadFailed(false);
    try {
      const data = await fetchMyPlazaPost(postId);
      if (mountedRef.current) setPost(data);
    } catch (error) {
      reportHandledFailure('postSignups', 'loadPost', error);
      if (mountedRef.current) setPostLoadFailed(true);
    }
  }, [postId]);

  useEffect(() => {
    void loadPost();
  }, [loadPost]);

  const savePost = async () => {
    const content = editContent?.trim();
    if (!post || !content || savingRef.current) return;
    if (content === post.content) {
      setEditContent(null);
      return;
    }
    const { sessionEpoch } = useAuthStore.getState();
    savingRef.current = true;
    setSaving(true);
    try {
      await updateMyPlazaPost(post.id, content);
      if (useAuthStore.getState().sessionEpoch !== sessionEpoch) return;
      useDiscoverStore.getState().updatePlazaPostContent(post.id, content);
      useNotificationCenterStore.getState().updateSignupPostExcerpt(post.id, content.slice(0, 60));
      if (!mountedRef.current) return;
      setPost({ ...post, content });
      setEditContent(null);
    } catch (error) {
      if (!mountedRef.current) return;
      reportHandledFailure('postSignups', 'editPost', error);
      Alert.alert(
        t('common.errorOccurred'),
        getApiErrorMessage(error, t('common.networkError')),
      );
    } finally {
      savingRef.current = false;
      if (mountedRef.current) setSaving(false);
    }
  };

  const handleDeleted = (id: string) => {
    const store = useNotificationCenterStore.getState();
    const unread = store.signupPosts.find((item) => item.id === id)?.unreadSignupCount ?? 0;
    store.setSignupPosts(store.signupPosts.filter((item) => item.id !== id));
    if (unread > 0) {
      const badge = useTabBadgeStore.getState();
      badge.setSignupUnread(Math.max(0, badge.signupUnread - unread));
    }
    if (router.canGoBack()) {
      router.back();
    } else {
      // 没有上一页(从推送直接进来)时回本栈的通知列表。
      router.replace(getNotificationCenterHref(scope, 'circle'));
    }
  };

  const load = useCallback(async () => {
    if (!postId) return;
    const request = ++signupLoadRef.current;
    const isLatest = () => mountedRef.current && request === signupLoadRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const { items, recognitionOpen: open } = await fetchMyPostSignups(postId);
      if (!isLatest()) return;
      setSignups(items);
      setRecognitionOpen(open);
      const unreadCount = items.filter((item) => !item.seen).length;
      if (unreadCount > 0) {
        try {
          await markMyPostSignupsRead(postId);
          if (!mountedRef.current) return;
          useNotificationCenterStore
            .getState()
            .markPostSignupsSeenLocal(postId);
          const badgeStore = useTabBadgeStore.getState();
          badgeStore.setSignupUnread(
            Math.max(0, badgeStore.signupUnread - unreadCount),
          );
        } catch (error) {
          reportHandledFailure('postSignups', 'markRead', error);
        }
      }
    } catch (error) {
      reportHandledFailure('postSignups', 'load', error);
      if (isLatest()) {
        setLoadError(
          t('notifications.signupMgmt.loadFailed', {
            defaultValue: '报名列表加载失败，请重试',
          }),
        );
      }
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, [postId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  // 打开页面、提交认可后的自动重拉只走 loading;下拉刷新控件只跟下拉走,见 usePullRefresh。
  const pull = usePullRefresh(async () => {
    await Promise.all([load(), loadPost()]);
  });

  useEffect(() => {
    void markMatchingTargetNotificationsRead({ circlePostId: postId });
  }, [postId]);

  const [openingChatFor, setOpeningChatFor] = useState<string | null>(null);

  // 已被认可的人数（后端 recognized 字段，刷新后仍准确）。每个帖子总额度 3 人，
  // 已认可的也计入额度。
  const RECOGNITION_LIMIT = 3;
  const alreadyRecognizedCount = useMemo(
    () => signups.filter((item) => item.recognized).length,
    [signups],
  );
  const remainingSlots = Math.max(0, RECOGNITION_LIMIT - alreadyRecognizedCount - likingIds.size);
  // 活动结束后、或帖子不自动删除时(后端 recognitionOpen)每行右侧出现大拇指;名额用完后后端会收口,
  // 已点过的人仍显示实心大拇指。
  const showLikes = signups.length > 0 && (recognitionOpen || alreadyRecognizedCount > 0);
  const canLikeMore = recognitionOpen && remainingSlots > 0;

  const likeSigner = useCallback(async (signer: PostSignupItem) => {
    if (!postId || !canLikeMore || signer.recognized || likingIds.has(signer.userId)) return;
    setLikingIds((ids) => new Set(ids).add(signer.userId));
    try {
      await submitPostCollaborationRecognitions(postId, [signer.userId]);
      if (!mountedRef.current) return;
      setSignups((list) =>
        list.map((item) => (item.userId === signer.userId ? { ...item, recognized: true } : item)),
      );
      // 重新拉取:recognized / recognitionOpen 以服务端为准(名额用完后后端会关掉认可)。
      void load();
    } catch (error) {
      reportHandledFailure('postSignups', 'submitRecognitions', error);
      if (!mountedRef.current) return;
      Alert.alert(
        t('notifications.signupMgmt.recognitionFailedTitle', {
          defaultValue: '点赞失败',
        }),
        getApiErrorMessage(
          error,
          t('common.networkError', { defaultValue: '网络错误，请重试' }),
        ),
      );
      void load();
    } finally {
      if (mountedRef.current) {
        setLikingIds((ids) => {
          const next = new Set(ids);
          next.delete(signer.userId);
          return next;
        });
      }
    }
  }, [postId, canLikeMore, likingIds, t, load]);

  const openChat = useCallback(
    async (signer: PostSignupItem) => {
      // 连点守卫：跳转后一直锁到回到本页，转场途中再点不会再压一层聊天页。
      if (!chatLock.tryLock()) return;
      // 报名列表就是对话列表：只进聊天，不再自动塞活动卡片和「你报名了我发起的活动」草稿。
      try {
        setOpeningChatFor(signer.userId);
        // 先解析单聊会话拿到 conversationID，否则聊天页只会停在预览模式。
        const conversation = await ensureDirectConversation(signer.userId);
        router.push(
          getChatDetailHref(
            scope,
            signer.userId,
            signer.nickname,
            signer.avatarUrl ?? undefined,
            conversation.conversationID,
          ),
        );
      } catch (error) {
        // 没跳成功：当场解锁，可以重试。
        chatLock.release();
        reportHandledFailure('postSignups', 'openChat', error);
        Alert.alert(
          t('userProfile.openChatFailedTitle', { defaultValue: '打开聊天失败' }),
          getApiErrorMessage(
            error,
            t('common.networkError', { defaultValue: '网络错误，请重试' }),
          ),
        );
      } finally {
        if (mountedRef.current) setOpeningChatFor(null);
      }
    },
    [chatLock, router, scope, t],
  );

  // 报名行按消息列表的样子展示：和该报名者的单聊（若已有）的最近一条消息、时间与未读。
  // 看不见时(切走的 tab、上面压着别的页)不跟着每条消息重算;露出来时按最新值取。
  const chatConversations = useStoreWhileActive(useChatStore, selectConversations, useScreenLive());
  const chatBySigner = useMemo(() => {
    const signerIds = new Set(signups.map((signer) => signer.userId));
    const bySigner = new Map<string, Conversation>();
    for (const dto of chatConversations) {
      const peerId = dto.type === 'DIRECT' ? dto.peer?.id : undefined;
      if (peerId && signerIds.has(peerId)) bySigner.set(peerId, mapChatConversationToUI(dto));
    }
    return bySigner;
  }, [chatConversations, signups]);

  const openSignerProfile = useCallback(
    (signer: PostSignupItem) => {
      router.navigate(getUserProfileHref(scope, signer.userId, signer.nickname));
    },
    [router, scope],
  );

  return (
    <View
      style={[
        s.container,
        { backgroundColor: colors.background, paddingTop: insets.top },
      ]}
    >
      <View style={[s.header, { borderBottomColor: colors.surfaceBorder }]}>
        <Pressable onPress={() => router.back()} hitSlop={8}>
          <Ionicons name="chevron-back" size={26} color={colors.text} />
        </Pressable>
        <Text
          numberOfLines={1}
          style={{ fontSize: 17, fontWeight: '700', color: colors.text, flex: 1, textAlign: 'center' }}
        >
          {t('plaza.postDetail.title')}
        </Text>
        <View style={{ width: 26 }} />
      </View>

      <FlatList
        {...keyboardDismissOnDragProps}
        data={signups}
        keyExtractor={(item) => item.userId}
        ListHeaderComponent={
          <>
          {post && post.id === postId ? (
            <View style={s.postDetails}>
              <PlazaPostCard
                post={post}
                scope={scope}
                onDeleted={handleDeleted}
                onEdit={() => setEditContent(post.content)}
                showSignupAction={false}
                showShareAction={Date.parse(post.expiresAt) > Date.now()}
              />
            </View>
          ) : postLoadFailed ? (
            <Pressable accessibilityRole="button" style={s.postDetails} onPress={loadPost}>
              <Text style={{ color: colors.iconAccent }}>
                {t('plaza.postDetail.loadFailed')}
              </Text>
              <Text style={{ color: colors.textSecondary }}>{t('common.retry')}</Text>
            </Pressable>
          ) : (
            <ActivityIndicator style={s.postDetails} color={colors.iconAccent} />
          )}
          <View style={s.signersHeader}>
            <Text accessibilityRole="header" style={[s.signersHeading, { color: colors.text }]}>
              {t('notifications.signupMgmt.signersTitle')}
            </Text>
            {showLikes ? (
              <Text
                testID="collaboration-recognition-remaining"
                style={[s.recognitionHint, { color: colors.textSecondary }]}
              >
                {recognitionOpen && remainingSlots > 0
                  ? t('notifications.signupMgmt.recognitionRemaining', { count: remainingSlots })
                  : t('notifications.signupMgmt.recognitionFull')}
              </Text>
            ) : null}
          </View>
          </>
        }
        renderItem={({ item }) => {
          const displayIcons = item.displayIcons ?? [];
          const chat = chatBySigner.get(item.userId);
          return (
            // 同消息列表：整行就是和这位报名者的对话入口。
            <Pressable
              style={s.row}
              onPress={() => void openChat(item)}
              disabled={openingChatFor === item.userId}
            >
              <Pressable
                onPress={() => openSignerProfile(item)}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={item.nickname}
              >
                <Avatar size={48} name={item.nickname} uri={item.avatarUrl ?? undefined} />
              </Pressable>
              <View style={s.body}>
                <View style={s.rowTop}>
                  <View style={s.nameRow}>
                    <MemberName
                      name={item.nickname}
                      userId={item.userId}
                      numberOfLines={1}
                      style={{ fontSize: 15, fontWeight: '600', color: colors.text, flexShrink: 1 }}
                    />
                    {displayIcons.length > 0 ? (
                      <View style={s.badgeRow}>
                        <UserIconRow icons={displayIcons} compact compactSize="small" />
                      </View>
                    ) : null}
                  </View>
                  {chat?.time ? (
                    <Text style={[s.rowTime, { color: colors.textSecondary }]}>{chat.time}</Text>
                  ) : null}
                </View>
                <View style={s.rowBottom}>
                  {/* 还没聊过就显示报名时间，聊过就是最近一条消息。 */}
                  <Text style={[s.rowPreview, { color: colors.textSecondary }]} numberOfLines={1}>
                    {chat?.message ||
                      t('notifications.signupMgmt.signedAt', {
                        time: formatRelativeTime(item.signedAt, t),
                      })}
                  </Text>
                  {chat?.unreadCount ? <Badge count={chat.unreadCount} /> : null}
                </View>
              </View>
              {showLikes ? (
                <SignupLikeButton
                  testID={`signup-like-${item.userId}`}
                  name={item.nickname}
                  liked={Boolean(item.recognized)}
                  disabled={!canLikeMore}
                  busy={likingIds.has(item.userId)}
                  onPress={() => void likeSigner(item)}
                />
              ) : null}
            </Pressable>
          );
        }}
        ItemSeparatorComponent={Divider}
        initialNumToRender={12}
        maxToRenderPerBatch={12}
        windowSize={11}
        removeClippedSubviews={Platform.OS === 'android'}
        refreshing={pull.refreshing}
        onRefresh={pull.onRefresh}
        contentContainerStyle={{ paddingHorizontal: Spacing.md, paddingBottom: 40 }}
        ListEmptyComponent={loading && !pull.refreshing && signups.length === 0 ? (
          <View style={s.empty} testID="post-signups-loading">
            <ActivityIndicator color={colors.iconAccent} />
          </View>
        ) : (
          <View style={s.empty}>
            <Text style={{ color: colors.textSecondary, textAlign: 'center' }}>
              {loadError ?? t('notifications.signupMgmt.noSigners')}
            </Text>
            {loadError ? (
              <Pressable
                style={[s.retryBtn, { borderColor: colors.surfaceBorder }]}
                onPress={load}
                disabled={loading}
              >
                <Text style={{ color: colors.iconAccent, fontWeight: '600' }}>
                  {t('common.retry')}
                </Text>
              </Pressable>
            ) : null}
          </View>
        )}
      />
      {editContent !== null ? (
        <Modal
          animationType="slide"
          onRequestClose={() => { if (!saving) setEditContent(null); }}
        >
          <KeyboardAvoidingContainer style={[s.container, { backgroundColor: colors.background, paddingTop: insets.top }]}>
            <View style={[s.header, { borderBottomColor: colors.surfaceBorder }]}>
              <Pressable accessibilityRole="button" disabled={saving} onPress={() => setEditContent(null)}>
                <Text style={{ color: colors.text }}>{t('common.cancel')}</Text>
              </Pressable>
              <Text style={[s.signersHeading, { color: colors.text }]}>{t('plaza.actions.editPost')}</Text>
              <Pressable accessibilityRole="button" disabled={saving || !editContent.trim()} onPress={() => void savePost()}>
                {saving ? <ActivityIndicator color={colors.iconAccent} /> : (
                  <Text style={{ color: editContent.trim() ? colors.iconAccent : colors.textSecondary }}>{t('common.save')}</Text>
                )}
              </Pressable>
            </View>
            <TextInput
              accessibilityLabel={t('plaza.actions.editPost')}
              value={editContent}
              onChangeText={setEditContent}
              editable={!saving}
              multiline
              maxLength={5000}
              style={[s.editInput, { color: colors.text, marginBottom: insets.bottom }]}
            />
          </KeyboardAvoidingContainer>
        </Modal>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  container: { flex: 1 },
  postDetails: { marginVertical: Spacing.md },
  signersHeading: { fontSize: 16, fontWeight: '700', paddingVertical: Spacing.sm },
  editInput: { flex: 1, textAlignVertical: 'top', fontSize: 16, padding: Spacing.md },
  header: {
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: Spacing.md,
    paddingHorizontal: Spacing.sm,
  },
  signersHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  recognitionHint: { fontSize: 13 },
  body: { flex: 1, gap: 4 },
  // 同消息列表的会话行：上半 名字（左）+ 时间（右），下半 预览（左）+ 未读（右）。
  rowTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  rowBottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.sm },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, marginRight: Spacing.sm },
  rowTime: { fontSize: 12 },
  rowPreview: { fontSize: 13, flex: 1 },
  badgeRow: { flexShrink: 0 },
  empty: { paddingTop: 80, alignItems: 'center', gap: Spacing.md },
  retryBtn: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.xs,
  },
});

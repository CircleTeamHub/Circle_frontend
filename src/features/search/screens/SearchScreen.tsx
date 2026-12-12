import { useFocusEffect, useRouter, useSegments } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  SectionList,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DesktopCenteredColumn } from '@/components/app/desktop-centered-column';
import { Avatar } from '@/components/ui/avatar';
import { GroupChatAvatar } from '@/components/ui/group-chat-avatar';
import { Divider } from '@/components/ui/divider';
import { keyboardDismissOnDragProps } from '@/components/ui/keyboard-dismiss';
import { NavHeader } from '@/components/ui/nav-header';
import {
  loadChatConversations,
  searchAllChatMessagesLocalFirst,
} from '@/chat-core/api';
import { getChatMessagePreview, mapChatConversationToUI } from '@/chat-core/mappers';
import { useChatStore } from '@/chat-core/store';
import { selectConversations } from '@/chat-core/conversation-selectors';
import { useScreenLive } from '@/hooks/use-screen-live';
import { useDesktopSplitLayout } from '@/hooks/use-desktop-split-layout';
import { useStoreWhileActive } from '@/hooks/use-store-while-active';
import type { ChatMessageDto } from '@/chat-core/protocol';
import { fetchFriends, friendsMutatedSince, type FriendProfile } from '@/services/api/friends';
import { useFocusReloadGate } from '@/hooks/use-focus-reload-gate';
import { useAuthStore } from '@/stores/authStore';
import { readPageSnapshot } from '@/storage/page-snapshots';
import { useFriendActivityUnreadStore } from '@/stores/friendActivityUnreadStore';
import { getNoteDetailHref, getUserProfileHref, type UserProfileScope } from '@/features/user/utils/routes';
import { fetchNotes, getCachedNotes } from '@/services/api/notes';
import { filterNotesByQuery } from '@/features/notes/utils/group-notes-by-city';
import type { NoteSummary } from '@/features/notes/types';
import { Radius, Spacing, Typography, useTheme } from '@/theme';
import type { Conversation } from '@/types';
import { reportHandledFailure } from '@/observability/report-failure';

type ChatResult = {
  kind: 'chat';
  data: Conversation;
  // 命中消息内容时带上：命中条数 + 首条命中消息预览，用于「聊天记录」副行展示。
  matchCount?: number;
  snippet?: string;
  // 首条命中消息的 clientMsgID —— 点击后作为 searchedMsgID 直接定位到该消息。
  targetMsgID?: string;
};

type ContactResult = {
  kind: 'contact';
  data: FriendProfile;
};

type NoteResult = {
  kind: 'note';
  data: NoteSummary;
};

type SearchResultItem = ChatResult | ContactResult | NoteResult;

type SearchSection = {
  title: string;
  data: SearchResultItem[];
};

const s = StyleSheet.create({
  listContent: {
    paddingHorizontal: Spacing.lg,
  },
  headerContent: {
    gap: Spacing.lg,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    height: 48,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.xxl,
    borderWidth: 1,
  },
  sectionHeader: {
    paddingTop: Spacing.lg,
    paddingBottom: Spacing.sm,
  },
  resultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingVertical: Spacing.md,
  },
  resultBody: {
    flex: 1,
    gap: Spacing.xs,
  },
  noteIcon: {
    width: 40,
    height: 40,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resultTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  loadingWrap: {
    paddingTop: Spacing.xl,
    alignItems: 'center',
  },
});

export default function SearchScreen() {
  const isDesktopWeb = useDesktopSplitLayout();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const segments = useSegments();
  const { colors } = useTheme();
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [initialFriends] = useState(() => readPageSnapshot<FriendProfile[]>(useAuthStore.getState().user?.id, 'social:friends'));
  const [friends, setFriends] = useState<FriendProfile[]>(() => initialFriends?.value ?? []);
  const hasLoadedRef = useRef(Boolean(initialFriends));
  const [friendsLoading, setFriendsLoading] = useState(!initialFriends);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [messageMatches, setMessageMatches] = useState<ChatMessageDto[]>([]);
  // 我的笔记:先用列表页存下的快照,第一次输入搜索词时再拉一次最新的。
  // 服务端 search 只匹配标题和正文,这里要连城市、地址一起搜,所以拿全量在本地过滤。
  const [notes, setNotes] = useState<NoteSummary[]>(() => getCachedNotes()?.value ?? []);
  const notesFetchedRef = useRef(false);
  const sessionEpoch = useAuthStore((state) => state.sessionEpoch);
  const unreadFriendActivityCount = useFriendActivityUnreadStore((state) => state.count);
  const friendsReloadGate = useFocusReloadGate({
    key: unreadFriendActivityCount,
    mutatedSince: friendsMutatedSince,
  });

  useLayoutEffect(() => {
    const saved = readPageSnapshot<FriendProfile[]>(useAuthStore.getState().user?.id, 'social:friends');
    hasLoadedRef.current = Boolean(saved);
    setFriends(saved?.value ?? []);
    setFriendsLoading(!saved);
    setMessageMatches([]);
    setLoadError(null);
    setNotes(getCachedNotes()?.value ?? []);
    notesFetchedRef.current = false;
  }, [sessionEpoch]);

  // 看不见时(切走的 tab、上面压着别的页)不跟着每条消息重算;露出来时按最新值取。
  const rawConversations = useStoreWhileActive(useChatStore, selectConversations, useScreenLive());
  const conversations = useMemo(
    () => rawConversations.map(mapChatConversationToUI),
    [rawConversations],
  );

  /**
   * 会话快照只在消息页 focus 时拉,但这个屏幕从联系人 tab(和全局 /search)
   * 也能直接进 —— 冷启动就搜的话 conversations 是空的,而下面归组时
   * 「本地找不到会话」的命中会被整条丢掉:服务端明明返回了正文命中,
   * 界面上却是彻底的「无结果」。这里先把快照补上,拉回来后 sections
   * 重算,命中自然显现。
   *
   * 判据必须是「拉过全量没有」,不能是 `length > 0`:从联系人/资料页点
   * 「发消息」会先走 ensureDirectConversation,它只 upsert 那一个会话 ——
   * 数组非空但内容残缺,按长度判就直接跳过了拉取,于是除那一个会话之外的
   * 所有命中全被丢掉,还是「无结果」。
   */
  const snapshotLoaded = useChatStore(
    (state) => state.conversationsSnapshotLoaded,
  );
  useEffect(() => {
    if (snapshotLoaded) return;
    loadChatConversations().catch((error: unknown) => {
      reportHandledFailure('search', 'loadConversations', error);
    });
  }, [snapshotLoaded]);

  const currentScope: UserProfileScope = useMemo(() => {
    const scope = segments.find(
      (segment) => segment === 'contacts' || segment === 'profile',
    );

    if (scope === 'contacts') return 'contacts';
    if (scope === 'profile') return 'profile';
    return 'messages';
  }, [segments]);

  const loadFriends = useCallback(
    (signal?: { cancelled: boolean }) => {
      const startedAt = Date.now();
      const isCurrent = () => !signal?.cancelled &&
        useAuthStore.getState().sessionEpoch === sessionEpoch;
      if (!hasLoadedRef.current) setFriendsLoading(true);
      setLoadError(null);
      fetchFriends()
        .then((list) => {
          if (!isCurrent()) return;
          setFriends(list);
          hasLoadedRef.current = true;
          friendsReloadGate.markLoaded(startedAt);
        })
        .catch((error) => {
          if (!isCurrent()) return;
          setLoadError(
            t('search.loadFriendsFailed', {
              defaultValue: '好友列表加载失败，请稍后重试',
            }),
          );
          reportHandledFailure('search', 'fetchFriends', error);
        })
        .finally(() => {
          if (isCurrent()) setFriendsLoading(false);
        });
    },
    [friendsReloadGate, sessionEpoch, t],
  );

  useFocusEffect(useCallback(() => {
    if (friendsReloadGate.shouldSkip()) return;
    const signal = { cancelled: false };
    loadFriends(signal);
    return () => {
      signal.cancelled = true;
    };
  }, [friendsReloadGate, loadFriends]));

  const trimmedQuery = query.trim().toLowerCase();
  const keyword = query.trim();

  // 全局搜聊天记录（消息正文）：防抖 250ms，避免每次按键都打本地检索。
  // 服务端全局检索(跨本人在座会话),扁平命中;空词即时清空。
  useEffect(() => {
    if (!keyword) {
      setMessageMatches([]);
      return;
    }
    let cancelled = false;
    const isCurrent = () => !cancelled && useAuthStore.getState().sessionEpoch === sessionEpoch;
    const timer = setTimeout(() => {
      // 本地(SQLite FTS)命中先上屏 —— 离线时服务端那趟要跑满 15 秒超时,
      // 干等的话用户看到的一直是「无结果」,而结果其实早就在手上了。
      searchAllChatMessagesLocalFirst(keyword, 50, (local) => {
        if (isCurrent()) setMessageMatches(local);
      })
        .then((items) => {
          if (isCurrent()) setMessageMatches(items);
        })
        .catch((error) => {
          if (!isCurrent()) return;
          // 本地那批已经上屏了,不要在这里清空 —— 否则离线搜索的结果会先出现
          // 再消失。searchAllChatMessagesLocalFirst 自身已经把服务端失败
          // 收敛成「返回本地结果」,能走到这里的只有本地检索也失败的情况。
          setMessageMatches([]);
          reportHandledFailure('search', 'searchMessages', error);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [keyword, sessionEpoch]);

  useEffect(() => {
    if (!keyword || notesFetchedRef.current) return;
    notesFetchedRef.current = true;
    const isCurrent = () => useAuthStore.getState().sessionEpoch === sessionEpoch;
    fetchNotes()
      .then((list) => {
        if (isCurrent()) setNotes(list);
      })
      .catch((error: unknown) => {
        // 拉失败就继续用快照搜,下次进页面再试。
        if (isCurrent()) notesFetchedRef.current = false;
        reportHandledFailure('search', 'fetchNotes', error);
      });
  }, [keyword, sessionEpoch]);

  const sections = useMemo<SearchSection[]>(() => {
    if (!trimmedQuery) {
      return [];
    }

    // 分四组(11.16 测试清单第 43 条):联系人 / 群聊(名字命中)、聊天记录(消息正文命中)、笔记。
    const conversationById = new Map(conversations.map((c) => [c.id, c]));
    const chatById = new Map<string, ChatResult>();

    // 扁平命中按会话归组:首条(最新)作摘要与定位目标,计数为该会话命中数。
    for (const match of messageMatches) {
      const conversation = conversationById.get(match.conversationId);
      if (!conversation) continue;
      const existing = chatById.get(conversation.id);
      if (existing) {
        existing.matchCount = (existing.matchCount ?? 1) + 1;
        continue;
      }
      chatById.set(conversation.id, {
        kind: 'chat',
        data: conversation,
        matchCount: 1,
        snippet: getChatMessagePreview(match),
        targetMsgID: match.id,
      });
    }

    const matchedChats: ChatResult[] = [...chatById.values()];
    const nameMatches = conversations.filter((conversation) =>
      conversation.name.toLowerCase().includes(trimmedQuery),
    );
    const matchedGroups: ChatResult[] = nameMatches
      .filter((conversation) => conversation.conversationType === 'group')
      .map((conversation) => ({ kind: 'chat' as const, data: conversation }));

    const matchedFriends: ContactResult[] = friends
      .filter((friend) => {
        // 备注（我给对方设的名字）也要能搜到——之前只匹配昵称/账号，
        // 用户按自己设的备注搜就一条都出不来。
        const haystack =
          `${friend.remark ?? ''}${friend.nickname}${friend.accountId}`.toLowerCase();
        return haystack.includes(trimmedQuery);
      })
      .map((friend) => ({ kind: 'contact' as const, data: friend }));
    // 不是好友的单聊(陌生人、AI 小助手)也按名字归进联系人,点开进聊天。
    const friendIds = new Set(friends.map((friend) => friend.id));
    const matchedStrangers: ChatResult[] = nameMatches
      .filter((conversation) =>
        conversation.conversationType === 'private' && !friendIds.has(conversation.sourceID),
      )
      .map((conversation) => ({ kind: 'chat' as const, data: conversation }));
    const matchedNotes: NoteResult[] = filterNotesByQuery(notes, trimmedQuery)
      .map((note) => ({ kind: 'note' as const, data: note }));

    const groups: [string, SearchResultItem[]][] = [
      [t('search.sections.contacts', { defaultValue: '联系人' }), [...matchedFriends, ...matchedStrangers]],
      [t('search.sections.groups', { defaultValue: '群聊' }), matchedGroups],
      [t('search.sections.chats', { defaultValue: '聊天记录' }), matchedChats],
      [t('search.sections.notes', { defaultValue: '笔记' }), matchedNotes],
    ];
    return groups
      .filter(([, data]) => data.length > 0)
      .map(([title, data]) => ({ title, data }));
  }, [conversations, friends, messageMatches, notes, t, trimmedQuery]);

  const handlePressChat = (conversation: Conversation, targetMsgID?: string) => {
    // router.push 会把 params 通过 URL 序列化；avatarUrl 为 falsy（null/undefined/空串）时会变
    // 成字符串 "null" / "undefined"，下游误以为有值。只传存在的值。
    const params: Record<string, string> = {
      conversationID: conversation.id,
      sourceID: conversation.sourceID,
      title: conversation.name,
      conversationType: conversation.conversationType,
    };
    if (conversation.avatarUrl) {
      params.avatarUrl = conversation.avatarUrl;
    }
    // 命中聊天记录：带上 searchedMsgID，聊天页会围绕该消息恢复历史并滚动高亮定位。
    if (targetMsgID) {
      params.searchedMsgID = targetMsgID;
    }
    router.push({
      pathname: `/(tabs)/${currentScope}/chat-detail`,
      params,
    });
  };

  const handlePressFriend = (friend: FriendProfile) => {
    router.navigate(
      getUserProfileHref(
        currentScope,
        friend.id,
        friend.remark?.trim() || friend.nickname,
      ),
    );
  };

  const handlePressNote = (note: NoteSummary) => {
    router.push(getNoteDetailHref(currentScope, note.id, useAuthStore.getState().user?.id ?? ''));
  };

  const d = useMemo(
    () => ({
      container: {
        flex: 1,
        backgroundColor: colors.background,
      },
      listContent: {
        paddingBottom: insets.bottom + Spacing.xl,
      },
      searchBox: {
        backgroundColor: colors.surface,
        borderColor: colors.surfaceBorder,
      },
      input: {
        flex: 1,
        color: colors.text,
        ...Typography.bodyRegular,
        padding: 0,
      },
      sectionTitle: {
        color: colors.text,
        ...Typography.h3,
      },
      resultTitle: {
        color: colors.text,
        fontSize: 15,
        fontWeight: '600' as const,
        flex: 1,
        marginRight: Spacing.sm,
      },
      resultSubtitle: {
        color: colors.textSecondary,
        ...Typography.caption,
      },
      noteIcon: {
        backgroundColor: colors.surface,
      },
      resultMeta: {
        color: colors.textSecondary,
        ...Typography.small,
      },
      emptyText: {
        color: colors.textSecondary,
        ...Typography.bodyRegular,
        textAlign: 'center' as const,
        paddingTop: Spacing.xl,
      },
    }),
    [colors, insets.bottom],
  );

  const renderItem = ({ item }: { item: SearchResultItem }) => {
    if (item.kind === 'chat') {
      const conversation = item.data;
      // 多条命中 → 显示「N 条相关聊天记录」；单条 → 直接显示命中消息；
      // 仅名字命中 → 沿用最后一条消息预览。
      const subtitle =
        item.matchCount && item.matchCount > 1
          ? t('search.messageMatchCount', {
              count: item.matchCount,
              defaultValue: '{{count}} 条相关聊天记录',
            })
          : item.snippet || conversation.message || ' ';
      return (
        <Pressable
          style={s.resultRow}
          onPress={() => handlePressChat(conversation, item.targetMsgID)}
        >
          {conversation.conversationType === 'group' ? (
            <GroupChatAvatar
              size={40}
              name={conversation.name}
              uri={conversation.avatarUrl}
              temporary={conversation.isTempChat}
              badgeBorderColor={colors.background}
            />
          ) : (
            <Avatar size={40} name={conversation.name} uri={conversation.avatarUrl} />
          )}
          <View style={s.resultBody}>
            <View style={s.resultTopRow}>
              <Text style={d.resultTitle} numberOfLines={1}>
                {conversation.name}
              </Text>
              {conversation.time ? (
                <Text style={d.resultMeta}>{conversation.time}</Text>
              ) : null}
            </View>
            <Text style={d.resultSubtitle} numberOfLines={1}>
              {subtitle}
            </Text>
          </View>
        </Pressable>
      );
    }

    if (item.kind === 'note') {
      const note = item.data;
      const place = [note.city, note.locationLabel].filter(Boolean).join(' · ');
      return (
        <Pressable style={s.resultRow} onPress={() => handlePressNote(note)}>
          <View style={[s.noteIcon, d.noteIcon]}>
            <Ionicons name="document-text-outline" size={20} color={colors.textSecondary} />
          </View>
          <View style={s.resultBody}>
            <Text style={d.resultTitle} numberOfLines={1}>
              {note.title || t('notes.edit.untitledNote', { defaultValue: '未命名笔记' })}
            </Text>
            <Text style={d.resultSubtitle} numberOfLines={1}>
              {place || note.contentPreview || ' '}
            </Text>
          </View>
        </Pressable>
      );
    }

    const friend = item.data;
    // 有备注时以备注为主名（微信风格），副行给出真实昵称，让「按备注搜到」的结果一目了然；
    // 无备注时保持昵称 + 账号。
    const remark = friend.remark?.trim();
    const displayName = remark || friend.nickname;
    const subtitle = remark ? friend.nickname : friend.accountId;
    return (
      <Pressable style={s.resultRow} onPress={() => handlePressFriend(friend)}>
        <Avatar size={40} name={displayName} uri={friend.avatarUrl ?? undefined} />
        <View style={s.resultBody}>
          <Text style={d.resultTitle} numberOfLines={1}>
            {displayName}
          </Text>
          <Text style={d.resultSubtitle} numberOfLines={1}>
            {subtitle}
          </Text>
        </View>
      </Pressable>
    );
  };

  const showLoading = trimmedQuery.length === 0 && friendsLoading;

  const content = (
    <View style={[d.container, { paddingTop: insets.top }]}>
      <NavHeader title={t('search.title', { defaultValue: '搜索' })} />
      <SectionList
        sections={sections}
        // 同一个群可能既按群名命中、又按聊天记录命中,两组里的 key 要分开。
        keyExtractor={(item) =>
          `${item.kind}-${item.kind === 'chat' && item.matchCount ? 'msg' : 'name'}-${item.data.id}`
        }
        contentContainerStyle={[s.listContent, d.listContent]}
        stickySectionHeadersEnabled={false}
        {...keyboardDismissOnDragProps}
        ListHeaderComponent={
          <View style={s.headerContent}>
            <View style={[s.searchBox, d.searchBox]}>
              <Ionicons name="search" size={18} color={colors.textSecondary} />
              <TextInput
                autoFocus={isDesktopWeb}
                style={d.input}
                value={query}
                onChangeText={setQuery}
                placeholder={t('search.globalPlaceholder', {
                  defaultValue: '搜索联系人、群聊、聊天记录、笔记',
                })}
                placeholderTextColor={colors.textSecondary}
                autoCapitalize="none"
                autoCorrect={false}
              />
              {query ? (
                <Pressable hitSlop={8} onPress={() => setQuery('')}>
                  <Ionicons
                    name="close-circle"
                    size={16}
                    color={colors.textSecondary}
                  />
                </Pressable>
              ) : null}
            </View>
          </View>
        }
        renderSectionHeader={({ section }) => (
          <View style={s.sectionHeader}>
            <Text style={d.sectionTitle}>{section.title}</Text>
          </View>
        )}
        renderItem={({ item, index, section }) => (
          <View>
            {renderItem({ item })}
            {index < section.data.length - 1 ? <Divider /> : null}
          </View>
        )}
        ListEmptyComponent={
          showLoading ? (
            <View style={s.loadingWrap}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : loadError && friends.length === 0 ? (
            <View style={s.loadingWrap}>
              <Text style={d.emptyText}>{loadError}</Text>
              <Pressable
                onPress={() => loadFriends()}
                style={{
                  marginTop: Spacing.md,
                  paddingHorizontal: Spacing.md,
                  paddingVertical: Spacing.sm,
                  borderRadius: Radius.xxl,
                  backgroundColor: colors.primary,
                }}
              >
                <Text style={{ color: colors.white, ...Typography.caption }}>
                  {t('common.retry', { defaultValue: '重试' })}
                </Text>
              </Pressable>
            </View>
          ) : (
            <Text style={d.emptyText}>
              {trimmedQuery
                ? t('search.noResults', { defaultValue: '暂无匹配结果' })
                : t('search.placeholderHint', {
                    defaultValue: '输入关键字搜索联系人、群聊、聊天记录、笔记',
                  })}
            </Text>
          )
        }
        showsVerticalScrollIndicator={false}
      />
    </View>
  );
  return <DesktopCenteredColumn>{content}</DesktopCenteredColumn>;
}

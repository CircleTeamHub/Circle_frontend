import { getGroupEntryHref } from '@/features/groups/routes';
import { Ionicons } from '@expo/vector-icons';
import {
  useFocusEffect,
  useLocalSearchParams,
  useRouter,
  useSegments,
} from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { reuseUnchanged } from '@/utils/structural-sharing';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Animated,
  FlatList,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CollapsibleListHeader } from '@/components/ui/collapsible-list-header';
import { useCollapsibleHeader } from '@/hooks/use-collapsible-header';
import {
  NoteCard,
  type NoteSourceTarget,
} from '@/features/notes/components/NoteCard';
import { NoteActionsSheet } from '@/features/notes/components/NoteActionsSheet';
import { NotesHeaderActions } from '@/features/notes/components/NotesHeaderActions';
import { NoteSortBar } from '@/features/notes/components/NoteSortBar';
import { NoteOrderSheet } from '@/features/notes/components/NoteOrderSheet';
import {
  selectNotesSortPreference,
  useNotesSortStore,
} from '@/features/notes/store/use-notes-sort-store';
import { reorderManual, sortNotes, type NoteSortMode } from '@/features/notes/utils/note-sort';
import { resolveNoteCardButtons } from '@/features/notes/utils/note-card-peers';
import { NoteRemarkSheet } from '@/features/notes/components/NoteRemarkSheet';
import { NoteGroupPickerSheet } from '@/features/notes/components/NoteGroupPickerSheet';
import {
  NOTE_SHARE_CARD_ONLY,
  ShareNoteSheet,
  type NoteShareRequest,
} from '@/features/notes/components/ShareNoteSheet';
import { GroupManagerSheet } from '@/features/notes/components/GroupManagerSheet';
import {
  hasAnyNoteSendOption,
  MAX_NOTE_BATCH_SELECTION,
  type NoteSendOptions,
} from '@/features/chat/utils/note-batch-send';
import { NoteSendOptionsRow } from '@/features/chat/components/note-send-options-row';
import type { NoteGroup, NoteSummary } from '@/features/notes/types';
import { runNoteBatch } from '@/features/notes/utils/batch-run';
import {
  pruneSelection,
  toggleId,
  toggleSelectAll,
} from '@/features/notes/utils/note-selection';
import {
  NOTES_TAB_ALL,
  NOTES_TAB_UNGROUPED,
  mergeTabOrder,
} from '@/features/notes/utils/tab-order';
import { useNotesTabOrderStore } from '@/features/notes/store/use-notes-tab-order-store';
import { useNoteStatusSignalStore } from '@/features/notes/store/use-note-status-signal-store';
import { useNoteListSignalStore } from '@/features/notes/store/use-note-list-signal-store';
import { createNoteDraftId } from '@/features/notes/utils/note-editor-drafts';
import { publishInterruptedNotes, type ResumeDraft } from '@/features/notes/utils/interrupted-note-recovery';
import { topNotice } from '@/components/app/top-notice-store';
import { reportHandledFailure } from '@/observability/report-failure';
import { rateNoteGood, startBadNoteRating } from '@/features/notes/rating/note-rating-flow';
import {
  applyNoteSourceStatusToSummaries,
  withNoteSyncRetry,
} from '@/features/notes/utils/note-sync';
import {
  getChatDetailHref,
  getNoteBadRatingsHref,
  getNoteEditHref,
  getCircleDetailHref,
  getUserProfileScopeFromSegments,
} from '@/features/user/utils/routes';
import {
  deleteNote,
  fetchNoteGroups,
  fetchNotes,
  getCachedNoteGroups,
  getCachedNotes,
  notesMutatedSince,
  togglePinNote,
} from '@/services/api/notes';
import { useAuthStore } from '@/stores/authStore';
import { useChatStore } from '@/chat-core/store';
import { Radius, Spacing, Typography, useTheme } from '@/theme';
import { FloatingActionButton } from '@/components/ui/floating-action-button';
import { KeyboardAvoidingContainer } from '@/components/ui/keyboard-avoiding-container';
import { keyboardDismissOnDragProps } from '@/components/ui/keyboard-dismiss';
import { useDeferredContent } from '@/hooks/use-deferred-content';

type TabId = 'all' | 'ungrouped' | string;

const keyExtractor = (item: NoteSummary) => item.id;
const NO_NOTES: NoteSummary[] = [];

// 这里保留 FlatList 的分隔组件入口，但它只负责留白，不再绘制横线。
const ItemSeparator = memo(function ItemSeparator() {
  return <View style={{ height: Spacing.sm }} />;
});


/** 回到笔记列表时的重拉节流窗口(期间有任何笔记写请求都会照常重拉)。 */
const NOTES_FOCUS_RELOAD_FRESH_MS = 30_000;
export default function NotesScreen() {
  const sessionKey = useAuthStore((state) => state.user?.id ? `${state.user.id}:${state.sessionEpoch}` : null);
  return sessionKey ? <NotesContent key={sessionKey} /> : null;
}

function NotesContent() {
  const { width, fontScale } = useWindowDimensions();
  const compactActions = width < 520 || fontScale > 1.2;
  const router = useRouter();
  // 笔记页在哪个 tab 栈打开（profile/messages/...），决定子页面往哪个栈推。
  const segments = useSegments();
  const scope = getUserProfileScopeFromSegments(segments);
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const { t } = useTranslation();
  const currentUserId = useAuthStore((state) => state.user?.id);
  // 排序方式记在本机、按账号分开：下次进来默认上一次选的；手动顺序是全部笔记的一条顺序。
  const sortPreference = useNotesSortStore((state) => selectNotesSortPreference(state, currentUserId));
  const setSortMode = useNotesSortStore((state) => state.setMode);
  const setManualOrder = useNotesSortStore((state) => state.setManualOrder);
  const [orderSheetOpen, setOrderSheetOpen] = useState(false);
  const sessionEpoch = useAuthStore((state) => state.sessionEpoch);

  const [cachedNotes] = useState(() => getCachedNotes('ACTIVE'));
  const [cachedGroups] = useState(getCachedNoteGroups);
  const [notes, setNotes] = useState<NoteSummary[]>(cachedNotes?.value ?? []);
  const [groups, setGroups] = useState<NoteGroup[]>(cachedGroups?.value ?? []);
  // 「全部」页标题下的汇总要带已下架数:列表只拉 ACTIVE,下架的另拉一次只取条数。
  const [unlistedCount, setUnlistedCount] = useState<number | null>(
    () => getCachedNotes('UNLISTED')?.value.length ?? null,
  );
  const [activeTab, setActiveTab] = useState<TabId>('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(!cachedNotes);
  const loadedRef = useRef(cachedNotes !== null);
  const [loadError, setLoadError] = useState(false);
  const [resumeDraft, setResumeDraft] = useState<ResumeDraft | null>(null);
  // 「⋯」动作菜单针对的笔记（null = 关闭）
  const [menuNote, setMenuNote] = useState<NoteSummary | null>(null);
  // 多选「下一步」打开的批量动作菜单（与 ⋯ 菜单同一个 sheet 组件的批量态）
  const [batchSheetNotes, setBatchSheetNotes] = useState<NoteSummary[] | null>(
    null,
  );
  // 分享会话选择器：非空即打开，携带要发送的笔记和每条要发的分块。
  const [shareNoteRequest, setShareNoteRequest] = useState<NoteShareRequest | null>(null);
  // 多选底栏「发什么」:默认只发笔记卡片。
  const [sendOptions, setSendOptions] = useState<NoteSendOptions>(NOTE_SHARE_CARD_ONLY);
  const [refreshing, setRefreshing] = useState(false);
  const mountedRef = useRef(true);
  const refreshInFlightRef = useRef(false);
  const loadSequenceRef = useRef(0);
  const [managerVisible, setManagerVisible] = useState(false);
  const tabOrderIds = useNotesTabOrderStore((state) => state.orderIds);
  const noteStatusChange = useNoteStatusSignalStore((state) => state.lastChange);
  const noteStatusRecovery = useNoteStatusSignalStore(
    (state) => state.recoveryVersion,
  );
  const noteListVersion = useNoteListSignalStore((state) => state.version);
  // 上一次聚焦重拉成功时的时刻与两个失效信号(回到前台时判断能不能跳过重拉)。
  const lastLoadRef = useRef<{
    at: number;
    epoch: number;
    version: number;
    recovery: number;
  } | null>(null);
  // 从别处「查看」跳进来时要定位的笔记：滚到它并短暂高亮。
  const { highlightNoteId } = useLocalSearchParams<{ highlightNoteId?: string }>();
  const listRef = useRef<FlatList<NoteSummary>>(null);
  const [highlightedNoteId, setHighlightedNoteId] = useState<string | null>(null);
  const handledHighlightRef = useRef<string | null>(null);
  // 多选模式：selectedIds 为唯一事实，Set 只做派生查询
  const [selectionMode, setSelectionMode] = useState(false);
  const collapsibleHeader = useCollapsibleHeader(!selectionMode);
  const { scrollToStart } = collapsibleHeader;
  // 定位滚动在计时器里读头部高度：用 ref 取最新值，不让它进 effect 依赖（一变就重滚、高亮计时重来）。
  const headerHeightRef = useRef(0);
  headerHeightRef.current = collapsibleHeader.headerHeight;
  // 头部浮在列表上：目标行放到展开的头部正下方，头部收不收都看得见。
  const scrollToHighlighted = useCallback((index: number) => {
    listRef.current?.scrollToIndex({
      index,
      animated: true,
      viewPosition: 0,
      viewOffset: headerHeightRef.current + Spacing.sm,
    });
  }, []);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  // 备注弹层的目标（单条=[note]，批量=选中集；null = 关闭）
  const [remarkNotes, setRemarkNotes] = useState<NoteSummary[] | null>(null);
  // 分组勾选弹层的目标（单条=[note]，批量=选中集；null = 关闭）
  const [groupPickerNotes, setGroupPickerNotes] = useState<
    NoteSummary[] | null
  >(null);

  useEffect(
    () => () => {
      mountedRef.current = false;
    },
    [],
  );

  useEffect(() => {
    if (!noteStatusChange) return;
    setNotes((current) =>
      applyNoteSourceStatusToSummaries(current, noteStatusChange),
    );
  }, [noteStatusChange]);

  // 返回这次结果是否真的落到了界面上(被更新的一次加载顶掉时为 false)。
  const load = useCallback(async (): Promise<boolean> => {
    if (!mountedRef.current) return false;
    const epoch = useAuthStore.getState().sessionEpoch;
    const sequence = ++loadSequenceRef.current;
    try {
      const [notesData, groupsData] = await withNoteSyncRetry(() =>
        Promise.all([fetchNotes({ status: 'ACTIVE' }), fetchNoteGroups()]),
      );
      if (!mountedRef.current || sequence !== loadSequenceRef.current || useAuthStore.getState().sessionEpoch !== epoch) return false;
      // 内容没变的笔记/分组沿用旧对象:NoteCard 是 memo 的,几百条笔记重拉一次
      // 不至于整张列表重渲染;什么都没变时连数组都不换。
      setNotes((current) => reuseUnchanged(current, notesData));
      setGroups((current) => reuseUnchanged(current, groupsData));
      // 已下架条数只用于汇总行,拉失败不影响列表,不进上面的 Promise.all。
      fetchNotes({ status: 'UNLISTED' })
        .then((unlisted) => {
          if (mountedRef.current && sequence === loadSequenceRef.current) setUnlistedCount(unlisted.length);
        })
        .catch((error: unknown) => reportHandledFailure('notes', 'loadUnlistedCount', error));
      // 刷新后清掉已不在列表里的选中项 —— 被删/下架的笔记退出批量目标
      setSelectedIds((prev) =>
        pruneSelection(
          prev,
          notesData.map((note) => note.id),
        ),
      );
      setLoadError(false);
      setLoading(false);
      loadedRef.current = true;
      return true;
    } catch (error) {
      // A newer focus/realtime refresh owns the result and error state.
      if (!mountedRef.current || sequence !== loadSequenceRef.current || useAuthStore.getState().sessionEpoch !== epoch) return false;
      throw error;
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      // Source-status signals are patched into the existing rows above. They
      // must not reload the list, because the API's updatedAt ordering would
      // move the just-updated note to a different position. A collection can
      // finish in chat while this screen stays mounted in another stack, so
      // collection invalidation still reloads the authoritative list.
      // 断线/重启期间漏掉的来源状态事件无法逐条补回，恢复信号到达时整页重拉。
      // 两个信号没变、30 秒内刚拉过、之后也没有任何笔记写请求(见 notesMutatedSince)
      // 时跳过:笔记多的用户每次进出编辑页都整页重拉几百条,很费电。
      const last = lastLoadRef.current;
      const startedAt = Date.now();
      const epoch = sessionEpoch;
      const age = last ? startedAt - last.at : -1;
      if (
        last &&
        last.epoch === epoch &&
        last.version === noteListVersion &&
        last.recovery === noteStatusRecovery &&
        // 时钟回拨时差值为负:当作不新鲜,照常重拉。
        age >= 0 &&
        age <= NOTES_FOCUS_RELOAD_FRESH_MS &&
        !notesMutatedSince(last.at)
      ) {
        return;
      }
      setLoading(!loadedRef.current);
      void load()
        .then((applied) => {
          // 被更新的一次加载顶掉了:那次若失败,下次回来不能误以为刚拉过。
          if (!applied) return;
          lastLoadRef.current = {
            at: startedAt,
            epoch,
            version: noteListVersion,
            recovery: noteStatusRecovery,
          };
        })
        .catch(() => {
          // 加载失败不能静默吞掉 —— 空列表和网络错误要区分开，给用户重试入口。
          if (mountedRef.current) {
            setLoadError(true);
            setLoading(false);
          }
        });
    }, [load, noteListVersion, noteStatusRecovery, sessionEpoch]),
  );

  // 草稿箱已取消:编辑到一半被打断(闪退、被杀、退出时没存成)的内容,回到这里时存成笔记。
  useFocusEffect(
    useCallback(() => {
      if (!currentUserId) return;
      let focused = true;
      const isCurrent = () => {
        const auth = useAuthStore.getState();
        return auth.user?.id === currentUserId && auth.sessionEpoch === sessionEpoch;
      };
      void publishInterruptedNotes({
        userId: currentUserId,
        fallbackTitle: t('notes.edit.untitledNote', { defaultValue: '未命名笔记' }),
        isCurrent,
      })
        .then(({ published, resumeDraft: draft }) => {
          if (!focused || !isCurrent()) return;
          setResumeDraft(draft);
          if (published === 0) return;
          topNotice.success(t('notes.interruptedSaved', {
            count: published,
            defaultValue: '已把 {{count}} 篇没保存完的编辑存成笔记',
          }));
          return load();
        })
        .catch((error: unknown) => reportHandledFailure('noteRecovery', 'run', error));
      return () => { focused = false; };
    }, [currentUserId, load, sessionEpoch, t]),
  );

  const reloadAfterMembershipChange = useCallback(async () => {
    await load();
  }, [load]);

  const handleRefreshNotes = useCallback(async () => {
    if (refreshInFlightRef.current) return;
    refreshInFlightRef.current = true;
    setRefreshing(true);
    try {
      await load();
    } finally {
      refreshInFlightRef.current = false;
      if (mountedRef.current) setRefreshing(false);
    }
  }, [load]);

  const filteredNotes = useMemo(() => {
    let result = notes;
    if (activeTab === 'ungrouped') {
      result = result.filter((note) => note.groups.length === 0);
    } else if (activeTab !== 'all') {
      result = result.filter((note) =>
        note.groups.some((group) => group.id === activeTab),
      );
    }
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      // 名片名字也能搜：不记得是哪篇笔记，或者想把挂着同一个群的笔记一次看全时，搜人名 / 群名就行。
      // 城市和位置(名称 + 地址)也能搜，按地方找店。
      // 摘要里每类名片只带前 3 张（后端 NOTE_CARD_PREVIEW_LIMIT），更多的搜不到。
      // 群管理里绑定的来源群只给了会话 id：群名和我起的群备注从会话列表里取，只在搜的时候读一次，
      // 不订阅会话列表（每来一条消息都会让整页笔记重渲染）。
      const conversations = new Map(
        useChatStore.getState().conversations.map((conversation) => [conversation.id, conversation]),
      );
      result = result.filter((note) => {
        const bound = note.sourceConversationID ? conversations.get(note.sourceConversationID) : undefined;
        return [
          note.title,
          note.contentPreview,
          note.city,
          note.locationLabel,
          ...(note.cardPreview?.contacts ?? []).map((card) => card.name),
          ...(note.cardPreview?.groups ?? []).map((card) => card.name),
          note.collectedFrom?.sender?.name,
          note.collectedFrom?.group?.name,
          bound?.myRemark,
          bound?.circle?.name,
          bound?.name,
        ].some((text) => text?.toLowerCase().includes(q));
      });
    }
    return sortNotes(result, sortPreference.mode, sortPreference.manualOrder);
  }, [notes, activeTab, search, sortPreference]);
  // 首帧只出页头、分组和搜索框,卡片下一帧再画(见 useDeferredContent):点「笔记」立刻进页。
  // 列表和定位滚动用同一份,下标才对得上。
  const listReady = useDeferredContent();
  const listNotes = listReady ? filteredNotes : NO_NOTES;

  /**
   * 「查看」跳进来的定位：滚到那条笔记并短暂高亮。
   *
   * 目标笔记可能不在当前 tab / 被搜索词滤掉（比如刚从聊天添加进来的那条），
   * 先把视图复位到「全部」且清空搜索，再等这一帧的 filteredNotes 重算出来
   * 才拿得到正确下标。handledHighlightRef 保证同一个 id 只定位一次 ——
   * 否则每次 focus 回来都会重播一遍滚动。
   */
  useEffect(() => {
    if (!highlightNoteId) return;
    if (handledHighlightRef.current === highlightNoteId) return;
    if (!notes.some((note) => note.id === highlightNoteId)) return;

    handledHighlightRef.current = highlightNoteId;
    setActiveTab('all');
    setSearch('');
    setHighlightedNoteId(highlightNoteId);
    // 消费完就把参数从路由上摘掉：留着的话，从详情页返回本列表时这个
    // effect 会拿着旧 id 再跑一次（handledHighlightRef 只挡得住同一个 id，
    // 挡不住「跳过 A 之后再跳 B、返回时又被 A 拽回去」）。
    router.setParams({ highlightNoteId: undefined });
  }, [highlightNoteId, notes, router]);

  useEffect(() => {
    if (!highlightedNoteId) return;
    const index = listNotes.findIndex(
      (note) => note.id === highlightedNoteId,
    );
    if (index < 0) return;
    // 等列表把新数据渲染上去再滚，否则 scrollToIndex 拿到的是旧行数。
    const scrollTimer = setTimeout(() => scrollToHighlighted(index), 120);
    const clearTimer = setTimeout(() => setHighlightedNoteId(null), 2400);
    return () => {
      clearTimeout(scrollTimer);
      clearTimeout(clearTimer);
    };
  }, [listNotes, highlightedNoteId, scrollToHighlighted]);

  const handleScrollToIndexFailed = useCallback(
    (info: { index: number; averageItemLength: number }) => {
      // 目标行还没测量到：先按估算高度滚过去，下一帧再精确对齐。
      listRef.current?.scrollToOffset({
        offset: info.averageItemLength * info.index,
        animated: false,
      });
      setTimeout(() => scrollToHighlighted(info.index), 80);
    },
    [scrollToHighlighted],
  );

  const handleChangeSortMode = useCallback(
    (mode: NoteSortMode) => {
      if (!currentUserId || mode === sortPreference.mode) return;
      setSortMode(currentUserId, mode);
      // 换了排序方式从头看起，不停在新顺序的半中间；头部收着就保持收着，只换列表顺序。
      scrollToStart(listRef.current);
    },
    [currentUserId, scrollToStart, setSortMode, sortPreference.mode],
  );
  const openOrderSheet = useCallback(() => setOrderSheetOpen(true), []);
  const closeOrderSheet = useCallback(() => setOrderSheetOpen(false), []);
  const handleReorderNotes = useCallback(
    (nextIds: string[]) => {
      if (!currentUserId) return;
      // 只重排当前分组（含搜索）占着的那些位置，其余笔记的先后和置顶前的位置都不动。
      setManualOrder(currentUserId, reorderManual(notes, sortPreference.manualOrder, nextIds));
    },
    [currentUserId, notes, setManualOrder, sortPreference.manualOrder],
  );

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedNotes = useMemo(
    () => notes.filter((note) => selectedSet.has(note.id)),
    [notes, selectedSet],
  );
  const visibleIds = useMemo(
    () => filteredNotes.map((note) => note.id),
    [filteredNotes],
  );
  const allVisibleSelected = useMemo(
    () => visibleIds.length > 0 && visibleIds.every((id) => selectedSet.has(id)),
    [selectedSet, visibleIds],
  );

  const enterSelection = useCallback((note?: NoteSummary) => {
    setSelectionMode(true);
    setSelectedIds(note ? [note.id] : []);
  }, []);

  const exitSelection = useCallback(() => {
    setSelectionMode(false);
    setSelectedIds([]);
  }, []);

  const toggleNoteSelection = useCallback((note: NoteSummary) => {
    setSelectedIds((prev) => toggleId(prev, note.id));
  }, []);

  const handleToggleSelectAll = useCallback(() => {
    setSelectedIds((prev) => toggleSelectAll(prev, visibleIds));
  }, [visibleIds]);

  // tab 顺序（含「全部/未分组」的位置）由管理分组页拖动决定，本地持久化。
  const tabs = useMemo(() => {
    const byId = new Map(groups.map((group) => [group.id, group]));
    return mergeTabOrder(
      tabOrderIds,
      groups.map((group) => group.id),
    ).flatMap<{ id: TabId; label: string }>((id) => {
      if (id === NOTES_TAB_ALL) {
        return [
          {
            id: 'all',
            label: t('notes.tabs.all', { defaultValue: '全部' }),
          },
        ];
      }
      if (id === NOTES_TAB_UNGROUPED) {
        return [
          {
            id: 'ungrouped',
            label: t('notes.tabs.ungrouped', { defaultValue: '未分组' }),
          },
        ];
      }
      const group = byId.get(id);
      return group
        ? [{ id: group.id, label: group.name }]
        : [];
    });
  }, [groups, t, tabOrderIds]);

  const closeManager = useCallback(() => setManagerVisible(false), []);
  const openRecycleBin = useCallback(
    () => router.push(`/(tabs)/${scope}/notes/recycle-bin` as never),
    [router, scope],
  );
  const openUnlisted = useCallback(
    () => router.push(`/(tabs)/${scope}/notes/unlisted` as never),
    [router, scope],
  );
  const openSettings = useCallback(
    () => router.push(`/(tabs)/${scope}/notes/settings` as never),
    [router, scope],
  );

  const handleActiveGroupDeleted = useCallback(
    (groupId: string) => {
      if (activeTab === groupId) setActiveTab('all');
    },
    [activeTab],
  );

  const handlePin = useCallback(
    async (note: NoteSummary) => {
      try {
        await togglePinNote(note.id, !note.pinned);
      } catch {
        if (mountedRef.current) {
          Alert.alert(
            t('notes.alerts.pinFailedTitle', { defaultValue: '操作失败' }),
            t('common.retryLater', { defaultValue: '请稍后重试' }),
          );
        }
        return;
      }
      if (!mountedRef.current) return;
      setNotes((prev) =>
        prev.map((item) => (item.id === note.id ? { ...item, pinned: !item.pinned } : item)),
      );
    },
    [t],
  );

  // 好评 / 差评 on a collected copy rate its source note; the answer carries the
  // source's monthly counters, which every copy shows.
  const applyRatingCounts = useCallback(
    (noteId: string) => (result: { goodCount: number; badCount: number }) => {
      if (!mountedRef.current) return;
      setNotes((prev) =>
        prev.map((item) =>
          item.id === noteId
            ? { ...item, goodCount: result.goodCount, badCount: result.badCount }
            : item,
        ),
      );
    },
    [],
  );
  const handleRateGood = useCallback(
    (note: NoteSummary) => void rateNoteGood(note.id, applyRatingCounts(note.id)),
    [applyRatingCounts],
  );
  const handleRateBad = useCallback(
    (note: NoteSummary) => void startBadNoteRating(note.id, applyRatingCounts(note.id)),
    [applyRatingCounts],
  );
  const handleViewBadRatings = useCallback(
    (note: NoteSummary) => router.push(getNoteBadRatingsHref(scope, note.id)),
    [router, scope],
  );

  // NoteCard 已 memo：回调保持稳定引用，搜索输入等高频重渲时卡片不再全量重绘。
  const openNote = useCallback(
    (note: NoteSummary) =>
      router.push({
        pathname: `/(tabs)/${scope}/notes/[id]`,
        params: { id: note.id, ownerId: currentUserId ?? '' },
      } as never),
    [currentUserId, router, scope],
  );

  const openNoteEditor = useCallback(
    (note: NoteSummary) =>
      router.push(`/(tabs)/${scope}/notes/edit?id=${note.id}` as never),
    [router, scope],
  );

  const openMenu = useCallback((note: NoteSummary) => setMenuNote(note), []);
  // 单选 ⋯ 菜单与批量「下一步」共用同一个 sheet：关闭时两种目标一起清。
  const closeMenu = useCallback(() => {
    setMenuNote(null);
    setBatchSheetNotes(null);
  }, []);

  // 多选模式下点卡片 = 勾选/取消勾选；正常模式进详情。
  const handleCardPress = useCallback(
    (note: NoteSummary) => {
      if (selectionMode) {
        toggleNoteSelection(note);
        return;
      }
      openNote(note);
    },
    [openNote, selectionMode, toggleNoteSelection],
  );

  const handleCardLongPress = useCallback(
    (note: NoteSummary) => {
      if (!selectionMode) enterSelection(note);
    },
    [enterSelection, selectionMode],
  );

  // 来源 chip：发送者 → 私聊（不带会话 id 也能按 sourceID 打开），群 → 群聊。
  // 与详情页跳回来源一致，固定挂 messages 栈。
  const handleSourcePress = useCallback(
    (note: NoteSummary, target: NoteSourceTarget) => {
      // 按钮就是笔记的个人名片 / 群名片；与收藏来源一致时会带上原会话和原消息。
      const { contact, group } = resolveNoteCardButtons(note);
      const card = target === 'group' ? group : contact;
      if (!card) return;
      if (target === 'sender' && card.id === currentUserId) {
        Alert.alert(t('qr.thisIsYou'));
        return;
      }
      if (target === 'group' && card.target === 'chat') {
        router.push(getGroupEntryHref(scope, { groupId: card.conversationID ?? card.id, searchedMsgID: card.clientMsgID }));
        return;
      }
      if (card.target === 'circle') {
        router.push(getCircleDetailHref(scope, card.id));
        return;
      }
      // 聊天页入**当前所在** tab 栈（笔记多挂在 profile 下），不写死 messages ——
      // 写死会把聊天页推进消息栈，返回时落到 IM 首页而不是来时的笔记页。
      router.push(
        getChatDetailHref(
          scope,
          card.id,
          card.name,
          card.faceURL ?? undefined,
          card.conversationID,
          card.clientMsgID,
          target === 'group' ? 'group' : 'private',
        ),
      );
    },
    [currentUserId, router, scope, t],
  );

  const handleMultiSelectFromMenu = useCallback(
    (note: NoteSummary) => enterSelection(note),
    [enterSelection],
  );

  const handleRemark = useCallback(
    (note: NoteSummary) => setRemarkNotes([note]),
    [],
  );
  const handleBatchRemark = useCallback(
    (notes: NoteSummary[]) => setRemarkNotes(notes),
    [],
  );
  const closeRemark = useCallback(() => setRemarkNotes(null), []);

  const handleRemarkSaved = useCallback(
    ({ succeededIds, failedIds, remark }: {
      succeededIds: string[];
      failedIds: string[];
      remark: string | null;
    }) => {
      const savedSet = new Set(succeededIds);
      setNotes((prev) =>
        prev.map((item) =>
          savedSet.has(item.id) ? { ...item, remark } : item,
        ),
      );
      if (failedIds.length > 0) {
        setSelectedIds(failedIds);
        setSelectionMode(true);
      } else {
        exitSelection();
      }
    },
    [exitSelection],
  );

  const handleEditGroups = useCallback(
    (note: NoteSummary) => setGroupPickerNotes([note]),
    [],
  );
  const handleBatchEditGroups = useCallback((notes: NoteSummary[]) => {
    if (notes.length === 0) return;
    setGroupPickerNotes(notes);
  }, []);
  const closeGroupPicker = useCallback(() => setGroupPickerNotes(null), []);

  const handleGroupPickerSaved = useCallback(() => {
    // 不论全成还是部分失败都重拉真状态；批量场景顺手退出多选。
    void load().catch(() => {});
    exitSelection();
  }, [exitSelection, load]);

  // 分组弹层里就地新建的分组：并进列表，tab 栏与管理页立即可见。
  const handleGroupCreatedInPicker = useCallback(
    (group: NoteGroup) => setGroups((prev) => [...prev, group]),
    [],
  );

  // 分享：打开会话选择器，把笔记以卡片消息发给好友/群聊（批量=逐条发卡）。
  const handleShareNote = useCallback((note: NoteSummary) => {
    setShareNoteRequest({ notes: [note], options: NOTE_SHARE_CARD_ONLY });
  }, []);
  const shareNotes = useCallback(
    (notes: NoteSummary[], options: NoteSendOptions) => {
      if (notes.length > MAX_NOTE_BATCH_SELECTION) {
        Alert.alert(
          t('notes.shareToChat.failedTitle'),
          t('notes.shareToChat.limitExceeded', {
            count: MAX_NOTE_BATCH_SELECTION,
          }),
        );
        return;
      }
      setShareNoteRequest({ notes, options });
    },
    [t],
  );
  const handleBatchShare = useCallback(
    (notes: NoteSummary[]) => shareNotes(notes, NOTE_SHARE_CARD_ONLY),
    [shareNotes],
  );
  // 多选底栏的「发送」:按勾选的分块把选中笔记发出去,选谁由统一的选择页决定。
  const handleSendSelected = useCallback(() => {
    if (selectedNotes.length === 0 || !hasAnyNoteSendOption(sendOptions)) return;
    shareNotes(selectedNotes, sendOptions);
  }, [selectedNotes, sendOptions, shareNotes]);
  const closeShareNote = useCallback(() => setShareNoteRequest(null), []);

  const handleDeleteNote = useCallback(
    (note: NoteSummary) => {
      Alert.alert(
        t('notes.alerts.deleteTitle', { defaultValue: '删除笔记' }),
        t('notes.alerts.deleteConfirm', {
          defaultValue: '删除后可在回收站找回，30 天后自动清除。',
        }),
        [
          { text: t('common.cancel', { defaultValue: '取消' }), style: 'cancel' },
          {
            text: t('notes.actions.delete', { defaultValue: '删除' }),
            style: 'destructive',
            onPress: async () => {
              if (!mountedRef.current) return;
              try {
                await deleteNote(note.id);
                if (mountedRef.current) await load();
              } catch {
                if (mountedRef.current) {
                  Alert.alert(
                    t('notes.alerts.deleteFailedTitle', {
                      defaultValue: '删除失败',
                    }),
                    t('common.retryLater', { defaultValue: '请稍后重试' }),
                  );
                }
              }
            },
          },
        ],
      );
    },
    [load, t],
  );

  // 批量删除：settle 后重拉列表；失败的留在选中集里方便直接重试。
  const runBatchAction = useCallback(
    async (ids: string[], task: (id: string) => Promise<void>) => {
      if (!mountedRef.current) return;
      const { failed } = await runNoteBatch(ids, (id) => mountedRef.current ? task(id) : Promise.resolve());
      if (!mountedRef.current) return;
      await load().catch(() => {});
      if (!mountedRef.current) return;
      if (failed.length > 0) {
        setSelectedIds(failed);
        Alert.alert(
          t('notes.alerts.batchFailedTitle', { defaultValue: '部分操作失败' }),
          t('notes.alerts.batchPartialFailed', {
            count: failed.length,
            defaultValue: `有 ${failed.length} 条笔记操作失败，已保留选中，请重试。`,
          }),
        );
      } else {
        exitSelection();
      }
    },
    [exitSelection, load, t],
  );

  const handleBatchDelete = useCallback(
    (notes: NoteSummary[]) => {
      if (notes.length === 0) return;
      const ids = notes.map((item) => item.id);
      Alert.alert(
        t('notes.alerts.batchDeleteTitle', { defaultValue: '批量删除' }),
        t('notes.alerts.batchDeleteConfirm', {
          count: ids.length,
          defaultValue: `确定删除所选 ${ids.length} 条笔记吗？删除后可在回收站找回。`,
        }),
        [
          { text: t('common.cancel', { defaultValue: '取消' }), style: 'cancel' },
          {
            text: t('notes.actions.delete', { defaultValue: '删除' }),
            style: 'destructive',
            onPress: () => void runBatchAction(ids, (id) => deleteNote(id)),
          },
        ],
      );
    },
    [runBatchAction, t],
  );

  // 批量置顶/取消置顶：目标状态由「是否全部已置顶」推导，可逆操作不弹确认。
  const handleBatchPin = useCallback(
    (notes: NoteSummary[], pinned: boolean) => {
      if (notes.length === 0) return;
      void runBatchAction(
        notes.map((item) => item.id),
        (id) => togglePinNote(id, pinned),
      );
    },
    [runBatchAction],
  );

  // 多选「其他选项」：把当前选中集交给与 ⋯ 菜单同款的动作 sheet（批量态）。
  const openBatchSheet = useCallback(() => {
    if (selectedNotes.length === 0) return;
    setBatchSheetNotes(selectedNotes);
  }, [selectedNotes]);

  const d = useMemo(
    () => ({
      container: { backgroundColor: colors.background },
      header: { backgroundColor: colors.background },
      headerTitle: { color: colors.text },
      // 多选态的次要按钮（全选 / 取消 / 其他选项）用品牌浅紫底 + 紫字：
      // 白底按钮在 #F8F9FA 页面底色上几乎融掉，看不出能点。
      unlistedBtn: {
        backgroundColor: colors.primaryLight,
      },
      unlistedBtnText: {
        color: colors.link,
      },
      tabActive: { color: colors.text },
      tabInactive: { color: colors.text },
      tabActiveLine: { backgroundColor: colors.primary },
      statsText: { color: colors.text },
      noteCountText: { color: colors.textSecondary },
      searchWrap: { backgroundColor: colors.surface },
      searchInput: { color: colors.text },
      searchPlaceholder: colors.textSecondary,
      bottomBar: {
        backgroundColor: colors.background,
        borderTopColor: colors.surfaceBorder,
      },
      newBtn: { backgroundColor: colors.primary },
      newBtnText: { color: colors.white },
      secondaryBtn: { backgroundColor: colors.primaryLight },
      secondaryBtnText: { color: colors.link },
    }),
    [colors],
  );
  const headerSectionStyle = useMemo(() => [s.headerSection, d.header], [d.header]);

  // 按「最近添加」排时卡片上也显示添加时间，时间和顺序对得上。
  const showCreatedAt = sortPreference.mode === 'added';
  const renderNote = useCallback(
    ({ item }: { item: NoteSummary }) => (
      <NoteCard
        note={item}
        onPress={handleCardPress}
        onMorePress={openMenu}
        onLongPress={handleCardLongPress}
        onSourcePress={handleSourcePress}
        selectionMode={selectionMode}
        selected={selectedSet.has(item.id)}
        highlighted={highlightedNoteId === item.id}
        showCreatedAt={showCreatedAt}
      />
    ),
    [
      handleCardLongPress,
      handleCardPress,
      handleSourcePress,
      highlightedNoteId,
      openMenu,
      selectedSet,
      selectionMode,
      showCreatedAt,
    ],
  );

  return (
    <KeyboardAvoidingContainer
      // 底部操作栏是 position:absolute; bottom:0，底部 padding 顶不动绝对定位的子元素：
      // 改成缩容器高度，操作栏跟着容器底边一起抬到键盘上方。
      behavior="height"
      style={[s.container, d.container, { paddingTop: insets.top }]}
    >
      {/* 列表铺满安全区以下，头部浮在上面：往下读收起到只剩排序栏，往回翻立刻放出来；
          overflow:hidden 把收起的部分裁在安全区之下。多选模式头部常驻。 */}
      <View style={s.listViewport}>
        <CollapsibleListHeader
          controller={collapsibleHeader}
          sectionStyle={headerSectionStyle}
          pinned={
            <NoteSortBar
              mode={sortPreference.mode}
              onChangeMode={handleChangeSortMode}
              onAdjust={openOrderSheet}
            />
          }
          top={
            <View style={[s.headerRow, s.headerTop]}>
              <Pressable
                onPress={() => router.back()}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={t('common.back')}
              >
                <Ionicons name="chevron-back" size={24} color={colors.text} />
              </Pressable>
              <View style={s.headerRight}>
                {selectionMode ? (
                  <>
                    <Pressable
                      style={[s.unlistedBtn, d.unlistedBtn]}
                      onPress={handleToggleSelectAll}
                    >
                      <Text style={[s.unlistedBtnText, d.unlistedBtnText]}>
                        {allVisibleSelected
                          ? t('notes.selection.clearAll', {
                              defaultValue: '取消全选',
                            })
                          : t('notes.selection.selectAll', { defaultValue: '全选' })}
                      </Text>
                    </Pressable>
                    <Pressable
                      style={[s.unlistedBtn, d.unlistedBtn]}
                      onPress={exitSelection}
                    >
                      <Text style={[s.unlistedBtnText, d.unlistedBtnText]}>
                        {t('common.cancel', { defaultValue: '取消' })}
                      </Text>
                    </Pressable>
                  </>
                ) : (
                  <NotesHeaderActions
                    compact={compactActions}
                    onOpenRecycleBin={openRecycleBin}
                    onOpenUnlisted={openUnlisted}
                    onOpenSettings={openSettings}
                  />
                )}
              </View>
            </View>
          }
        >
          <View>
            {/* 页面标题；下面一行平时是当前分组(含搜索)的笔记数——分组标签上不再挂数字，
                选择模式下换成已选数量。 */}
            <Text style={[s.pageTitle, d.headerTitle]}>
              {t('notes.title', { defaultValue: '我的笔记' })}
            </Text>
            {selectionMode ? (
              <Text style={[s.statsText, d.statsText]}>
                {t('notes.selection.selectedCount', {
                  count: selectedIds.length,
                  defaultValue: `已选 ${selectedIds.length} 项`,
                })}
              </Text>
            ) : loading || loadError ? null : activeTab === 'all' && !search.trim() && unlistedCount !== null ? (
              <Text style={[s.statsText, d.noteCountText]}>
                {t('notes.statsWithUnlisted', {
                  groupCount: groups.length,
                  noteCount: notes.length + unlistedCount,
                  unlistedCount,
                  defaultValue: '共 {{groupCount}} 个分组，合计 {{noteCount}} 条笔记，其中 {{unlistedCount}} 条已下架',
                })}
              </Text>
            ) : (
              <Text style={[s.statsText, d.noteCountText]}>
                {t('notes.noteCount', {
                  count: filteredNotes.length,
                  defaultValue: `${filteredNotes.length} 条笔记`,
                })}
              </Text>
            )}

            {!selectionMode && resumeDraft ? (
              <Pressable
                accessibilityRole="button"
                style={[s.unlistedBtn, d.unlistedBtn, { alignSelf: 'flex-start' }]}
                onPress={() => router.push(getNoteEditHref(scope, {
                  draftId: resumeDraft.draftId,
                  draftMode: 'recovery',
                  ...(resumeDraft.noteId ? { id: resumeDraft.noteId } : {}),
                }))}
              >
                <Text style={[s.unlistedBtnText, d.unlistedBtnText]}>
                  {t('notes.resumeInterrupted', { defaultValue: '继续编辑未保存的笔记' })}
                </Text>
              </Pressable>
            ) : null}

            <View style={s.tabsRow}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={s.tabsScroll}
                contentContainerStyle={s.tabsContent}
              >
                {tabs.map((tab) => {
                  const isActive = activeTab === tab.id;
                  return (
                    <Pressable key={tab.id} style={s.tab} onPress={() => setActiveTab(tab.id)}>
                      <Text style={[s.tabText, isActive ? d.tabActive : d.tabInactive]}>
                        {tab.label}
                      </Text>
                      {isActive ? <View style={[s.tabLine, d.tabActiveLine]} /> : null}
                    </Pressable>
                  );
                })}
              </ScrollView>
              <Pressable style={s.manageTab} onPress={() => setManagerVisible(true)}>
                <Ionicons name="ellipsis-horizontal" size={20} color={colors.textSecondary} />
              </Pressable>
            </View>

            <View style={[s.searchWrap, d.searchWrap]}>
              <Ionicons name="search-outline" size={16} color={d.searchPlaceholder} />
              <TextInput
                style={[s.searchInput, d.searchInput]}
                placeholder={t('notes.searchPlaceholder', {
                  defaultValue: '搜索标题、内容、名片或群名',
                })}
                placeholderTextColor={d.searchPlaceholder}
                value={search}
                onChangeText={setSearch}
              />
            </View>
          </View>
        </CollapsibleListHeader>
        <Animated.FlatList
          ref={listRef}
          onScroll={collapsibleHeader.onScroll}
          scrollEventThrottle={16}
          progressViewOffset={collapsibleHeader.headerHeight}
          data={listNotes}
          keyExtractor={keyExtractor}
          renderItem={renderNote}
          ItemSeparatorComponent={ItemSeparator}
          // 卡片高度不定（有无封面/备注/来源按钮），定位滚动用 onScrollToIndexFailed
          // 兜底重试，而不是硬算 getItemLayout。
          onScrollToIndexFailed={handleScrollToIndexFailed}
          contentContainerStyle={{
            paddingHorizontal: Spacing.md,
            paddingTop: collapsibleHeader.headerHeight + Spacing.sm,
            paddingBottom: insets.bottom + (selectionMode ? SELECTION_FOOTER_HEIGHT : 96),
          }}
          showsVerticalScrollIndicator={false}
          initialNumToRender={12}
          maxToRenderPerBatch={12}
          windowSize={11}
          removeClippedSubviews={Platform.OS === 'android'}
          {...keyboardDismissOnDragProps}
          refreshing={refreshing}
          onRefresh={handleRefreshNotes}
          ListEmptyComponent={
            loading || !listReady ? null : loadError ? (
              <View style={s.emptyWrap}>
                <Text style={[s.emptyText, d.statsText]}>
                  {t('notes.loadFailed', {
                    defaultValue: '笔记加载失败，请检查网络后重试',
                  })}
                </Text>
                <Pressable
                  style={[s.retryBtn, d.newBtn]}
                  onPress={() => void handleRefreshNotes()}
                >
                  <Text style={[s.bottomBtnText, d.newBtnText]}>
                    {t('common.retry', { defaultValue: '重试' })}
                  </Text>
                </Pressable>
              </View>
            ) : (
              <Text style={[s.emptyText, d.statsText]}>
                {search.trim()
                  ? t('notes.empty.noMatch', { defaultValue: '没有匹配的笔记' })
                  : t('notes.empty.noNotes', { defaultValue: '暂无笔记' })}
              </Text>
            )
          }
        />
      </View>

      {selectionMode ? (
        <View style={[s.bottomBar, d.bottomBar, { paddingBottom: insets.bottom + 8 }]}>
          <NoteSendOptionsRow value={sendOptions} onChange={setSendOptions} />
          <Pressable
            style={[
              s.bottomBtn,
              d.newBtn,
              selectedIds.length === 0 || !hasAnyNoteSendOption(sendOptions) ? s.btnDisabled : null,
            ]}
            onPress={handleSendSelected}
            disabled={selectedIds.length === 0 || !hasAnyNoteSendOption(sendOptions)}
            accessibilityRole="button"
          >
            <Ionicons name="paper-plane" size={16} color={colors.white} />
            <Text style={[s.bottomBtnText, d.newBtnText]}>
              {t('notes.selection.send', {
                count: selectedIds.length,
                defaultValue: '发送（{{count}}）',
              })}
            </Text>
          </Pressable>
          <Pressable
            style={[
              s.bottomBtn,
              d.secondaryBtn,
              selectedIds.length === 0 ? s.btnDisabled : null,
            ]}
            onPress={openBatchSheet}
            disabled={selectedIds.length === 0}
            accessibilityRole="button"
          >
            <Text style={[s.bottomBtnText, d.secondaryBtnText]}>
              {t('notes.selection.moreOptions', { defaultValue: '其他选项' })}
            </Text>
          </Pressable>
        </View>
      ) : (
        <FloatingActionButton
          style={{ bottom: insets.bottom + Spacing.lg }}
          onPress={() =>
            router.push({
              pathname: `/(tabs)/${scope}/notes/edit`,
              params: { draftId: createNoteDraftId(), draftMode: 'new' },
            } as never)
          }
          label={t('notes.actions.new', { defaultValue: '创建' })}
        />
      )}

      <GroupManagerSheet
        visible={managerVisible}
        onClose={closeManager}
        groups={groups}
        setGroups={setGroups}
        notes={notes}
        onMembershipsChanged={reloadAfterMembershipChange}
        onActiveGroupDeleted={handleActiveGroupDeleted}
      />
      <NoteActionsSheet
        note={menuNote}
        batchNotes={batchSheetNotes}
        onClose={closeMenu}
        onPin={handlePin}
        onMultiSelect={handleMultiSelectFromMenu}
        onRateGood={handleRateGood}
        onRateBad={handleRateBad}
        onViewBadRatings={handleViewBadRatings}
        onRemark={handleRemark}
        onEdit={openNoteEditor}
        onEditGroups={handleEditGroups}
        onShare={handleShareNote}
        onDelete={handleDeleteNote}
        onBatchPin={handleBatchPin}
        onBatchRemark={handleBatchRemark}
        onBatchEditGroups={handleBatchEditGroups}
        onBatchShare={handleBatchShare}
        onBatchDelete={handleBatchDelete}
      />
      <NoteRemarkSheet
        notes={remarkNotes}
        onClose={closeRemark}
        onSaved={handleRemarkSaved}
      />
      <NoteGroupPickerSheet
        notes={groupPickerNotes}
        groups={groups}
        onClose={closeGroupPicker}
        onSaved={handleGroupPickerSaved}
        onGroupCreated={handleGroupCreatedInPicker}
      />
      <ShareNoteSheet request={shareNoteRequest} onClose={closeShareNote} />
      <NoteOrderSheet
        visible={orderSheetOpen}
        notes={filteredNotes}
        onClose={closeOrderSheet}
        onReorder={handleReorderNotes}
      />
    </KeyboardAvoidingContainer>
  );
}

/** 多选底栏(五个选项 + 发送 + 其他选项)的高度,列表底部要让出来。 */
const SELECTION_FOOTER_HEIGHT = 220;

const s = StyleSheet.create({
  container: { flex: 1 },
  listViewport: { flex: 1, overflow: 'hidden' },
  // 可收起头部的每一段（返回行 / 标题到搜索框）各自平移，每段都铺页面底色。
  headerSection: { paddingHorizontal: Spacing.lg },
  headerTop: { paddingTop: Spacing.sm },
  // minHeight 而不是固定高度：右侧入口带文字，系统大字号下会比 44 略高。
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
    minHeight: 44,
  },
  // 占满返回键之外的宽度并允许收缩，入口再多再长也不会被挤出屏幕。
  headerRight: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: Spacing.md,
  },
  pageTitle: { ...Typography.h1, marginTop: Spacing.xs },
  unlistedBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    paddingHorizontal: Spacing.sm + 4,
    paddingVertical: 4,
    borderRadius: Radius.pill,
  },
  unlistedBtnText: { ...Typography.small, fontWeight: '500' },
  tabsRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    marginTop: Spacing.md,
  },
  tabsScroll: { flex: 1 },
  tabsContent: { gap: Spacing.lg, paddingHorizontal: 2, alignItems: 'flex-end' },
  tab: { paddingBottom: 6, alignItems: 'center' },
  manageTab: {
    width: 40,
    paddingBottom: 6,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  tabText: { ...Typography.bodyRegular, fontWeight: '500' },
  tabLine: { height: 2, borderRadius: 1, width: '100%', marginTop: 4 },
  statsText: {
    ...Typography.small,
    marginTop: Spacing.xs,
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Radius.full,
    paddingHorizontal: Spacing.md,
    height: 44,
    gap: Spacing.sm,
    marginTop: Spacing.md,
    marginBottom: Spacing.xs,
  },
  searchInput: { flex: 1, ...Typography.bodyRegular },
  emptyWrap: { alignItems: 'center', gap: Spacing.md },
  emptyText: {
    textAlign: 'center',
    paddingTop: Spacing.xl,
    ...Typography.bodyRegular,
  },
  retryBtn: {
    paddingHorizontal: Spacing.lg,
    height: 40,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottomBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.sm + 4,
    gap: Spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  bottomBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 44,
    borderRadius: Radius.pill,
    gap: Spacing.xs,
  },
  bottomBtnText: { ...Typography.body, fontWeight: '600' },
  btnDisabled: { opacity: 0.5 },
});

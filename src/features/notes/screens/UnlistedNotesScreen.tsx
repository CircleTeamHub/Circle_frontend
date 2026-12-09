import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter, useSegments } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BottomSheetModal } from '@/components/ui/bottom-sheet-modal';
import { keyboardDismissOnDragProps } from '@/components/ui/keyboard-dismiss';
import { NoteCard } from '@/features/notes/components/NoteCard';
import { NoteSearchField } from '@/features/notes/components/NoteSearchField';
import { runNoteBatch } from '@/features/notes/utils/batch-run';
import { filterNotesByQuery } from '@/features/notes/utils/group-notes-by-city';
import { toggleId, toggleSelectAll } from '@/features/notes/utils/note-selection';
import { unlistedDaysLeft } from '@/features/notes/utils/unlisted-retention';
import type { NoteSummary } from '@/features/notes/types';
import { useNoteStatusSignalStore } from '@/features/notes/store/use-note-status-signal-store';
import {
  applyNoteSourceStatusToSummaries,
  withNoteSyncRetry,
} from '@/features/notes/utils/note-sync';
import { deleteNote, fetchNotes, getCachedNotes, notesMutatedSince, relistNote } from '@/services/api/notes';
import { useFocusReloadGate } from '@/hooks/use-focus-reload-gate';
import { reportHandledFailure } from '@/observability/report-failure';
import { reuseUnchanged } from '@/utils/structural-sharing';
import { useAuthStore } from '@/stores/authStore';
import { Radius, Spacing, Typography, useTheme } from '@/theme';

import { getUserProfileScopeFromSegments } from '@/features/user/utils/routes';
const keyExtractor = (item: NoteSummary) => item.id;
/** 多选时列表底部要让出底栏(按钮 44 + 上下留白)。 */
const BOTTOM_BAR_SPACE = 80;

export default function UnlistedNotesScreen() {
  const sessionKey = useAuthStore((state) => state.user?.id ? `${state.user.id}:${state.sessionEpoch}` : null);
  return sessionKey ? <UnlistedNotesContent key={sessionKey} /> : null;
}

function UnlistedNotesContent() {
  const scope = getUserProfileScopeFromSegments(useSegments());
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const { t } = useTranslation();
  const [cached] = useState(() => getCachedNotes('UNLISTED'));
  const [notes, setNotes] = useState<NoteSummary[]>(cached?.value ?? []);
  const [loading, setLoading] = useState(!cached);
  const loadedRef = useRef(cached !== null);
  const [loadError, setLoadError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [menuNote, setMenuNote] = useState<NoteSummary | null>(null);
  // 11.16 测试清单第 37 条:搜要上架的笔记、多选后批量上架。
  const [query, setQuery] = useState('');
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [relisting, setRelisting] = useState(false);
  const mountedRef = useRef(true);
  const refreshInFlightRef = useRef(false);
  const loadSequenceRef = useRef(0);
  const noteStatusVersion = useNoteStatusSignalStore((state) => state.version);
  const noteStatusChange = useNoteStatusSignalStore((state) => state.lastChange);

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

  // 回到页面时:刚拉过、之后没有任何笔记写请求、来源状态信号也没变,就不重拉。
  const reloadGate = useFocusReloadGate({
    key: noteStatusVersion,
    mutatedSince: notesMutatedSince,
  });

  // 返回这次结果是否真的落到了界面上(被更新的一次加载顶掉时为 false)。
  const load = useCallback(async (): Promise<boolean> => {
    if (!mountedRef.current) return false;
    const epoch = useAuthStore.getState().sessionEpoch;
    const sequence = ++loadSequenceRef.current;
    try {
      const notesData = await withNoteSyncRetry(() =>
        fetchNotes({ status: 'UNLISTED' }),
      );
      if (!mountedRef.current || sequence !== loadSequenceRef.current || useAuthStore.getState().sessionEpoch !== epoch) return false;
      setNotes((current) => reuseUnchanged(current, notesData));
      setLoadError(false);
      setLoading(false);
      loadedRef.current = true;
      return true;
    } catch (error) {
      if (!mountedRef.current || sequence !== loadSequenceRef.current || useAuthStore.getState().sessionEpoch !== epoch) return false;
      throw error;
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      // Re-run the focus loader when a realtime source-status signal advances.
      void noteStatusVersion;
      if (reloadGate.shouldSkip()) return;
      const startedAt = Date.now();
      setLoading(!loadedRef.current);
      void load()
        .then((applied) => {
          if (applied) reloadGate.markLoaded(startedAt);
        })
        .catch((error) => {
          reportHandledFailure('unlistedNotes', 'load', error);
          if (mountedRef.current) {
            setLoadError(true);
            setLoading(false);
          }
        });
    }, [load, noteStatusVersion, reloadGate]),
  );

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

  const openNote = useCallback(
    (note: NoteSummary) =>
      router.push({
        pathname: `/(tabs)/${scope}/notes/[id]`,
        params: { id: note.id, ownerId: note.ownerId ?? '' },
      } as never),
    [router, scope],
  );

  const closeMenu = useCallback(() => setMenuNote(null), []);

  // 上架或删除请求还在路上时，这行不能重复操作。
  const pendingIdsRef = useRef(new Set<string>());
  const openMenu = useCallback((note: NoteSummary) => {
    if (!pendingIdsRef.current.has(note.id)) setMenuNote(note);
  }, []);

  // 上架或删除已在服务端成功：这行先从「已下架」列表移除，刷新失败单独记录。
  // load() 自带序号，会作废在飞的旧刷新（其响应还包含这一行）。
  const removeSettledNote = useCallback(
    (noteId: string) => {
      if (!mountedRef.current) return;
      setNotes((current) => current.filter((item) => item.id !== noteId));
      void load().catch((error) => {
        reportHandledFailure('unlistedNotes', 'refreshAfterMutation', error);
        // 列表下次 focus / 下拉时自然重试
      });
    },
    [load],
  );

  const handleRelistNote = useCallback(async () => {
    const note = menuNote;
    if (!note || pendingIdsRef.current.has(note.id)) return;
    closeMenu();
    pendingIdsRef.current.add(note.id);
    try {
      await relistNote(note.id);
    } catch (error) {
      reportHandledFailure('unlistedNotes', 'relist', error);
      if (mountedRef.current) {
        Alert.alert(
          t('notes.alerts.relistFailedTitle', { defaultValue: '上架失败' }),
          t('common.retryLater', { defaultValue: '请稍后重试' }),
        );
      }
      return;
    } finally {
      pendingIdsRef.current.delete(note.id);
    }
    removeSettledNote(note.id);
  }, [closeMenu, menuNote, removeSettledNote, t]);

  const visibleNotes = useMemo(() => filterNotesByQuery(notes, query), [notes, query]);
  const visibleIds = useMemo(() => visibleNotes.map((note) => note.id), [visibleNotes]);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedSet.has(id));
  // 刷新后已不在列表里的(别处删了/上架了)不算进这次上架。
  const relistIds = useMemo(
    () => notes.filter((note) => selectedSet.has(note.id)).map((note) => note.id),
    [notes, selectedSet],
  );

  const enterSelection = useCallback((note?: NoteSummary) => {
    setSelectionMode(true);
    setSelectedIds(note ? [note.id] : []);
  }, []);
  const exitSelection = useCallback(() => {
    setSelectionMode(false);
    setSelectedIds([]);
  }, []);
  const handleToggleSelectAll = useCallback(
    () => setSelectedIds((prev) => toggleSelectAll(prev, visibleIds)),
    [visibleIds],
  );
  const handleCardPress = useCallback(
    (note: NoteSummary) => {
      if (selectionMode) setSelectedIds((prev) => toggleId(prev, note.id));
      else openNote(note);
    },
    [openNote, selectionMode],
  );

  // 逐条 PATCH status=ACTIVE(并发有上限);成功的立刻移出列表,失败的留着选中可直接重试。
  const handleRelistSelected = useCallback(async () => {
    if (relisting) return;
    const ids = relistIds.filter((id) => !pendingIdsRef.current.has(id));
    if (ids.length === 0) return;
    ids.forEach((id) => pendingIdsRef.current.add(id));
    setRelisting(true);
    const { succeeded, failed } = await runNoteBatch(ids, relistNote);
    ids.forEach((id) => pendingIdsRef.current.delete(id));
    if (!mountedRef.current) return;
    setRelisting(false);
    if (succeeded.length > 0) {
      const relisted = new Set(succeeded);
      setNotes((current) => current.filter((note) => !relisted.has(note.id)));
      void load().catch((error) => {
        reportHandledFailure('unlistedNotes', 'refreshAfterMutation', error);
      });
    }
    if (failed.length === 0) {
      exitSelection();
      return;
    }
    reportHandledFailure(
      'unlistedNotes',
      'batchRelist',
      new Error(`${failed.length} of ${ids.length} relists failed`),
    );
    setSelectedIds(failed);
    Alert.alert(
      t('notes.alerts.batchFailedTitle', { defaultValue: '部分操作失败' }),
      t('notes.alerts.batchPartialFailed', {
        count: failed.length,
        defaultValue: '有 {{count}} 条笔记操作失败，已保留选中，请重试。',
      }),
    );
  }, [exitSelection, load, relistIds, relisting, t]);

  // 删除是软删除：笔记进回收站（30 天后自动清除），与「我的笔记」列表的删除同一个接口。
  const handleDeleteNote = useCallback(() => {
    const note = menuNote;
    if (!note) return;
    closeMenu();
    Alert.alert(
      t('notes.alerts.deleteTitle', { defaultValue: '删除笔记' }),
      t('notes.alerts.deleteUnlistedConfirm', { defaultValue: '删除后无法恢复。不删的话，下架到期也会自动删除。' }),
      [
        { text: t('common.cancel', { defaultValue: '取消' }), style: 'cancel' },
        {
          text: t('notes.actions.delete', { defaultValue: '删除' }),
          style: 'destructive',
          onPress: async () => {
            if (!mountedRef.current) return;
            if (pendingIdsRef.current.has(note.id)) return;
            pendingIdsRef.current.add(note.id);
            try {
              await deleteNote(note.id);
            } catch (error) {
              reportHandledFailure('unlistedNotes', 'delete', error);
              if (mountedRef.current) {
                Alert.alert(
                  t('notes.alerts.deleteFailedTitle', { defaultValue: '删除失败' }),
                  t('common.retryLater', { defaultValue: '请稍后重试' }),
                );
              }
              return;
            } finally {
              pendingIdsRef.current.delete(note.id);
            }
            removeSettledNote(note.id);
          },
        },
      ],
    );
  }, [closeMenu, menuNote, removeSettledNote, t]);

  const d = useMemo(
    () => ({
      container: { backgroundColor: colors.background },
      title: { color: colors.text },
      hint: { color: colors.text },
      actionText: { color: colors.text },
      backdrop: { backgroundColor: colors.overlay },
      sheet: { backgroundColor: colors.surface },
      handle: { backgroundColor: colors.surfaceBorder },
      sheetAction: { color: colors.iconAccent },
      sheetDanger: { color: colors.danger },
      daysLeft: { color: colors.textSecondary },
      pillBtn: { backgroundColor: colors.primaryLight },
      pillBtnText: { color: colors.link },
      bottomBar: { backgroundColor: colors.background, borderTopColor: colors.surfaceBorder },
      relistBtn: { backgroundColor: colors.primary },
      relistBtnText: { color: colors.white },
    }),
    [colors],
  );

  const renderNote = useCallback(
    ({ item }: { item: NoteSummary }) => {
      const daysLeft = unlistedDaysLeft(item.unlistedAt, Date.now());
      return (
        <View>
          <NoteCard
            note={item}
            onPress={handleCardPress}
            onMorePress={openMenu}
            onLongPress={selectionMode ? undefined : enterSelection}
            selectionMode={selectionMode}
            selected={selectedSet.has(item.id)}
          />
          {daysLeft === null ? null : (
            <Text style={[s.daysLeft, d.daysLeft]} testID={`unlisted-days-left-${item.id}`}>
              {t('notes.unlistedDaysLeft', { defaultValue: '{{count}} 天后自动删除', count: daysLeft })}
            </Text>
          )}
        </View>
      );
    },
    [d.daysLeft, enterSelection, handleCardPress, openMenu, selectedSet, selectionMode, t],
  );

  return (
    <View style={[s.container, d.container, { paddingTop: insets.top + 8 }]}>
      <View style={s.header}>
        <Pressable onPress={() => router.back()} hitSlop={8}>
          <Ionicons name="chevron-back" size={24} color={colors.text} />
        </Pressable>
        <View style={s.headerRight}>
          {selectionMode ? (
            <>
              <Pressable style={[s.pillBtn, d.pillBtn]} onPress={handleToggleSelectAll} accessibilityRole="button">
                <Text style={[s.pillBtnText, d.pillBtnText]}>
                  {allVisibleSelected
                    ? t('notes.selection.clearAll', { defaultValue: '取消全选' })
                    : t('notes.selection.selectAll', { defaultValue: '全选' })}
                </Text>
              </Pressable>
              <Pressable style={[s.pillBtn, d.pillBtn]} onPress={exitSelection} accessibilityRole="button">
                <Text style={[s.pillBtnText, d.pillBtnText]}>{t('common.cancel', { defaultValue: '取消' })}</Text>
              </Pressable>
            </>
          ) : notes.length > 0 ? (
            <Pressable
              style={[s.pillBtn, d.pillBtn]}
              onPress={() => enterSelection()}
              accessibilityRole="button"
              testID="unlisted-batch-relist"
            >
              <Text style={[s.pillBtnText, d.pillBtnText]}>
                {t('notes.unlistedBatchRelist', { defaultValue: '批量上架' })}
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      <Text style={[s.pageTitle, d.title]}>
        {t('notes.unlistedTitle', { defaultValue: '已下架笔记' })}
      </Text>
      <Text style={[s.hint, d.hint]}>
        {t('notes.unlistedAutoDeleteHint', {
          defaultValue: '下架 60 天后自动删除，期间可在这里重新上架；别人仍能看到，显示为「下架」。',
        })}
      </Text>
      {notes.length > 0 ? (
        <View style={s.searchRow}>
          <NoteSearchField value={query} onChangeText={setQuery} />
        </View>
      ) : null}

      <FlatList
        data={visibleNotes}
        keyExtractor={keyExtractor}
        renderItem={renderNote}
        contentContainerStyle={{
          paddingTop: Spacing.md,
          paddingBottom: insets.bottom + (selectionMode ? BOTTOM_BAR_SPACE : Spacing.xl),
          gap: Spacing.sm,
        }}
        showsVerticalScrollIndicator={false}
        {...keyboardDismissOnDragProps}
        refreshing={refreshing}
        onRefresh={handleRefreshNotes}
        ListEmptyComponent={
          loading ? null : loadError ? (
            <View style={s.emptyWrap}>
              <Text style={[s.emptyText, d.hint]}>
                {t('notes.loadFailed', {
                  defaultValue: '笔记加载失败，请检查网络后重试',
                })}
              </Text>
              <Pressable
                style={[s.retryBtn, { backgroundColor: colors.primary }]}
                onPress={() => void handleRefreshNotes()}
              >
                <Text style={[s.retryText, { color: colors.white }]}>
                  {t('common.retry', { defaultValue: '重试' })}
                </Text>
              </Pressable>
            </View>
          ) : (
            <Text style={[s.emptyText, d.hint]}>
              {notes.length > 0
                ? t('notes.searchNoResults', { defaultValue: '没有找到相关笔记' })
                : t('notes.empty.noUnlisted', { defaultValue: '暂无已下架笔记' })}
            </Text>
          )
        }
      />

      {selectionMode ? (
        <View style={[s.bottomBar, d.bottomBar, { paddingBottom: insets.bottom + Spacing.sm }]}>
          <Pressable
            style={[s.relistBtn, d.relistBtn, relistIds.length === 0 || relisting ? s.btnDisabled : null]}
            onPress={() => void handleRelistSelected()}
            disabled={relistIds.length === 0 || relisting}
            accessibilityRole="button"
            accessibilityState={{ disabled: relistIds.length === 0 || relisting, busy: relisting }}
            testID="unlisted-relist-selected"
          >
            {relisting ? <ActivityIndicator color={colors.white} /> : null}
            <Text style={[s.relistBtnText, d.relistBtnText]}>
              {t('notes.unlistedRelistSelected', { count: relistIds.length, defaultValue: '上架（{{count}}）' })}
            </Text>
          </Pressable>
        </View>
      ) : null}

      <BottomSheetModal
        visible={menuNote != null}
        onClose={closeMenu}
        backdropStyle={d.backdrop}
        sheetStyle={[
          s.sheet,
          d.sheet,
          { paddingBottom: insets.bottom || Spacing.lg },
        ]}
      >
        <View style={[s.handle, d.handle]} />
        {menuNote ? (
          <Text style={[s.sheetTitle, d.hint]} numberOfLines={1}>
            {menuNote.title}
          </Text>
        ) : null}
        <Pressable
          style={s.sheetRow}
          onPress={() => void handleRelistNote()}
          accessibilityRole="button"
          accessibilityLabel={t('notes.actions.relist', { defaultValue: '上架' })}
        >
          <Ionicons name="cloud-upload-outline" size={20} color={colors.iconAccent} />
          <Text style={[s.sheetLabel, d.sheetAction]}>
            {t('notes.actions.relist', { defaultValue: '上架' })}
          </Text>
        </Pressable>
        <Pressable
          style={s.sheetRow}
          onPress={handleDeleteNote}
          accessibilityRole="button"
          accessibilityLabel={t('notes.actions.delete', { defaultValue: '删除' })}
        >
          <Ionicons name="trash-outline" size={20} color={colors.danger} />
          <Text style={[s.sheetLabel, d.sheetDanger]}>
            {t('notes.actions.delete', { defaultValue: '删除' })}
          </Text>
        </Pressable>
      </BottomSheetModal>
    </View>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, paddingHorizontal: Spacing.lg },
  header: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  pillBtn: {
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.xs,
    borderRadius: Radius.pill,
  },
  pillBtnText: { ...Typography.small, fontWeight: '500' },
  searchRow: { marginTop: Spacing.md },
  bottomBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  relistBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 44,
    borderRadius: Radius.pill,
    gap: Spacing.sm,
  },
  relistBtnText: { ...Typography.body, fontWeight: '600' },
  btnDisabled: { opacity: 0.5 },
  pageTitle: { ...Typography.h1, marginTop: Spacing.xs },
  hint: { ...Typography.small, marginTop: Spacing.xs },
  daysLeft: { ...Typography.small, marginTop: Spacing.xs, marginLeft: Spacing.md },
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
  retryText: { ...Typography.caption, fontWeight: '600' },
  sheet: {
    borderTopLeftRadius: Radius.xl,
    borderTopRightRadius: Radius.xl,
    paddingTop: Spacing.sm,
  },
  handle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: Radius.full,
    marginBottom: Spacing.sm,
  },
  sheetTitle: {
    ...Typography.caption,
    fontWeight: '400',
    paddingHorizontal: Spacing.lg,
    paddingBottom: Spacing.sm,
  },
  sheetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingHorizontal: Spacing.lg,
    minHeight: 54,
  },
  sheetLabel: { ...Typography.body },
});

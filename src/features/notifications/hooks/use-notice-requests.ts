import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  acceptFriendRequest,
  fetchFriendActivities,
  friendsMutatedSince,
  type FriendActivity,
} from '@/services/api/friends';
import {
  actOnGroupAdmission,
  fetchGroupAdmissions,
  markGroupAdmissionSeen,
  refreshGroupAdmissionUnread,
} from '@/services/api/group-admissions';
import { getApiErrorMessage } from '@/services/api/errors';
import {
  readFriendActivitiesCache,
  writeFriendActivitiesCache,
} from '@/features/contacts/friend-activities-cache';
import { markFriendActivitiesRead } from '@/features/contacts/utils/mark-friend-activities-read';
import {
  readGroupAdmissionsSnapshot,
  writeGroupAdmissionsSnapshot,
  type GroupAdmissionsSnapshot,
} from '@/features/groups/group-admissions-cache';
import { groupOrCircleMutatedSince } from '@/features/chat/utils/group-reload-key';
import { getGroupEntryHref } from '@/features/groups/routes';
import { getFriendActivityDetailHref, type UserProfileScope } from '@/features/user/utils/routes';
import {
  buildRequestNotices,
  type RequestNotice,
} from '@/features/notifications/utils/request-notice-rows';
import { getPageSnapshotRevision } from '@/storage/page-snapshots';
import { useAuthStore } from '@/stores/authStore';
import { reportHandledFailure } from '@/observability/report-failure';

const nowIso = () => new Date().toISOString();

/**
 * 「通知 · 好友/群聊」直接列出好友申请和入群邀请 / 申请。数据和已读状态仍是它们自己的
 * (好友动态、入群记录两套接口),这里只是换个地方展示,不另存一份已读。
 *
 * refreshKey:好友 / 入群未读数。实时来了新申请角标会变,跟着重拉。
 */
export function useNoticeRequests(enabled: boolean, scope: UserProfileScope, refreshKey: number) {
  const router = useRouter();
  const { t } = useTranslation();
  const sessionEpoch = useAuthStore((s) => s.sessionEpoch);
  const viewerId = useAuthStore((s) => s.user?.id);
  const [activities, setActivities] = useState<FriendActivity[]>(
    () => readFriendActivitiesCache(sessionEpoch, friendsMutatedSince) ?? [],
  );
  const [groupPage, setGroupPage] = useState<GroupAdmissionsSnapshot & { sessionEpoch: number }>(() => ({
    ...(readGroupAdmissionsSnapshot(sessionEpoch, undefined, groupOrCircleMutatedSince) ?? { items: [], nextCursor: null }),
    sessionEpoch,
  }));
  const groupCursor = groupPage.sessionEpoch === sessionEpoch ? groupPage.nextCursor : null;
  const [groupPageState, setGroupPageState] = useState<'idle' | 'loading' | 'failed'>('idle');
  const pendingGroupsRef = useRef<symbol | null>(null);
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(new Set());
  const liveRef = useRef(true);
  useEffect(() => {
    liveRef.current = true;
    return () => { liveRef.current = false; };
  }, []);
  const reloadGenRef = useRef(0);
  // 行内操作只作废对应首屏请求。后续页只追加新行，不会覆盖已处理的行。
  const firstPageRevisionRef = useRef({ friends: 0, groups: 0 });
  const isCurrent = useCallback(
    () => liveRef.current && useAuthStore.getState().sessionEpoch === sessionEpoch,
    [sessionEpoch],
  );

  const reload = useCallback(async () => {
    if (!enabled) return;
    const gen = ++reloadGenRef.current;
    const { friends: friendRevision, groups: groupRevision } = firstPageRevisionRef.current;
    const request = Symbol();
    pendingGroupsRef.current = request;
    setGroupPageState('idle');
    const startedAt = Date.now();
    const revision = getPageSnapshotRevision();
    const [friends, groups] = await Promise.allSettled([fetchFriendActivities(), fetchGroupAdmissions()]);
    if (pendingGroupsRef.current === request) pendingGroupsRef.current = null;
    const latest = isCurrent() && gen === reloadGenRef.current;
    if (friends.status === 'fulfilled') {
      if (latest && friendRevision === firstPageRevisionRef.current.friends) {
        writeFriendActivitiesCache(sessionEpoch, friends.value, startedAt, revision);
        setActivities(friends.value);
      }
    } else reportHandledFailure('notificationCenter', 'loadFriendRequests', friends.reason);
    if (groups.status === 'fulfilled') {
      if (latest && groupRevision === firstPageRevisionRef.current.groups) {
        writeGroupAdmissionsSnapshot(sessionEpoch, undefined, groups.value, startedAt, revision);
        setGroupPage({ ...groups.value, sessionEpoch });
      }
    } else reportHandledFailure('notificationCenter', 'loadGroupRequests', groups.reason);
  }, [enabled, isCurrent, sessionEpoch]);

  const loadMoreGroups = useCallback(async (retry = false) => {
    if (!enabled || !groupCursor || pendingGroupsRef.current || (groupPageState === 'failed' && !retry) || !isCurrent()) return;
    const gen = reloadGenRef.current;
    const request = Symbol();
    pendingGroupsRef.current = request;
    setGroupPageState('loading');
    try {
      const next = await fetchGroupAdmissions(groupCursor);
      if (!isCurrent() || gen !== reloadGenRef.current) return;
      setGroupPage((current) => {
        const loadedIds = new Set(current.items.map((item) => item.id));
        return {
          ...current,
          items: [...current.items, ...next.items.filter((item) => !loadedIds.has(item.id))],
          nextCursor: next.nextCursor,
        };
      });
    } catch (error) {
      if (!isCurrent() || gen !== reloadGenRef.current) return;
      reportHandledFailure('notificationCenter', 'loadMoreGroupRequests', error);
      setGroupPageState('failed');
    } finally {
      if (pendingGroupsRef.current === request) {
        pendingGroupsRef.current = null;
        if (isCurrent()) setGroupPageState((state) => state === 'loading' ? 'idle' : state);
      }
    }
  }, [enabled, groupCursor, groupPageState, isCurrent]);

  useFocusEffect(useCallback(() => { void reload(); }, [reload]));
  const firstKey = useRef(refreshKey);
  useEffect(() => {
    if (firstKey.current === refreshKey) return;
    firstKey.current = refreshKey;
    void reload();
  }, [refreshKey, reload]);

  const notices = useMemo(
    () => (enabled ? buildRequestNotices(activities, groupPage.items, viewerId, t) : []),
    [activities, groupPage.items, enabled, t, viewerId],
  );

  const markFriendRowRead = useCallback(async (ids: string[]) => {
    if (ids.length === 0) return;
    const readIds = await markFriendActivitiesRead(ids);
    if (!isCurrent()) return;
    setActivities((list) => list.map((a) => (readIds.includes(a.id) ? { ...a, readAt: nowIso() } : a)));
  }, [isCurrent]);

  const markAdmissionsRead = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    setGroupPage((page) => ({ ...page, items: page.items.map((a) => (ids.includes(a.id) ? { ...a, unreadCount: 0 } : a)) }));
    void Promise.all(ids.map((id) => markGroupAdmissionSeen(id)))
      .catch((e) => {
        reportHandledFailure('notificationCenter', 'markGroupRequestRead', e);
        return refreshGroupAdmissionUnread();
      })
      .catch((e) => reportHandledFailure('notificationCenter', 'refreshGroupRequestUnread', e));
  }, []);

  const open = useCallback((notice: RequestNotice) => {
    if (notice.kind === 'friend') {
      void markFriendRowRead(notice.source.unreadActivityIds);
      router.push(getFriendActivityDetailHref(notice.source.activity.id, scope));
      return;
    }
    const admission = notice.source;
    if (notice.unread) markAdmissionsRead([admission.id]);
    router.push(
      getGroupEntryHref(scope, admission.group.canManage
        ? { groupId: admission.conversationId, manage: '1' }
        : { admissionId: admission.id }),
    );
  }, [markAdmissionsRead, markFriendRowRead, router, scope]);

  const act = useCallback(async (notice: RequestNotice) => {
    if (!notice.action || busyIds.has(notice.id)) return;
    setBusyIds((ids) => new Set(ids).add(notice.id));
    try {
      if (notice.kind === 'friend') {
        const { activity, unreadActivityIds } = notice.source;
        await acceptFriendRequest(activity.requestId);
        if (!isCurrent()) return;
        firstPageRevisionRef.current.friends += 1;
        setActivities((list) => list.map((a) => (a.requestId === activity.requestId ? { ...a, requestState: 'ACCEPTED' } : a)));
        void markFriendRowRead(unreadActivityIds);
      } else {
        const updated = await actOnGroupAdmission(notice.source.id, notice.action);
        if (!isCurrent()) return;
        firstPageRevisionRef.current.groups += 1;
        setGroupPage((page) => ({ ...page, items: page.items.map((a) => (a.id === updated.id ? { ...a, ...updated } : a)) }));
        if (notice.unread) markAdmissionsRead([notice.source.id]);
      }
    } catch (error) {
      reportHandledFailure('notificationCenter', 'acceptRequest', error);
      if (!isCurrent()) return;
      Alert.alert(t('groupAdmission.actionFailed'), getApiErrorMessage(error, t('contacts.friendActivity.handleError')));
      void reload();
    } finally {
      if (liveRef.current) setBusyIds((ids) => { const next = new Set(ids); next.delete(notice.id); return next; });
    }
  }, [busyIds, isCurrent, markAdmissionsRead, markFriendRowRead, reload, t]);

  /** 「全部已读」顺带把申请行的红点也清掉。 */
  const markAllRead = useCallback(() => {
    const friendIds = activities.filter((a) => !a.readAt).map((a) => a.id);
    void markFriendRowRead(friendIds);
    markAdmissionsRead(groupPage.items.filter((a) => (a.unreadCount ?? 0) > 0).map((a) => a.id));
  }, [activities, groupPage.items, markAdmissionsRead, markFriendRowRead]);

  return { notices, busyIds, reload, loadMoreGroups, hasMoreGroups: groupCursor !== null, groupPageState, open, act, markAllRead };
}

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
  type GroupAdmissionDetail,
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
  const [admissions, setAdmissions] = useState<GroupAdmissionDetail[]>(
    () => readGroupAdmissionsSnapshot(sessionEpoch, undefined, groupOrCircleMutatedSince)?.items ?? [],
  );
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(new Set());
  const liveRef = useRef(true);
  useEffect(() => {
    liveRef.current = true;
    return () => { liveRef.current = false; };
  }, []);
  // 只认最新列表。行内操作成功时，连提交期间发出的请求也要作废。
  const reloadGenRef = useRef(0);
  const isCurrent = useCallback(
    () => liveRef.current && useAuthStore.getState().sessionEpoch === sessionEpoch,
    [sessionEpoch],
  );

  const reload = useCallback(async () => {
    if (!enabled) return;
    const gen = ++reloadGenRef.current;
    const startedAt = Date.now();
    const revision = getPageSnapshotRevision();
    const [friends, groups] = await Promise.allSettled([fetchFriendActivities(), fetchGroupAdmissions()]);
    const latest = isCurrent() && gen === reloadGenRef.current;
    if (friends.status === 'fulfilled') {
      writeFriendActivitiesCache(sessionEpoch, friends.value, startedAt, revision);
      if (latest) setActivities(friends.value);
    } else reportHandledFailure('notificationCenter', 'loadFriendRequests', friends.reason);
    if (groups.status === 'fulfilled') {
      writeGroupAdmissionsSnapshot(sessionEpoch, undefined, groups.value, startedAt, revision);
      if (latest) setAdmissions(groups.value.items);
    } else reportHandledFailure('notificationCenter', 'loadGroupRequests', groups.reason);
  }, [enabled, isCurrent, sessionEpoch]);

  useFocusEffect(useCallback(() => { void reload(); }, [reload]));
  const firstKey = useRef(refreshKey);
  useEffect(() => {
    if (firstKey.current === refreshKey) return;
    firstKey.current = refreshKey;
    void reload();
  }, [refreshKey, reload]);

  const notices = useMemo(
    () => (enabled ? buildRequestNotices(activities, admissions, viewerId, t) : []),
    [activities, admissions, enabled, t, viewerId],
  );

  const markFriendRowRead = useCallback(async (ids: string[]) => {
    if (ids.length === 0) return;
    const readIds = await markFriendActivitiesRead(ids);
    if (!isCurrent()) return;
    setActivities((list) => list.map((a) => (readIds.includes(a.id) ? { ...a, readAt: nowIso() } : a)));
  }, [isCurrent]);

  const markAdmissionsRead = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    setAdmissions((list) => list.map((a) => (ids.includes(a.id) ? { ...a, unreadCount: 0 } : a)));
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
        reloadGenRef.current += 1;
        setActivities((list) => list.map((a) => (a.requestId === activity.requestId ? { ...a, requestState: 'ACCEPTED' } : a)));
        void markFriendRowRead(unreadActivityIds);
      } else {
        const updated = await actOnGroupAdmission(notice.source.id, notice.action);
        if (!isCurrent()) return;
        reloadGenRef.current += 1;
        setAdmissions((list) => list.map((a) => (a.id === updated.id ? { ...a, ...updated } : a)));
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
    markAdmissionsRead(admissions.filter((a) => (a.unreadCount ?? 0) > 0).map((a) => a.id));
  }, [activities, admissions, markAdmissionsRead, markFriendRowRead]);

  return { notices, busyIds, reload, open, act, markAllRead };
}

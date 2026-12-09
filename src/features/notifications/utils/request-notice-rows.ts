import type { TFunction } from 'i18next';
import type { FriendActivity, FriendActivityType } from '@/services/api/friends';
import type { GroupAdmissionDetail } from '@/services/api/group-admissions';
import {
  buildFriendActivityInboxRows,
  canHandleFriendActivity,
  getFriendActivityDisplayName,
  type FriendActivityInboxRow,
} from '@/features/contacts/friend-activities';
import { groupAdmissionActions } from '@/features/groups/admission-actions';
import { getGroupAdmissionRelationship } from '@/features/groups/admission-copy';

/** 行上直接点的那一个按钮:好友申请 / 群邀请是「接受」,管理员审批是「同意」。 */
export type RequestNoticeAction = 'accept' | 'approve';

interface RequestNoticeBase {
  id: string;
  title: string;
  avatarUrl: string | null;
  /** 发生了什么,不重复名字(名字就在标题上)。 */
  summary: string;
  /** 对方附带的话:好友申请的留言、入群申请的理由。 */
  note: string | null;
  createdAt: string;
  unread: boolean;
  action: RequestNoticeAction | null;
  /** 已经有结果时的短状态(已添加 / 已加入 / 已过期…);可处理时为 null,显示按钮。 */
  status: string | null;
}

export type RequestNotice =
  | (RequestNoticeBase & { kind: 'friend'; userId: string; source: FriendActivityInboxRow })
  | (RequestNoticeBase & { kind: 'group'; source: GroupAdmissionDetail });

const FRIEND_SUMMARY_KEY: Record<FriendActivityType, string> = {
  REQUEST_RECEIVED: 'received',
  REQUEST_SENT: 'sent',
  REQUEST_ACCEPTED_BY_OTHER: 'acceptedByOther',
  REQUEST_REJECTED_BY_OTHER: 'rejectedByOther',
  REQUEST_ACCEPTED_BY_ME: 'acceptedByMe',
  REQUEST_REJECTED_BY_ME: 'rejectedByMe',
  REQUEST_WITHDRAWN_BY_OTHER: 'withdrawnByOther',
};

function friendStatus(activity: FriendActivity, t: TFunction): string | null {
  switch (activity.requestState) {
    case 'PENDING':
      return activity.type === 'REQUEST_RECEIVED' ? null : t('notifications.notice.request.status.waiting');
    case 'ACCEPTED':
      return t('notifications.notice.request.status.added');
    case 'REJECTED':
      return t('notifications.notice.request.status.rejected');
    case 'WITHDRAWN':
      return t('notifications.notice.request.status.withdrawn');
  }
}

function mapFriendRow(row: FriendActivityInboxRow, t: TFunction): RequestNotice {
  const { activity } = row;
  const summaryKey = FRIEND_SUMMARY_KEY[activity.type] ?? 'other';
  const action = canHandleFriendActivity(activity) ? 'accept' : null;
  return {
    kind: 'friend',
    id: `friend:${activity.counterparty.id || activity.counterparty.accountId}`,
    userId: activity.counterparty.id,
    title: getFriendActivityDisplayName(activity),
    avatarUrl: activity.counterparty.avatarUrl,
    summary: t(`notifications.notice.request.friend.${summaryKey}`),
    note: activity.messageSnapshot?.trim() || null,
    createdAt: activity.createdAt,
    unread: row.unreadActivityIds.length > 0,
    action,
    status: action ? null : friendStatus(activity, t),
    source: row,
  };
}

function groupSummary(admission: GroupAdmissionDetail, viewerId: string | undefined, t: TFunction) {
  if (admission.kind === 'INVITE') return getGroupAdmissionRelationship(admission, viewerId, t);
  return admission.isApplicant || admission.applicantId === viewerId
    ? t('notifications.notice.request.group.appliedByMe')
    : t('notifications.notice.request.group.applied', { name: admission.applicantName });
}

function mapAdmission(
  admission: GroupAdmissionDetail,
  viewerId: string | undefined,
  t: TFunction,
): RequestNotice {
  const action = groupAdmissionActions(admission).find(
    (a): a is RequestNoticeAction => a === 'accept' || a === 'approve',
  ) ?? null;
  return {
    kind: 'group',
    id: `group:${admission.id}`,
    title: admission.group.name || t('groupAdmission.unavailable'),
    avatarUrl: admission.group.avatarUrl,
    summary: groupSummary(admission, viewerId, t),
    note: admission.kind === 'INVITE' ? null : admission.reason?.trim() || null,
    createdAt: admission.updatedAt ?? admission.createdAt,
    unread: (admission.unreadCount ?? 0) > 0,
    action,
    status: action ? null : t(`notifications.notice.request.groupStatus.${admission.status}`),
    source: admission,
  };
}

/**
 * 「通知 · 好友/群聊」里的申请行:好友动态按人合并成一行(同「新的朋友」),入群邀请 / 申请
 * 每条一行。按时间倒序。
 */
export function buildRequestNotices(
  activities: readonly FriendActivity[],
  admissions: readonly GroupAdmissionDetail[],
  viewerId: string | undefined,
  t: TFunction,
): RequestNotice[] {
  return [
    ...buildFriendActivityInboxRows([...activities]).map((row) => mapFriendRow(row, t)),
    ...admissions.map((a) => mapAdmission(a, viewerId, t)),
  ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

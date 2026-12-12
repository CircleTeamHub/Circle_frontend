import { act, renderHook, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { useNoticeRequests } from './use-notice-requests';
import { acceptFriendRequest, fetchFriendActivities, type FriendActivity } from '@/services/api/friends';
import {
  actOnGroupAdmission,
  fetchGroupAdmissions,
  markGroupAdmissionSeen,
  type GroupAdmissionDetail,
} from '@/services/api/group-admissions';
import { markFriendActivitiesRead } from '@/features/contacts/utils/mark-friend-activities-read';

const mockRouter = { push: jest.fn() };
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual('react');
  return { useRouter: () => mockRouter, useFocusEffect: (cb: () => void) => useEffect(cb, [cb]) };
});
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, opts?: { name?: string }) => (opts?.name ? `${key}:${opts.name}` : key) }),
}));
jest.mock('@/i18n', () => ({ t: (key: string) => key }));
jest.mock('@/stores/authStore', () => {
  const { create } = jest.requireActual('zustand');
  return { useAuthStore: create(() => ({ user: { id: 'me' }, sessionEpoch: 1 })) };
});
jest.mock('@/services/api/friends', () => ({
  acceptFriendRequest: jest.fn(),
  fetchFriendActivities: jest.fn(),
  friendsMutatedSince: () => false,
}));
jest.mock('@/services/api/group-admissions', () => ({
  actOnGroupAdmission: jest.fn(),
  fetchGroupAdmissions: jest.fn(),
  markGroupAdmissionSeen: jest.fn(),
  refreshGroupAdmissionUnread: jest.fn(),
}));
jest.mock('@/features/contacts/utils/mark-friend-activities-read', () => ({
  markFriendActivitiesRead: jest.fn(async (ids: string[]) => ids),
}));
jest.mock('@/features/contacts/friend-activities-cache', () => ({
  readFriendActivitiesCache: () => null,
  writeFriendActivitiesCache: jest.fn(),
}));
jest.mock('@/features/groups/group-admissions-cache', () => ({
  readGroupAdmissionsSnapshot: () => null,
  writeGroupAdmissionsSnapshot: jest.fn(),
}));
jest.mock('@/storage/page-snapshots', () => ({ getPageSnapshotRevision: () => 0 }));
jest.mock('@/observability/report-failure', () => ({ reportHandledFailure: jest.fn() }));
jest.mock('@/services/api/errors', () => ({ getApiErrorMessage: (_e: unknown, fallback: string) => fallback }));

const activity = (overrides: Partial<FriendActivity> = {}): FriendActivity => ({
  id: 'act-1',
  type: 'REQUEST_RECEIVED',
  requestId: 'req-1',
  requestState: 'PENDING',
  messageSnapshot: '我是詹姆斯',
  readAt: null,
  createdAt: '2026-11-29T10:00:00.000Z',
  counterparty: { id: 'u1', accountId: 'james', nickname: '詹姆斯', avatarUrl: null, avatarFrameAppearance: null },
  ...overrides,
});

const admission = (overrides: Partial<GroupAdmissionDetail> = {}): GroupAdmissionDetail => ({
  id: 'adm-1',
  conversationId: 'conv-1',
  applicantId: 'me',
  inviterId: 'u2',
  kind: 'INVITE',
  status: 'INVITED',
  reason: '',
  expiresAt: '2026-12-10T00:00:00.000Z',
  acceptedAt: null,
  createdAt: '2026-11-28T10:00:00.000Z',
  unreadCount: 1,
  group: {
    id: 'conv-1', name: '上海普陀区', avatarUrl: null, memberCount: 3, isMember: false,
    canManage: false, cardJoinEnabled: true, joinApprovalRequired: false, admission: null,
  },
  applicantName: '我',
  inviterName: '玫瑰刺',
  isApplicant: true,
  ...overrides,
});

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(fetchFriendActivities).mockResolvedValue([activity()]);
  jest.mocked(fetchGroupAdmissions).mockResolvedValue({ items: [admission()], nextCursor: null });
});

async function renderLoaded(enabled = true) {
  const view = renderHook(() => useNoticeRequests(enabled, 'messages', 0));
  if (enabled) {
    await act(async () => { await Promise.resolve(); });
    expect(view.result.current.notices).toHaveLength(2);
  }
  return view;
}

test('lists pending friend and group requests newest first with an inline action', async () => {
  const { result } = await renderLoaded();
  const [friend, group] = result.current.notices;
  expect(friend).toMatchObject({
    id: 'friend:u1', title: '詹姆斯', note: '我是詹姆斯', action: 'accept', status: null, unread: true,
    summary: 'notifications.notice.request.friend.received',
  });
  expect(group).toMatchObject({ id: 'group:adm-1', title: '上海普陀区', action: 'accept', unread: true });
});

test('stays idle on tabs that do not show requests', async () => {
  const { result } = await renderLoaded(false);
  expect(fetchFriendActivities).not.toHaveBeenCalled();
  expect(result.current.notices).toEqual([]);
});

test('loads older group requests with their cursor and keeps the first page', async () => {
  jest.mocked(fetchGroupAdmissions)
    .mockResolvedValueOnce({ items: [admission()], nextCursor: 'older-groups' })
    .mockResolvedValueOnce({ items: [admission({ id: 'adm-2' })], nextCursor: null });
  const { result } = await renderLoaded();

  await act(async () => { await result.current.loadMoreGroups(); });

  expect(fetchGroupAdmissions).toHaveBeenLastCalledWith('older-groups');
  expect(result.current.notices.map((notice) => notice.id)).toEqual(['friend:u1', 'group:adm-1', 'group:adm-2']);
  await act(async () => { await result.current.loadMoreGroups(); });
  expect(fetchGroupAdmissions).toHaveBeenCalledTimes(2);
});

test.each(['friend', 'group'] as const)('accepting a %s request keeps an older group page in flight', async (kind) => {
  let finishPage!: (page: Awaited<ReturnType<typeof fetchGroupAdmissions>>) => void;
  jest.mocked(fetchGroupAdmissions)
    .mockResolvedValueOnce({ items: [admission()], nextCursor: 'older-groups' })
    .mockReturnValueOnce(new Promise((resolve) => { finishPage = resolve; }));
  jest.mocked(acceptFriendRequest).mockResolvedValueOnce(undefined);
  jest.mocked(actOnGroupAdmission).mockResolvedValueOnce(admission({ status: 'JOINED', unreadCount: 0 }));
  jest.mocked(markGroupAdmissionSeen).mockResolvedValueOnce(undefined);
  const { result } = await renderLoaded();
  const acted = result.current.notices.find((notice) => notice.kind === kind)!;

  act(() => { void result.current.loadMoreGroups(); });
  await act(async () => { await result.current.act(acted); });
  await act(async () => { finishPage({ items: [admission(), admission({ id: 'adm-2' })], nextCursor: null }); });

  expect(result.current.notices.map((notice) => notice.id)).toEqual(['friend:u1', 'group:adm-1', 'group:adm-2']);
  expect(result.current.notices.find((notice) => notice.id === acted.id)?.action).toBeNull();
  expect(result.current.hasMoreGroups).toBe(false);
});

test('a failed group page can be retried without reloading the first page', async () => {
  jest.mocked(fetchGroupAdmissions)
    .mockResolvedValueOnce({ items: [admission()], nextCursor: 'older-groups' })
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ items: [admission({ id: 'adm-2' })], nextCursor: null });
  const { result } = await renderLoaded();

  await act(async () => { await result.current.loadMoreGroups(); });
  expect(result.current.groupPageState).toBe('failed');
  await act(async () => { await result.current.loadMoreGroups(); });
  expect(fetchGroupAdmissions).toHaveBeenCalledTimes(2);

  await act(async () => { await result.current.loadMoreGroups(true); });
  expect(fetchGroupAdmissions).toHaveBeenLastCalledWith('older-groups');
  expect(result.current.notices).toHaveLength(3);
  expect(result.current.groupPageState).toBe('idle');
});

test('accepting a friend request flips the row to added and marks it read', async () => {
  jest.mocked(acceptFriendRequest).mockResolvedValue(undefined);
  const { result } = await renderLoaded();
  await act(async () => { await result.current.act(result.current.notices[0]); });
  expect(acceptFriendRequest).toHaveBeenCalledWith('req-1');
  expect(markFriendActivitiesRead).toHaveBeenCalledWith(['act-1']);
  await waitFor(() => expect(result.current.notices[0]).toMatchObject({
    action: null, status: 'notifications.notice.request.status.added', unread: false,
  }));
});

test('a list request that was already in flight cannot undo an inline accept', async () => {
  jest.mocked(acceptFriendRequest).mockResolvedValue(undefined);
  const { result } = await renderLoaded();
  let finishStale!: (value: FriendActivity[]) => void;
  jest.mocked(fetchFriendActivities).mockReturnValueOnce(new Promise((r) => { finishStale = r; }));
  act(() => { void result.current.reload(); });
  await act(async () => { await result.current.act(result.current.notices[0]); });
  // 接受之前发出的旧列表晚到:里面还是待处理。
  await act(async () => { finishStale([activity()]); });
  expect(result.current.notices[0]).toMatchObject({ action: null, status: 'notifications.notice.request.status.added' });
});

test('a refresh started while accepting cannot undo a successful inline accept', async () => {
  let finishAccept!: () => void;
  jest.mocked(acceptFriendRequest).mockReturnValueOnce(new Promise((resolve) => { finishAccept = resolve; }));
  const { result } = await renderLoaded();
  act(() => { void result.current.act(result.current.notices[0]); });

  let finishRefresh!: (value: FriendActivity[]) => void;
  jest.mocked(fetchFriendActivities).mockReturnValueOnce(new Promise((resolve) => { finishRefresh = resolve; }));
  act(() => { void result.current.reload(); });

  await act(async () => { finishAccept(); });
  expect(result.current.notices[0].action).toBeNull();
  await act(async () => { finishRefresh([activity()]); });

  expect(result.current.notices[0]).toMatchObject({ action: null, status: 'notifications.notice.request.status.added' });
});

test('accepting a group invite shows the new status from the server', async () => {
  const joined = admission({ status: 'JOINED', unreadCount: 0 });
  jest.mocked(actOnGroupAdmission).mockResolvedValue(joined);
  jest.mocked(markGroupAdmissionSeen).mockResolvedValue(undefined);
  const { result } = await renderLoaded();
  await act(async () => { await result.current.act(result.current.notices[1]); });
  expect(actOnGroupAdmission).toHaveBeenCalledWith('adm-1', 'accept');
  expect(result.current.notices[1]).toMatchObject({
    action: null, status: 'notifications.notice.request.groupStatus.JOINED',
  });
});

test('a failed accept tells the user and reloads instead of pretending it worked', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  jest.mocked(acceptFriendRequest).mockRejectedValue(new Error('boom'));
  const { result } = await renderLoaded();
  await act(async () => { await result.current.act(result.current.notices[0]); });
  expect(alert).toHaveBeenCalledWith('groupAdmission.actionFailed', 'contacts.friendActivity.handleError');
  expect(fetchFriendActivities).toHaveBeenCalledTimes(2);
  expect(result.current.notices[0].action).toBe('accept');
});

test('opening a row goes to its own detail in the same tab and clears its dot', async () => {
  jest.mocked(markGroupAdmissionSeen).mockResolvedValue(undefined);
  const { result } = await renderLoaded();
  act(() => { result.current.open(result.current.notices[0]); });
  expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: '/(tabs)/messages/new-friends/[id]', params: { id: 'act-1' } });
  act(() => { result.current.open(result.current.notices[1]); });
  expect(markGroupAdmissionSeen).toHaveBeenCalledWith('adm-1');
  await waitFor(() => expect(result.current.notices.every((n) => !n.unread)).toBe(true));
});

test('mark all read clears both kinds of request', async () => {
  jest.mocked(markGroupAdmissionSeen).mockResolvedValue(undefined);
  const { result } = await renderLoaded();
  act(() => { result.current.markAllRead(); });
  expect(markFriendActivitiesRead).toHaveBeenCalledWith(['act-1']);
  expect(markGroupAdmissionSeen).toHaveBeenCalledWith('adm-1');
  await waitFor(() => expect(result.current.notices.every((n) => !n.unread)).toBe(true));
});

import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import PostSignupsScreen from './PostSignupsScreen';
import { Alert } from 'react-native';
import { fetchMyPostSignups, fetchMyPlazaPost, submitPostCollaborationRecognitions, updateMyPlazaPost } from '@/services/api/plaza';
import { ensureDirectConversation } from '@/chat-core/client';
import type { CirclePlazaPost, PostSignupItem } from '@/types';
import { reportHandledFailure } from '@/observability/report-failure';

jest.mock('react-native', () => {
  const ReactModule = jest.requireActual<typeof import('react')>('react');
  const actual = jest.requireActual<typeof import('react-native')>('react-native');
  return new Proxy(actual, { get(target, property, receiver) {
    if (property !== 'FlatList') return Reflect.get(target, property, receiver);
    return ({ onRefresh, refreshing, ListHeaderComponent, ListEmptyComponent, data, renderItem }: { onRefresh: () => void; refreshing: boolean; ListHeaderComponent: React.ReactNode; ListEmptyComponent: React.ReactNode; data: PostSignupItem[]; renderItem: (args: { item: PostSignupItem }) => React.ReactNode }) =>
      ReactModule.createElement(actual.View, null,
        ReactModule.createElement(actual.Pressable, { testID: 'list-refresh', onPress: onRefresh, accessibilityState: { busy: refreshing } }),
        ListHeaderComponent,
        ...data.map((item) => ReactModule.createElement(ReactModule.Fragment, { key: item.userId }, renderItem({ item }))),
        data.length === 0 ? ListEmptyComponent : null);
  } });
});
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0 }) }));
let mockSearchParams: { postId?: string; title?: string } = { postId: 'post-1', title: 'Hike' };
jest.mock('expo-router', () => ({
  useRouter: () => ({ back: jest.fn(), push: jest.fn(), navigate: jest.fn() }),
  useSegments: () => ['(tabs)', 'discover', 'post-signups'],
  useLocalSearchParams: () => mockSearchParams,
  // The screen never regains focus in these tests, so a navigation lock stays held.
  useFocusEffect: jest.fn(),
}));
const mockTranslate = (key: string) => key;
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockTranslate }) }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('@/theme', () => ({
  Spacing: { xs: 4, sm: 8, md: 16, lg: 24, xl: 32 },
  useTheme: () => ({ colors: { background: '#fff', surface: '#fff', surfaceBorder: '#eee', text: '#111', textSecondary: '#666', iconAccent: '#6366F1' } }),
}));
jest.mock('@/components/ui/avatar', () => ({ Avatar: () => null }));
jest.mock('@/components/ui/member-name', () => ({ MemberName: ({ name }: { name: string }) => {
  const { Text } = jest.requireActual('react-native');
  return <Text>{name}</Text>;
} }));
jest.mock('@/components/ui/divider', () => ({ Divider: () => null }));
jest.mock('@/components/ui/user-icon-row', () => ({ UserIconRow: () => null }));
jest.mock('@/features/discover/components/plaza-post-card', () => ({
  PlazaPostCard: ({ post, onEdit }: { post: CirclePlazaPost; onEdit: () => void }) => {
    const { Pressable, Text } = jest.requireActual<typeof import('react-native')>('react-native');
    return <><Text>{post.content}</Text><Pressable testID="edit-post" onPress={onEdit} /></>;
  },
}));
jest.mock('@/features/discover/store/use-discover-store', () => ({
  useDiscoverStore: { getState: () => ({ updatePlazaPostContent: jest.fn() }) },
}));
jest.mock('@/services/api/plaza', () => ({
  fetchMyPostSignups: jest.fn(),
  fetchMyPlazaPost: jest.fn(),
  updateMyPlazaPost: jest.fn(),
  markMyPostSignupsRead: jest.fn(),
  submitPostCollaborationRecognitions: jest.fn(),
}));
jest.mock('@/services/api/errors', () => ({ getApiErrorMessage: (_: unknown, fallback: string) => fallback }));
jest.mock('@/chat-core/client', () => ({ ensureDirectConversation: jest.fn() }));
jest.mock('@/features/chat/store/use-pending-chat-card-store', () => ({
  usePendingChatCardStore: (select: (state: { setPending: () => void }) => unknown) => select({ setPending: jest.fn() }),
}));
jest.mock('@/features/notifications/store/use-notification-center-store', () => ({
  useNotificationCenterStore: { getState: () => ({ markPostSignupsSeenLocal: jest.fn(), updateSignupPostExcerpt: jest.fn() }) },
}));
jest.mock('@/features/notifications/utils/seen-target', () => ({ markMatchingTargetNotificationsRead: jest.fn() }));
jest.mock('@/stores/tabBadgeStore', () => ({ useTabBadgeStore: { getState: () => ({ signupUnread: 0, setSignupUnread: jest.fn() }) } }));
jest.mock('@/stores/authStore', () => ({ useAuthStore: { getState: () => ({ sessionEpoch: 1 }) } }));
jest.mock('@/observability/report-failure', () => ({ reportHandledFailure: jest.fn() }));
jest.mock('@/components/ui/badge', () => {
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return { Badge: ({ count }: { count: number }) => <Text testID="unread-badge">{count}</Text> };
});
let mockChatConversations: { id: string; type: string; peer?: { id: string }; preview: string; unreadCount: number }[] = [];
jest.mock('@/hooks/use-screen-live', () => ({ useScreenLive: () => true }));
jest.mock('@/chat-core/store', () => {
  const getState = () => ({ conversations: mockChatConversations });
  return {
    useChatStore: Object.assign((select: (state: { conversations: unknown[] }) => unknown) => select(getState()), {
      getState,
      subscribe: () => () => {},
    }),
  };
});
jest.mock('@/chat-core/mappers', () => ({
  mapChatConversationToUI: (dto: { id: string; preview: string; unreadCount: number }) => ({
    id: dto.id, message: dto.preview, time: '10:30', unreadCount: dto.unreadCount,
  }),
}));

type SignupsResult = Awaited<ReturnType<typeof fetchMyPostSignups>>;

beforeEach(() => {
  mockChatConversations = [];
  jest.mocked(ensureDirectConversation).mockReset();
  jest.mocked(fetchMyPostSignups).mockReset();
  jest.mocked(fetchMyPlazaPost).mockReset().mockReturnValue(new Promise(() => {}));
  jest.mocked(updateMyPlazaPost).mockReset();
  jest.mocked(submitPostCollaborationRecognitions).mockReset();
});

const busy = () => screen.getByTestId('list-refresh').props.accessibilityState.busy;

test('shows the authored post above its signers and updates the same post after editing', async () => {
  jest.mocked(fetchMyPlazaPost).mockResolvedValue({ id: 'post-1', content: 'Original hiking plans' } as CirclePlazaPost);
  jest.mocked(fetchMyPostSignups).mockResolvedValue({ items: [signup('Alice')], recognitionOpen: false });
  jest.mocked(updateMyPlazaPost).mockResolvedValue(undefined);
  render(<PostSignupsScreen />);

  expect(await screen.findByText('Original hiking plans')).toBeTruthy();
  expect(screen.getByText('Alice')).toBeTruthy();
  fireEvent.press(screen.getByTestId('edit-post'));
  fireEvent.changeText(screen.getByDisplayValue('Original hiking plans'), 'Updated hiking plans');
  fireEvent.press(screen.getByText('common.save'));

  expect(await screen.findByText('Updated hiking plans')).toBeTruthy();
  expect(updateMyPlazaPost).toHaveBeenCalledWith('post-1', 'Updated hiking plans');
  expect(screen.getByText('Alice')).toBeTruthy();
});

// iOS 上把 refreshing 设成 true 会把整张列表往下推一截转圈、加载完再弹回去,
// 看起来就是「报名名单从下往上弹」。打开页面的自动加载不能驱动下拉刷新控件。
test('opening the signer list loads without driving the pull-to-refresh control', async () => {
  const first = deferred<SignupsResult>();
  jest.mocked(fetchMyPostSignups).mockReturnValueOnce(first.promise);
  render(<PostSignupsScreen />);
  expect(fetchMyPostSignups).toHaveBeenCalledWith('post-1');
  expect(busy()).toBe(false);
  expect(screen.getByTestId('post-signups-loading')).toBeTruthy();
  // 还没拉到数据时不能先闪一下「还没有人报名」。
  expect(screen.queryByText('notifications.signupMgmt.noSigners')).toBeNull();
  await act(async () => { first.resolve({ items: [signup('Alice')], recognitionOpen: false }); });
  expect(screen.getByText('Alice')).toBeTruthy();
  expect(screen.queryByTestId('post-signups-loading')).toBeNull();
  expect(busy()).toBe(false);
});

test('pulling to refresh the signer list shows the refresh control until it settles', async () => {
  const pulled = deferred<SignupsResult>();
  jest.mocked(fetchMyPlazaPost).mockResolvedValue({ id: 'post-1', content: 'Hike' } as CirclePlazaPost);
  jest.mocked(fetchMyPostSignups)
    .mockResolvedValueOnce({ items: [signup('Alice')], recognitionOpen: false })
    .mockReturnValueOnce(pulled.promise);
  render(<PostSignupsScreen />);
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByText('Alice')).toBeTruthy();
  fireEvent.press(screen.getByTestId('list-refresh'));
  expect(busy()).toBe(true);
  await act(async () => { pulled.resolve({ items: [signup('Alice')], recognitionOpen: false }); });
  expect(busy()).toBe(false);
});

test('signers read like the messages list: last chat line, time and unread, and the row opens the chat', async () => {
  mockChatConversations = [
    { id: 'dm-alice', type: 'DIRECT', peer: { id: 'user-Alice' }, preview: '几点集合？', unreadCount: 2 },
    // A group chat with the same person must not be mistaken for the direct chat.
    { id: 'group-x', type: 'GROUP', peer: { id: 'user-Bob' }, preview: '群消息', unreadCount: 5 },
  ];
  jest.mocked(ensureDirectConversation).mockResolvedValue({ conversationID: 'dm-alice' } as never);
  jest.mocked(fetchMyPostSignups).mockResolvedValueOnce({ items: [signup('Alice'), signup('Bob')], recognitionOpen: false });
  render(<PostSignupsScreen />);
  await act(async () => { await Promise.resolve(); });

  expect(screen.getByText('几点集合？')).toBeTruthy();
  expect(screen.getByText('10:30')).toBeTruthy();
  expect(screen.getByTestId('unread-badge')).toHaveTextContent('2');
  // Never chatted yet: the preview falls back to when they signed up.
  expect(screen.getByText('notifications.signupMgmt.signedAt')).toBeTruthy();
  expect(screen.queryByText('群消息')).toBeNull();

  await act(async () => { fireEvent.press(screen.getByText('几点集合？')); });
  expect(ensureDirectConversation).toHaveBeenCalledWith('user-Alice');
});

test('after the activity ends each signer row has its own thumbs-up; the row still opens the chat', async () => {
  jest.mocked(ensureDirectConversation).mockResolvedValue({ conversationID: 'dm-bob' } as never);
  jest.mocked(submitPostCollaborationRecognitions).mockResolvedValue({ count: 1 } as never);
  jest.mocked(fetchMyPostSignups)
    .mockResolvedValueOnce({ items: [signup('Alice'), signup('Bob')], recognitionOpen: true })
    .mockResolvedValue({ items: [{ ...signup('Alice'), recognized: true }, signup('Bob')], recognitionOpen: true });
  render(<PostSignupsScreen />);
  await act(async () => { await Promise.resolve(); });

  await act(async () => { fireEvent.press(screen.getByText('Bob')); });
  expect(ensureDirectConversation).toHaveBeenCalledWith('user-Bob');
  expect(screen.getByText('notifications.signupMgmt.recognitionRemaining')).toBeTruthy();

  // 一下就点上,不再进选人弹层。
  await act(async () => { fireEvent.press(screen.getByTestId('signup-like-user-Alice')); });
  expect(submitPostCollaborationRecognitions).toHaveBeenCalledWith('post-1', ['user-Alice']);
  expect(ensureDirectConversation).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(screen.getByTestId('signup-like-user-Alice').props.accessibilityState).toMatchObject({ selected: true, disabled: true }));
  expect(screen.getByTestId('signup-like-user-Bob').props.accessibilityState).toMatchObject({ selected: false, disabled: false });
});

test('no thumbs-up while the activity is still running', async () => {
  jest.mocked(fetchMyPostSignups).mockResolvedValue({ items: [signup('Alice')], recognitionOpen: false });
  render(<PostSignupsScreen />);
  await act(async () => { await Promise.resolve(); });
  expect(screen.queryByTestId('signup-like-user-Alice')).toBeNull();
});

test('once three are liked the rest are locked but the liked ones still show', async () => {
  const liked = (name: string) => ({ ...signup(name), recognized: true });
  jest.mocked(fetchMyPostSignups).mockResolvedValue({
    items: [liked('A'), liked('B'), liked('C'), signup('D')], recognitionOpen: false,
  });
  render(<PostSignupsScreen />);
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByTestId('signup-like-user-A').props.accessibilityState).toMatchObject({ selected: true });
  expect(screen.getByTestId('signup-like-user-D').props.accessibilityState).toMatchObject({ selected: false, disabled: true });
  expect(screen.getByText('notifications.signupMgmt.recognitionFull')).toBeTruthy();
});

test('tapping a liked or locked thumb does nothing and never opens the chat', async () => {
  const liked = (name: string) => ({ ...signup(name), recognized: true });
  jest.mocked(fetchMyPostSignups).mockResolvedValue({
    items: [liked('A'), liked('B'), liked('C'), signup('D')], recognitionOpen: false,
  });
  render(<PostSignupsScreen />);
  await act(async () => { await Promise.resolve(); });
  await act(async () => { fireEvent.press(screen.getByTestId('signup-like-user-A')); });
  await act(async () => { fireEvent.press(screen.getByTestId('signup-like-user-D')); });
  expect(submitPostCollaborationRecognitions).not.toHaveBeenCalled();
  expect(ensureDirectConversation).not.toHaveBeenCalled();
});

test('a second like while the first is still sending is sent too, not dropped', async () => {
  const first = deferredLike();
  jest.mocked(submitPostCollaborationRecognitions)
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce({ count: 1 } as never);
  jest.mocked(fetchMyPostSignups).mockResolvedValue({ items: [signup('Alice'), signup('Bob')], recognitionOpen: true });
  render(<PostSignupsScreen />);
  await act(async () => { await Promise.resolve(); });

  await act(async () => { fireEvent.press(screen.getByTestId('signup-like-user-Alice')); });
  await act(async () => { fireEvent.press(screen.getByTestId('signup-like-user-Bob')); });
  expect(submitPostCollaborationRecognitions).toHaveBeenNthCalledWith(1, 'post-1', ['user-Alice']);
  expect(submitPostCollaborationRecognitions).toHaveBeenNthCalledWith(2, 'post-1', ['user-Bob']);
  // 两个在途也占名额:3 - 2 = 1。
  expect(screen.getByText('notifications.signupMgmt.recognitionRemaining')).toBeTruthy();
  await act(async () => { first.resolve({ count: 1 } as never); });
});

test('an older refresh cannot undo the latest recognition results', async () => {
  const olderRefresh = deferred<SignupsResult>();
  const alice = signup('Alice');
  const bob = signup('Bob');
  const likedAlice = { ...alice, recognized: true };
  const likedBob = { ...bob, recognized: true };
  jest.mocked(submitPostCollaborationRecognitions).mockResolvedValue({ count: 1 } as never);
  jest.mocked(fetchMyPostSignups)
    .mockResolvedValueOnce({ items: [alice, bob], recognitionOpen: true })
    .mockReturnValueOnce(olderRefresh.promise)
    .mockResolvedValueOnce({ items: [likedAlice, likedBob], recognitionOpen: false });
  render(<PostSignupsScreen />);
  await act(async () => { await Promise.resolve(); });

  await act(async () => { fireEvent.press(screen.getByTestId('signup-like-user-Alice')); });
  await act(async () => { fireEvent.press(screen.getByTestId('signup-like-user-Bob')); });
  expect(screen.getByTestId('signup-like-user-Bob').props.accessibilityState.selected).toBe(true);

  await act(async () => { olderRefresh.resolve({ items: [likedAlice, bob], recognitionOpen: true }); });

  expect(screen.getByTestId('signup-like-user-Bob').props.accessibilityState.selected).toBe(true);
  expect(screen.getByText('notifications.signupMgmt.recognitionFull')).toBeTruthy();
});

function deferredLike() {
  let resolve!: (value: never) => void;
  const promise = new Promise<never>((r) => { resolve = r; });
  return { promise, resolve };
}

test('a failed like is reported, explained, and the row stays unliked', async () => {
  const failure = new Error('offline');
  jest.mocked(submitPostCollaborationRecognitions).mockRejectedValue(failure);
  jest.mocked(fetchMyPostSignups).mockResolvedValue({ items: [signup('Alice')], recognitionOpen: true });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  render(<PostSignupsScreen />);
  await act(async () => { await Promise.resolve(); });

  await act(async () => { fireEvent.press(screen.getByTestId('signup-like-user-Alice')); });

  expect(reportHandledFailure).toHaveBeenCalledWith('postSignups', 'submitRecognitions', failure);
  expect(alert).toHaveBeenCalledWith('notifications.signupMgmt.recognitionFailedTitle', expect.any(String));
  expect(screen.getByTestId('signup-like-user-Alice').props.accessibilityState).toMatchObject({ selected: false });
  alert.mockRestore();
});

test('tapping a signer twice opens the chat once and stages no opener', async () => {
  jest.mocked(ensureDirectConversation).mockResolvedValue({ conversationID: 'dm-alice' } as never);
  jest.mocked(fetchMyPostSignups).mockResolvedValueOnce({ items: [signup('Alice')], recognitionOpen: false });
  render(<PostSignupsScreen />);
  await act(async () => { await Promise.resolve(); });

  // The second tap lands while the first jump's transition is still running.
  await act(async () => { fireEvent.press(screen.getByText('Alice')); });
  await act(async () => { fireEvent.press(screen.getByText('Alice')); });
  expect(ensureDirectConversation).toHaveBeenCalledTimes(1);
});

test('an empty signer list shows the empty text once loaded', async () => {
  jest.mocked(fetchMyPostSignups).mockResolvedValueOnce({ items: [], recognitionOpen: false });
  render(<PostSignupsScreen />);
  await act(async () => { await Promise.resolve(); });
  expect(screen.queryByTestId('post-signups-loading')).toBeNull();
  expect(screen.getByText('notifications.signupMgmt.noSigners')).toBeTruthy();
});

function signup(nickname: string): PostSignupItem {
  return {
    userId: `user-${nickname}`,
    accountId: nickname.toLowerCase(),
    nickname,
    avatarUrl: null,
    signedAt: '2026-11-07T10:00:00Z',
    seen: true,
    displayIcons: [],
    recognized: false,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

test('a link without a post id renders the screen instead of crashing', async () => {
  // 以前 post?.id === postId 在两边都是 undefined 时成立，拿空帖子去渲染卡片，
  // 读 post.expiresAt 直接崩到错误页。
  mockSearchParams = {};
  try {
    jest.mocked(fetchMyPostSignups).mockResolvedValueOnce({ items: [], recognitionOpen: false });
    expect(() => render(<PostSignupsScreen />)).not.toThrow();
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByTestId('router_error_retry')).toBeNull();
  } finally {
    mockSearchParams = { postId: 'post-1', title: 'Hike' };
  }
});

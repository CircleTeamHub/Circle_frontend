import React from 'react';
import { SectionList } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import SearchScreen from './SearchScreen';
import { searchAllChatMessagesLocalFirst } from '@/chat-core/api';
import { fetchFriends } from '@/services/api/friends';
import { fetchNotes } from '@/services/api/notes';

const mockPush = jest.fn();
const mockChatState = {
  conversationsSnapshotLoaded: true,
  conversations: [] as unknown[],
};
const mockReloadGate = { shouldSkip: () => false, markLoaded: jest.fn() };

jest.mock('expo-router', () => {
  const ReactModule = jest.requireActual<typeof import('react')>('react');
  return {
    useRouter: () => ({ push: mockPush, navigate: jest.fn() }),
    useSegments: () => ['(tabs)', 'messages', 'find'],
    useFocusEffect: (callback: () => void | (() => void)) => {
      ReactModule.useEffect(() => callback(), [callback]);
    },
  };
});
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('@/theme', () => ({
  Radius: { md: 8, xxl: 24 },
  Spacing: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 },
  Typography: { bodyRegular: {}, h3: {}, caption: {}, small: {} },
  useTheme: () => ({
    colors: {
      background: '#fff', surface: '#fff', surfaceBorder: '#eee', text: '#111',
      textSecondary: '#666', primary: '#00f', white: '#fff',
    },
  }),
}));
jest.mock('@/components/app/desktop-centered-column', () => ({
  DesktopCenteredColumn: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('@/components/ui/avatar', () => ({ Avatar: () => null }));
jest.mock('@/components/ui/group-chat-avatar', () => ({ GroupChatAvatar: () => null }));
jest.mock('@/components/ui/divider', () => ({ Divider: () => null }));
jest.mock('@/components/ui/nav-header', () => ({ NavHeader: () => null }));
jest.mock('@/components/ui/keyboard-dismiss', () => ({ keyboardDismissOnDragProps: {} }));
jest.mock('@/chat-core/api', () => ({
  loadChatConversations: jest.fn(() => Promise.resolve()),
  searchAllChatMessagesLocalFirst: jest.fn(),
}));
jest.mock('@/chat-core/mappers', () => ({
  mapChatConversationToUI: (conversation: unknown) => conversation,
  getChatMessagePreview: (message: { text: string }) => message.text,
}));
jest.mock('@/chat-core/store', () => ({
  useChatStore: Object.assign(
    (select: (state: typeof mockChatState) => unknown) => select(mockChatState),
    { getState: () => mockChatState },
  ),
}));
jest.mock('@/chat-core/conversation-selectors', () => ({
  selectConversations: (state: typeof mockChatState) => state.conversations,
}));
jest.mock('@/hooks/use-screen-live', () => ({ useScreenLive: () => true }));
jest.mock('@/hooks/use-desktop-split-layout', () => ({ useDesktopSplitLayout: () => false }));
jest.mock('@/hooks/use-store-while-active', () => ({
  useStoreWhileActive: (
    store: (select: (state: unknown) => unknown) => unknown,
    select: (state: unknown) => unknown,
  ) => store(select),
}));
jest.mock('@/hooks/use-focus-reload-gate', () => ({
  useFocusReloadGate: () => mockReloadGate,
}));
jest.mock('@/services/api/friends', () => ({
  fetchFriends: jest.fn(),
  friendsMutatedSince: () => false,
}));
jest.mock('@/services/api/notes', () => ({
  fetchNotes: jest.fn(),
  getCachedNotes: () => null,
}));
jest.mock('@/storage/page-snapshots', () => ({ readPageSnapshot: () => null }));
jest.mock('@/stores/friendActivityUnreadStore', () => ({
  useFriendActivityUnreadStore: (select: (state: { count: number }) => unknown) =>
    select({ count: 0 }),
}));
jest.mock('@/stores/authStore', () => {
  const state = { user: { id: 'me' }, sessionEpoch: 1 };
  return {
    useAuthStore: Object.assign(
      (select: (value: typeof state) => unknown) => select(state),
      { getState: () => state },
    ),
  };
});
jest.mock('@/observability/report-failure', () => ({ reportHandledFailure: jest.fn() }));

function conversation(id: string, name: string, conversationType: 'group' | 'private', sourceID = id) {
  return { id, name, conversationType, sourceID, message: '', time: '' };
}

function note(id: string, title: string, extra: Record<string, unknown> = {}) {
  return { id, title, contentPreview: null, city: null, locationLabel: null, ...extra };
}

async function search(text: string) {
  fireEvent.changeText(screen.getByPlaceholderText('search.globalPlaceholder'), text);
  // 正文检索有 250ms 防抖。
  await act(async () => {
    jest.advanceTimersByTime(300);
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  mockPush.mockClear();
  mockChatState.conversations = [
    conversation('c-friend', '阿明', 'private', 'u-friend'),
    conversation('c-stranger', '阿强', 'private', 'u-stranger'),
    conversation('c-group', '阿里巴巴群', 'group'),
    conversation('c-work', '工作群', 'group'),
  ];
  jest.mocked(fetchFriends).mockResolvedValue([
    { id: 'u-friend', nickname: '阿明', accountId: 'aming', remark: null },
  ] as never);
  jest.mocked(searchAllChatMessagesLocalFirst).mockResolvedValue([
    { id: 'm1', conversationId: 'c-work', text: '阿姨下午到' },
  ] as never);
  jest.mocked(fetchNotes).mockResolvedValue([
    note('n-title', '阿婆牛杂'),
    note('n-city', '好吃的', { city: '阿坝' }),
    note('n-miss', '别的'),
  ] as never);
});

afterEach(() => {
  jest.useRealTimers();
});

test('groups results into contacts, group chats, chat history and notes', async () => {
  render(<SearchScreen />);
  await search('阿');

  // 列表首屏只渲染前几行,分组和内容直接看交给 SectionList 的数据。
  const sections = screen.UNSAFE_getByType(SectionList).props.sections as {
    title: string;
    data: { kind: string; data: { id: string } }[];
  }[];
  expect(sections.map((section) => [section.title, section.data.map((item) => item.data.id)])).toEqual([
    // 好友按好友行出现,非好友的单聊也归联系人;好友自己的单聊不重复。
    ['search.sections.contacts', ['u-friend', 'c-stranger']],
    ['search.sections.groups', ['c-group']],
    // 群名不含关键词,但聊天记录命中。
    ['search.sections.chats', ['c-work']],
    // 笔记按标题、城市都能搜到。
    ['search.sections.notes', ['n-title', 'n-city']],
  ]);
  expect(screen.getByText('阿姨下午到')).toBeTruthy();
});

test('opening a note result stays in the current tab stack', async () => {
  render(<SearchScreen />);
  await search('牛杂');

  fireEvent.press(screen.getByText('阿婆牛杂'));
  expect(mockPush).toHaveBeenCalledWith({
    pathname: '/(tabs)/messages/notes/[id]',
    params: { id: 'n-title', ownerId: 'me' },
  });
});

test('a message hit opens the chat at the matched message', async () => {
  render(<SearchScreen />);
  await search('阿姨');

  fireEvent.press(screen.getByText('工作群'));
  expect(mockPush).toHaveBeenCalledWith(expect.objectContaining({
    pathname: '/(tabs)/messages/chat-detail',
    params: expect.objectContaining({ conversationID: 'c-work', searchedMsgID: 'm1' }),
  }));
});

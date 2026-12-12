import React from 'react';
import { Alert, type AlertButton } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import GroupAutoReplyScreen from './GroupAutoReplyScreen';
import { fetchGroupAutoMessages, replaceGroupAutoReplies } from '@/chat-core/api';
import type { ChatGroupAutoReplyRuleDto } from '@/chat-core/protocol';

const mockAuth = { sessionEpoch: 1, user: { id: 'me' } };

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ conversationID: 'group-1' }),
}));
jest.mock('@/stores/authStore', () => ({
  useAuthStore: Object.assign(
    (select: (state: unknown) => unknown) => select(mockAuth),
    { getState: () => mockAuth },
  ),
}));
jest.mock('@/chat-core/api', () => ({
  fetchGroupAutoMessages: jest.fn(),
  replaceGroupAutoReplies: jest.fn(),
}));
jest.mock('@/services/api/errors', () => ({
  getApiErrorMessage: (error: Error, fallback: string) => `mapped:${error.message}:${fallback}`,
}));
jest.mock('@/observability/report-failure', () => ({ reportHandledFailure: jest.fn() }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
// 与真实 react-i18next 一样返回稳定的 t,否则依赖 t 的加载回调每次渲染都会重拉。
const mockT = (key: string, options?: { defaultValue?: string } & Record<string, unknown>) =>
  (options?.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(options?.[name] ?? ''));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockT }) }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('@/theme', () => ({
  Radius: { sm: 8, md: 12, lg: 16, xl: 20, full: 999 },
  Spacing: { xs: 4, sm: 8, md: 16, lg: 24, xl: 32 },
  Typography: { body: {}, bodyRegular: {}, caption: {}, small: {}, h3: {} },
  useTheme: () => ({ colors: new Proxy({}, { get: () => '#123456' }) }),
}));
jest.mock('@/components/ui/bottom-sheet-modal', () => {
  const { ScrollView, TextInput } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    BottomSheetModal: ({ visible, children }: { visible: boolean; children: React.ReactNode }) =>
      visible ? <>{children}</> : null,
    BottomSheetScrollView: ScrollView,
    BottomSheetTextInput: TextInput,
  };
});
jest.mock('@/components/ui/nav-header', () => {
  const { Text, View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    NavHeader: ({ title, rightSlot }: { title: string; rightSlot?: React.ReactNode }) => (
      <View>
        <Text>{title}</Text>
        {rightSlot}
      </View>
    ),
  };
});

const fetchMock = fetchGroupAutoMessages as jest.MockedFunction<typeof fetchGroupAutoMessages>;
const replaceMock = replaceGroupAutoReplies as jest.MockedFunction<typeof replaceGroupAutoReplies>;

const REVISION = 'a'.repeat(64);
const NEXT_REVISION = 'b'.repeat(64);

const RULES: ChatGroupAutoReplyRuleDto[] = [
  { id: 'r1', keyword: 'price', replyText: '价格见群公告' },
  { id: 'r2', keyword: '地址', replyText: '上海市' },
];

function echoReplace() {
  replaceMock.mockImplementation(async (_id, rules) => ({
    welcomeText: '',
    replyRevision: NEXT_REVISION,
    autoReplies: rules.map((rule, index) => ({ id: `n${index}`, ...rule })),
  }));
}

async function renderLoaded() {
  render(<GroupAutoReplyScreen />);
  await screen.findByText('price');
}

beforeEach(() => {
  jest.clearAllMocks();
  fetchMock.mockResolvedValue({ welcomeText: '', autoReplies: RULES, replyRevision: REVISION });
  echoReplace();
});

it('loads and lists the rules', async () => {
  await renderLoaded();
  expect(fetchMock).toHaveBeenCalledWith('group-1');
  expect(screen.getByText('价格见群公告')).toBeTruthy();
  expect(screen.getByText('地址')).toBeTruthy();
});

it('shows the empty state when no rules exist', async () => {
  fetchMock.mockResolvedValue({ welcomeText: '', autoReplies: [], replyRevision: REVISION });
  render(<GroupAutoReplyScreen />);
  expect(await screen.findByText('还没有自动回复规则')).toBeTruthy();
});

it('adds a trimmed rule and saves the whole list', async () => {
  await renderLoaded();
  fireEvent.press(screen.getByTestId('group-auto-reply-add'));
  fireEvent.changeText(screen.getByTestId('auto-reply-form-keyword'), '  营业时间 ');
  fireEvent.changeText(screen.getByTestId('auto-reply-form-reply'), ' 每天 9 点到 21 点 ');
  fireEvent.press(screen.getByTestId('auto-reply-form-save'));

  await waitFor(() => expect(replaceMock).toHaveBeenCalledTimes(1));
  expect(replaceMock).toHaveBeenCalledWith('group-1', [
    { keyword: 'price', replyText: '价格见群公告' },
    { keyword: '地址', replyText: '上海市' },
    { keyword: '营业时间', replyText: '每天 9 点到 21 点' },
  ], REVISION);
  expect(await screen.findByText('营业时间')).toBeTruthy();
  expect(screen.queryByTestId('auto-reply-form-save')).toBeNull();
});

it('edits a rule in place, keeping its own keyword legal', async () => {
  await renderLoaded();
  fireEvent.press(screen.getByTestId('auto-reply-rule-r1'));
  expect(screen.getByTestId('auto-reply-form-keyword').props.value).toBe('price');
  fireEvent.changeText(screen.getByTestId('auto-reply-form-keyword'), 'PRICE');
  fireEvent.changeText(screen.getByTestId('auto-reply-form-reply'), '私聊群主');
  fireEvent.press(screen.getByTestId('auto-reply-form-save'));

  await waitFor(() => expect(replaceMock).toHaveBeenCalledWith('group-1', [
    { keyword: 'PRICE', replyText: '私聊群主' },
    { keyword: '地址', replyText: '上海市' },
  ], REVISION));
});

it('deletes a rule after confirmation', async () => {
  const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  await renderLoaded();
  fireEvent.press(screen.getByTestId('auto-reply-delete-r2'));
  expect(replaceMock).not.toHaveBeenCalled();

  const buttons = alertSpy.mock.calls[0][2] as AlertButton[];
  await act(async () => {
    buttons.find((button) => button.style === 'destructive')?.onPress?.();
  });

  await waitFor(() => expect(replaceMock).toHaveBeenCalledWith('group-1', [
    { keyword: 'price', replyText: '价格见群公告' },
  ], REVISION));
  await waitFor(() => expect(screen.queryByText('地址')).toBeNull());
  alertSpy.mockRestore();
});

it('blocks duplicate keywords ignoring case', async () => {
  await renderLoaded();
  fireEvent.press(screen.getByTestId('group-auto-reply-add'));
  fireEvent.changeText(screen.getByTestId('auto-reply-form-keyword'), ' Price ');
  fireEvent.changeText(screen.getByTestId('auto-reply-form-reply'), '重复');
  fireEvent.press(screen.getByTestId('auto-reply-form-save'));

  expect(screen.getByText('已有相同的关键词')).toBeTruthy();
  expect(replaceMock).not.toHaveBeenCalled();
});

it('blocks empty keyword and empty reply', async () => {
  await renderLoaded();
  fireEvent.press(screen.getByTestId('group-auto-reply-add'));
  fireEvent.changeText(screen.getByTestId('auto-reply-form-keyword'), '   ');
  fireEvent.changeText(screen.getByTestId('auto-reply-form-reply'), '有内容');
  fireEvent.press(screen.getByTestId('auto-reply-form-save'));
  expect(screen.getByText('请填写关键词')).toBeTruthy();

  fireEvent.changeText(screen.getByTestId('auto-reply-form-keyword'), '新词');
  fireEvent.changeText(screen.getByTestId('auto-reply-form-reply'), '  ');
  fireEvent.press(screen.getByTestId('auto-reply-form-save'));
  expect(screen.getByText('请填写回复内容')).toBeTruthy();
  expect(replaceMock).not.toHaveBeenCalled();
});

it('names the rule in the delete button label for screen readers', async () => {
  await renderLoaded();
  expect(screen.getByLabelText('删除规则：地址')).toBeTruthy();
});

// 回归:删除失败的横幅在之后新增/编辑成功时仍挂着。
it('clears a failed-delete banner once a later save succeeds', async () => {
  const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  replaceMock.mockRejectedValueOnce(new Error('NETWORK'));
  await renderLoaded();
  fireEvent.press(screen.getByTestId('auto-reply-delete-r2'));
  const buttons = alertSpy.mock.calls[0][2] as AlertButton[];
  await act(async () => {
    buttons.find((button) => button.style === 'destructive')?.onPress?.();
  });
  expect(await screen.findByText('mapped:NETWORK:自动回复保存失败')).toBeTruthy();

  fireEvent.press(screen.getByTestId('group-auto-reply-add'));
  fireEvent.changeText(screen.getByTestId('auto-reply-form-keyword'), '营业时间');
  fireEvent.changeText(screen.getByTestId('auto-reply-form-reply'), '9 点');
  fireEvent.press(screen.getByTestId('auto-reply-form-save'));

  expect(await screen.findByText('营业时间')).toBeTruthy();
  expect(screen.queryByText('mapped:NETWORK:自动回复保存失败')).toBeNull();
  alertSpy.mockRestore();
});

it('shows save failures through getApiErrorMessage and keeps the old list', async () => {
  replaceMock.mockRejectedValue(new Error('CHAT_SENSITIVE_WORD_BLOCKED'));
  await renderLoaded();
  fireEvent.press(screen.getByTestId('group-auto-reply-add'));
  fireEvent.changeText(screen.getByTestId('auto-reply-form-keyword'), '违规');
  fireEvent.changeText(screen.getByTestId('auto-reply-form-reply'), '内容');
  fireEvent.press(screen.getByTestId('auto-reply-form-save'));

  expect(await screen.findByText('mapped:CHAT_SENSITIVE_WORD_BLOCKED:自动回复保存失败')).toBeTruthy();
  expect(screen.getByTestId('auto-reply-form-keyword').props.value).toBe('违规');
  expect(screen.queryByTestId('auto-reply-rule-n2')).toBeNull();
});

it('reloads newer rules after a conflict and keeps the draft for review', async () => {
  const { ApiError } = jest.requireActual<typeof import('@/services/api/api-error')>('@/services/api/api-error');
  replaceMock.mockRejectedValueOnce(new ApiError('stale', { status: 409 }));
  await renderLoaded();
  fetchMock.mockResolvedValue({
    welcomeText: '',
    autoReplies: [...RULES, { id: 'r3', keyword: 'newer', replyText: 'new reply' }],
    replyRevision: NEXT_REVISION,
  });
  fireEvent.press(screen.getByTestId('group-auto-reply-add'));
  fireEvent.changeText(screen.getByTestId('auto-reply-form-keyword'), 'draft');
  fireEvent.changeText(screen.getByTestId('auto-reply-form-reply'), 'draft reply');
  fireEvent.press(screen.getByTestId('auto-reply-form-save'));

  expect(await screen.findByText('规则已被其他管理员更新，请确认后重新保存。')).toBeTruthy();
  expect(screen.getByText('newer')).toBeTruthy();
  expect(screen.getByTestId('auto-reply-form-keyword').props.value).toBe('draft');
  expect(replaceMock).toHaveBeenCalledTimes(1);
  fireEvent.press(screen.getByTestId('auto-reply-form-save'));

  await waitFor(() => expect(replaceMock).toHaveBeenLastCalledWith('group-1', [
    { keyword: 'price', replyText: '价格见群公告' },
    { keyword: '地址', replyText: '上海市' },
    { keyword: 'newer', replyText: 'new reply' },
    { keyword: 'draft', replyText: 'draft reply' },
  ], NEXT_REVISION));
});

it('disables adding once 20 rules exist', async () => {
  fetchMock.mockResolvedValue({
    welcomeText: '',
    replyRevision: REVISION,
    autoReplies: Array.from({ length: 20 }, (_, index) => ({
      id: `k${index}`,
      keyword: index === 0 ? 'price' : `词${index}`,
      replyText: '回复',
    })),
  });
  await renderLoaded();
  expect(screen.getByTestId('group-auto-reply-add').props.accessibilityState).toMatchObject({ disabled: true });
  fireEvent.press(screen.getByTestId('group-auto-reply-add'));
  expect(screen.queryByTestId('auto-reply-form-keyword')).toBeNull();
});

it('shows a load failure with retry', async () => {
  fetchMock.mockRejectedValueOnce(new Error('CHAT_GROUP_MANAGER_ONLY'));
  render(<GroupAutoReplyScreen />);
  expect(await screen.findByText('mapped:CHAT_GROUP_MANAGER_ONLY:自动消息设置加载失败')).toBeTruthy();
  fireEvent.press(screen.getByText('重试'));
  expect(await screen.findByText('price')).toBeTruthy();
});

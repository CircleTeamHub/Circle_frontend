import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import GroupWelcomeScreen from './GroupWelcomeScreen';
import { fetchGroupAutoMessages, updateGroupWelcomeText } from '@/chat-core/api';

const mockBack = jest.fn();
const mockIsFocused = jest.fn(() => true);
const mockAuth = { sessionEpoch: 1, user: { id: 'me' } };

jest.mock('expo-router', () => ({
  router: { back: () => mockBack() },
  useLocalSearchParams: () => ({ conversationID: 'group-1' }),
  useNavigation: () => ({ isFocused: mockIsFocused }),
}));
jest.mock('@/stores/authStore', () => ({
  useAuthStore: Object.assign(
    (select: (state: unknown) => unknown) => select(mockAuth),
    { getState: () => mockAuth },
  ),
}));
jest.mock('@/chat-core/api', () => ({
  fetchGroupAutoMessages: jest.fn(),
  updateGroupWelcomeText: jest.fn(),
}));
jest.mock('@/services/api/errors', () => ({
  getApiErrorMessage: (error: Error, fallback: string) => `mapped:${error.message}:${fallback}`,
}));
jest.mock('@/observability/report-failure', () => ({ reportHandledFailure: jest.fn() }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
// 与真实 react-i18next 一样返回稳定的 t,否则依赖 t 的加载回调每次渲染都会重拉。
const mockT = (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key;
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockT }) }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('@/theme', () => ({
  Radius: { lg: 16, xl: 20 },
  Spacing: { xs: 4, sm: 8, md: 16, lg: 24, xl: 32 },
  Typography: { body: {}, bodyRegular: {}, caption: {}, small: {} },
  useTheme: () => ({ colors: new Proxy({}, { get: () => '#123456' }) }),
}));
jest.mock('@/components/ui/keyboard-avoiding-container', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return { KeyboardAvoidingContainer: View };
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
const updateMock = updateGroupWelcomeText as jest.MockedFunction<typeof updateGroupWelcomeText>;

beforeEach(() => {
  jest.clearAllMocks();
  mockIsFocused.mockReturnValue(true);
  fetchMock.mockResolvedValue({ welcomeText: '欢迎新朋友', autoReplies: [], replyRevision: 'a'.repeat(64) });
});

it('loads the current welcome text into the editor', async () => {
  render(<GroupWelcomeScreen />);
  await waitFor(() => expect(screen.getByTestId('group-welcome-input').props.value).toBe('欢迎新朋友'));
  expect(fetchMock).toHaveBeenCalledWith('group-1');
  expect(screen.getByText('5/200')).toBeTruthy();
});

it('trims the text before saving and goes back on success', async () => {
  updateMock.mockResolvedValue({ welcomeText: '大家好', autoReplies: [], replyRevision: 'a'.repeat(64) });
  render(<GroupWelcomeScreen />);
  await waitFor(() => expect(screen.getByTestId('group-welcome-input').props.value).toBe('欢迎新朋友'));

  fireEvent.changeText(screen.getByTestId('group-welcome-input'), '  大家好  ');
  fireEvent.press(screen.getByTestId('group-welcome-save'));

  await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
  expect(updateMock).toHaveBeenCalledWith('group-1', '大家好');
});

// 回归:网慢时点保存后先返回群管理页,PUT 晚到时 router.back() 会把群管理页也退掉。
it('does not navigate back when the user already left before the save finished', async () => {
  updateMock.mockResolvedValue({ welcomeText: '大家好', autoReplies: [], replyRevision: 'a'.repeat(64) });
  render(<GroupWelcomeScreen />);
  await waitFor(() => expect(screen.getByTestId('group-welcome-input').props.value).toBe('欢迎新朋友'));

  mockIsFocused.mockReturnValue(false);
  fireEvent.changeText(screen.getByTestId('group-welcome-input'), '大家好');
  fireEvent.press(screen.getByTestId('group-welcome-save'));

  await waitFor(() => expect(updateMock).toHaveBeenCalledWith('group-1', '大家好'));
  await waitFor(() => expect(screen.getByTestId('group-welcome-save').props.accessibilityState.disabled).toBe(true));
  expect(mockBack).not.toHaveBeenCalled();
});

it('saves an empty string to turn the welcome message off', async () => {
  updateMock.mockResolvedValue({ welcomeText: '', autoReplies: [], replyRevision: 'a'.repeat(64) });
  render(<GroupWelcomeScreen />);
  await waitFor(() => expect(screen.getByTestId('group-welcome-input').props.value).toBe('欢迎新朋友'));

  fireEvent.changeText(screen.getByTestId('group-welcome-input'), '   ');
  fireEvent.press(screen.getByTestId('group-welcome-save'));

  await waitFor(() => expect(updateMock).toHaveBeenCalledWith('group-1', ''));
});

it('does not save when nothing changed', async () => {
  render(<GroupWelcomeScreen />);
  await waitFor(() => expect(screen.getByTestId('group-welcome-input').props.value).toBe('欢迎新朋友'));
  fireEvent.press(screen.getByTestId('group-welcome-save'));
  expect(updateMock).not.toHaveBeenCalled();
});

it('shows a save failure through getApiErrorMessage and keeps the draft', async () => {
  updateMock.mockRejectedValue(new Error('CHAT_SENSITIVE_WORD_BLOCKED'));
  render(<GroupWelcomeScreen />);
  await waitFor(() => expect(screen.getByTestId('group-welcome-input').props.value).toBe('欢迎新朋友'));

  fireEvent.changeText(screen.getByTestId('group-welcome-input'), '违规内容');
  fireEvent.press(screen.getByTestId('group-welcome-save'));

  expect(await screen.findByText('mapped:CHAT_SENSITIVE_WORD_BLOCKED:欢迎语保存失败')).toBeTruthy();
  expect(screen.getByTestId('group-welcome-input').props.value).toBe('违规内容');
  expect(mockBack).not.toHaveBeenCalled();
});

it('shows a load failure with retry', async () => {
  fetchMock.mockRejectedValueOnce(new Error('CHAT_GROUP_MANAGER_ONLY'));
  render(<GroupWelcomeScreen />);

  expect(await screen.findByText('mapped:CHAT_GROUP_MANAGER_ONLY:自动消息设置加载失败')).toBeTruthy();
  expect(screen.getByTestId('group-welcome-input').props.editable).toBe(false);

  fireEvent.press(screen.getByText('重试'));
  await waitFor(() => expect(screen.getByTestId('group-welcome-input').props.value).toBe('欢迎新朋友'));
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

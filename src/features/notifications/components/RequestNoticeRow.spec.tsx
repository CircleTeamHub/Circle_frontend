import { fireEvent, render, screen } from '@testing-library/react-native';
import { RequestNoticeRow } from './RequestNoticeRow';
import type { RequestNotice } from '@/features/notifications/utils/request-notice-rows';
import type { GroupAdmissionDetail } from '@/services/api/group-admissions';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/theme', () => ({
  ...jest.requireActual('@/theme/tokens'),
  useTheme: () => ({ colors: jest.requireActual('@/theme/colors').darkColors }),
}));
jest.mock('@/components/ui/avatar', () => ({ Avatar: () => null }));
jest.mock('@/components/ui/group-chat-avatar', () => ({ GroupChatAvatar: () => null }));
jest.mock('@/components/ui/member-name', () => ({
  MemberName: ({ name }: { name: string }) => {
    const { Text } = jest.requireActual('react-native');
    return <Text>{name}</Text>;
  },
}));

const base: RequestNotice = {
  kind: 'group',
  id: 'group:a1',
  title: '上海普陀区',
  avatarUrl: null,
  summary: '詹姆斯 邀请你加入群聊',
  note: null,
  createdAt: new Date().toISOString(),
  unread: false,
  action: 'accept',
  status: null,
  source: {} as GroupAdmissionDetail,
};

test('a pending request shows one action button that does not open the row', () => {
  const onOpen = jest.fn();
  const onAct = jest.fn();
  render(<RequestNoticeRow notice={base} busy={false} onOpen={onOpen} onAct={onAct} />);
  expect(screen.getByText('上海普陀区')).toBeTruthy();
  expect(screen.getByText('詹姆斯 邀请你加入群聊')).toBeTruthy();
  fireEvent.press(screen.getByTestId('request-notice-action-group:a1'));
  expect(onAct).toHaveBeenCalledWith(base);
  expect(onOpen).not.toHaveBeenCalled();
});

test('a settled request shows its result as a quiet label instead of a button', () => {
  const onOpen = jest.fn();
  const settled = { ...base, action: null, status: '已加入', note: '想一起打球' };
  render(<RequestNoticeRow notice={settled} busy={false} onOpen={onOpen} onAct={jest.fn()} />);
  expect(screen.queryByTestId('request-notice-action-group:a1')).toBeNull();
  expect(screen.getByText('已加入')).toBeTruthy();
  expect(screen.getByText('想一起打球')).toBeTruthy();
  fireEvent.press(screen.getByTestId('request-notice-group:a1'));
  expect(onOpen).toHaveBeenCalledWith(settled);
});

test('the action is locked while it is running, and a tap on it does not open the row', () => {
  const onOpen = jest.fn();
  const onAct = jest.fn();
  render(<RequestNoticeRow notice={base} busy onOpen={onOpen} onAct={onAct} />);
  const button = screen.getByTestId('request-notice-action-group:a1');
  expect(button.props.accessibilityState).toMatchObject({ disabled: true, busy: true });
  fireEvent.press(button);
  expect(onAct).not.toHaveBeenCalled();
  expect(onOpen).not.toHaveBeenCalled();
});

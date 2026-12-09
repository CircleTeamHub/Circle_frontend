import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import UnlistedNotesScreen from './UnlistedNotesScreen';
import { deleteNote, fetchNotes, relistNote } from '@/services/api/notes';
import { reportHandledFailure } from '@/observability/report-failure';

const mockRouter = { push: jest.fn(), back: jest.fn() };
const mockTranslate = (key: string) => key;
jest.mock('expo-router', () => {
  const ReactModule = jest.requireActual<typeof import('react')>('react');
  return { useRouter: () => mockRouter, useSegments: () => ['(tabs)', 'profile', 'notes', 'unlisted'],
    useFocusEffect: (effect: () => void | (() => void)) => ReactModule.useEffect(effect, [effect]) };
});
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockTranslate }) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('@expo/vector-icons', () => {
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return { Ionicons: ({ name }: { name: string }) => <Text>{name}</Text> };
});
jest.mock('@/theme', () => ({
  Radius: { pill: 26 }, Spacing: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 }, Typography: { h1: {}, small: {}, bodyRegular: {}, caption: {}, body: {} },
  useTheme: () => ({ colors: { background: '#000', surface: '#111', surfaceBorder: '#333', text: '#fff', overlay: '#0008', iconAccent: '#b18aff', danger: '#f66' } }),
}));
jest.mock('@/features/notes/store/use-note-status-signal-store', () => ({
  useNoteStatusSignalStore: (selector: (state: { version: number; lastChange: null }) => unknown) => selector({ version: 0, lastChange: null }),
}));
jest.mock('@/features/notes/utils/note-sync', () => ({
  applyNoteSourceStatusToSummaries: (notes: unknown) => notes,
  withNoteSyncRetry: (run: () => Promise<unknown>) => run(),
}));
jest.mock('@/components/ui/keyboard-dismiss', () => ({ keyboardDismissOnDragProps: {} }));
jest.mock('@/components/ui/bottom-sheet-modal', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return { BottomSheetModal: ({ visible, children }: { visible: boolean; children: React.ReactNode }) => (visible ? <View>{children}</View> : null) };
});
jest.mock('@/features/notes/components/NoteCard', () => {
  const { Pressable, Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    NoteCard: ({ note, onPress, onMorePress, selected }: {
      note: { id: string; title: string };
      onPress: (note: unknown) => void;
      onMorePress: (note: unknown) => void;
      selected?: boolean;
    }) => (
      <>
        <Pressable accessibilityLabel={`card:${note.id}`} onPress={() => onPress(note)}>
          {selected ? <Text>{`selected:${note.id}`}</Text> : null}
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={`more:${note.id}`} onPress={() => onMorePress(note)}>
          <Text>{note.title}</Text>
        </Pressable>
      </>
    ),
  };
});
jest.mock('@/services/api/notes', () => ({
  fetchNotes: jest.fn(),
  // 没有本地页面快照:每个用例都从网络加载开始。
  getCachedNotes: () => null,
  deleteNote: jest.fn(),
  relistNote: jest.fn(),
  // 回到页面跳过重拉的判定:这里一律当作「之后改过」,每次聚焦照常重拉。
  notesMutatedSince: jest.fn(() => true),
}));
jest.mock('@/observability/report-failure', () => ({ reportHandledFailure: jest.fn() }));
// 聚焦重拉的判定按账号区分(useFocusReloadGate 读 sessionEpoch);页面内容按
// `${user.id}:${sessionEpoch}` 建 key,加载结果落地前还会经 getState() 复核账号。
jest.mock('@/stores/authStore', () => {
  const state = { user: { id: 'owner' }, sessionEpoch: 1 };
  return { useAuthStore: Object.assign((selector: (value: typeof state) => unknown) => selector(state), { getState: () => state }) };
});

const note = { id: 'n1', title: '已下架的笔记', groups: [], status: 'UNLISTED' };

function pressAlertButton(alert: jest.SpyInstance, text: string) {
  return act(async () => {
    await alert.mock.calls.at(-1)?.[2]?.find((button: { text: string }) => button.text === text)?.onPress?.();
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(fetchNotes).mockReset().mockResolvedValueOnce([note] as never);
});

test('a successful delete whose list refresh fails removes the row and does not report a delete failure', async () => {
  jest.mocked(deleteNote).mockResolvedValueOnce(undefined);
  jest.mocked(fetchNotes).mockRejectedValueOnce(new Error('offline'));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  render(<UnlistedNotesScreen />);
  try {
    fireEvent.press(await screen.findByLabelText('more:n1'));
    fireEvent.press(screen.getByLabelText('notes.actions.delete'));
    await pressAlertButton(alert, 'notes.actions.delete');
    expect(deleteNote).toHaveBeenCalledWith('n1');
    await waitFor(() => expect(screen.queryByText('已下架的笔记')).toBeNull());
    expect(alert).not.toHaveBeenCalledWith('notes.alerts.deleteFailedTitle', expect.anything());
    expect(reportHandledFailure).toHaveBeenCalledWith('unlistedNotes', 'refreshAfterMutation', expect.any(Error));
    expect(reportHandledFailure).toHaveBeenCalledTimes(1);
  } finally { alert.mockRestore(); }
});

test('a failed delete keeps the row and tells the user', async () => {
  jest.mocked(deleteNote).mockRejectedValueOnce(new Error('offline'));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  render(<UnlistedNotesScreen />);
  try {
    fireEvent.press(await screen.findByLabelText('more:n1'));
    fireEvent.press(screen.getByLabelText('notes.actions.delete'));
    await pressAlertButton(alert, 'notes.actions.delete');
    expect(alert).toHaveBeenCalledWith('notes.alerts.deleteFailedTitle', 'common.retryLater');
    expect(screen.getByText('已下架的笔记')).toBeTruthy();
    expect(reportHandledFailure).toHaveBeenCalledWith('unlistedNotes', 'delete', expect.any(Error));
  } finally { alert.mockRestore(); }
});

test.each([null, 'source-group'])('relists a note with source group %s even if refreshing the list fails', async (sourceConversationID) => {
  jest.mocked(fetchNotes).mockReset().mockResolvedValueOnce([{ ...note, sourceConversationID }] as never);
  jest.mocked(fetchNotes).mockRejectedValueOnce(new Error('offline'));
  jest.mocked(relistNote).mockResolvedValueOnce(undefined);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  render(<UnlistedNotesScreen />);
  try {
    fireEvent.press(await screen.findByLabelText('more:n1'));
    expect(screen.getByLabelText('notes.actions.delete')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByLabelText('notes.actions.relist'));
    });
    expect(relistNote).toHaveBeenCalledWith('n1');
    expect(screen.queryByLabelText('more:n1')).toBeNull();
    expect(alert).not.toHaveBeenCalled();
    expect(reportHandledFailure).toHaveBeenCalledWith('unlistedNotes', 'refreshAfterMutation', expect.any(Error));
  } finally { alert.mockRestore(); }
});

test('keeps a note available for retry when relisting fails', async () => {
  jest.mocked(relistNote).mockRejectedValueOnce(new Error('offline'));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  render(<UnlistedNotesScreen />);
  try {
    fireEvent.press(await screen.findByLabelText('more:n1'));
    await act(async () => {
      fireEvent.press(screen.getByLabelText('notes.actions.relist'));
    });
    expect(alert).toHaveBeenCalledWith('notes.alerts.relistFailedTitle', 'common.retryLater');
    fireEvent.press(screen.getByLabelText('more:n1'));
    expect(screen.getByLabelText('notes.actions.relist')).toBeTruthy();
  } finally { alert.mockRestore(); }
});

test('an initial unlisted load failure is observable', async () => {
  const error = new Error('load unavailable');
  jest.mocked(fetchNotes).mockReset().mockRejectedValueOnce(error);
  render(<UnlistedNotesScreen />);
  await waitFor(() => expect(reportHandledFailure).toHaveBeenCalledWith('unlistedNotes', 'load', error));
});

// 11.16 测试清单第 37 条:已下架页能搜要上架的笔记,多选后批量上架。
const unlisted = (id: string, title: string, locationLabel: string | null = null) =>
  ({ id, title, locationLabel, groups: [], status: 'UNLISTED' });

test('the search keeps only the notes that match the title or address', async () => {
  jest.mocked(fetchNotes).mockReset().mockResolvedValueOnce([
    unlisted('a', '羽毛球场', '静安店 南京西路 1 号'),
    unlisted('b', '游泳馆', '徐汇店 漕溪北路 8 号'),
  ] as never);
  render(<UnlistedNotesScreen />);
  await screen.findByText('羽毛球场');
  fireEvent.changeText(screen.getByTestId('note-search'), '南京西路');
  expect(screen.getByText('羽毛球场')).toBeTruthy();
  expect(screen.queryByText('游泳馆')).toBeNull();
  fireEvent.changeText(screen.getByTestId('note-search'), '北京');
  expect(screen.getByText('notes.searchNoResults')).toBeTruthy();
});

test('selected notes are relisted together and leave the list', async () => {
  jest.mocked(fetchNotes).mockReset()
    .mockResolvedValueOnce([unlisted('a', '笔记A'), unlisted('b', '笔记B'), unlisted('c', '笔记C')] as never)
    .mockResolvedValue([unlisted('c', '笔记C')] as never);
  jest.mocked(relistNote).mockResolvedValue(undefined);
  render(<UnlistedNotesScreen />);
  await screen.findByText('笔记A');
  fireEvent.press(screen.getByTestId('unlisted-batch-relist'));
  fireEvent.press(screen.getByLabelText('card:a'));
  fireEvent.press(screen.getByLabelText('card:b'));
  expect(mockRouter.push).not.toHaveBeenCalled();
  expect(screen.getByText('selected:a')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByTestId('unlisted-relist-selected')); });
  expect(jest.mocked(relistNote).mock.calls.map(([id]) => id).sort()).toEqual(['a', 'b']);
  await waitFor(() => expect(screen.queryByText('笔记A')).toBeNull());
  expect(screen.queryByText('笔记B')).toBeNull();
  expect(screen.getByText('笔记C')).toBeTruthy();
  expect(screen.queryByTestId('unlisted-relist-selected')).toBeNull();
});

test('batch relisting skips a note whose individual relist is still pending', async () => {
  let finishIndividual!: () => void;
  jest.mocked(fetchNotes).mockReset()
    .mockResolvedValueOnce([unlisted('a', '笔记A'), unlisted('b', '笔记B')] as never)
    .mockResolvedValueOnce([unlisted('a', '笔记A')] as never)
    .mockResolvedValue([]);
  jest.mocked(relistNote)
    .mockImplementationOnce(() => new Promise((resolve) => { finishIndividual = resolve; }))
    .mockResolvedValue(undefined);
  render(<UnlistedNotesScreen />);
  fireEvent.press(await screen.findByLabelText('more:a'));
  fireEvent.press(screen.getByLabelText('notes.actions.relist'));
  fireEvent.press(screen.getByTestId('unlisted-batch-relist'));
  fireEvent.press(screen.getByText('notes.selection.selectAll'));
  await act(async () => { fireEvent.press(screen.getByTestId('unlisted-relist-selected')); });
  await act(async () => { finishIndividual(); });

  expect(jest.mocked(relistNote).mock.calls).toEqual([['a'], ['b']]);
});

test('select all only takes the notes the search shows', async () => {
  jest.mocked(fetchNotes).mockReset()
    .mockResolvedValueOnce([unlisted('a', '羽毛球场'), unlisted('b', '游泳馆')] as never)
    .mockResolvedValue([unlisted('b', '游泳馆')] as never);
  jest.mocked(relistNote).mockResolvedValue(undefined);
  render(<UnlistedNotesScreen />);
  await screen.findByText('羽毛球场');
  fireEvent.press(screen.getByTestId('unlisted-batch-relist'));
  fireEvent.changeText(screen.getByTestId('note-search'), '羽毛球');
  fireEvent.press(screen.getByText('notes.selection.selectAll'));
  await act(async () => { fireEvent.press(screen.getByTestId('unlisted-relist-selected')); });
  expect(relistNote).toHaveBeenCalledTimes(1);
  expect(relistNote).toHaveBeenCalledWith('a');
});

test('notes that fail to relist stay in the list, still selected, and the user is told', async () => {
  jest.mocked(fetchNotes).mockReset()
    .mockResolvedValueOnce([unlisted('a', '笔记A'), unlisted('b', '笔记B')] as never)
    .mockResolvedValue([unlisted('b', '笔记B')] as never);
  jest.mocked(relistNote).mockImplementation(async (id: string) => {
    if (id === 'b') throw new Error('offline');
  });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  try {
    render(<UnlistedNotesScreen />);
    await screen.findByText('笔记A');
    fireEvent.press(screen.getByTestId('unlisted-batch-relist'));
    fireEvent.press(screen.getByText('notes.selection.selectAll'));
    await act(async () => { fireEvent.press(screen.getByTestId('unlisted-relist-selected')); });
    expect(alert).toHaveBeenCalledWith('notes.alerts.batchFailedTitle', 'notes.alerts.batchPartialFailed');
    await waitFor(() => expect(screen.queryByText('笔记A')).toBeNull());
    expect(screen.getByText('笔记B')).toBeTruthy();
    expect(screen.getByText('selected:b')).toBeTruthy();
    expect(reportHandledFailure).toHaveBeenCalledWith('unlistedNotes', 'batchRelist', expect.any(Error));
  } finally { alert.mockRestore(); }
});

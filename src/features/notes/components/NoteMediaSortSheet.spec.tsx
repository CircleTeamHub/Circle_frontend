import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { NoteMediaSortSheet, type NoteMediaSortItem } from './NoteMediaSortSheet';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('@/components/ui/bottom-sheet-modal', () => {
  const { ScrollView, View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    BottomSheetModal: ({ visible, children }: { visible: boolean; children: React.ReactNode }) =>
      visible ? <View>{children}</View> : null,
    BottomSheetScrollView: ScrollView,
  };
});

const items: NoteMediaSortItem[] = [
  { clientId: 'a', type: 'IMAGE', thumbUri: 'file:///a.jpg' },
  { clientId: 'b', type: 'IMAGE', thumbUri: 'file:///b.jpg' },
  { clientId: 'c', type: 'VIDEO', thumbUri: null },
];

// PanResponder 只认 touchHistory:每一步带上一位置和新位置、时间往后走。
let clock = 0;
let lastY = 0;
function touch(pageY: number) {
  clock += 16;
  const event = {
    nativeEvent: { touches: [], changedTouches: [], pageY },
    touchHistory: {
      numberActiveTouches: 1,
      indexOfSingleActiveTouch: 0,
      mostRecentTimeStamp: clock,
      touchBank: [{
        touchActive: true,
        startPageX: 0, startPageY: 0, startTimeStamp: 0,
        currentPageX: 0, currentPageY: pageY, currentTimeStamp: clock,
        previousPageX: 0, previousPageY: lastY, previousTimeStamp: clock - 16,
      }],
    },
  };
  lastY = pageY;
  return event;
}

beforeEach(() => {
  jest.useFakeTimers();
  clock = 0;
  lastY = 0;
});

afterEach(() => {
  jest.useRealTimers();
});

function handleOf(index: number) {
  return screen.getAllByRole('adjustable')[index];
}

test('dragging the first item two rows down moves it to the end of the group', () => {
  const onReorder = jest.fn();
  render(<NoteMediaSortSheet visible items={items} onClose={jest.fn()} onReorder={onReorder} />);

  const handle = handleOf(0);
  fireEvent(handle, 'responderGrant', touch(0));
  fireEvent(handle, 'responderMove', touch(64));
  fireEvent(handle, 'responderMove', touch(128));
  fireEvent(handle, 'responderRelease', touch(128));
  act(() => {
    jest.advanceTimersByTime(500);
  });

  expect(onReorder).toHaveBeenCalledWith(['b', 'c', 'a']);
});

test('letting go in the same slot does not report a new order', () => {
  const onReorder = jest.fn();
  render(<NoteMediaSortSheet visible items={items} onClose={jest.fn()} onReorder={onReorder} />);

  const handle = handleOf(1);
  fireEvent(handle, 'responderGrant', touch(0));
  fireEvent(handle, 'responderMove', touch(20));
  fireEvent(handle, 'responderRelease', touch(20));
  act(() => {
    jest.advanceTimersByTime(500);
  });

  expect(onReorder).not.toHaveBeenCalled();
});

test('labels each row with its kind and position', () => {
  render(<NoteMediaSortSheet visible items={items} onClose={jest.fn()} onReorder={jest.fn()} />);
  expect(screen.getAllByTestId('note-media-sort-row')).toHaveLength(3);
  expect(screen.getByText('notes.edit.composer.image 1')).toBeTruthy();
  expect(screen.getByText('notes.edit.composer.video 3')).toBeTruthy();
});

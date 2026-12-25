import React from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as ImagePicker from 'expo-image-picker';
import CreatePostScreen from './CreatePostScreen';
import { usePostFormStore } from '@/features/discover/store/use-post-form-store';
import { createPlazaPost } from '@/services/api/plaza';
import { requestUploadPresign, uploadLocalFileToPresignedUrl } from '@/services/api/upload';
import { prepareChatImageForUpload } from '@/features/chat/utils/chat-image-compress';

const mockBack = jest.fn();
const mockPrepend = jest.fn();
const mockFetchMyCircles = jest.fn();
const circle = { id: 'c1', name: 'Circle' };

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: mockBack }) }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn() }));
jest.mock('@/theme', () => ({
  ...jest.requireActual('@/theme/tokens'),
  useTheme: () => ({ colors: {} }),
}));
jest.mock('@/components/ui/themed-switch', () => ({ ThemedSwitch: () => null }));
jest.mock('@/components/ui/divider', () => ({ Divider: () => null }));
jest.mock('@/components/ui/nav-header', () => ({ NavHeader: () => null }));
jest.mock('@/components/ui/menu-row', () => ({ MenuRow: () => null }));
const mockPickers: Record<string, { selectedValue: unknown; onSelect: (value: never) => void }> = {};
jest.mock('@/components/ui/option-picker-sheet', () => ({
  OptionPickerSheet: (props: { title: string; selectedValue: unknown; onSelect: (value: never) => void }) => {
    mockPickers[props.title] = props;
    return null;
  },
}));
jest.mock('@/components/ui/keyboard-avoiding-container', () => ({
  KeyboardAvoidingContainer: ({ children }: { children: React.ReactNode }) => children,
}));
let mockJoinedCircles = [circle];
jest.mock('@/features/discover/store/use-circles-store', () => ({
  useCirclesStore: (selector: (state: unknown) => unknown) => selector({
    fetchMyCircles: mockFetchMyCircles,
    joinedCircles: mockJoinedCircles,
    createdCircles: [],
    myCirclesLoading: false,
    myCirclesError: null,
  }),
}));

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  mockJoinedCircles = [circle];
  mockFetchMyCircles.mockResolvedValue({ ok: true, created: [], joined: mockJoinedCircles });
});

test('joined circles show inline as tags and a tap selects or clears one, without leaving the form', () => {
  const other = { id: 'c2', name: 'Other' };
  mockJoinedCircles = [circle, other];
  usePostFormStore.setState({ selectedCircles: [], selectedCities: [], selectedNote: null });
  render(<CreatePostScreen />);

  const tag = (name: string) => screen.getByRole('checkbox', { name });
  expect(tag('Circle')).not.toBeChecked();
  fireEvent.press(tag('Other'));
  expect(usePostFormStore.getState().selectedCircles).toEqual([other]);
  expect(tag('Other')).toBeChecked();
  fireEvent.press(tag('Circle'));
  expect(usePostFormStore.getState().selectedCircles).toEqual([other, circle]);
  fireEvent.press(tag('Other'));
  expect(usePostFormStore.getState().selectedCircles).toEqual([circle]);
  expect(mockBack).not.toHaveBeenCalled();
});
jest.mock('@/features/discover/store/use-discover-store', () => ({
  useDiscoverStore: () => mockPrepend,
}));
jest.mock('@/services/api/plaza', () => ({ createPlazaPost: jest.fn() }));
jest.mock('@/services/api/errors', () => ({ getApiErrorMessage: (_error: unknown, fallback: string) => fallback }));
jest.mock('@/observability/report-failure', () => ({ reportHandledFailure: jest.fn() }));
jest.mock('@/utils/idempotency-key', () => ({ generateIdempotencyKey: () => 'post-key' }));
jest.mock('@/features/chat/utils/chat-image-compress', () => ({
  prepareChatImageForUpload: jest.fn(async (input: unknown) => input),
}));
jest.mock('@/services/api/upload', () => ({
  requestUploadPresign: jest.fn(),
  uploadLocalFileToPresignedUrl: jest.fn(async () => undefined),
  resolveUploadContentType: ({ mimeType }: { mimeType: string }) => mimeType,
  sanitizeUploadFilename: (name: string) => name,
}));

test('publishes a selected video with photos in separate media fields', async () => {
  usePostFormStore.setState({ selectedCircles: [circle], selectedCities: ['上海'], selectedNote: null });
  mockFetchMyCircles.mockResolvedValue({ ok: true, created: [], joined: [circle] });
  jest.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValue({
    canceled: false,
    assets: [
      { type: 'video', uri: 'file:///clip.mov', fileName: 'clip.mov', mimeType: 'video/quicktime', width: 720, height: 1280 },
      { type: 'image', uri: 'file:///photo.jpg', fileName: 'photo.jpg', mimeType: 'image/jpeg', width: 1200, height: 800 },
    ],
  });
  jest.mocked(requestUploadPresign).mockImplementation(async ({ filename, contentType }) => ({
    uploadUrl: 'https://upload.test',
    fileUrl: `https://cdn.test/posts/me/${filename}`,
    key: `posts/me/${filename}`,
    requiredHeaders: { 'Content-Type': contentType, 'Content-Length': '12', 'If-None-Match': '*' },
  }));
  jest.mocked(createPlazaPost).mockResolvedValue({ id: 'published' } as never);
  render(<CreatePostScreen />);

  fireEvent.press(screen.getByText('0 / 9'));
  await screen.findByText('2 / 9');
  expect(ImagePicker.launchImageLibraryAsync).toHaveBeenCalledWith(expect.objectContaining({
    mediaTypes: ['images', 'videos'],
    selectionLimit: 9,
  }));
  fireEvent.changeText(screen.getByPlaceholderText('plaza.create.contentPlaceholder'), 'Post with a clip');
  fireEvent.press(screen.getByText('plaza.create.submit'));

  await waitFor(() => expect(createPlazaPost).toHaveBeenCalledWith(
    expect.objectContaining({
      content: 'Post with a clip',
      images: ['https://cdn.test/posts/me/photo.jpg'],
      videos: ['https://cdn.test/posts/me/clip.mov'],
    }),
    { idempotencyKey: 'post-key' },
  ));
  expect(prepareChatImageForUpload).toHaveBeenCalledTimes(1);
  expect(requestUploadPresign).toHaveBeenCalledWith(
    expect.objectContaining({ purpose: 'PLAZA_POST' }),
  );
  expect(uploadLocalFileToPresignedUrl).toHaveBeenCalledWith(
    'https://upload.test',
    'video/quicktime',
    'file:///clip.mov',
    expect.any(Object),
    5 * 60_000,
    { progressKey: expect.any(String), foreground: true },
  );
  expect(mockBack).toHaveBeenCalledTimes(1);
});

// 广场按城市筛选只认帖子的 cities:没城市的帖子在任何城市下都看不到,所以城市必选。
test('a post cannot be published until a city is chosen, and says so', async () => {
  usePostFormStore.setState({ selectedCircles: [circle], selectedCities: [], selectedNote: null });
  render(<CreatePostScreen />);
  fireEvent.changeText(screen.getByPlaceholderText('plaza.create.contentPlaceholder'), 'No city yet');
  expect(screen.getByTestId('create-post-missing')).toHaveTextContent('plaza.create.cityRequired');
  fireEvent.press(screen.getByText('plaza.create.submit'));
  await Promise.resolve();
  expect(createPlazaPost).not.toHaveBeenCalled();

  // 测试里直接改 store 要包进 act:不包的话这次更新不保证在 waitFor 超时前刷到界面上
  // (CI 上连着两次卡在这里,本机能过)。
  act(() => usePostFormStore.setState({ selectedCities: ['上海', '杭州'] }));
  await waitFor(() => expect(screen.queryByTestId('create-post-missing')).toBeNull());
  jest.mocked(createPlazaPost).mockResolvedValue({ id: 'published' } as never);
  fireEvent.press(screen.getByText('plaza.create.submit'));
  await waitFor(() => expect(createPlazaPost).toHaveBeenCalledWith(
    expect.objectContaining({ cities: ['上海', '杭州'] }),
    { idempotencyKey: 'post-key' },
  ));
});

function mockPresign() {
  jest.mocked(requestUploadPresign).mockImplementation(async ({ filename, contentType }) => ({
    uploadUrl: 'https://upload.test',
    fileUrl: `https://cdn.test/posts/me/${filename}`,
    key: `posts/me/${filename}`,
    requiredHeaders: { 'Content-Type': contentType, 'Content-Length': '12', 'If-None-Match': '*' },
  }));
}

test('uploads photos right after they are picked and publishing does not upload them again', async () => {
  usePostFormStore.setState({ selectedCircles: [circle], selectedCities: ['上海'], selectedNote: null });
  jest.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValue({
    canceled: false,
    assets: [{ type: 'image', uri: 'file:///photo.jpg', fileName: 'photo.jpg', mimeType: 'image/jpeg', width: 1200, height: 800 }],
  });
  mockPresign();
  jest.mocked(createPlazaPost).mockResolvedValue({ id: 'published' } as never);
  render(<CreatePostScreen />);

  fireEvent.press(screen.getByText('0 / 9'));
  await screen.findByText('1 / 9');
  await waitFor(() => expect(uploadLocalFileToPresignedUrl).toHaveBeenCalledTimes(1));
  expect(createPlazaPost).not.toHaveBeenCalled();

  fireEvent.changeText(screen.getByPlaceholderText('plaza.create.contentPlaceholder'), 'Hello');
  fireEvent.press(screen.getByText('plaza.create.submit'));

  await waitFor(() => expect(createPlazaPost).toHaveBeenCalledWith(
    expect.objectContaining({ images: ['https://cdn.test/posts/me/photo.jpg'] }),
    { idempotencyKey: 'post-key' },
  ));
  expect(uploadLocalFileToPresignedUrl).toHaveBeenCalledTimes(1);
});

test('a photo that failed in the background is uploaded again on publish', async () => {
  usePostFormStore.setState({ selectedCircles: [circle], selectedCities: ['上海'], selectedNote: null });
  jest.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValue({
    canceled: false,
    assets: [{ type: 'image', uri: 'file:///photo.jpg', fileName: 'photo.jpg', mimeType: 'image/jpeg', width: 1200, height: 800 }],
  });
  mockPresign();
  jest.mocked(uploadLocalFileToPresignedUrl).mockRejectedValueOnce(new Error('network'));
  jest.mocked(createPlazaPost).mockResolvedValue({ id: 'published' } as never);
  render(<CreatePostScreen />);

  fireEvent.press(screen.getByText('0 / 9'));
  await screen.findByLabelText('common.retry');
  fireEvent.changeText(screen.getByPlaceholderText('plaza.create.contentPlaceholder'), 'Hello');
  fireEvent.press(screen.getByText('plaza.create.submit'));

  await waitFor(() => expect(createPlazaPost).toHaveBeenCalledTimes(1));
  expect(uploadLocalFileToPresignedUrl).toHaveBeenCalledTimes(2);
});

test('media over the size limit is turned away when picked, not when publishing', async () => {
  jest.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValue({
    canceled: false,
    assets: [
      { type: 'video', uri: 'file:///big.mov', fileName: 'big.mov', mimeType: 'video/quicktime', width: 720, height: 1280, fileSize: 101 * 1024 * 1024 },
      { type: 'image', uri: 'file:///photo.jpg', fileName: 'photo.jpg', mimeType: 'image/jpeg', width: 1200, height: 800 },
    ],
  });
  mockPresign();
  render(<CreatePostScreen />);

  fireEvent.press(screen.getByText('0 / 9'));
  await screen.findByText('1 / 9');

  expect(Alert.alert).toHaveBeenCalledWith('plaza.create.pickerFailed', 'upload.errors.fileTooLarge');
  await waitFor(() => expect(uploadLocalFileToPresignedUrl).toHaveBeenCalledTimes(1));
  expect(uploadLocalFileToPresignedUrl).toHaveBeenCalledWith(
    'https://upload.test', 'image/jpeg', 'file:///photo.jpg', expect.any(Object), undefined, expect.any(Object),
  );
});

test('a post never ends on its own unless the author picks a time', async () => {
  usePostFormStore.setState({ selectedCircles: [circle], selectedCities: ['上海'], selectedNote: null });
  jest.mocked(createPlazaPost).mockResolvedValue({ id: 'published' } as never);
  const publish = async () => {
    fireEvent.changeText(screen.getByPlaceholderText('plaza.create.contentPlaceholder'), 'Hello');
    fireEvent.press(screen.getByText('plaza.create.submit'));
    await waitFor(() => expect(createPlazaPost).toHaveBeenCalledTimes(1));
    return jest.mocked(createPlazaPost).mock.calls[0][0];
  };

  const first = render(<CreatePostScreen />);
  expect(mockPickers['plaza.create.expiryPickerTitle'].selectedValue).toBeNull();
  const untouched = await publish();
  expect(untouched.neverExpires).toBe(true);
  // 后端两个都收到时以 neverExpires 为准,但别发自相矛盾的请求。
  expect(untouched).not.toHaveProperty('expiresInHours');
  first.unmount();

  jest.mocked(createPlazaPost).mockClear();
  usePostFormStore.setState({ selectedCircles: [circle], selectedCities: ['上海'], selectedNote: null });
  render(<CreatePostScreen />);
  act(() => mockPickers['plaza.create.expiryPickerTitle'].onSelect(72 as never));
  const timed = await publish();
  expect(timed.expiresInHours).toBe(72);
  expect(timed).not.toHaveProperty('neverExpires');
});

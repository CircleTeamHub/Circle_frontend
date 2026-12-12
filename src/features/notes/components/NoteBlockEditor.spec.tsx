import React from 'react';
import { Alert, AppState, Dimensions, Platform, StyleSheet, Text } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { NoteBlockEditor } from './NoteBlockEditor';

const mockRequestPermission = jest.fn();
const mockLaunchPicker = jest.fn();
const mockRequestPresign = jest.fn();
const mockUploadFile = jest.fn();
const mockReportHandledFailure = jest.fn();
const mockLoadDOMModule = jest.fn();

// Model Metro's platform file selection and lazy download in Jest's CJS VM.
jest.mock('./note-editor-loader', () => ({
  getNoteBlockEditorDOM: () => {
    const { Platform: MockPlatform } = jest.requireActual<typeof import('react-native')>('react-native');
    return jest.requireActual(MockPlatform.OS === 'web' ? './note-editor-loader.web' : './note-editor-loader.tsx').getNoteBlockEditorDOM();
  },
}));
jest.mock('react', () => {
  const actual = jest.requireActual<typeof import('react')>('react');
  return { ...actual, lazy: () => actual.lazy(() => mockLoadDOMModule()) };
});

jest.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: (...args: unknown[]) => mockRequestPermission(...args),
  launchImageLibraryAsync: (...args: unknown[]) => mockLaunchPicker(...args),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));

jest.mock('@/theme', () => ({
  useTheme: () => ({
    resolvedMode: 'light',
    colors: { surface: '#FFFFFF', textSecondary: '#6B7280' },
  }),
}));

jest.mock('@/services/api/upload', () => ({
  requestUploadPresign: (...args: unknown[]) => mockRequestPresign(...args),
  resolveUploadContentType: ({ mimeType }: { mimeType?: string }) => mimeType || 'image/jpeg',
  sanitizeUploadFilename: (name: string) => name,
  uploadLocalFileToPresignedUrl: (...args: unknown[]) => mockUploadFile(...args),
}));

jest.mock('@/observability/report-failure', () => ({
  reportHandledFailure: (...args: unknown[]) => mockReportHandledFailure(...args),
}));

type MockDOMEditorProps = {
  pendingInserts: Record<string, unknown>[];
  onImageRequest: () => void;
  onVideoRequest: () => void;
};
let mockDomProps: MockDOMEditorProps | undefined;

jest.mock('@/features/notes/dom/NoteBlockEditor.dom', () => ({
  __esModule: true,
  default: (props: MockDOMEditorProps) => {
    mockDomProps = props;
    const { Pressable: MockPressable } = jest.requireActual<typeof import('react-native')>('react-native');
    return <>
      <MockPressable testID="request-image" onPress={props.onImageRequest} />
      <MockPressable testID="request-video" onPress={props.onVideoRequest} />
    </>;
  },
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockLoadDOMModule.mockReset();
  mockDomProps = undefined;
  mockRequestPermission.mockResolvedValue({ granted: true });
  mockLaunchPicker.mockResolvedValue({
    canceled: false,
    assets: Array.from({ length: 24 }, (_, index) => ({
      uri: `file:///picked-${index}.jpg`,
      width: 100,
      height: 80,
    })),
  });
  mockRequestPresign.mockImplementation(({ filename }: { filename: string }) =>
    Promise.resolve({
      uploadUrl: `https://upload.example/${filename}`,
      fileUrl: `https://cdn.example/${filename}`,
      key: `notes/${filename}`,
      requiredHeaders: {},
    }),
  );
  mockUploadFile.mockResolvedValue(undefined);
});

test('converted HEIC keeps JPEG MIME and byte size in standalone media and pending blocks', async () => {
  mockLaunchPicker.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///photo.heic', mimeType: 'image/heic', fileSize: 9999 }] });
  mockRequestPresign.mockResolvedValue({ uploadUrl: 'https://upload.example/photo.jpg', key: 'notes/photo.jpg', fileUrl: null, requiredHeaders: { 'Content-Type': 'image/jpeg', 'Content-Length': '4321' } });
  const onMediaUploaded = jest.fn();
  render(<NoteBlockEditor initialContent={null} onContentChange={jest.fn()} onMediaUploaded={onMediaUploaded} />);
  fireEvent.press(screen.getByTestId('request-image'));
  await waitFor(() => expect(onMediaUploaded).toHaveBeenCalledWith(expect.objectContaining({ objectKey: 'notes/photo.jpg', mimeType: 'image/jpeg', size: 4321 })));
  expect(mockDomProps?.pendingInserts).toEqual([expect.objectContaining({ objectKey: 'notes/photo.jpg', mimeType: 'image/jpeg', size: 4321 })]);
});

test('caps standalone editor web-overflow uploads in picker order and reports omitted files', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  render(<NoteBlockEditor initialContent={null} onContentChange={jest.fn()} />);

  fireEvent.press(screen.getByTestId('request-image'));

  await waitFor(() => expect(mockUploadFile).toHaveBeenCalledTimes(20));
  expect(mockRequestPresign.mock.calls.map(([request]) => request.filename)).toEqual(
    Array.from({ length: 20 }, (_, index) => `picked-${index}.jpg`),
  );
  expect(alert).toHaveBeenCalledWith(
    'notes.editor.selectionLimitExceededTitle',
    'notes.editor.selectionLimitExceededMessage',
  );
});

test('releases standalone overflow blobs at once and inserted previews at unmount', async () => {
  const previousWindow = global.window;
  const previousURL = global.URL;
  const revokeObjectURL = jest.fn();
  Object.defineProperty(global, 'window', { configurable: true, value: {} });
  Object.defineProperty(global, 'URL', { configurable: true, value: { revokeObjectURL } });
  let resolveUpload!: () => void;
  const upload = new Promise<void>((resolve) => { resolveUpload = resolve; });
  mockUploadFile.mockReturnValue(upload);
  mockLaunchPicker.mockResolvedValue({
    canceled: false,
    assets: [
      { uri: 'blob:standalone-active', width: 100, height: 80 },
      ...Array.from({ length: 20 }, (_, index) => ({ uri: `blob:standalone-overflow-${index}` })),
    ],
  });
  try {
    const rendered = render(<NoteBlockEditor initialContent={null} onContentChange={jest.fn()} />);
    fireEvent.press(screen.getByTestId('request-image'));
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledTimes(1));
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:standalone-overflow-19');

    resolveUpload();
    await upload;
    await waitFor(() => expect(mockUploadFile).toHaveBeenCalledTimes(20));
    // 私有目录没有可直读的远端地址，插进文档的块用的就是这些本地地址：
    // 上传一落地就 revoke 等于把刚插进去的图变成裂图。
    expect(revokeObjectURL).not.toHaveBeenCalledWith('blob:standalone-active');

    rendered.unmount();
    await Promise.resolve();
    expect(revokeObjectURL.mock.calls.filter(([uri]) => uri === 'blob:standalone-active')).toHaveLength(1);
  } finally {
    Object.defineProperty(global, 'window', { configurable: true, value: previousWindow });
    Object.defineProperty(global, 'URL', { configurable: true, value: previousURL });
  }
});

// 上传还在飞的时候离开编辑器：卸载清理把仍被持有的预览地址一次性 revoke；上传随后
// 落地的续作只会走到幂等的释放（地址已不在持有集合里），既不会重复 revoke，也不会因为
// 「这批算插进去了」而把它们留到会话结束 —— 它们从来没进过任何文档。
test('revokes in-flight picker blobs when the editor unmounts mid-upload', async () => {
  const previousWindow = global.window;
  const previousURL = global.URL;
  const revokeObjectURL = jest.fn();
  Object.defineProperty(global, 'window', { configurable: true, value: {} });
  Object.defineProperty(global, 'URL', { configurable: true, value: { revokeObjectURL } });
  let resolveUpload!: () => void;
  const upload = new Promise<void>((resolve) => {
    resolveUpload = resolve;
  });
  mockUploadFile.mockReturnValue(upload);
  mockLaunchPicker.mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'blob:in-flight', width: 100, height: 80 }],
  });
  try {
    const rendered = render(
      <NoteBlockEditor initialContent={null} onContentChange={jest.fn()} />,
    );
    fireEvent.press(screen.getByTestId('request-image'));
    await waitFor(() => expect(mockUploadFile).toHaveBeenCalledTimes(1));
    expect(revokeObjectURL).not.toHaveBeenCalled();

    rendered.unmount();
    expect(
      revokeObjectURL.mock.calls.filter(([uri]) => uri === 'blob:in-flight'),
    ).toHaveLength(1);

    resolveUpload();
    await upload;
    await Promise.resolve();
    expect(
      revokeObjectURL.mock.calls.filter(([uri]) => uri === 'blob:in-flight'),
    ).toHaveLength(1);
  } finally {
    Object.defineProperty(global, 'window', {
      configurable: true,
      value: previousWindow,
    });
    Object.defineProperty(global, 'URL', {
      configurable: true,
      value: previousURL,
    });
  }
});

test('releases a standalone blob picker URL after a failed upload', async () => {
  const previousWindow = global.window;
  const previousURL = global.URL;
  const revokeObjectURL = jest.fn();
  Object.defineProperty(global, 'window', { configurable: true, value: {} });
  Object.defineProperty(global, 'URL', { configurable: true, value: { revokeObjectURL } });
  mockLaunchPicker.mockResolvedValue({ canceled: false, assets: [{ uri: 'blob:standalone-failed' }] });
  mockUploadFile.mockRejectedValue(new Error('network failed'));
  try {
    const rendered = render(<NoteBlockEditor initialContent={null} onContentChange={jest.fn()} />);
    fireEvent.press(screen.getByTestId('request-image'));
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:standalone-failed'));
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
    rendered.unmount();
    await Promise.resolve();
    expect(revokeObjectURL.mock.calls.filter(([uri]) => uri === 'blob:standalone-failed')).toHaveLength(1);
  } finally {
    Object.defineProperty(global, 'window', { configurable: true, value: previousWindow });
    Object.defineProperty(global, 'URL', { configurable: true, value: previousURL });
  }
});

test('reports a redacted aggregate when standalone media upload fails', async () => {
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  mockLaunchPicker.mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'file:///failed.jpg', width: 100, height: 80 }],
  });
  mockUploadFile.mockRejectedValue(new Error('https://signed.example/private?token=secret'));

  render(<NoteBlockEditor initialContent={null} onContentChange={jest.fn()} />);
  fireEvent.press(screen.getByTestId('request-image'));

  await waitFor(() => expect(mockUploadFile).toHaveBeenCalledTimes(1));
  expect(mockReportHandledFailure).toHaveBeenCalledWith(
    'noteEditor',
    'uploadBatch',
    expect.objectContaining({ message: 'note media batch upload failed' }),
    { failed: 1, total: 1, reason: 'image' },
  );
});

test('presign 不返回 fileUrl 时，独立编辑器插入本地预览并只上报 objectKey', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  mockLaunchPicker.mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'file:///keyed.jpg', width: 100, height: 80 }],
  });
  // notes/ 是私有目录：后端不再返回可直读的地址。
  mockRequestPresign.mockResolvedValue({
    uploadUrl: 'https://upload.example/keyed.jpg',
    fileUrl: null,
    key: 'notes/keyed.jpg',
    requiredHeaders: {},
  });
  const onMediaUploaded = jest.fn();

  render(
    <NoteBlockEditor
      initialContent={null}
      onContentChange={jest.fn()}
      onMediaUploaded={onMediaUploaded}
    />,
  );
  fireEvent.press(screen.getByTestId('request-image'));

  await waitFor(() => expect(onMediaUploaded).toHaveBeenCalledTimes(1));
  const [media] = onMediaUploaded.mock.calls[0];
  expect(media).toEqual(
    expect.objectContaining({ type: 'IMAGE', objectKey: 'notes/keyed.jpg' }),
  );
  // 没有可直读的地址就不上送 url，交给服务端按 objectKey 派生。
  expect(media).not.toHaveProperty('url');
  // 文档里的那一块仍然要看得见：用本地资源地址当预览。
  await waitFor(() =>
    expect(mockDomProps?.pendingInserts).toEqual([
      expect.objectContaining({
        type: 'image',
        url: 'file:///keyed.jpg',
        objectKey: 'notes/keyed.jpg',
      }),
    ]),
  );
  expect(alert).not.toHaveBeenCalled();
  expect(mockReportHandledFailure).not.toHaveBeenCalled();
});

test('readonly mode reaches the DOM editor and ignores delayed bridge content callbacks', async () => {
  const onChange = jest.fn();
  const rendered = render(<NoteBlockEditor initialContent={null} onContentChange={onChange} />);
  const writable = mockDomProps as unknown as { editable: boolean; onContentChange: (json: string) => void };
  rendered.rerender(<NoteBlockEditor initialContent={null} onContentChange={onChange} editable={false} />);
  expect((mockDomProps as unknown as { editable: boolean }).editable).toBe(false);
  writable.onContentChange(JSON.stringify([{ type: 'paragraph', content: [] }]));
  expect(onChange).not.toHaveBeenCalled();
  rendered.rerender(<NoteBlockEditor initialContent={null} onContentChange={onChange} editable />);
  (mockDomProps as unknown as { onContentChange: (json: string) => void }).onContentChange(JSON.stringify([{ type: 'paragraph', content: [] }]));
  expect(onChange).toHaveBeenCalledTimes(1);
  rendered.unmount();
});

type MockFitContentProps = {
  backgroundColor?: string;
  onContentHeightChange?: (height: number) => void;
};

const frameHeight = () =>
  StyleSheet.flatten(screen.getByTestId('note-block-editor-frame').props.style).height;

test('fit-content mode starts as one line, follows the reported height and caps it', () => {
  const windowHeight = Dimensions.get('window').height;
  render(
    <NoteBlockEditor initialContent={null} onContentChange={jest.fn()} fitContent />,
  );
  const domProps = () => mockDomProps as unknown as MockFitContentProps;

  expect(frameHeight()).toBe(46);
  expect(domProps().backgroundColor).toBe('#FFFFFF');

  act(() => domProps().onContentHeightChange?.(132));
  expect(frameHeight()).toBe(132);

  act(() => domProps().onContentHeightChange?.(windowHeight * 3));
  expect(frameHeight()).toBe(Math.round(windowHeight * 0.6));

  act(() => domProps().onContentHeightChange?.(12));
  expect(frameHeight()).toBe(46);
});

test('the default editor fills its parent and never asks the DOM for its height', () => {
  render(<NoteBlockEditor initialContent={null} onContentChange={jest.fn()} />);
  const frame = StyleSheet.flatten(screen.getByTestId('note-block-editor-frame').props.style);
  expect(frame).toEqual({ flex: 1 });
  expect((mockDomProps as unknown as MockFitContentProps).onContentHeightChange).toBeUndefined();
  expect((mockDomProps as unknown as MockFitContentProps).backgroundColor).toBeUndefined();
});

type MockReadyProps = {
  onEditorReady?: (rootWidth: number, rootHeight: number, viewportWidth: number, viewportHeight: number) => void;
};
const readyProps = () => mockDomProps as unknown as MockReadyProps;

describe('DOM editor health', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    (AppState as unknown as { currentState: string }).currentState = 'active';
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  test('Web DOM health waits for a slow code download, then times a mounted editor', async () => {
    const platform = Platform.OS;
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Platform.OS = 'web';
    Object.defineProperty(globalThis, 'window', { configurable: true, value: {} });
    let resolveModule!: (value: { default: () => React.ReactElement }) => void;
    mockLoadDOMModule.mockReturnValue(new Promise(resolve => { resolveModule = resolve; }));
    const view = render(<NoteBlockEditor initialContent={null} onContentChange={jest.fn()} />);
    try {
      expect(screen.getByRole('progressbar')).toBeTruthy();
      act(() => jest.advanceTimersByTime(15_000));
      expect(mockReportHandledFailure).not.toHaveBeenCalled();
      await act(async () => resolveModule({ default: () => <Text>Web editor loaded</Text> }));
      expect(screen.getByText('Web editor loaded')).toBeTruthy();
      act(() => jest.advanceTimersByTime(9999));
      expect(mockReportHandledFailure).not.toHaveBeenCalled();
      act(() => jest.advanceTimersByTime(1));
      expect(mockReportHandledFailure).toHaveBeenCalledTimes(1);
      expect(mockReportHandledFailure).toHaveBeenCalledWith(
        'noteEditor', 'domReadyTimeout', expect.any(Error), expect.objectContaining({ platform: 'web', durationMs: 10_000 }),
      );
    } finally {
      view.unmount();
      Platform.OS = platform;
      if (descriptor) Object.defineProperty(globalThis, 'window', descriptor);
      else Reflect.deleteProperty(globalThis, 'window');
    }
  });

  // 网页端组件在 web 上是桩、onLoadEnd 永不回调，曾经一直转圈；这类「加载不出来」现在要能看见。
  test('an editor that never reports ready within 10 seconds is reported once', () => {
    render(<NoteBlockEditor initialContent={null} onContentChange={jest.fn()} />);
    act(() => jest.advanceTimersByTime(10_000));

    expect(mockReportHandledFailure).toHaveBeenCalledWith(
      'noteEditor', 'domReadyTimeout', expect.any(Error), expect.objectContaining({ durationMs: 10_000 }),
    );
  });

  test('an editor that reports a sane layout is quiet', () => {
    render(<NoteBlockEditor initialContent={null} onContentChange={jest.fn()} />);
    act(() => readyProps().onEditorReady?.(390, 700, 390, 720));
    act(() => jest.advanceTimersByTime(10_000));

    expect(mockReportHandledFailure).not.toHaveBeenCalled();
  });

  // 安卓文字栏曾缩成 22px 宽，点哪儿都打不了字。
  test('a composer bar whose editor collapsed to a sliver is reported with its measurements', () => {
    render(<NoteBlockEditor initialContent={null} onContentChange={jest.fn()} fitContent />);
    act(() => readyProps().onEditorReady?.(22, 38, 390, 38));

    expect(mockReportHandledFailure).toHaveBeenCalledWith('noteEditor', 'domLayoutCollapsed', expect.any(Error), {
      rootWidth: 22, rootHeight: 38, viewportWidth: 390, viewportHeight: 38, platform: Platform.OS,
    });
  });

  test('a one-line composer bar is short by design, not collapsed', () => {
    render(<NoteBlockEditor initialContent={null} onContentChange={jest.fn()} fitContent />);
    act(() => readyProps().onEditorReady?.(390, 38, 390, 720));

    expect(mockReportHandledFailure).not.toHaveBeenCalled();
  });

  test('the full-screen editor collapsing in height is reported', () => {
    render(<NoteBlockEditor initialContent={null} onContentChange={jest.fn()} />);
    act(() => readyProps().onEditorReady?.(390, 40, 390, 720));

    expect(mockReportHandledFailure).toHaveBeenCalledWith(
      'noteEditor', 'domLayoutCollapsed', expect.any(Error), expect.objectContaining({ rootHeight: 40 }),
    );
  });
});

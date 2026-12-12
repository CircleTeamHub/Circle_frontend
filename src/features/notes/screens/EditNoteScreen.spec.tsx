import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { Alert, Keyboard, KeyboardAvoidingView, Modal, Platform, StyleSheet, View, type KeyboardEvent } from 'react-native';
import { setAudioModeAsync } from 'expo-audio';
import EditNoteScreen, { draftRecordFromServer, draftFingerprint } from './EditNoteScreen';
import { NoteMediaSortSheet } from '@/features/notes/components/NoteMediaSortSheet';
import { VideoDraftPreview } from '@/features/notes/components/VideoDraftPreview';
import { NoteVideoViewer } from '@/features/notes/components/NoteVideoViewer';
import { ImageViewer } from '@/components/ui/image-viewer';
import { createNote, updateNote } from '@/services/api/notes';
import { storage } from '@/storage';
import { usePreventRemove } from '@react-navigation/native';
import type { CreateNoteInput, NoteDetail, NoteDraftDetail } from '@/features/notes/types';
import { ApiError } from '@/services/api/api-error';
import { stageLocalNoteDraftDeletion, loadLocalNoteDraft, loadPendingNoteDraftDeletions } from '@/features/notes/utils/note-editor-drafts';
import { logClientDiagnostic } from '@/utils/client-diagnostics';
import { resetUploadProgress, startUploadProgress } from '@/stores/upload-progress-store';
import * as noteSections from '@/features/notes/utils/note-sections';
import { recordMetric } from '@/observability/metrics';
import { useCityPickStore } from '@/features/discover/store/use-city-pick-store';
jest.mock('@/observability/metrics', () => ({ recordMetric: jest.fn() }));

test('a media tile identifies its type in a badge without a section action footer', async () => {
  render(<EditNoteScreen />);
  const upload = await beginDeferredImageUpload();
  const tile = screen.getByTestId('note-media-preview-tile');
  expect(within(tile).getByText('notes.edit.composer.image')).toBeTruthy();
  expect(within(screen.getByTestId('note-image-section')).queryByRole('button', { name: 'notes.edit.addImage' })).toBeNull();
  await act(async () => { upload.resolve(); });
});

// 上传进度画在每张图自己的格子上(圆圈),不再有右上角的全局上传卡片;一张传完它的圆圈就消失。
test('each uploading image shows its own progress ring and no global upload card', async () => {
  render(<EditNoteScreen />);
  const upload = await beginDeferredImageUpload();
  const options = mockUploadFile.mock.calls[0][5] as { progressKey?: string; foreground?: boolean };
  expect(options?.progressKey).toEqual(expect.any(String));
  // 人就在编辑页等着:走 iOS 前台会话,不让系统后台排期拖在 99%。
  expect(options?.foreground).toBe(true);
  let transfer!: ReturnType<typeof startUploadProgress>;
  act(() => {
    transfer = startUploadProgress('image/jpeg', { progressKey: options.progressKey });
    transfer.update(30, 100);
  });
  try {
    expect(within(screen.getByTestId('note-media-preview-tile')).getByText('30%')).toBeTruthy();
    expect(screen.queryByTestId('upload-progress-host')).toBeNull();
    await act(async () => { transfer.finish(); upload.resolve(); });
    await waitFor(() => expect(screen.queryByTestId('note-media-upload-ring')).toBeNull());
  } finally { act(() => resetUploadProgress()); }
});

let mockSaveClock = 0;
jest.mock('@/observability/http-diagnostics', () => ({
  ...jest.requireActual('@/observability/http-diagnostics'),
  diagnosticNow: () => mockSaveClock,
}));
jest.mock('@/utils/client-diagnostics', () => ({
  ...jest.requireActual('@/utils/client-diagnostics'),
  logClientDiagnostic: jest.fn(),
}));

test('measures text save preparation, request waiting and reconciliation without logging note contents', async () => {
  const gate = createDeferred<void>();
  jest.mocked(createNote).mockImplementationOnce(async (input) => { await gate.promise; return noteResult(input); });
  render(<EditNoteScreen />);
  pressComposer('title');
  fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), 'Private title');
  mockSaveClock = 100;
  fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
  await waitFor(() => expect(createNote).toHaveBeenCalled());
  expect(logClientDiagnostic).toHaveBeenCalledWith('note.save.phase', { stage: 'prepare', durationMs: 0 });
  expect(logClientDiagnostic).not.toHaveBeenCalledWith('note.save.phase', expect.objectContaining({ stage: 'request' }));
  mockSaveClock = 2600;
  await act(async () => { gate.resolve(); await gate.promise; });
  expect(logClientDiagnostic).toHaveBeenCalledWith('note.save.phase', { stage: 'request', durationMs: 2500 });
  expect(logClientDiagnostic).toHaveBeenCalledWith('note.save.phase', { stage: 'reconcile', durationMs: 0 });
  expect(logClientDiagnostic).toHaveBeenCalledWith('note.save.completed', { durationMs: 2500 });
  expect(recordMetric).toHaveBeenCalledWith('app.operation.duration', 2500, { operation: 'noteCreate', outcome: 'success' });
  expect(mockRequestPresign).not.toHaveBeenCalled();
  expect(mockUploadFile).not.toHaveBeenCalled();
  expect(JSON.stringify(jest.mocked(logClientDiagnostic).mock.calls)).not.toContain('Private title');
});

test('reports the failed save phase without logging an API error body or the pending note', async () => {
  jest.mocked(createNote).mockImplementationOnce(async () => { mockSaveClock = 3100; throw new ApiError('private server error', { status: 0 }); });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  try {
    render(<EditNoteScreen />);
    pressComposer('title');
    fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), 'Private title');
    mockSaveClock = 100;
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
    await waitFor(() => expect(alert).toHaveBeenCalled());
    expect(logClientDiagnostic).toHaveBeenCalledWith('note.save.failed', { stage: 'request', durationMs: 3000 });
    expect(logClientDiagnostic).not.toHaveBeenCalledWith('note.save.completed', expect.anything());
    const diagnostic = JSON.stringify(jest.mocked(logClientDiagnostic).mock.calls);
    expect(diagnostic).not.toContain('Private title');
    expect(diagnostic).not.toContain('private server error');
  } finally { alert.mockRestore(); }
});

// 后端曾把正文清空、仍回 200：用户无感，上报里只能有块数，不能有正文。
test('a save the server answers with an emptied body is reported without the note text', async () => {
  jest.mocked(createNote).mockImplementationOnce(async (input) => {
    const saved = noteResult(input);
    return { ...saved, contentJson: [[]], sections: { ...saved.sections, text: { ...saved.sections?.text, contentJson: [[]] } } } as unknown as NoteDetail;
  });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  try {
    render(<EditNoteScreen />);
    pressComposer('title');
    pressComposer('text');
    fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), 'Private title');
    act(() => mockEditorProps?.onContentChange([{ type: 'paragraph', content: [{ type: 'text', text: 'Private body' }] }]));
    fireEvent.press(screen.getByText('notes.edit.done'));
    await waitFor(() => expect(mockReportHandledFailure).toHaveBeenCalledWith(
      // 发出的是正文段落 + 编辑器自己的 noteLayout 排版块（里面也带着文字），共 2 块。
      'noteSave', 'contentDropped', expect.any(Error), { sentBlocks: 2, returnedBlocks: 0 },
    ));
    expect(JSON.stringify(mockReportHandledFailure.mock.calls)).not.toContain('Private body');
  } finally { alert.mockRestore(); }
});

jest.mock('@/components/ui/image-viewer', () => ({ ImageViewer: jest.fn(() => null) }));
jest.mock('@/features/notes/components/NoteVideoViewer', () => ({ NoteVideoViewer: jest.fn(() => null) }));

test('ordinary and verification videos open their own full-screen source without saving the note', async () => {
  mockRouteId = 'playable-videos';
  const video = { type: 'VIDEO', objectKey: 'notes/video.mp4', url: 'https://cdn/video.mp4', posterUrl: 'https://cdn/poster.jpg', sortOrder: 0 };
  const verification = { type: 'VIDEO', objectKey: 'notes/check.mp4', url: 'https://cdn/check.mp4', sortOrder: 0 };
  mockFetchNoteDetail.mockResolvedValue({
    title: 'Videos', contentJson: [], media: [video, verification],
    sections: { media: { items: [video] }, showcase: { items: [verification] } },
    groups: [], pinned: false, createdAt: '2026-01-01T00:00:00Z',
  });
  render(<EditNoteScreen />);
  await screen.findByDisplayValue('Videos');
  expect(screen.UNSAFE_queryByType(NoteVideoViewer)).toBeNull();
  for (const [section, uri] of [['video', video.url], ['showcase', verification.url]]) {
    expect(within(screen.getByTestId(`note-${section}-section`)).getByTestId('note-material-badge')).toHaveTextContent(
      section === 'video' ? 'notes.edit.composer.video' : 'notes.edit.sections.showcase',
    );
    fireEvent.press(within(screen.getByTestId(`note-${section}-section`)).getByRole('button', { name: 'chat.detail.playVideo' }));
    expect(jest.mocked(NoteVideoViewer).mock.calls.at(-1)?.[0].uri).toBe(uri);
    act(() => jest.mocked(NoteVideoViewer).mock.calls.at(-1)?.[0].onClose());
    expect(screen.UNSAFE_queryByType(NoteVideoViewer)).toBeNull();
  }
  expect(createNote).not.toHaveBeenCalled();
  expect(updateNote).not.toHaveBeenCalled();
});

test('a selected local video can play while uploading and remains local after upload', async () => {
  const upload = createDeferred<void>();
  mockLaunchPicker.mockResolvedValue({ canceled: false, assets: [{ type: 'video', uri: 'file:///selected-video.mp4', duration: 1000, width: 100, height: 80 }] });
  mockRequestPresign.mockResolvedValue({ uploadUrl: 'https://upload/video', fileUrl: 'https://cdn/video', key: 'notes/video.mp4', requiredHeaders: {} });
  mockUploadFile.mockReturnValue(upload.promise);
  render(<EditNoteScreen />);
  pressComposer('video');
  const play = await screen.findByRole('button', { name: 'chat.detail.playVideo' });
  fireEvent.press(play);
  expect(jest.mocked(NoteVideoViewer).mock.calls.at(-1)?.[0].uri).toBe('file:///selected-video.mp4');
  await act(async () => { upload.resolve(); await upload.promise; });
  expect(screen.UNSAFE_getByType(NoteVideoViewer).props.uri).toBe('file:///selected-video.mp4');
});

test('a failed upload removes its video preview and closes the player', async () => {
  const upload = createDeferred<void>();
  mockLaunchPicker.mockResolvedValue({ canceled: false, assets: [{ type: 'video', uri: 'file:///failed-video.mp4', duration: 1000 }] });
  mockRequestPresign.mockResolvedValue({ uploadUrl: 'https://upload/video', key: 'notes/video.mp4', requiredHeaders: {} });
  mockUploadFile.mockReturnValue(upload.promise);
  render(<EditNoteScreen />);
  pressComposer('video');
  fireEvent.press(await screen.findByRole('button', { name: 'chat.detail.playVideo' }));
  expect(screen.UNSAFE_queryByType(NoteVideoViewer)).toBeTruthy();
  await act(async () => upload.reject(new Error('upload failed')));
  await waitFor(() => expect(screen.UNSAFE_queryByType(NoteVideoViewer)).toBeNull());
});

test('switching editor routes closes the previous note video preview', async () => {
  mockRouteId = 'first-video-note';
  const video = { type: 'VIDEO', objectKey: 'notes/video.mp4', url: 'https://cdn/video.mp4', sortOrder: 0 };
  mockFetchNoteDetail.mockResolvedValue({ title: 'First', contentJson: [], media: [video], sections: { media: { items: [video] } }, groups: [], pinned: false, createdAt: '2026-01-01T00:00:00Z' });
  const rendered = render(<EditNoteScreen />);
  fireEvent.press(await screen.findByRole('button', { name: 'chat.detail.playVideo' }));
  expect(screen.UNSAFE_queryByType(NoteVideoViewer)).toBeTruthy();
  mockRouteId = 'replacement-note';
  rendered.rerender(<EditNoteScreen />);
  expect(screen.UNSAFE_queryByType(NoteVideoViewer)).toBeNull();
});

test('leaving the editor focus closes the selected video', async () => {
  mockRouteId = 'video-focus';
  const video = { type: 'VIDEO', objectKey: 'notes/video.mp4', url: 'https://cdn/video.mp4', sortOrder: 0 };
  mockFetchNoteDetail.mockResolvedValue({ title: 'Video focus', contentJson: [], media: [video], sections: { media: { items: [video] } }, groups: [], pinned: false, createdAt: '2026-01-01T00:00:00Z' });
  render(<EditNoteScreen />);
  fireEvent.press(await screen.findByRole('button', { name: 'chat.detail.playVideo' }));
  expect(screen.UNSAFE_queryByType(NoteVideoViewer)).toBeTruthy();
  act(() => mockFocusCleanup?.());
  expect(screen.UNSAFE_queryByType(NoteVideoViewer)).toBeNull();
});

test('loads old mixed media into independent regions and deleting images preserves both video regions', async () => {
  mockRouteId = 'mixed-media-note';
  const image = { type: 'IMAGE', objectKey: 'notes/photo.jpg', url: 'https://cdn/photo.jpg', sortOrder: 0 };
  const video = { type: 'VIDEO', objectKey: 'notes/video.mp4', url: 'https://cdn/video.mp4', sortOrder: 1 };
  const verification = { type: 'VIDEO', objectKey: 'notes/check.mp4', url: 'https://cdn/check.mp4', sortOrder: 0 };
  mockFetchNoteDetail.mockResolvedValue({
    title: 'Mixed media', contentJson: [], media: [image, video, verification],
    sections: {
      text: { content: '', contentJson: [{ type: 'noteLayout', props: {
        blocks: [{ id: 'pictures', kind: 'image' }, { id: 'verification', kind: 'showcase' }],
        mediaBlocks: [{ id: 'pictures', target: 'media', objectKeys: [image.objectKey, video.objectKey] }],
      } }] }, media: { items: [image, video] }, showcase: { items: [verification] },
    }, groups: [], pinned: false, createdAt: '2026-01-01T00:00:00Z',
  });
  render(<EditNoteScreen />);
  await screen.findByDisplayValue('Mixed media');
  expect(within(screen.getByTestId('note-image-section')).getAllByTestId('note-media-preview-tile')).toHaveLength(1);
  expect(within(screen.getByTestId('note-video-section')).getAllByTestId('note-media-preview-tile')).toHaveLength(1);
  expect(within(screen.getByTestId('note-showcase-section')).getAllByTestId('note-media-preview-tile')).toHaveLength(1);
  // 区块是无小节头的白条：不再有「N 项」计数。
  expect(screen.queryByText(/notes\.edit\.itemsCount/)).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: 'notes.actions.deletenotes.edit.composer.image' }));
  fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
  await waitFor(() => expect(updateNote).toHaveBeenCalled());
  const input = jest.mocked(updateNote).mock.calls.at(-1)?.[1];
  expect(input?.sections?.media?.items.map((item) => item.objectKey)).toEqual([video.objectKey]);
  expect(input?.sections?.showcase?.items.map((item) => item.objectKey)).toEqual([verification.objectKey]);
  const marker = input?.contentJson?.find((block) => block.type === 'noteLayout') as any;
  const videoBlock = marker.props.blocks.find((block: any) => block.kind === 'video');
  expect(marker.props.mediaBlocks).toEqual(expect.arrayContaining([
    { id: videoBlock.id, target: 'media', objectKeys: [video.objectKey] },
    { id: 'verification', target: 'showcase', objectKeys: [verification.objectKey] },
  ]));
});

test('the city survives the server draft round trip and counts as an edit', () => {
  const withCity = draftRecordFromServer(reviewDraft({ city: '上海' }), 'city-draft');
  const withoutCity = draftRecordFromServer(reviewDraft(), 'city-draft');
  expect(withCity.city).toBe('上海');
  // 旧服务端的草稿没有这个字段：按未选处理。
  expect(withoutCity.city).toBeNull();
  expect(draftFingerprint(withCity)).not.toBe(draftFingerprint(withoutCity));
});

test('server drafts recover a separate video region from old mixed ownership', () => {
  const record = draftRecordFromServer(reviewDraft({ sections: {
    text: { content: '', contentJson: [{ type: 'noteLayout', props: {
      blocks: [{ id: 'pictures', kind: 'image' }],
      mediaBlocks: [{ id: 'pictures', target: 'media', objectKeys: ['image', 'video'] }],
    } }] }, media: { items: [
      { type: 'IMAGE', objectKey: 'image', url: 'https://cdn/image', sortOrder: 0 },
      { type: 'VIDEO', objectKey: 'video', url: 'https://cdn/video', sortOrder: 1 },
    ] },
  } }), 'mixed-draft');
  const videoBlock = record.composerBlocks.find((block) => block.kind === 'video');
  expect(videoBlock).toBeDefined();
  expect(record.mediaOwnerByClientId[record.mediaItems[0].clientId]).toBe('pictures');
  expect(record.mediaOwnerByClientId[record.mediaItems[1].clientId]).toBe(videoBlock?.id);
});

test('offers separate image and video blocks without a recording toolbar entry', async () => {
  render(<EditNoteScreen />);
  expect(screen.getByRole('button', { name: 'notes.edit.composer.image' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'notes.edit.composer.video' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'notes.edit.composer.media' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'notes.edit.composer.audio' })).toBeNull();

  mockRequestPermission.mockResolvedValue({ granted: true });
  mockLaunchPicker.mockResolvedValue({ canceled: true });
  pressComposer('image');
  await waitFor(() => expect(mockLaunchPicker).toHaveBeenLastCalledWith(expect.objectContaining({ mediaTypes: ['images'] })));
  pressComposer('video');
  await waitFor(() => expect(mockLaunchPicker).toHaveBeenLastCalledWith(expect.objectContaining({ mediaTypes: ['videos'] })));
  fireEvent.press(screen.getByRole('button', { name: 'notes.edit.composer.showcase' }));
  fireEvent.press(screen.getByRole('button', { name: 'notes.edit.addShowcaseVideo' }));
  await waitFor(() => expect(mockLaunchPicker).toHaveBeenCalledTimes(3));
  expect(mockLaunchPicker).toHaveBeenLastCalledWith(expect.objectContaining({ mediaTypes: ['videos'] }));
});

test('stacks complete editor images at full width and opens the tapped image in the viewer', async () => {
  mockRouteId = 'stacked-images';
  const images = [
    { id: 'one', type: 'IMAGE', objectKey: 'notes/one.jpg', url: 'https://cdn.example/one.jpg', width: 600, height: 900, sortOrder: 0 },
    { id: 'two', type: 'IMAGE', objectKey: 'notes/two.jpg', url: 'https://cdn.example/two.jpg', width: 900, height: 600, sortOrder: 1 },
  ];
  mockFetchNoteDetail.mockResolvedValue({
    title: 'Images', contentJson: [], media: images, sections: { media: { items: images } }, groups: [], pinned: false,
    createdAt: '2026-01-01T00:00:00Z',
  });
  render(<EditNoteScreen />);
  const previews = await screen.findAllByTestId('note-media-preview-image');
  const tiles = screen.getAllByTestId('note-media-preview-tile');
  expect(tiles).toHaveLength(2);
  expect(StyleSheet.flatten(tiles[0].props.style)).toMatchObject({ width: '100%', aspectRatio: 600 / 900 });
  expect(StyleSheet.flatten(tiles[1].props.style)).toMatchObject({ width: '100%', aspectRatio: 900 / 600 });
  expect(previews[0].props.contentFit).toBe('contain');
  fireEvent.press(screen.getAllByRole('button', { name: 'notes.edit.imageItem' })[1]);
  expect(jest.mocked(ImageViewer).mock.calls.at(-1)?.[0]).toMatchObject({
    visible: true, images: images.map((item) => item.url), cacheKeys: images.map((item) => item.objectKey), initialIndex: 1,
  });
  act(() => jest.mocked(ImageViewer).mock.calls.at(-1)?.[0].onClose());
  expect(screen.UNSAFE_queryByType(ImageViewer)).toBeNull();
  fireEvent.press(within(tiles[0]).getByRole('button', { name: 'notes.actions.deletenotes.edit.composer.image' }));
  expect(screen.getAllByTestId('note-media-preview-tile')).toHaveLength(1);
  expect(screen.getByTestId('note-media-preview-image').props.source.uri).toBe(images[1].url);
  fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
  await waitFor(() => expect(updateNote).toHaveBeenCalled());
  expect(jest.mocked(updateNote).mock.calls.at(-1)?.[1].sections?.media?.items.map((item) => item.objectKey)).toEqual([images[1].objectKey]);
});

test('reorders photos inside one image group and saves them in the new order', async () => {
  mockRouteId = 'reorder-images';
  const images = [
    { id: 'one', type: 'IMAGE', objectKey: 'notes/one.jpg', url: 'https://cdn.example/one.jpg', sortOrder: 0 },
    { id: 'two', type: 'IMAGE', objectKey: 'notes/two.jpg', url: 'https://cdn.example/two.jpg', sortOrder: 1 },
  ];
  mockFetchNoteDetail.mockResolvedValue({
    title: 'Images', contentJson: [], media: images, sections: { media: { items: images } }, groups: [], pinned: false,
    createdAt: '2026-01-01T00:00:00Z',
  });
  render(<EditNoteScreen />);
  await screen.findAllByTestId('note-media-preview-image');

  // 11.16 测试清单第 20 条:两张以上才给「调整顺序」,面板里拖完按新顺序显示和保存。
  fireEvent.press(screen.getByTestId('note-media-sort-open'));
  const sheet = screen.UNSAFE_getByType(NoteMediaSortSheet);
  expect(sheet.props.items.map((item: { clientId: string }) => item.clientId)).toHaveLength(2);
  act(() => sheet.props.onReorder([...sheet.props.items].reverse().map((item: { clientId: string }) => item.clientId)));
  expect(screen.getAllByTestId('note-media-preview-image').map((image) => image.props.source.uri))
    .toEqual([images[1].url, images[0].url]);

  fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
  await waitFor(() => expect(updateNote).toHaveBeenCalled());
  expect(jest.mocked(updateNote).mock.calls.at(-1)?.[1].sections?.media?.items.map((item) => item.objectKey))
    .toEqual([images[1].objectKey, images[0].objectKey]);
});

test('keeps legacy audio editable and saves its attachment after removing the recording toolbar entry', async () => {
  mockRouteId = 'legacy-audio';
  const audio = { id: 'voice', type: 'AUDIO', objectKey: 'notes/voice.m4a', url: 'https://cdn.example/voice.m4a', durationMs: 2400, sortOrder: 0 };
  mockFetchNoteDetail.mockResolvedValue({
    title: 'Legacy audio', contentJson: [], media: [audio], sections: { audio: { items: [audio] } }, groups: [], pinned: false,
    createdAt: '2026-01-01T00:00:00Z',
  });
  render(<EditNoteScreen />);
  await screen.findByDisplayValue('Legacy audio');
  expect(screen.queryByRole('button', { name: 'notes.edit.composer.audio' })).toBeNull();
  expect(screen.getByText('notes.edit.audioDuration')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'notes.edit.composer.sort' }));
  // 素材标签与排序列表都显示录音类型。
  expect(screen.getAllByText('notes.edit.composer.audio')).toHaveLength(2);
  fireEvent.press(screen.getByRole('button', { name: 'common.close' }));
  fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), 'Updated legacy audio');
  fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
  await waitFor(() => expect(updateNote).toHaveBeenCalled());
  expect(jest.mocked(updateNote).mock.calls.at(-1)?.[1].sections?.audio?.items).toEqual([
    expect.objectContaining({ objectKey: audio.objectKey, durationMs: 2400 }),
  ]);
});

// EditNoteScreen reads the current account for local/server draft persistence.
// The real auth store hydrates through native encrypted storage, which is not
// available in the Jest host; the editor behavior tests do not need a session.
const mockDraftAuth: { user: null | { id: string; nickname: string }; sessionEpoch: number } = { user: null, sessionEpoch: 0 };
jest.mock('@/stores/authStore', () => ({
  useAuthStore: Object.assign((selector: (state: typeof mockDraftAuth) => unknown) => selector(mockDraftAuth), { getState: () => mockDraftAuth }),
}));

jest.mock('@/storage', () => ({
  storage: {
    getString: jest.fn(),
    set: jest.fn(),
    remove: jest.fn(),
    getBoolean: jest.fn(),
    contains: jest.fn(),
    clearAll: jest.fn(),
  },
  mmkvJsonStorage: {
    getItem: jest.fn(),
    setItem: jest.fn(),
    removeItem: jest.fn(),
  },
}));

const mockNavigation = { dispatch: jest.fn(), setOptions: jest.fn() };
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockNavigation,
  usePreventRemove: jest.fn(),
}));

const mockRouter = { back: jest.fn(), push: jest.fn() };
const mockRequestPermission = jest.fn();
const mockLaunchPicker = jest.fn();
const mockRequestPresign = jest.fn();
const mockUploadFile = jest.fn();
const mockRecordingPermission = jest.fn();
const mockPersistRecording = jest.fn();
const mockRestoreRecording = jest.fn();
const mockRemoveRecording = jest.fn();
jest.mock('@/features/notes/utils/note-recording-storage', () => ({
  persistNoteRecording: (...args: unknown[]) => mockPersistRecording(...args),
  restoreNoteRecording: (...args: unknown[]) => mockRestoreRecording(...args),
  removeNoteRecording: (...args: unknown[]) => mockRemoveRecording(...args),
  isNoteRecordingId: (id: unknown) => typeof id === 'string' && /^recording-[a-z0-9-]{1,80}\.(m4a|webm)$/.test(id),
}));
const mockRecorder = {
  getStatus: jest.fn(() => ({ canRecord: true, durationMillis: 2400, url: 'file:///recording.m4a' })),
  prepareToRecordAsync: jest.fn(() => Promise.resolve()), record: jest.fn(),
  stop: jest.fn(() => Promise.resolve()), uri: 'file:///recording.m4a',
};
const mockPickerFriends = jest.fn();
const mockPickerCircles = jest.fn();
const mockCachedFriends = jest.fn();
const mockCachedCircles = jest.fn();
jest.mock('@/features/notes/utils/note-card-picker-cache', () => ({
  getCachedNotePickerFriends: (...args: unknown[]) => mockCachedFriends(...args),
  getCachedNotePickerGroups: (...args: unknown[]) => mockCachedCircles(...args),
  isNotePickerFriendsFresh: () => false, isNotePickerGroupsFresh: () => false,
  loadNotePickerFriends: (...args: unknown[]) => mockPickerFriends(...args),
  loadNotePickerGroups: (...args: unknown[]) => mockPickerCircles(...args),
  prefetchNoteCardPickerData: () => Promise.resolve(),
}));
const mockFetchNoteGroups = jest.fn();
const mockCreateNoteGroup = jest.fn();
const mockFetchNoteDetail = jest.fn();
const mockConsumePickedLocation = jest.fn();
const mockVideoThumbnailRelease = jest.fn();
const mockGeneratedVideoThumbnail = { nativeRefType: 'image', release: mockVideoThumbnailRelease };
const mockVideoPlayerRelease = jest.fn();
const mockGenerateThumbnails = jest.fn();
const mockReplaceVideoSource = jest.fn();
type MockStatusListener = (payload: { status: string }) => void;
const mockReportHandledFailure = jest.fn();
let mockRouteId: string | undefined;
let mockRouteDraftId: string | undefined;
let mockDraftMode: string | undefined;
const mockFetchDraft = jest.fn();
const mockSaveDraft = jest.fn();
const mockDeleteDraft = jest.fn();
let mockFocusCallback: (() => void | (() => void)) | undefined;
let mockFocusCleanup: (() => void) | undefined;
let mockEditorProps: {
  initialContent: Record<string, unknown>[] | null;
  onContentChange: (blocks: Record<string, unknown>[]) => void;
  editable?: boolean;
} | undefined;
let mockEditorRenderCount = 0;
type MockTranslate = (key: string, options?: Record<string, unknown>) => string;
const identityTranslate: MockTranslate = (key) => key;
// 语言切换会换掉 t 的身份 —— 用例要能模拟这一点。
let mockTranslate: MockTranslate = identityTranslate;
const mockLightThemeColors = {
  background: '#fff', surface: '#fff', surfaceBorder: '#ddd', text: '#111',
  textSecondary: '#666', primary: '#6200ee', brandPurple: '#6200ee', white: '#fff',
  surfaceMuted: '#f1f2f5', primaryLight: 'rgba(99, 102, 241, 0.15)', link: '#4F46E5',
  overlay: 'rgba(0,0,0,.4)', warning: '#f59e0b', danger: '#ef4444',
};
const mockDarkThemeColors = {
  ...mockLightThemeColors,
  background: '#1A1B23', surface: '#252630', text: '#FFFFFF',
  textSecondary: '#FFFFFF', white: '#FFFFFF', surfaceMuted: '#30323E',
  primaryLight: 'rgba(99, 102, 241, 0.25)', link: '#B18AFF',
};
let mockThemeMode: 'light' | 'dark' = 'light';
let mockThemeColors = mockLightThemeColors;

let mockSegments: string[] = ['(tabs)', 'profile', 'notes', 'edit'];
jest.mock('expo-router', () => {
  const ReactModule = jest.requireActual<typeof import('react')>('react');
  return {
    useRouter: () => mockRouter,
    useSegments: () => mockSegments,
    useLocalSearchParams: () => ({ id: mockRouteId, draftId: mockRouteDraftId, draftMode: mockDraftMode }),
    useFocusEffect: (callback: () => void | (() => void)) => {
      ReactModule.useEffect(() => {
        mockFocusCallback = callback;
        const cleanup = callback();
        mockFocusCleanup = typeof cleanup === 'function' ? cleanup : undefined;
        return () => {
          mockFocusCleanup?.();
          mockFocusCleanup = undefined;
        };
      }, [callback]);
    },
  };
});

jest.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: (...args: unknown[]) => mockRequestPermission(...args),
  launchImageLibraryAsync: (...args: unknown[]) => mockLaunchPicker(...args),
}));

jest.mock('expo-audio', () => ({
  AudioQuality: { MEDIUM: 'medium' },
  IOSOutputFormat: { MPEG4AAC: 'aac' },
  requestRecordingPermissionsAsync: (...args: unknown[]) => mockRecordingPermission(...args),
  setAudioModeAsync: jest.fn(() => Promise.resolve()),
  useAudioRecorder: () => mockRecorder,
}));

// 记录每一个 <Image> 的 source：位置预览那组断言关心的就是「渲染时有没有把
// 坐标交给第三方主机」，只有把 source 收集起来才看得见。
const imageSources: unknown[] = [];
jest.mock('expo-image', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    // props 保持 object：<View {...props} /> 只接受 ViewProps，收窄成
    // { source?: unknown } 会让这个展开在 tsc 下无重载可匹配。
    Image: (props: object) => {
      imageSources.push((props as { source?: unknown }).source);
      return <View {...props} />;
    },
  };
});

jest.mock('expo-video', () => {
  return {
    // 照 iOS 的行为：replaceAsync 先返回，视频过几个微任务才挂到播放器上并发出
    // readyToPlay；挂上之前截帧只会得到空数组。
    createVideoPlayer: () => {
      let loaded = false;
      const listeners = new Set<MockStatusListener>();
      const player = {
        duration: 0,
        status: 'idle',
        addListener: (_event: string, listener: MockStatusListener) => {
          listeners.add(listener);
          return { remove: () => { listeners.delete(listener); } };
        },
        replaceAsync: async (uri: unknown) => {
          mockReplaceVideoSource(uri);
          void Promise.resolve().then(() => undefined).then(() => undefined).then(() => {
            loaded = true;
            player.status = 'readyToPlay';
            listeners.forEach((listener) => listener({ status: 'readyToPlay' }));
          });
        },
        generateThumbnailsAsync: (...args: unknown[]) => (loaded ? mockGenerateThumbnails(...args) : Promise.resolve([])),
        release: mockVideoPlayerRelease,
      };
      return player;
    },
  };
});

jest.mock('@expo/vector-icons', () => {
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return { Ionicons: ({ name }: { name: string }) => <Text>{name}</Text> };
});

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: mockTranslate }),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

jest.mock('@/theme', () => ({
  Radius: { xs: 4, md: 8, lg: 12, pill: 999, full: 9999 },
  Spacing: { xs: 4, sm: 8, md: 12, lg: 16 },
  Typography: { small: {}, caption: {}, body: {}, h: {} },
  useTheme: () => ({
    resolvedMode: mockThemeMode,
    colors: mockThemeColors,
  }),
}));

jest.mock('@/features/notes/components/NoteBlockEditor', () => ({
  NoteBlockEditor: (props: NonNullable<typeof mockEditorProps>) => {
    // 每次渲染都记一笔：正文每敲一个字就整屏重渲染的话，这个计数会跟着涨。
    mockEditorRenderCount += 1;
    mockEditorProps = props;
    return null;
  },
}));

jest.mock('@/features/notes/store/use-note-location-picker-store', () => ({
  useNoteLocationPickerStore: (selector: (state: unknown) => unknown) =>
    selector({ consumePickedLocation: mockConsumePickedLocation }),
}));

jest.mock('@/services/api/notes', () => ({
  createNote: jest.fn(),
  createNoteGroup: (...args: unknown[]) => mockCreateNoteGroup(...args),
  fetchNoteDraft: (...args: unknown[]) => mockFetchDraft(...args),
  saveNoteDraft: (...args: unknown[]) => mockSaveDraft(...args),
  deleteNoteDraft: (...args: unknown[]) => mockDeleteDraft(...args),
  fetchNoteDetail: (...args: unknown[]) => mockFetchNoteDetail(...args),
  fetchNoteGroups: (...args: unknown[]) => mockFetchNoteGroups(...args),
  updateNote: jest.fn(),
}));

jest.mock('@/services/api/errors', () => ({
  getApiErrorMessage: (error: unknown) => {
    if (error instanceof Error && (error as Error & { status?: number }).status === 0) return error.message;
    return 'upload failed';
  },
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

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

/** 保存请求里 media 分区的条目（断言上送了哪些字段）。 */
function createdNoteMediaItems() {
  const [input] = jest.mocked(createNote).mock.calls[0];
  return input.sections?.media?.items ?? [];
}

function locationAction() {
  let node = screen.getByText('notes.edit.pickLocation');
  while (node.parent && typeof node.props.onPress !== 'function') {
    node = node.parent;
  }
  return node;
}

function pressComposer(kind: 'title' | 'text' | 'image' | 'video' | 'location') {
  fireEvent.press(screen.getByRole('button', { name: `notes.edit.composer.${kind}` }));
  if (kind === 'image' || kind === 'video') {
    const addButtons = screen.getAllByRole('button', { name: `notes.edit.add${kind === 'image' ? 'Image' : 'Video'}` });
    fireEvent.press(addButtons[addButtons.length - 1]);
  }
  // 位置：工具栏本身就会打开选择页。
}

test('a new note stays blank until the title toolbar action is pressed', () => {
  render(<EditNoteScreen />);

  expect(screen.queryByPlaceholderText('notes.edit.titlePlaceholder')).toBeNull();
  expect(screen.queryByRole('button', { name: 'notes.edit.groupsLabel' })).toBeNull();
  expect(mockEditorRenderCount).toBe(0);

  pressComposer('title');
  fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), '按需添加的标题');
  expect(screen.getByDisplayValue('按需添加的标题')).toBeTruthy();
  pressComposer('title');
  expect(screen.getAllByPlaceholderText('notes.edit.titlePlaceholder')).toHaveLength(1);
});

test('a fresh draft route hides an empty title added in the previous editor', () => {
  const rendered = render(<EditNoteScreen />);
  pressComposer('title');
  expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder')).toBeTruthy();

  mockRouteDraftId = 'another-new-draft';
  rendered.rerender(<EditNoteScreen />);
  expect(screen.queryByPlaceholderText('notes.edit.titlePlaceholder')).toBeNull();
  pressComposer('title');
  expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('');
});

test('an existing title stays editable after it is cleared for replacement', async () => {
  mockRouteId = 'replace-title-note';
  render(<EditNoteScreen />);
  await screen.findByDisplayValue('Replacement note');

  fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), '');
  expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('');
  fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), '新标题');
  fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
  await waitFor(() => expect(updateNote).toHaveBeenCalledWith(
    'replace-title-note', expect.objectContaining({ title: '新标题' }),
  ));
});

test('saving returns after server acceptance without waiting for draft cleanup', async () => {
  const cleanup = createDeferred<void>();
  mockDeleteDraft.mockReturnValueOnce(cleanup.promise);
  const rendered = render(<EditNoteScreen />);
  try {
    pressComposer('title');
    fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), '保存完成即返回');
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
    await waitFor(() => expect(createNote).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mockDeleteDraft).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalledTimes(1));
  } finally {
    await act(async () => { cleanup.resolve(); await cleanup.promise; });
    rendered.unmount();
  }
});

test('an accepted publication does not wait for an older cloud autosave', async () => {
  signedInDraft();
  mockFetchDraft.mockResolvedValue(reviewDraft());
  const autosave = createDeferred<NoteDraftDetail>();
  mockSaveDraft.mockReturnValueOnce(autosave.promise);
  const rendered = render(<EditNoteScreen />);
  try {
    await screen.findByDisplayValue('remote');
    fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), '比云草稿更新的正式保存');
    await waitFor(() => expect(mockSaveDraft).toHaveBeenCalledTimes(1), { timeout: 2500 });
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
    await waitFor(() => expect(createNote).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalledTimes(1));
  } finally {
    await act(async () => { autosave.resolve(reviewDraft()); await autosave.promise; });
    rendered.unmount();
  }
});

test('the title card picks a city with the shared picker, can clear it, and saves the chosen city', async () => {
  render(<EditNoteScreen />);
  pressComposer('title');
  fireEvent.press(screen.getByRole('button', { name: 'notes.edit.cityLabel' }));
  expect(mockRouter.push).toHaveBeenLastCalledWith(
    expect.objectContaining({ params: { target: 'note' } }),
  );

  // 城市页选完回到编辑页：focus 时取走结果。
  useCityPickStore.getState().pick('note', '成都');
  await act(async () => { mockFocusCallback?.(); });
  expect(screen.getByText('成都')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'notes.edit.cityLabel' }));
  expect(mockRouter.push).toHaveBeenLastCalledWith(
    expect.objectContaining({ params: { target: 'note', city: '成都' } }),
  );

  fireEvent.press(screen.getByRole('button', { name: 'notes.edit.cityClear' }));
  expect(screen.queryByText('成都')).toBeNull();
  useCityPickStore.getState().pick('note', '杭州');
  await act(async () => { mockFocusCallback?.(); });
  fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), '西湖边的茶馆');
  fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
  await waitFor(() => expect(createNote).toHaveBeenCalledWith(
    expect.objectContaining({ title: '西湖边的茶馆', city: '杭州' }),
  ));
});

test('a note saved without a city leaves the field out, so an older server still accepts it', async () => {
  render(<EditNoteScreen />);
  pressComposer('title');
  fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), '没选城市');
  fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
  await waitFor(() => expect(createNote).toHaveBeenCalledWith(
    expect.objectContaining({ title: '没选城市' }),
  ));
  expect(jest.mocked(createNote).mock.calls[0][0]).not.toHaveProperty('city');
});

// 守卫一直挂着；iOS 侧滑不看守卫，会把页面滑走而导航状态还留着它，草稿来不及落定。
test('the editor turns off swipe-back so leaving always goes through the draft-saving exit', () => {
  render(<EditNoteScreen />);
  expect(mockNavigation.setOptions).toHaveBeenCalledWith({ gestureEnabled: false });
});

test('saving a blank note reveals the required title so it can be corrected', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  render(<EditNoteScreen />);
  expect(screen.queryByPlaceholderText('notes.edit.titlePlaceholder')).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
  expect(alert).toHaveBeenCalledWith(
    'notes.edit.validationTitle', 'notes.edit.titleRequired', expect.any(Array),
  );
  expect(createNote).not.toHaveBeenCalled();
  fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), '补充标题后保存');
  fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
  await waitFor(() => expect(createNote).toHaveBeenCalledWith(
    expect.objectContaining({ title: '补充标题后保存' }),
  ));
});

// The first editor interaction pays the cold-cache cost of loading the rich
// editor and composer modules; keep that cost out of Jest's default 5s budget.
test('allows repeated text blocks and reorders each instance independently', async () => {
  render(<EditNoteScreen />);

  pressComposer('text');
  pressComposer('text');
  await waitFor(() => expect(mockEditorRenderCount).toBeGreaterThanOrEqual(2));

  fireEvent.press(screen.getByRole('button', { name: 'notes.edit.composer.sort' }));
  expect(screen.getByText('notes.edit.composer.text 1')).toBeTruthy();
  expect(screen.getByText('notes.edit.composer.text 2')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'common.close' }));
  pressComposer('title');
  fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), '可重复区块');
  fireEvent.press(screen.getByText('notes.edit.done'));
  await waitFor(() => expect(createNote).toHaveBeenCalled());
  const [input] = jest.mocked(createNote).mock.calls[0];
  const marker = input.contentJson?.find((block) => block.type === 'noteLayout') as
    | { props?: { blocks?: unknown } }
    | undefined;
  expect(marker?.props?.blocks).toEqual([
    { id: 'title-fixed', kind: 'title' },
    { id: 'text-1', kind: 'text' },
    { id: 'text-2', kind: 'text' },
  ]);
}, 20_000);

test('only adds singleton composer blocks once', async () => {
  render(<EditNoteScreen />);

  pressComposer('title');
  pressComposer('title');
  expect(screen.getAllByPlaceholderText('notes.edit.titlePlaceholder')).toHaveLength(1);

  pressComposer('location');
  await waitFor(() => expect(mockRouter.push).toHaveBeenCalledTimes(1));
  // 第二次点不再加区块，但要重新打开位置选择页，而不是没反应。
  pressComposer('location');
  expect(mockRouter.push).toHaveBeenCalledTimes(2);
  fireEvent.press(screen.getByRole('button', { name: 'notes.edit.composer.sort' }));
  // The toolbar label and the single sheet row are the only two occurrences.
  expect(screen.getAllByText('notes.edit.composer.location')).toHaveLength(2);
});

async function beginDeferredImageUpload() {
  const upload = createDeferred<void>();
  mockRequestPermission.mockResolvedValue({ granted: true });
  mockLaunchPicker.mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'file:///slow.jpg', width: 100, height: 80 }],
  });
  mockRequestPresign.mockResolvedValue({
    uploadUrl: 'https://upload.example/slow.jpg',
    fileUrl: 'https://cdn.example/slow.jpg',
    key: 'notes/slow.jpg',
    requiredHeaders: {},
  });
  mockUploadFile.mockReturnValue(upload.promise);

  pressComposer('image');
  await waitFor(() => expect(mockUploadFile).toHaveBeenCalledTimes(1));
  return upload;
}

// 本文件里第一条执行的用例：首次渲染才加载的那批模块（媒体选择器、缩略图、视频
// 预览）都算在它头上，冷缓存下会超过默认的 5 秒，热缓存下只要 0.3 秒。给它单独的
// 超时额度，而不是抬高全局 testTimeout —— 那会把别处真正的卡死一并藏掉。
test('keeps a selected video preview visible before and after its upload settles', async () => {
  const upload = createDeferred<void>();
  mockRequestPermission.mockResolvedValue({ granted: true });
  mockLaunchPicker.mockResolvedValue({
    canceled: false,
    assets: [{ type: 'video', uri: 'file:///picked-video.mp4', duration: 1_000, width: 100, height: 80 }],
  });
  mockRequestPresign.mockResolvedValue({
    uploadUrl: 'https://upload.example/picked-video.mp4',
    fileUrl: 'https://cdn.example/picked-video.mp4',
    key: 'notes/picked-video.mp4',
    requiredHeaders: {},
  });
  mockUploadFile.mockReturnValue(upload.promise);

  render(<EditNoteScreen />);
  pressComposer('video');
  await screen.findByTestId('note-media-preview-video');
  expect(screen.getByTestId('note-media-preview-video').props.source).toBe(mockGeneratedVideoThumbnail);
  // 视频格子同样不再垫一条写着「视频」的白条。
  expect(screen.queryByText('notes.edit.videoItem')).toBeNull();
  expect(mockVideoPlayerRelease).toHaveBeenCalledTimes(1);

  upload.resolve();
  await waitFor(() => expect(mockUploadFile).toHaveBeenCalledTimes(1));
  expect(screen.getByTestId('note-media-preview-video')).toBeTruthy();
}, 20_000);

test('releases an in-use native thumbnail when its video tile unmounts', async () => {
  const rendered = render(<VideoDraftPreview uri="file:///release-after-display.mp4" />);
  await screen.findByTestId('note-media-preview-video');

  rendered.unmount();
  expect(mockVideoThumbnailRelease).toHaveBeenCalledTimes(1);
});

test('releases the prior native thumbnail when its preview URI changes', async () => {
  const firstRelease = jest.fn();
  const secondRelease = jest.fn();
  const firstThumbnail = { nativeRefType: 'image', release: firstRelease };
  const secondThumbnail = { nativeRefType: 'image', release: secondRelease };
  mockGenerateThumbnails
    .mockResolvedValueOnce([firstThumbnail])
    .mockResolvedValueOnce([secondThumbnail]);
  const rendered = render(<VideoDraftPreview uri="file:///first-thumbnail.mp4" />);
  await screen.findByTestId('note-media-preview-video');

  rendered.rerender(<VideoDraftPreview uri="file:///second-thumbnail.mp4" />);
  await waitFor(() => expect(secondRelease).not.toHaveBeenCalled());
  await screen.findByTestId('note-media-preview-video');
  expect(firstRelease).toHaveBeenCalledTimes(1);

  rendered.unmount();
  expect(secondRelease).toHaveBeenCalledTimes(1);
});

test('releases a late native thumbnail when its tile unmounts during generation', async () => {
  const deferredThumbnail = createDeferred<typeof mockGeneratedVideoThumbnail[]>();
  mockGenerateThumbnails.mockReturnValueOnce(deferredThumbnail.promise);
  const rendered = render(<VideoDraftPreview uri="file:///release-late.mp4" />);
  await waitFor(() => expect(mockGenerateThumbnails).toHaveBeenCalledTimes(1));

  rendered.unmount();
  await act(async () => {
    deferredThumbnail.resolve([mockGeneratedVideoThumbnail]);
    await deferredThumbnail.promise;
  });
  expect(mockVideoThumbnailRelease).toHaveBeenCalledTimes(1);
});

// 重开的笔记里视频是远端地址：慢网加载不出来或设备解不开时保留黑色占位，但要上报，线上才看得到。
test('keeps the placeholder and reports when a video preview cannot load', async () => {
  mockReplaceVideoSource.mockImplementationOnce(() => {
    throw new Error('cannot open');
  });
  render(<VideoDraftPreview uri="https://cdn.example/broken.mp4" />);

  await waitFor(() =>
    expect(mockReportHandledFailure).toHaveBeenCalledWith(
      'noteVideoPreview',
      'captureFrame',
      expect.objectContaining({ message: 'cannot open' }),
    ),
  );
  expect(screen.getByTestId('note-media-preview-video-loading')).toBeTruthy();
});

test('caps a web-overflow photo pick at the 20-photo note limit in picker order and says what was skipped', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  mockRequestPermission.mockResolvedValue({ granted: true });
  mockLaunchPicker.mockResolvedValue({
    canceled: false,
    assets: Array.from({ length: 24 }, (_, index) => ({
      uri: `file:///section-${index}.jpg`, width: 100, height: 80,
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

  render(<EditNoteScreen />);
  pressComposer('image');

  // 每条笔记最多 20 张照片:选择器只给 20 个名额,网页端多选了也只上传前 20 张。
  await waitFor(() => expect(mockUploadFile).toHaveBeenCalledTimes(20));
  expect(mockLaunchPicker).toHaveBeenCalledWith(expect.objectContaining({ selectionLimit: 20 }));
  expect(mockRequestPresign.mock.calls.map(([request]) => request.filename)).toEqual(
    Array.from({ length: 20 }, (_, index) => `section-${index}.jpg`),
  );
  expect(alert).toHaveBeenCalledWith(
    'notes.editor.mediaTypeLimitTitle',
    'notes.editor.mediaTypeLimitTrimmed',
  );
});

test('does not start queued note images after switching accounts', async () => {
  const firstWave = createDeferred<void>();
  mockDraftAuth.user = { id: 'owner-a', nickname: 'A' };
  mockRequestPermission.mockResolvedValue({ granted: true });
  mockLaunchPicker.mockResolvedValue({
    canceled: false,
    assets: Array.from({ length: 4 }, (_, index) => ({
      uri: `file:///queued-${index}.jpg`, width: 100, height: 80,
    })),
  });
  mockRequestPresign.mockImplementation(({ filename }: { filename: string }) =>
    Promise.resolve({
      uploadUrl: `https://upload.example/${filename}`,
      key: `notes/${filename}`,
      requiredHeaders: {},
    }),
  );
  mockUploadFile.mockReturnValue(firstWave.promise);

  const rendered = render(<EditNoteScreen />);
  pressComposer('image');
  await waitFor(() => expect(mockUploadFile).toHaveBeenCalledTimes(3));

  mockDraftAuth.user = { id: 'owner-b', nickname: 'B' };
  mockDraftAuth.sessionEpoch += 1;
  rendered.rerender(<EditNoteScreen />);
  await act(async () => { firstWave.resolve(); });

  expect(mockRequestPresign).toHaveBeenCalledTimes(3);
  expect(mockUploadFile).toHaveBeenCalledTimes(3);
});

test('each add button opens the picker with only the slots left for that kind (20 photos / 5 videos / 5 verification videos)', async () => {
  mockRouteId = 'limit-slots';
  const photos = Array.from({ length: 18 }, (_, index) => ({
    id: `p${index}`, type: 'IMAGE', objectKey: `notes/p${index}.jpg`, url: `https://cdn.example/p${index}.jpg`, sortOrder: index,
  }));
  const showcase = Array.from({ length: 4 }, (_, index) => ({
    id: `s${index}`, type: 'VIDEO', objectKey: `notes/s${index}.mp4`, url: `https://cdn.example/s${index}.mp4`, sortOrder: index,
  }));
  mockFetchNoteDetail.mockResolvedValue({
    title: 'Limits', contentJson: [], media: [...photos, ...showcase],
    sections: { media: { items: photos }, showcase: { items: showcase } }, groups: [], pinned: false,
    createdAt: '2026-01-01T00:00:00Z',
  });
  mockRequestPermission.mockResolvedValue({ granted: true });
  mockLaunchPicker.mockResolvedValue({ canceled: true });
  render(<EditNoteScreen />);
  await screen.findAllByTestId('note-media-preview-image');

  pressComposer('image');
  await waitFor(() => expect(mockLaunchPicker).toHaveBeenLastCalledWith(expect.objectContaining({ selectionLimit: 2 })));
  pressComposer('video');
  await waitFor(() => expect(mockLaunchPicker).toHaveBeenLastCalledWith(expect.objectContaining({ selectionLimit: 5 })));
  fireEvent.press(screen.getByRole('button', { name: 'notes.edit.composer.showcase' }));
  const showcaseAdds = screen.getAllByRole('button', { name: 'notes.edit.addShowcaseVideo' });
  fireEvent.press(showcaseAdds[showcaseAdds.length - 1]);
  await waitFor(() => expect(mockLaunchPicker).toHaveBeenCalledTimes(3));
  expect(mockLaunchPicker).toHaveBeenLastCalledWith(expect.objectContaining({ selectionLimit: 1 }));
});

test('a note that already has 20 photos does not open the photo picker and says it is full', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  mockRouteId = 'full-photos';
  const photos = Array.from({ length: 20 }, (_, index) => ({
    id: `p${index}`, type: 'IMAGE', objectKey: `notes/p${index}.jpg`, url: `https://cdn.example/p${index}.jpg`, sortOrder: index,
  }));
  mockFetchNoteDetail.mockResolvedValue({
    title: 'Full', contentJson: [], media: photos, sections: { media: { items: photos } }, groups: [], pinned: false,
    createdAt: '2026-01-01T00:00:00Z',
  });
  mockRequestPermission.mockResolvedValue({ granted: true });
  render(<EditNoteScreen />);
  await screen.findAllByTestId('note-media-preview-image');

  pressComposer('image');
  await waitFor(() => expect(alert).toHaveBeenCalledWith(
    'notes.editor.mediaTypeLimitTitle',
    'notes.editor.mediaTypeLimitFull',
  ));
  expect(mockLaunchPicker).not.toHaveBeenCalled();
});

test('keeps an active web picker preview until the editor unmounts, then revokes it once', async () => {
  const previousWindow = global.window;
  const previousURL = global.URL;
  const revokeObjectURL = jest.fn();
  Object.defineProperty(global, 'window', { configurable: true, value: {} });
  Object.defineProperty(global, 'URL', { configurable: true, value: { revokeObjectURL } });
  mockRequestPermission.mockResolvedValue({ granted: true });
  mockLaunchPicker.mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'blob:active-image', width: 100, height: 80 }],
  });
  mockRequestPresign.mockResolvedValue({
    uploadUrl: 'https://upload.example/active-image.jpg',
    fileUrl: 'https://cdn.example/active-image.jpg',
    key: 'notes/active-image.jpg',
    requiredHeaders: {},
  });
  mockUploadFile.mockResolvedValue(undefined);

  try {
    const rendered = render(<EditNoteScreen />);
    pressComposer('image');
    await waitFor(() => expect(mockUploadFile).toHaveBeenCalledTimes(1));
    expect(revokeObjectURL).not.toHaveBeenCalled();

    rendered.unmount();
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:active-image');
  } finally {
    Object.defineProperty(global, 'window', { configurable: true, value: previousWindow });
    Object.defineProperty(global, 'URL', { configurable: true, value: previousURL });
  }
});

test('releases overflow and removed main-editor blob previews without revoking active ones early', async () => {
  const previousWindow = global.window;
  const previousURL = global.URL;
  const revokeObjectURL = jest.fn();
  Object.defineProperty(global, 'window', { configurable: true, value: {} });
  Object.defineProperty(global, 'URL', { configurable: true, value: { revokeObjectURL } });
  let resolveUpload!: () => void;
  const upload = new Promise<void>((resolve) => { resolveUpload = resolve; });
  mockRequestPermission.mockResolvedValue({ granted: true });
  mockLaunchPicker.mockResolvedValue({
    canceled: false,
    assets: [
      // 每条笔记最多 20 张照片:前 20 张留下,第 21 张超出名额。
      { uri: 'blob:main-active', width: 100, height: 80 },
      ...Array.from({ length: 19 }, (_, index) => ({ uri: `blob:main-kept-${index}` })),
      { uri: 'blob:main-overflow' },
    ],
  });
  mockRequestPresign.mockResolvedValue({
    uploadUrl: 'https://upload.example/image.jpg',
    fileUrl: 'https://cdn.example/image.jpg',
    key: 'notes/image.jpg',
    requiredHeaders: {},
  });
  mockUploadFile.mockReturnValue(upload);
  try {
    const rendered = render(<EditNoteScreen />);
    pressComposer('image');
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:main-overflow'));
    expect(revokeObjectURL).not.toHaveBeenCalledWith('blob:main-active');

    resolveUpload();
    await upload;
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'notes.actions.deletenotes.edit.composer.image' })).toHaveLength(20));
    fireEvent.press(screen.getAllByRole('button', { name: 'notes.actions.deletenotes.edit.composer.image' })[0]);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:main-active');

    rendered.unmount();
    expect(revokeObjectURL.mock.calls.filter(([uri]) => uri === 'blob:main-active')).toHaveLength(1);
    expect(revokeObjectURL.mock.calls.filter(([uri]) => uri === 'blob:main-overflow')).toHaveLength(1);
  } finally {
    Object.defineProperty(global, 'window', { configurable: true, value: previousWindow });
    Object.defineProperty(global, 'URL', { configurable: true, value: previousURL });
  }
});

test('releases rejected and failed main-editor blob picker URLs exactly once', async () => {
  const previousWindow = global.window;
  const previousURL = global.URL;
  const revokeObjectURL = jest.fn();
  Object.defineProperty(global, 'window', { configurable: true, value: {} });
  Object.defineProperty(global, 'URL', { configurable: true, value: { revokeObjectURL } });
  mockRequestPermission.mockResolvedValue({ granted: true });
  try {
    mockLaunchPicker.mockResolvedValue({
      canceled: false,
      assets: [{ type: 'video', uri: 'blob:main-rejected', fileSize: 201 * 1024 * 1024 }],
    });
    const rejected = render(<EditNoteScreen />);
    pressComposer('video');
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:main-rejected'));
    rejected.unmount();

    mockLaunchPicker.mockResolvedValue({ canceled: false, assets: [{ uri: 'blob:main-failed' }] });
    mockRequestPresign.mockRejectedValueOnce(new Error('presign failed'));
    const failed = render(<EditNoteScreen />);
    pressComposer('image');
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:main-failed'));
    failed.unmount();

    expect(revokeObjectURL.mock.calls.filter(([uri]) => uri === 'blob:main-rejected')).toHaveLength(1);
    expect(revokeObjectURL.mock.calls.filter(([uri]) => uri === 'blob:main-failed')).toHaveLength(1);
  } finally {
    Object.defineProperty(global, 'window', { configurable: true, value: previousWindow });
    Object.defineProperty(global, 'URL', { configurable: true, value: previousURL });
  }
});

test('releases an in-flight main-editor blob preview when its route is replaced', async () => {
  const previousWindow = global.window;
  const previousURL = global.URL;
  const revokeObjectURL = jest.fn();
  Object.defineProperty(global, 'window', { configurable: true, value: {} });
  Object.defineProperty(global, 'URL', { configurable: true, value: { revokeObjectURL } });
  const upload = createDeferred<void>();
  mockRequestPermission.mockResolvedValue({ granted: true });
  mockLaunchPicker.mockResolvedValue({ canceled: false, assets: [{ uri: 'blob:route-pending' }] });
  mockRequestPresign.mockResolvedValue({
    uploadUrl: 'https://upload.example/route.jpg', fileUrl: 'https://cdn.example/route.jpg',
    key: 'notes/route.jpg', requiredHeaders: {},
  });
  mockUploadFile.mockReturnValue(upload.promise);
  try {
    const rendered = render(<EditNoteScreen />);
    pressComposer('image');
    await waitFor(() => expect(mockUploadFile).toHaveBeenCalledTimes(1));

    mockRouteId = 'replacement-note';
    rendered.rerender(<EditNoteScreen />);
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:route-pending'));
    rendered.unmount();
    expect(revokeObjectURL.mock.calls.filter(([uri]) => uri === 'blob:route-pending')).toHaveLength(1);
  } finally {
    upload.resolve();
    Object.defineProperty(global, 'window', { configurable: true, value: previousWindow });
    Object.defineProperty(global, 'URL', { configurable: true, value: previousURL });
  }
});

beforeEach(() => {
  jest.mocked(createNote).mockReset().mockImplementation(async (input) => noteResult(input));
  jest.mocked(updateNote).mockReset().mockImplementation(async (id, input) => noteResult(input, id));
  mockDraftAuth.user = null; mockDraftAuth.sessionEpoch = 0; mockRouteDraftId = undefined; mockDraftMode = undefined;
  mockFetchDraft.mockReset().mockRejectedValue(new Error('missing')); mockSaveDraft.mockReset().mockResolvedValue({}); mockDeleteDraft.mockReset().mockResolvedValue(undefined);
  jest.clearAllMocks();
  mockRecordingPermission.mockReset().mockResolvedValue({ granted: true });
  mockPersistRecording.mockReset().mockResolvedValue({ localRecordingId: 'recording-test.m4a', uri: 'file:///documents/recording-test.m4a' });
  mockRestoreRecording.mockReset().mockResolvedValue('file:///documents/recording-test.m4a');
  mockRemoveRecording.mockReset().mockResolvedValue(undefined);
  mockRecorder.prepareToRecordAsync.mockReset().mockResolvedValue(undefined);
  mockRecorder.record.mockReset();
  mockRecorder.stop.mockReset().mockResolvedValue(undefined);
  mockRecorder.uri = 'file:///recording.m4a';
  mockRecorder.getStatus.mockReset().mockImplementation(() => ({ canRecord: true, durationMillis: 2400, url: mockRecorder.uri }));
  jest.mocked(setAudioModeAsync).mockReset().mockResolvedValue(undefined);
  mockPickerFriends.mockReset().mockResolvedValue([]);
  mockPickerCircles.mockReset().mockResolvedValue([]);
  mockCachedFriends.mockReset().mockReturnValue(null);
  mockCachedCircles.mockReset().mockReturnValue(null);
  jest.mocked(storage.getString).mockReset();
  jest.mocked(storage.set).mockReset();
  jest.mocked(storage.remove).mockReset();
  const localValues = new Map<string, string>();
  jest.mocked(storage.getString).mockImplementation((key) => localValues.get(key));
  jest.mocked(storage.set).mockImplementation((key, value) => { localValues.set(key, String(value)); });
  jest.mocked(storage.remove).mockImplementation((key) => localValues.delete(key));
  imageSources.length = 0;
  mockTranslate = identityTranslate;
  mockThemeMode = 'light';
  mockThemeColors = mockLightThemeColors;
  mockRouteId = undefined;
  mockFocusCallback = undefined;
  mockFocusCleanup = undefined;
  mockEditorProps = undefined;
  mockEditorRenderCount = 0;
  mockFetchNoteGroups.mockResolvedValue([]);
  mockCreateNoteGroup.mockReset().mockResolvedValue({ id: 'new-group', name: 'New group', sortOrder: 0, noteCount: 0 });
  mockFetchNoteDetail.mockResolvedValue({
    title: 'Replacement note', contentJson: [], media: [], sections: null, groups: [], pinned: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  });
  mockConsumePickedLocation.mockReturnValue(null);
  mockVideoPlayerRelease.mockClear();
  mockVideoThumbnailRelease.mockClear();
  mockGenerateThumbnails.mockResolvedValue([mockGeneratedVideoThumbnail]);
});

// 灰底预览按钮在白色底栏上几乎看不出来：改成品牌浅紫底 + 紫字，两种主题都要成立。
test.each([
  ['light', mockLightThemeColors],
  ['dark', mockDarkThemeColors],
] as const)('the preview button stands out from the %s footer', async (mode, themeColors) => {
  mockThemeMode = mode;
  mockThemeColors = themeColors;

  render(<EditNoteScreen />);

  const previewButton = await screen.findByRole('button', {
    name: 'notes.edit.composer.preview',
  });
  const buttonStyle = StyleSheet.flatten(previewButton.props.style);
  const previewLabel = screen.getByText('notes.edit.composer.preview');
  const labelStyle = StyleSheet.flatten(previewLabel.props.style);

  expect(buttonStyle.backgroundColor).toBe(themeColors.primaryLight);
  expect(buttonStyle.backgroundColor).not.toBe(themeColors.surface);
  expect(labelStyle.color).toBe(themeColors.link);
});

test('blurred uploads cannot alert over another route and focus restores usable media controls', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  render(<EditNoteScreen />);
  const upload = await beginDeferredImageUpload();
  pressComposer('location');

  expect(locationAction().props.disabled).toBe(true);
  fireEvent.press(locationAction());
  expect(mockRouter.push).not.toHaveBeenCalled();

  act(() => mockFocusCleanup?.());
  await act(async () => {
    upload.reject(new Error('network failed'));
    await Promise.resolve();
  });
  expect(alert).not.toHaveBeenCalled();

  act(() => {
    const cleanup = mockFocusCallback?.();
    mockFocusCleanup = typeof cleanup === 'function' ? cleanup : undefined;
  });
  expect(locationAction().props.disabled).toBe(false);
});

// 一次上传是 presign + PUT，几十秒起步。这段时间里去选个位置、挑个分组，本页就
// 失去焦点 —— 而完成路径原本头一句就是查所有权、失去就 return，于是**已经传完**的
// 对象被整批丢掉：字节已经躺在对象存储里，用户等的那几十秒白等。
test('失焦期间传完的媒体，回到页面后仍然保存得出去', async () => {
  jest.mocked(createNote).mockImplementation(async (input) => noteResult(input));
  render(<EditNoteScreen />);
  const upload = await beginDeferredImageUpload();

  act(() => mockFocusCleanup?.());
  await act(async () => {
    upload.resolve();
    await Promise.resolve();
  });
  act(() => {
    const cleanup = mockFocusCallback?.();
    mockFocusCleanup = typeof cleanup === 'function' ? cleanup : undefined;
  });

  pressComposer('title');
  fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), '标题');
  fireEvent.press(screen.getByText('notes.edit.done'));

  await waitFor(() => {
    expect(createNote).toHaveBeenCalledWith(
      expect.objectContaining({
        sections: expect.objectContaining({
          media: {
            items: [expect.objectContaining({ objectKey: 'notes/slow.jpg' })],
          },
        }),
      }),
    );
  });
  // notes/ 是私有目录：直连地址读不到，媒体只按 objectKey 上送。
  expect(createdNoteMediaItems()[0]).not.toHaveProperty('url');
});

test('converted HEIC keeps JPEG MIME and byte size when a section note is saved', async () => {
  jest.mocked(createNote).mockImplementation(async (input) => noteResult(input));
  mockRequestPermission.mockResolvedValue({ granted: true });
  mockLaunchPicker.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///photo.heic', mimeType: 'image/heic', fileSize: 9999 }] });
  mockRequestPresign.mockResolvedValue({ uploadUrl: 'https://upload.example/photo.jpg', key: 'notes/photo.jpg', fileUrl: null, requiredHeaders: { 'Content-Type': 'image/jpeg', 'Content-Length': '4321' } });
  mockUploadFile.mockResolvedValue(undefined);
  render(<EditNoteScreen />);
  pressComposer('image');
  await waitFor(() => expect(mockUploadFile).toHaveBeenCalledTimes(1));
  pressComposer('title');
  fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), 'HEIC test');
  fireEvent.press(screen.getByText('notes.edit.done'));
  await waitFor(() => expect(createNote).toHaveBeenCalledTimes(1));
  expect(createdNoteMediaItems()[0]).toEqual(expect.objectContaining({ objectKey: 'notes/photo.jpg', mimeType: 'image/jpeg', size: 4321 }));
  expect(jest.mocked(createNote).mock.calls[0][0].media[0]).toEqual(expect.objectContaining({ mimeType: 'image/jpeg', size: 4321 }));
});

test('presign 不返回 fileUrl 时，笔记媒体照常上传、预览并按 objectKey 保存', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  jest.mocked(createNote).mockImplementation(async (input) => noteResult(input));
  mockRequestPermission.mockResolvedValue({ granted: true });
  mockLaunchPicker.mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'file:///keyed.jpg', width: 100, height: 80 }],
  });
  // 后端对私有目录不再返回可直读的地址。
  mockRequestPresign.mockResolvedValue({
    uploadUrl: 'https://upload.example/keyed.jpg',
    fileUrl: null,
    key: 'notes/keyed.jpg',
    requiredHeaders: {},
  });
  mockUploadFile.mockResolvedValue(undefined);

  render(<EditNoteScreen />);
  pressComposer('image');
  await waitFor(() => expect(mockUploadFile).toHaveBeenCalledTimes(1));

  // 传完之后仍然看得见：远端没有能读的地址，缩略图继续用本地资源。
  await waitFor(() =>
    expect(
      screen
        .getAllByTestId('note-media-preview-image')
        .some((node) => node.props.source?.uri === 'file:///keyed.jpg'),
    ).toBe(true),
  );
  expect(alert).not.toHaveBeenCalled();
  expect(mockReportHandledFailure).not.toHaveBeenCalled();

  pressComposer('title');
  fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), '标题');
  fireEvent.press(screen.getByText('notes.edit.done'));

  await waitFor(() => expect(createNote).toHaveBeenCalledTimes(1));
  const [input] = jest.mocked(createNote).mock.calls[0];
  const items = createdNoteMediaItems();
  expect(items).toHaveLength(1);
  expect(items[0]).toEqual(expect.objectContaining({ type: 'IMAGE', objectKey: 'notes/keyed.jpg' }));
  // 没有地址就不要编一个出来：url 整个字段都不上送。
  expect(items[0]).not.toHaveProperty('url');
  expect(input.media).toHaveLength(1);
  expect(input.media[0]).toEqual(expect.objectContaining({ objectKey: 'notes/keyed.jpg' }));
  expect(input.media[0]).not.toHaveProperty('url');
});

test('a route id change abandons the previous upload without keeping controls locked', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const rendered = render(<EditNoteScreen />);
  const upload = await beginDeferredImageUpload();

  mockRouteId = 'replacement-note';
  rendered.rerender(<EditNoteScreen />);
  await act(async () => {
    upload.reject(new Error('network failed'));
    await Promise.resolve();
  });

  expect(alert).not.toHaveBeenCalled();
  expect(locationAction().props.disabled).toBe(false);
});

test('a replacement route cannot submit note A data as note B before B loads', async () => {
  const replacement = createDeferred<{
    title: string;
    contentJson: never[];
    media: never[];
    sections: null;
    groups: never[];
    pinned: boolean;
    createdAt: string;
  }>();
  mockRouteId = 'note-a';
  mockFetchNoteDetail.mockImplementation((id: string) =>
    id === 'note-a'
      ? Promise.resolve({
          title: 'Note A', contentJson: [], media: [], sections: null, groups: [], pinned: false,
          createdAt: '2026-01-01T00:00:00.000Z',
        })
      : replacement.promise,
  );
  jest.mocked(updateNote).mockImplementation(async (id, input) => noteResult(input, id));
  const rendered = render(<EditNoteScreen />);
  await screen.findByDisplayValue('Note A');
  const upload = await beginDeferredImageUpload();

  mockRouteId = 'note-b';
  rendered.rerender(<EditNoteScreen />);
  await waitFor(() => expect(mockFetchNoteDetail).toHaveBeenCalledWith('note-b'));
  expect(screen.queryByText('notes.edit.done')).toBeNull();
  expect(updateNote).not.toHaveBeenCalled();

  await act(async () => {
    replacement.resolve({
      title: 'Note B', contentJson: [], media: [], sections: null, groups: [], pinned: false,
      createdAt: '2026-02-01T00:00:00.000Z',
    });
    await replacement.promise;
  });
  await screen.findByDisplayValue('Note B');
  fireEvent.press(screen.getByText('notes.edit.done'));
  await waitFor(() => {
    expect(updateNote).toHaveBeenCalledWith(
      'note-b',
      expect.objectContaining({ title: 'Note B' }),
    );
  });
  upload.resolve();
});

test('a completed save cannot navigate away from a replacement note route', async () => {
  const save = createDeferred<Awaited<ReturnType<typeof updateNote>>>();
  mockRouteId = 'note-a';
  mockFetchNoteDetail.mockImplementation((noteId: string) =>
    Promise.resolve({
      title: noteId === 'note-a' ? 'Note A' : 'Note B',
      contentJson: [], media: [], sections: null, groups: [], pinned: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    }),
  );
  jest.mocked(updateNote).mockReturnValue(save.promise);
  const rendered = render(<EditNoteScreen />);
  await screen.findByDisplayValue('Note A');
  fireEvent.press(screen.getByText('notes.edit.done'));
  await waitFor(() => expect(updateNote).toHaveBeenCalledWith('note-a', expect.any(Object)));

  mockRouteId = 'note-b';
  rendered.rerender(<EditNoteScreen />);
  await screen.findByDisplayValue('Note B');

  await act(async () => {
    save.resolve({} as Awaited<ReturnType<typeof updateNote>>);
    await save.promise;
    await new Promise((resolve) => setTimeout(resolve, 250));
  });

  expect(mockRouter.back).not.toHaveBeenCalled();
  expect(screen.getByText('notes.edit.done')).toBeTruthy();
});

test('a failed save cannot alert over a replacement note route', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const save = createDeferred<Awaited<ReturnType<typeof updateNote>>>();
  mockRouteId = 'note-a';
  mockFetchNoteDetail.mockImplementation((noteId: string) =>
    Promise.resolve({
      title: noteId === 'note-a' ? 'Note A' : 'Note B',
      contentJson: [], media: [], sections: null, groups: [], pinned: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    }),
  );
  jest.mocked(updateNote).mockReturnValue(save.promise);
  const rendered = render(<EditNoteScreen />);
  await screen.findByDisplayValue('Note A');
  fireEvent.press(screen.getByText('notes.edit.done'));
  await waitFor(() => expect(updateNote).toHaveBeenCalledWith('note-a', expect.any(Object)));

  mockRouteId = 'note-b';
  rendered.rerender(<EditNoteScreen />);
  await screen.findByDisplayValue('Note B');
  await act(async () => {
    save.reject(new Error('late save failure'));
    try {
      await save.promise;
    } catch {
      // The component owns the rejection; this await only drains the deferred promise.
    }
  });

  expect(alert).not.toHaveBeenCalled();
  expect(screen.getByText('notes.edit.done')).toBeTruthy();
});

test('renders a map-selected location as read-only details and clears the saved payload', async () => {
  mockRouteId = 'located-note';
  mockFetchNoteDetail.mockResolvedValue({
    title: 'Located note',
    contentJson: [],
    media: [],
    sections: {
      location: {
        title: 'Harbor Cafe',
        address: '1 Ocean Drive, Seaside',
        latitude: 37.7749,
        longitude: -122.4194,
      },
    },
    groups: [],
    pinned: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  });
  jest.mocked(updateNote).mockImplementation(async (id, input) => noteResult(input, id));

  render(<EditNoteScreen />);
  await screen.findByDisplayValue('Located note');

  // 只留地名和地址本身，不再有「地点名称 / 详细地址」小标签。
  expect(screen.getByText('Harbor Cafe')).toBeTruthy();
  expect(screen.getByText('1 Ocean Drive, Seaside')).toBeTruthy();
  expect(screen.queryByText('notes.edit.locationPlaceNameLabel')).toBeNull();
  expect(screen.queryByText('notes.edit.locationAddressLabel')).toBeNull();
  expect(screen.queryByText('notes.edit.useCurrentLocation')).toBeNull();

  fireEvent.press(screen.getByLabelText(REMOVE_LOCATION_LABEL));
  fireEvent.press(screen.getByText('notes.edit.done'));

  await waitFor(() => {
    expect(updateNote).toHaveBeenCalledWith(
      'located-note',
      expect.objectContaining({
        sections: expect.objectContaining({ location: null }),
      }),
    );
  });
});

// 底图瓦片来自第三方主机。打开一篇存过位置的笔记就自动请求，等于把精确坐标 +
// 本机网络元数据交出去，而用户什么都没点。chat 的位置卡片早就定了规矩（见
// location-card.tsx 的注释与 location-card.spec.tsx）：显式点开才请求。
const MAP_LABEL = 'chat.location.showPreview';
// 选好位置后只剩区块自己的删除钮（「删除」+「位置」），不再另有一行「清除位置」。
const REMOVE_LOCATION_LABEL = 'notes.actions.deletenotes.edit.sections.location';

// 断言「有没有向任何外部主机发图片请求」而不是盯某一个域名：修复前用的是
// staticmap.openstreetmap.de，修复后用共享瓦片助手的 basemaps.cartocdn.com，
// 只盯其中一个都会让这条断言在另一侧变成永久绿灯。
const remoteImageRequests = () =>
  imageSources.filter((source) => {
    const uri =
      typeof source === 'string'
        ? source
        : typeof (source as { uri?: unknown })?.uri === 'string'
          ? ((source as { uri: string }).uri)
          : '';
    return /^https?:\/\//.test(uri);
  });

function locatedNote() {
  return {
    title: 'Located note',
    contentJson: [],
    media: [],
    sections: {
      location: {
        title: 'Harbor Cafe',
        address: '1 Ocean Drive, Seaside',
        latitude: 37.7749,
        longitude: -122.4194,
      },
    },
    groups: [],
    pinned: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
}

// 位置卡片整体量宽度，地图和它同宽；没点开地图时不再渲染灰色占位框。
function layoutMap() {
  fireEvent(screen.getByTestId('note-location-card'), 'layout', {
    nativeEvent: { layout: { width: 320, height: 126 } },
  });
}

describe('note location map preview', () => {
  it('requests no third-party map tile just by opening a note with a stored location', async () => {
    mockRouteId = 'located-note';
    mockFetchNoteDetail.mockResolvedValue(locatedNote());

    render(<EditNoteScreen />);
    await screen.findByDisplayValue('Located note');
    layoutMap();

    expect(remoteImageRequests()).toHaveLength(0);
  });

  // 收起地图不等于把「存的是哪儿」也藏起来：地点名和详细地址仍然要在。
  it('still shows the saved place while the map stays collapsed', async () => {
    mockRouteId = 'located-note';
    mockFetchNoteDetail.mockResolvedValue(locatedNote());

    render(<EditNoteScreen />);
    await screen.findByDisplayValue('Located note');

    expect(screen.getByText('Harbor Cafe')).toBeTruthy();
    expect(screen.getByText('1 Ocean Drive, Seaside')).toBeTruthy();
    expect(screen.getByText(MAP_LABEL)).toBeTruthy();
  });

  it('loads tiles only after the author asks for the map', async () => {
    mockRouteId = 'located-note';
    mockFetchNoteDetail.mockResolvedValue(locatedNote());

    render(<EditNoteScreen />);
    await screen.findByDisplayValue('Located note');
    layoutMap();
    expect(remoteImageRequests()).toHaveLength(0);

    fireEvent.press(screen.getByText(MAP_LABEL));

    expect(remoteImageRequests().length).toBeGreaterThan(0);
  });

  // 门禁的例外：坐标是本人刚在选点页选的，那一页已经拉过一整屏瓦片了。
  it('renders the map immediately for a location picked in this session', async () => {
    mockConsumePickedLocation.mockReturnValue({
      title: 'Harbor Cafe',
      address: '1 Ocean Drive, Seaside',
      latitude: 37.7749,
      longitude: -122.4194,
    });

    render(<EditNoteScreen />);
    pressComposer('location');
    await screen.findByText('Harbor Cafe');
    layoutMap();

    expect(screen.queryByText(MAP_LABEL)).toBeNull();
    expect(remoteImageRequests().length).toBeGreaterThan(0);
  });

  // 清掉位置要把同意也收回：下一个位置得重新点一次。
  it('collapses the map again once the location is cleared', async () => {
    mockConsumePickedLocation.mockReturnValue({
      title: 'Harbor Cafe',
      address: '1 Ocean Drive, Seaside',
      latitude: 37.7749,
      longitude: -122.4194,
    });

    render(<EditNoteScreen />);
    pressComposer('location');
    await screen.findByText('Harbor Cafe');
    layoutMap();
    expect(remoteImageRequests().length).toBeGreaterThan(0);

    fireEvent.press(screen.getByLabelText(REMOVE_LOCATION_LABEL));
    imageSources.length = 0;

    expect(screen.queryByText('Harbor Cafe')).toBeNull();
    expect(remoteImageRequests()).toHaveLength(0);
  });

  it('offers no map affordance for a legacy location without usable coordinates', async () => {
    mockRouteId = 'partial-location-note';
    const note = locatedNote();
    note.sections.location.longitude = null as unknown as number;
    mockFetchNoteDetail.mockResolvedValue(note);

    render(<EditNoteScreen />);
    await screen.findByDisplayValue('Located note');
    layoutMap();

    expect(screen.queryByText(MAP_LABEL)).toBeNull();
    expect(remoteImageRequests()).toHaveLength(0);
  });
});

test.each([
  ['latitude only', { latitude: 37.7749, longitude: null }],
  ['longitude only', { latitude: null, longitude: -122.4194 }],
])('keeps a legacy partial-coordinate location visible and clearable: %s', async (_label, coordinates) => {
  mockRouteId = 'partial-location-note';
  mockFetchNoteDetail.mockResolvedValue({
    title: 'Partial location note',
    contentJson: [],
    media: [],
    sections: {
      location: {
        title: null,
        address: null,
        ...coordinates,
      },
    },
    groups: [],
    pinned: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  });
  jest.mocked(updateNote).mockImplementation(async (id, input) => noteResult(input, id));

  render(<EditNoteScreen />);
  await screen.findByDisplayValue('Partial location note');

  expect(screen.getByText('notes.edit.locationPreviewTitle')).toBeTruthy();
  const clearLocation = screen.getByLabelText(REMOVE_LOCATION_LABEL);
  expect(clearLocation.props.accessibilityRole).toBe('button');

  fireEvent.press(clearLocation);
  fireEvent.press(screen.getByText('notes.edit.done'));

  await waitFor(() => {
    expect(updateNote).toHaveBeenCalledWith(
      'partial-location-note',
      expect.objectContaining({
        sections: expect.objectContaining({ location: null }),
      }),
    );
  });
});

test('saving a legacy URL-only showcase image retains its recovered ordinary media', async () => {
  const image = {
    id: 'stored-image',
    type: 'IMAGE' as const,
    objectKey: 'notes/legacy-image.jpg',
    url: 'https://cdn.example/legacy-image.jpg',
    mimeType: 'image/jpeg',
    size: 42,
    width: 640,
    height: 480,
    durationMs: null,
    posterUrl: null,
    sortOrder: 5,
  };
  mockRouteId = 'legacy-note';
  mockFetchNoteDetail.mockResolvedValue({
    title: 'Legacy note',
    contentJson: [{ type: 'image', props: { url: image.url } }],
    media: [image],
    sections: {
      showcase: { items: [{ type: 'IMAGE', url: image.url }] },
    },
    groups: [],
    pinned: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  });
  jest.mocked(updateNote).mockImplementation(async (id, input) => noteResult(input, id));

  render(<EditNoteScreen />);
  await screen.findByDisplayValue('Legacy note');
  fireEvent.press(screen.getByText('notes.edit.done'));

  await waitFor(() => {
    expect(updateNote).toHaveBeenCalledWith(
      'legacy-note',
      expect.objectContaining({
        sections: expect.objectContaining({
          media: { items: [expect.objectContaining({ objectKey: image.objectKey, url: image.url })] },
          showcase: { items: [] },
        }),
        media: [expect.objectContaining({ objectKey: image.objectKey, url: image.url })],
      }),
    );
  });
});

test('stored videos without posters show a frame grabbed from the video URL, never the URL as an image', async () => {
  mockRouteId = 'video-without-poster';
  mockGenerateThumbnails.mockResolvedValue([mockGeneratedVideoThumbnail]);
  mockFetchNoteDetail.mockResolvedValue({
    title: 'Stored video',
    contentJson: [],
    media: [{
      id: 'video-1', type: 'VIDEO', objectKey: 'notes/video.mp4',
      url: 'https://cdn.example/video.mp4', posterUrl: null, sortOrder: 0,
    }],
    sections: {
      media: { items: [] },
      showcase: { items: [{
        id: 'video-1', type: 'VIDEO', objectKey: 'notes/video.mp4',
        url: 'https://cdn.example/video.mp4', posterUrl: null, sortOrder: 0,
      }] },
    },
    groups: [], pinned: false, createdAt: '2026-01-01T00:00:00.000Z',
  });

  render(<EditNoteScreen />);
  await screen.findByDisplayValue('Stored video');

  // 重新打开的笔记没有本机文件、服务端也不给视频封面：以前这里是灰底图标。
  expect(await screen.findByTestId('note-media-preview-video')).toBeTruthy();
  expect(mockReplaceVideoSource).toHaveBeenCalledWith('https://cdn.example/video.mp4');
  expect(screen.queryByTestId('note-media-video-fallback')).toBeNull();
  expect(
    screen.queryAllByTestId('note-media-preview-image').some(
      (node) => node.props.source?.uri === 'https://cdn.example/video.mp4',
    ),
  ).toBe(false);
});

test('reports a redacted aggregate when a section upload batch partially fails', async () => {
  const uploadError = new Error('https://signed.example/private?token=secret');
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  mockRequestPermission.mockResolvedValue({ granted: true });
  mockLaunchPicker.mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'file:///one.jpg' }, { uri: 'file:///two.jpg' }],
  });
  mockRequestPresign.mockImplementation(({ filename }: { filename: string }) =>
    Promise.resolve({
      uploadUrl: `https://upload.example/${filename}`,
      fileUrl: `https://cdn.example/${filename}`,
      key: `notes/${filename}`,
      requiredHeaders: {},
    }),
  );
  mockUploadFile.mockRejectedValueOnce(uploadError).mockResolvedValueOnce(undefined);

  render(<EditNoteScreen />);
  pressComposer('image');

  await waitFor(() => expect(mockUploadFile).toHaveBeenCalledTimes(2));
  // 签名里带上失败种类，让网络断 / 预签名 403 / 超时在聚合里分得开；
  // 但原始 message 一个字都不能带出去 —— 它整条带着预签名 URL 和令牌。
  expect(mockReportHandledFailure).toHaveBeenCalledWith(
    'noteEditor',
    'sectionMediaUploadBatch',
    expect.objectContaining({
      message: 'note media batch upload failed [Error]',
    }),
      { failed: 1, total: 2, reason: 'media.image', errorNames: 'Error' },
  );
  const reported = mockReportHandledFailure.mock.calls.find(
    (call: unknown[]) => call[1] === 'sectionMediaUploadBatch',
  );
  expect(JSON.stringify(reported)).not.toContain('signed.example');
  expect(JSON.stringify(String((reported?.[2] as Error)?.message))).not.toContain('token');
});

test('unrecoverable legacy media blocks save with an actionable warning', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  mockRouteId = 'unrecoverable-note';
  mockFetchNoteDetail.mockResolvedValue({
    title: 'Unrecoverable note',
    contentJson: [{ type: 'image', props: { url: 'https://removed.example/legacy.jpg' } }],
    media: [],
    sections: {
      showcase: { items: [{ type: 'IMAGE', url: 'https://removed.example/legacy.jpg' }] },
    },
    groups: [],
    pinned: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  });

  render(<EditNoteScreen />);
  await screen.findByDisplayValue('Unrecoverable note');
  fireEvent.press(screen.getByText('notes.edit.done'));

  expect(updateNote).not.toHaveBeenCalled();
  expect(alert).toHaveBeenCalledWith(
    'notes.edit.legacyMediaUnavailableTitle',
    'notes.edit.legacyMediaUnavailableMessage',
  );
});

test.each(['IMAGE', 'VIDEO'] as const)('deleting another region keeps protection for an unrecoverable %s', async (missingType) => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  mockRouteId = 'missing-media-in-other-region';
  const validType = missingType === 'IMAGE' ? 'VIDEO' : 'IMAGE';
  mockFetchNoteDetail.mockResolvedValue({
    title: 'Missing media', contentJson: [], media: [], sections: {
      media: { items: [
        { type: missingType, url: 'https://removed.example/missing', sortOrder: 0 },
        { type: validType, objectKey: 'notes/valid', url: 'https://cdn/valid', sortOrder: 1 },
      ] },
    }, groups: [], pinned: false, createdAt: '2026-01-01T00:00:00Z',
  });
  render(<EditNoteScreen />);
  await screen.findByDisplayValue('Missing media');
  const removedKind = validType === 'IMAGE' ? 'image' : 'video';
  fireEvent.press(screen.getByRole('button', { name: `notes.actions.deletenotes.edit.composer.${removedKind}` }));
  fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
  expect(updateNote).not.toHaveBeenCalled();
  expect(alert).toHaveBeenCalledWith('notes.edit.legacyMediaUnavailableTitle', 'notes.edit.legacyMediaUnavailableMessage');
  const missingKind = missingType === 'IMAGE' ? 'image' : 'video';
  fireEvent.press(screen.getByRole('button', { name: `notes.actions.deletenotes.edit.composer.${missingKind}` }));
  fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
  await waitFor(() => expect(updateNote).toHaveBeenCalled());
  expect(jest.mocked(updateNote).mock.calls.at(-1)?.[1].sections?.media?.items).toEqual([]);
  alert.mockRestore();
});

// 这些旧媒体渲染不出来也删不掉，所以「完成」被永久挡住。此前这件事只在点「完成」
// 时才弹一次 —— 作者已经改完标题和正文，才发现这篇笔记根本存不了。
test('无法恢复的旧媒体一进页面就给出警告，而不是等到点完成', async () => {
  mockRouteId = 'unrecoverable-note';
  mockFetchNoteDetail.mockResolvedValue({
    title: 'Unrecoverable note',
    contentJson: [{ type: 'image', props: { url: 'https://removed.example/legacy.jpg' } }],
    media: [],
    sections: {
      showcase: { items: [{ type: 'IMAGE', url: 'https://removed.example/legacy.jpg' }] },
    },
    groups: [],
    pinned: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  });

  render(<EditNoteScreen />);
  await screen.findByDisplayValue('Unrecoverable note');

  expect(screen.getByTestId('note-unrecoverable-media-warning')).toBeTruthy();
});

test('没有无法恢复的旧媒体时不出现这条警告', async () => {
  mockRouteId = 'clean-note';
  mockFetchNoteDetail.mockResolvedValue({
    title: 'Clean note',
    contentJson: [],
    media: [],
    sections: { media: { items: [] }, showcase: { items: [] } },
    groups: [],
    pinned: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  });

  render(<EditNoteScreen />);
  await screen.findByDisplayValue('Clean note');

  expect(screen.queryByTestId('note-unrecoverable-media-warning')).toBeNull();
});

// t 在加载 effect 的依赖里时，切一次语言就会重跑整个 effect：setTitle('')、
// setMediaItems([]) 再重新拉服务端版本，作者没保存的编辑当场消失。
test('切换语言不会重新拉取笔记、冲掉未保存的编辑', async () => {
  mockRouteId = 'language-note';
  mockFetchNoteDetail.mockResolvedValue({
    title: 'Language note',
    contentJson: [],
    media: [],
    sections: { media: { items: [] }, showcase: { items: [] } },
    groups: [],
    pinned: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  });

  const rendered = render(<EditNoteScreen />);
  await screen.findByDisplayValue('Language note');
  pressComposer('title');
  fireEvent.changeText(
    screen.getByPlaceholderText('notes.edit.titlePlaceholder'),
    '改了一半的标题',
  );
  expect(mockFetchNoteDetail).toHaveBeenCalledTimes(1);

  mockTranslate = (key: string) => `en:${key}`;
  rendered.rerender(<EditNoteScreen />);

  expect(mockFetchNoteDetail).toHaveBeenCalledTimes(1);
  expect(screen.getByDisplayValue('改了一半的标题')).toBeTruthy();
});

test('transitively aliased legacy media saves as one recovered ordinary item', async () => {
  const old = {
    id: 'ordinary',
    type: 'IMAGE' as const,
    objectKey: 'notes/photo.jpg',
    url: 'https://cdn.example.test/photo-old.jpg',
    mimeType: 'image/jpeg',
    size: null,
    width: null,
    height: null,
    durationMs: null,
    posterUrl: null,
    sortOrder: 0,
  };
  mockRouteId = 'alias-chain-note';
  mockFetchNoteDetail.mockResolvedValue({
    title: 'Alias chain note',
    contentJson: [],
    media: [old],
    sections: {
      showcase: {
        items: [
          {
            type: 'IMAGE',
            objectKey: old.objectKey,
            url: 'https://signed.example.test/photo-new.jpg',
            width: 640,
          },
          {
            type: 'IMAGE',
            url: 'https://signed.example.test/photo-new.jpg',
            height: 480,
          },
        ],
      },
    },
    groups: [],
    pinned: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  });
  jest.mocked(updateNote).mockImplementation(async (id, input) => noteResult(input, id));

  render(<EditNoteScreen />);
  await screen.findByDisplayValue('Alias chain note');
  fireEvent.press(screen.getByText('notes.edit.done'));

  await waitFor(() => {
    expect(updateNote).toHaveBeenCalledWith(
      'alias-chain-note',
      expect.objectContaining({
        sections: expect.objectContaining({
          media: {
            items: [
              expect.objectContaining({
                objectKey: old.objectKey,
                url: old.url,
                width: 640,
                height: 480,
              }),
            ],
          },
          showcase: { items: [] },
        }),
      }),
    );
  });
});

test('empty and whitespace titles are rejected without an inline required hint', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  jest.mocked(createNote).mockImplementation(async (input) => noteResult(input));
  render(<EditNoteScreen />);
  const done = screen.getByRole('button', { name: 'notes.edit.done' });
  expect(done).toBeEnabled();
  fireEvent.press(done);
  expect(alert).toHaveBeenCalledWith(
    'notes.edit.validationTitle', 'notes.edit.titleRequired', expect.any(Array),
  );
  expect(screen.queryByText('notes.edit.titleRequired')).toBeNull();
  expect(createNote).not.toHaveBeenCalled();

  pressComposer('title');
  fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), '   ');
  fireEvent.press(done);
  expect(createNote).not.toHaveBeenCalled();
  fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), '标题已补全');
  expect(screen.queryByText('notes.edit.titleRequired')).toBeNull();
  fireEvent.press(done);
  await waitFor(() => expect(createNote).toHaveBeenCalledWith(
    expect.objectContaining({ title: '标题已补全' }),
  ));
});

test('groups are selected from a bottom sheet instead of rendering every group inline', async () => {
  mockFetchNoteGroups.mockResolvedValue([
    { id: 'work', name: '工作', sortOrder: 0, noteCount: 2 },
    { id: 'travel', name: '旅行', sortOrder: 1, noteCount: 1 },
  ]);
  render(<EditNoteScreen />);

  await waitFor(() => expect(mockFetchNoteGroups).toHaveBeenCalled());
  expect(screen.queryByText('工作')).toBeNull();

  pressComposer('title');
  fireEvent.press(screen.getByRole('button', { name: 'notes.edit.groupsLabel' }));
  expect(screen.getByText('notes.groupPicker.title')).toBeTruthy();
  expect(screen.getByRole('checkbox', { name: '工作' })).toBeTruthy();

  fireEvent.press(screen.getByRole('checkbox', { name: '工作' }));
  expect(screen.getAllByText('工作')).toHaveLength(2);

  fireEvent.press(screen.getByRole('button', { name: 'common.done' }));
  expect(screen.getAllByText('工作')).toHaveLength(1);
});

test('oversized pasted text stays editable, explains the limit, and saves in full after correction', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  jest.mocked(createNote).mockImplementation(async (input) => noteResult(input));
  render(<EditNoteScreen />);
  pressComposer('title');
  pressComposer('text');
  fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), '长文');
  const text = '文'.repeat(20_000) + '末';
  act(() => mockEditorProps?.onContentChange([
    { type: 'paragraph', content: [{ type: 'text', text }] },
  ]));
  expect(screen.getByText('notes.edit.textTooLong')).toBeTruthy();
  fireEvent.press(screen.getByText('notes.edit.done'));
  expect(alert).toHaveBeenCalledWith('notes.edit.validationTitle', 'notes.edit.textTooLong');
  expect(createNote).not.toHaveBeenCalled();

  const corrected = '文'.repeat(19_998) + '末尾';
  act(() => mockEditorProps?.onContentChange([
    { type: 'paragraph', content: [{ type: 'text', text: corrected }] },
  ]));
  expect(screen.queryByText('notes.edit.textTooLong')).toBeNull();
  fireEvent.press(screen.getByText('notes.edit.done'));
  await waitFor(() => expect(createNote).toHaveBeenCalledWith(
    expect.objectContaining({ content: corrected }),
  ));
});

test('too many pasted paragraphs are explained before sending a save request', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const groups = createDeferred<never[]>();
  mockFetchNoteGroups.mockReturnValue(groups.promise);
  render(<EditNoteScreen />);
  await act(async () => { groups.resolve([]); });
  pressComposer('title');
  pressComposer('text');
  fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), '段落测试');
  act(() => mockEditorProps?.onContentChange(Array.from({ length: 501 }, () => ({
    type: 'paragraph', content: [{ type: 'text', text: '短段落' }],
  }))));
  fireEvent.press(screen.getByText('notes.edit.done'));
  expect(alert).toHaveBeenCalledWith('notes.edit.validationTitle', 'notes.edit.tooManyParagraphs');
  expect(createNote).not.toHaveBeenCalled();
});

test('editing a legacy plain-text note preserves the complete body when saving', async () => {
  mockRouteId = 'legacy-text-note';
  const text = '旧笔记正文\n'.repeat(400) + '最后一段';
  mockFetchNoteDetail.mockResolvedValue({
    title: '旧笔记', content: text, contentJson: null,
    media: [], sections: null, groups: [], pinned: false,
  });
  jest.mocked(updateNote).mockImplementation(async (id, input) => noteResult(input, id));
  render(<EditNoteScreen />);
  await waitFor(() => expect(mockEditorProps?.initialContent).toEqual([
    { type: 'paragraph', content: [{ type: 'text', text, styles: {} }] },
  ]));
  fireEvent.press(screen.getByText('notes.edit.done'));
  await waitFor(() => expect(updateNote).toHaveBeenCalledWith(
    'legacy-text-note', expect.objectContaining({ content: text }),
  ));
});

// contentJson 里躺着编辑器的默认文档（一个空段落）而正文在旧的 content 字段上，
// 是历史笔记最常见的形状。按「块数为 0」判断注入就会漏掉它：打开编辑器是空的，
// 点一下完成就把服务端那份正文清成了 null。
test('a legacy note whose contentJson is only an empty paragraph keeps its body', async () => {
  mockRouteId = 'empty-paragraph-note';
  const text = '第一段旧正文\n第二段旧正文';
  mockFetchNoteDetail.mockResolvedValue({
    title: '旧笔记',
    content: text,
    contentJson: [{ type: 'paragraph', content: [] }],
    media: [], sections: null, groups: [], pinned: false,
  });
  jest.mocked(updateNote).mockImplementation(async (id, input) => noteResult(input, id));
  render(<EditNoteScreen />);

  await waitFor(() => expect(mockEditorProps?.initialContent).toEqual([
    { type: 'paragraph', content: [{ type: 'text', text, styles: {} }] },
  ]));
  fireEvent.press(screen.getByText('notes.edit.done'));
  await waitFor(() => expect(updateNote).toHaveBeenCalledWith(
    'empty-paragraph-note', expect.objectContaining({ content: text }),
  ));
});

// 已经有正文的笔记不能被旧 content 字段盖掉：注入只在「块里一个字都没有」时发生。
test('a note with real rich text is never overwritten by the legacy content field', async () => {
  mockRouteId = 'rich-text-note';
  mockFetchNoteDetail.mockResolvedValue({
    title: '富文本笔记',
    content: '过期的纯文本快照',
    contentJson: [{ type: 'paragraph', content: [{ type: 'text', text: '编辑器里的正文' }] }],
    media: [], sections: null, groups: [], pinned: false,
  });
  render(<EditNoteScreen />);

  await waitFor(() => expect(mockEditorProps?.initialContent).toEqual([
    { type: 'paragraph', content: [{ type: 'text', text: '编辑器里的正文' }] },
  ]));
});

test('opening a grouping sheet does not rebuild the unchanged note snapshot', async () => {
  const normalize = jest.spyOn(noteSections, 'normalizeNoteMediaSections');
  const view = render(<EditNoteScreen />);
  try {
    pressComposer('title');
    fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), 'Unchanged body');
    await act(async () => {});
    const before = normalize.mock.calls.length;
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.groupsLabel' }));
    expect(normalize.mock.calls.length).toBe(before);
  } finally { view.unmount(); normalize.mockRestore(); }
});

// 正文是一条和竞品一致的输入条：只有占位符和右侧删除，没有小节头、计数和内框。
// 正文统计放在屏外的小 store 里：每敲一个字都不能让整屏（分组 chip、媒体/展示
// 九宫格、地图预览）重渲染，超限提示只在条下那一小格里更新。
test('the body is a bare auto-height bar and typing never re-renders the screen', async () => {
  render(<EditNoteScreen />);
  pressComposer('text');
  await waitFor(() => expect(mockEditorProps).toBeDefined());

  expect(mockEditorProps).toEqual(expect.objectContaining({
    fitContent: true,
    mediaToolbarEnabled: false,
  }));
  // 不要「请输入」占位：空条就是空的。
  expect(mockEditorProps).not.toHaveProperty('placeholder');
  const bar = screen.getByTestId('note-text-section');
  expect(within(bar).queryByText('notes.edit.sections.text')).toBeNull();
  expect(screen.queryByText(/notes\.edit\.textCount/)).toBeNull();
  expect(screen.queryByRole('adjustable')).toBeNull();

  const editorPropsBeforeTyping = mockEditorProps;
  const rendersBeforeTyping = mockEditorRenderCount;
  for (const text of ['一', '一二', '一二三']) {
    act(() => mockEditorProps?.onContentChange([
      { type: 'paragraph', content: [{ type: 'text', text }] },
    ]));
  }
  expect(mockEditorRenderCount).toBe(rendersBeforeTyping);
  expect(mockEditorProps).toBe(editorPropsBeforeTyping);

  fireEvent.press(within(bar).getByRole('button', { name: 'notes.actions.deletenotes.edit.sections.text' }));
  expect(screen.queryByTestId('note-text-section')).toBeNull();
});

test('the title card has no date line and groups through a compact chip', () => {
  render(<EditNoteScreen />);
  pressComposer('title');

  const chip = screen.getByRole('button', { name: 'notes.edit.groupsLabel' });
  expect(chip.props.accessibilityValue).toEqual({ text: 'notes.edit.noGroups' });
  expect(within(chip).getByText('notes.edit.groupsLabel')).toBeTruthy();
  expect(screen.queryByText('notes.format.fullDate')).toBeNull();
});

// 分组和城市并排在标题下同一行，不再各占一整行；分组挤不下时自己省略，城市最多占半行。
test('the title card lays the group and city chips side by side in one row', () => {
  render(<EditNoteScreen />);
  pressComposer('title');

  const row = screen.getByTestId('note-title-chip-row');
  expect(StyleSheet.flatten(row.props.style)).toEqual(expect.objectContaining({ flexDirection: 'row' }));
  const groupChip = within(row).getByRole('button', { name: 'notes.edit.groupsLabel' });
  expect(within(row).getByRole('button', { name: 'notes.edit.cityLabel' })).toBeTruthy();
  expect(StyleSheet.flatten(groupChip.props.style)).toEqual(expect.objectContaining({ flexShrink: 1 }));
  expect(StyleSheet.flatten(within(row).getByTestId('note-city-chip').props.style)).toEqual(
    expect.objectContaining({ flexShrink: 0, maxWidth: '50%' }),
  );
});

test('the title tool draws a heading glyph so it no longer looks like the text tool', () => {
  render(<EditNoteScreen />);

  const titleTool = screen.getByRole('button', { name: 'notes.edit.composer.title' });
  expect(within(titleTool).getByTestId('composer-tool-glyph-title').props.children).toBe('T');
  const textTool = screen.getByRole('button', { name: 'notes.edit.composer.text' });
  expect(within(textTool).queryByTestId('composer-tool-glyph-text')).toBeNull();
});


function noteResult(input: CreateNoteInput, id = 'saved-note'): NoteDetail {
  return { id, title: input.title.trim(), content: input.content || null, contentJson: input.contentJson ?? null,
    sections: input.sections, media: input.media.map((item, index) => ({ ...item, id: String(index), url: item.url ?? '',
      mimeType: item.mimeType ?? null, size: item.size ?? null, width: item.width ?? null, height: item.height ?? null,
      durationMs: item.durationMs ?? null, posterUrl: item.posterUrl ?? null })),
    groups: (input.groupIds ?? []).map((groupId) => ({ id: groupId, name: groupId })), pinned: input.pinned ?? false,
    status: input.status ?? 'ACTIVE', available: true, contentPreview: null, cover: null,
    imageCount: 0, videoCount: 0, mediaCount: input.media.length, createdAt: '', updatedAt: '' };
}

test('saving a pinned unlisted note preserves pinned and leaves status to the server', async () => {
  mockDraftAuth.user = { id: 'owner-a', nickname: 'A' };
  mockRouteId = 'existing-note';
  const note = { ...noteResult({ title: 'Existing unlisted note', contentJson: [], media: [], groupIds: [], pinned: true }, 'existing-note'), status: 'UNLISTED' as const };
  mockFetchNoteDetail.mockResolvedValue(note);
  jest.mocked(updateNote).mockImplementation(async (_id, input) => ({ ...noteResult(input, 'existing-note'), status: 'UNLISTED' }));
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('Existing unlisted note'));
    fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), 'Edited title');
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
    await waitFor(() => expect(updateNote).toHaveBeenCalledTimes(1));
    const [id, input] = jest.mocked(updateNote).mock.calls[0];
    expect(id).toBe('existing-note');
    expect(input.pinned).toBe(true);
    expect(input.status).toBeUndefined();
    expect(input.title).toBe('Edited title');
    expect(createNote).not.toHaveBeenCalled();
    await waitFor(() => expect(mockDeleteDraft).toHaveBeenCalled());
  } finally { rendered.unmount(); }
});

// 编辑已有笔记，返回时只能存回原笔记，绝不另建一篇。
test('Back from editing an existing note saves into that note and never creates another', async () => {
  mockDraftAuth.user = { id: 'owner-a', nickname: 'A' };
  mockRouteId = 'existing-note';
  mockFetchNoteDetail.mockResolvedValue(noteResult({ title: 'Original note', contentJson: [], media: [], groupIds: [] }, 'existing-note'));
  jest.mocked(updateNote).mockImplementation(async (id, input) => noteResult(input, id));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('Original note'));
    fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), 'Edited title');
    rendered.rerender(<EditNoteScreen />);
    const guard = jest.mocked(usePreventRemove).mock.calls.at(-1)?.[1];
    act(() => guard?.({ data: { action: { type: 'GO_BACK' } } } as never));
    await waitFor(() => expect(updateNote).toHaveBeenCalledWith('existing-note', expect.objectContaining({ title: 'Edited title' })));
    await waitFor(() => expect(mockNavigation.dispatch).toHaveBeenCalledWith({ type: 'GO_BACK' }));
    expect(updateNote).toHaveBeenCalledTimes(1);
    expect(createNote).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
  } finally { rendered.unmount(); alert.mockRestore(); }
});

// 闪退补存靠它判断笔记在编辑开始后有没有被别处保存过（不比手机时钟）。
test('the autosaved draft of an existing note remembers which server version the edit started from', async () => {
  jest.useFakeTimers();
  mockDraftAuth.user = { id: 'owner-a', nickname: 'A' };
  mockRouteId = 'existing-note';
  const values = durableDraftStorage();
  mockFetchNoteDetail.mockResolvedValue({
    ...noteResult({ title: 'Original note', contentJson: [], media: [], groupIds: [] }, 'existing-note'),
    updatedAt: '2026-11-20T08:00:00.000Z',
  });
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('Original note'));
    fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), 'Edited title');
    await act(async () => { jest.advanceTimersByTime(700); await Promise.resolve(); });
    const stored = [...values.entries()]
      .filter(([key]) => key.startsWith('circle-im-note-draft:v1:'))
      .map(([, value]) => JSON.parse(value) as { noteId?: string; title?: string; baseNoteUpdatedAt?: string })
      .find((draft) => draft.noteId === 'existing-note');
    expect(stored?.title).toBe('Edited title');
    expect(stored?.baseNoteUpdatedAt).toBe('2026-11-20T08:00:00.000Z');
  } finally { rendered.unmount(); jest.useRealTimers(); }
});

test('accepts a successful PATCH when the server canonicalizes the edited note', async () => {
  mockDraftAuth.user = { id: 'owner-a', nickname: 'A' };
  mockRouteId = 'existing-note';
  const note = noteResult({ title: 'Original note', content: '', contentJson: [], media: [], groupIds: [] }, 'existing-note');
  mockFetchNoteDetail.mockResolvedValue(note);
  jest.mocked(updateNote).mockImplementation(async (id, input) => ({
    ...noteResult(input, id),
    title: input.title.trim().toUpperCase(),
    contentJson: null,
    sections: null,
    media: [],
    groups: [],
    mediaCount: 0,
  }));
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('Original note'));
    fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), 'Edited title');
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
    await waitFor(() => expect(updateNote).toHaveBeenCalledWith(
      'existing-note',
      expect.objectContaining({ title: 'Edited title' }),
    ));
    await waitFor(() => expect(mockDeleteDraft).toHaveBeenCalled());
    expect(screen.queryByText('notes.edit.pendingSubmitConflict')).toBeNull();
    expect(createNote).not.toHaveBeenCalled();
  } finally { rendered.unmount(); }
});

// Publishing or deleting a draft fences its ID in note-editor-drafts' module
// memory for the rest of the process (a consumed lifecycle ID never comes
// back). Jest keeps that module across tests, so each test resumes its own
// draft ID; otherwise one test's publication leaves the next editor loading.
let reviewDraftId = 'review-draft';
let reviewDraftSequence = 0;
beforeEach(() => { reviewDraftSequence += 1; reviewDraftId = `review-draft-${reviewDraftSequence}`; });

function reviewDraft(overrides: Partial<NoteDraftDetail> = {}): NoteDraftDetail {
  return {
    id: reviewDraftId, title: 'remote', content: null, contentJson: [], sections: null,
    contentPreview: null, mediaCount: 0, groupIds: [], mediaKeys: [],
    createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-06T00:00:00Z', ...overrides,
  };
}

function signedInDraft() {
  mockDraftAuth.user = { id: 'owner-a', nickname: 'A' };
  mockRouteDraftId = reviewDraftId;
}

test('Back from a new untouched editor does not publish an untitled note', async () => {
  signedInDraft();
  mockDraftMode = 'new';
  render(<EditNoteScreen />);
  const done = await screen.findByText('notes.edit.done');
  expect(done).toBeTruthy();
  const guard = jest.mocked(usePreventRemove).mock.calls.at(-1)?.[1];
  await act(async () => { guard?.({ data: { action: { type: 'GO_BACK' } } } as never); });
  expect(createNote).not.toHaveBeenCalled();
  expect(mockNavigation.dispatch).toHaveBeenCalledWith({ type: 'GO_BACK' });
});

test('viewing a recovered draft and going back leaves it for review', async () => {
  signedInDraft();
  mockDraftMode = 'recovery';
  mockFetchDraft.mockResolvedValue(reviewDraft());
  render(<EditNoteScreen />);
  await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
  const guard = jest.mocked(usePreventRemove).mock.calls.at(-1)?.[1];
  await act(async () => { guard?.({ data: { action: { type: 'GO_BACK' } } } as never); });
  expect(createNote).not.toHaveBeenCalled();
  expect(mockDeleteDraft).not.toHaveBeenCalled();
  expect(mockNavigation.dispatch).toHaveBeenCalledWith({ type: 'GO_BACK' });
});

test('server draft hydration restores each media region rather than combining them', () => {
  const record = draftRecordFromServer(reviewDraft({ sections: {
    text: { content: '', contentJson: [{ type: 'noteLayout', props: {
      blocks: [{ id: 'i1', kind: 'image' }, { id: 'i2', kind: 'image' }],
      mediaBlocks: [{ id: 'i1', target: 'media', objectKeys: ['one'] }, { id: 'i2', target: 'media', objectKeys: ['two'] }],
    } }] },
    media: { items: [{ type: 'IMAGE', objectKey: 'one', url: 'https://cdn/one', sortOrder: 0 }, { type: 'IMAGE', objectKey: 'two', url: 'https://cdn/two', sortOrder: 1 }] },
  } }), reviewDraftId);
  expect(record.mediaOwnerByClientId[record.mediaItems[0].clientId]).toBe('i1');
  expect(record.mediaOwnerByClientId[record.mediaItems[1].clientId]).toBe('i2');
  const refreshed = { ...record, mediaItems: record.mediaItems.map((item) => ({ ...item, url: item.url + '?new-signature', clientId: 'new-' + item.clientId })),
    mediaOwnerByClientId: Object.fromEntries(Object.entries(record.mediaOwnerByClientId).map(([key, owner]) => ['new-' + key, owner])) };
  expect(draftFingerprint(refreshed)).toBe(draftFingerprint(record));
  expect(draftFingerprint({ ...refreshed, title: 'changed' })).not.toBe(draftFingerprint(record));
  const pending = { ...record, mediaItems: [{ ...record.mediaItems[0], objectKey: '', previewUri: 'file:///first.jpg' }] };
  expect(draftFingerprint({ ...pending, mediaItems: [{ ...pending.mediaItems[0], previewUri: 'file:///replacement.jpg' }] })).not.toBe(draftFingerprint(pending));
});

test('a local mixed draft restores typed regions before previewing and saving', async () => {
  signedInDraft();
  const local = draftRecordFromServer(reviewDraft({ title: 'Local mixed', updatedAt: '2026-10-07T00:00:00Z', sections: {
    media: { items: [
      { type: 'IMAGE', objectKey: 'photo', url: 'https://cdn/photo.jpg', sortOrder: 0 },
      { type: 'VIDEO', objectKey: 'video', url: 'https://cdn/video.mp4', sortOrder: 1 },
    ] },
  } }), reviewDraftId);
  // Reproduce a snapshot written by the old editor, with both types owned by one image block.
  local.composerBlocks = [{ id: 'old-media', kind: 'image' }];
  local.mediaOwnerByClientId = Object.fromEntries(local.mediaItems.map((item) => [item.clientId, 'old-media']));
  jest.mocked(storage.getString).mockImplementation((key) => key.startsWith('circle-im-note-draft:v1:') ? JSON.stringify(local) : undefined);
  mockFetchDraft.mockResolvedValue(reviewDraft());
  render(<EditNoteScreen />);
  await screen.findByDisplayValue('Local mixed');
  expect(within(screen.getByTestId('note-image-section')).getAllByTestId('note-media-preview-tile')).toHaveLength(1);
  expect(within(screen.getByTestId('note-video-section')).getAllByTestId('note-media-preview-tile')).toHaveLength(1);
  fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
  await waitFor(() => expect(createNote).toHaveBeenCalled());
  const marker = jest.mocked(createNote).mock.calls.at(-1)?.[0].contentJson?.find((block) => block.type === 'noteLayout') as any;
  const videoBlock = marker.props.blocks.find((block: any) => block.kind === 'video');
  expect(marker.props.mediaBlocks).toEqual(expect.arrayContaining([
    { id: 'old-media', target: 'media', objectKeys: ['photo'] },
    { id: videoBlock.id, target: 'media', objectKeys: ['video'] },
  ]));
});

test.each([true, false])('draft hydration chooses the newest saved snapshot (remote newer: %s)', async (remoteNewer) => {
  signedInDraft();
  const local = draftRecordFromServer(reviewDraft({ title: 'local', updatedAt: remoteNewer ? '2026-10-05T00:00:00Z' : '2026-10-07T00:00:00Z' }), reviewDraftId);
  jest.mocked(storage.getString).mockImplementation((key) => key.startsWith('circle-im-note-draft:v1:') ? JSON.stringify(local) : undefined);
  mockFetchDraft.mockResolvedValue(reviewDraft());
  render(<EditNoteScreen />);
  await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe(remoteNewer ? 'remote' : 'local'));
  expect(mockFetchDraft).toHaveBeenCalledWith(reviewDraftId);
});

test('adding a region after restoring gapped IDs creates a distinct composer ID', async () => {
  signedInDraft();
  mockFetchDraft.mockResolvedValue(reviewDraft({ contentJson: [{ type: 'noteLayout', props: {
    blocks: [{ id: 'text-1', kind: 'text' }, { id: 'text-3', kind: 'text' }],
    textBlocks: [{ id: 'text-1', content: [] }, { id: 'text-3', content: [] }],
  } }] }));
  render(<EditNoteScreen />);
  await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
  pressComposer('text');
  await waitFor(() => expect(mockSaveDraft).toHaveBeenCalled(), { timeout: 2500 });
  const input = mockSaveDraft.mock.calls.at(-1)?.[1];
  const ids = input.contentJson.find((block: { type: string }) => block.type === 'noteLayout').props.blocks.map((block: { id: string }) => block.id);
  expect(ids).toContain('text-4');
  expect(new Set(ids).size).toBe(ids.length);
});

// 右滑返回:拦下 → 存草稿 → 放行并重发返回。重发若赶在重新渲染之前,守卫还是旧值又拦一次;
// 这时已经决定离开,不能再当成「保存进行中」弹「请先完成当前操作」把人困在空白编辑页里。
test('a back gesture re-prevented while already leaving still leaves instead of getting stuck on saving', async () => {
  signedInDraft();
  mockFetchDraft.mockResolvedValue(reviewDraft());
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  mockNavigation.dispatch.mockClear();
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    const staleGuard = jest.mocked(usePreventRemove).mock.calls.at(-1)?.[1];
    await act(async () => {
      staleGuard?.({ data: { action: { type: 'GO_BACK' } } } as never);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => {
      staleGuard?.({ data: { action: { type: 'GO_BACK' } } } as never);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await waitFor(() => expect(mockNavigation.dispatch).toHaveBeenCalledWith({ type: 'GO_BACK' }));
    expect(alert).not.toHaveBeenCalledWith('notes.edit.waitForMediaTitle', expect.anything());
  } finally { rendered.unmount(); alert.mockRestore(); }
});

// 草稿箱已取消:返回时改动直接存成笔记。本机连提交记录都存不下(还没发出去)时不能放人走,
// 让人选继续编辑,还是不存直接退出。
test('Back stays in the editor and offers to leave without saving when the save cannot even be recorded on the device', async () => {
  signedInDraft();
  mockFetchDraft.mockResolvedValue(reviewDraft());
  mockSaveDraft.mockRejectedValue(new Error('offline'));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    jest.mocked(storage.set).mockImplementation(() => { throw new Error('full'); });
    fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), 'unsaved');
    const guard = jest.mocked(usePreventRemove).mock.calls.at(-1)?.[1];
    await act(async () => { guard?.({ data: { action: { type: 'GO_BACK' } } } as never); await Promise.resolve(); });
    await waitFor(() => expect(alert).toHaveBeenCalledWith(
      'notes.edit.saveFailedTitle',
      'notes.edit.pendingSubmitStorageFailed',
      [expect.objectContaining({ text: 'notes.edit.keepEditing' }), expect.objectContaining({ text: 'notes.edit.exitWithoutSaving' })],
    ));
    expect(createNote).not.toHaveBeenCalled();
    expect(mockRouter.back).not.toHaveBeenCalled();
    expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('unsaved');
  } finally { rendered.unmount(); alert.mockRestore(); }
});

test('queued autosave does not send old-account content after switching accounts', async () => {
  signedInDraft();
  mockFetchDraft.mockResolvedValue(reviewDraft());
  const pending = createDeferred<unknown>();
  mockSaveDraft.mockReturnValueOnce(pending.promise);
  const rendered = render(<EditNoteScreen />);
  await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
  fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), 'first-account-write');
  await waitFor(() => expect(mockSaveDraft).toHaveBeenCalledTimes(1), { timeout: 2500 });
  fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), 'queued-old-content');
  await waitFor(() => expect(jest.mocked(storage.set).mock.calls.some(([, value]) => String(value).includes('queued-old-content'))).toBe(true), { timeout: 2500 });
  mockDraftAuth.user = { id: 'owner-b', nickname: 'B' }; mockDraftAuth.sessionEpoch += 1;
  rendered.rerender(<EditNoteScreen />);
  await act(async () => { pending.resolve({}); await pending.promise; });
  expect(mockSaveDraft.mock.calls.some(([, input]) => input.title === 'queued-old-content')).toBe(false);
  rendered.unmount();
});


test('reverting an autosaved edit writes the baseline back to the draft', async () => {
  signedInDraft();
  mockFetchDraft.mockResolvedValue(reviewDraft());
  render(<EditNoteScreen />);
  await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
  fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), 'temporary');
  await waitFor(() => expect(mockSaveDraft.mock.calls.some(([, input]) => input.title === 'temporary')).toBe(true), { timeout: 2500 });
  fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), 'remote');
  await waitFor(() => expect(mockSaveDraft.mock.calls.at(-1)?.[1].title).toBe('remote'), { timeout: 2500 });
});


test('keeps a stopped recording after presign failure and retries the same local file', async () => {
  signedInDraft();
  mockFetchDraft.mockResolvedValue(reviewDraft());
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  mockRequestPresign.mockReset().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({
    uploadUrl: 'https://storage.test/upload', key: 'notes/owner-a/recording.m4a', requiredHeaders: {},
  });
  mockUploadFile.mockReset().mockResolvedValue(undefined);
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    fireEvent.press(screen.getByText('notes.edit.startRecording'));
    await waitFor(() => expect(screen.getByText('notes.edit.stopRecording')).toBeTruthy());
    fireEvent.press(screen.getByText('notes.edit.stopRecording'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'common.retry' })).toBeEnabled());
    expect(screen.getByRole('button', { name: 'notes.edit.done' })).toBeDisabled();
    await waitFor(() => expect(jest.mocked(storage.set).mock.calls.some(([, value]) => String(value).includes('recording-test.m4a'))).toBe(true), { timeout: 2500 });
    expect(jest.mocked(storage.set).mock.calls.some(([, value]) => String(value).includes('file:///recording.m4a'))).toBe(false);
    fireEvent.press(screen.getByText('notes.edit.startRecording'));
    expect(mockRecorder.record).toHaveBeenCalledTimes(1);
    fireEvent.press(screen.getByRole('button', { name: 'common.retry' }));
    await waitFor(() => expect(mockRequestPresign).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'common.retry' })).toBeNull());
    expect(mockUploadFile.mock.calls.at(-1)?.[2]).toBe('file:///documents/recording-test.m4a');
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
    await waitFor(() => expect(createNote).toHaveBeenCalled());
    expect(jest.mocked(createNote).mock.calls.at(-1)?.[0].sections?.audio?.items[0].objectKey).toBe('notes/owner-a/recording.m4a');
  } finally { rendered.unmount(); alert.mockRestore(); }
});

test('does not publish while audio recording is active', async () => {
  signedInDraft();
  mockFetchDraft.mockResolvedValue(reviewDraft());
  const rendered = render(<EditNoteScreen />);
  await screen.findByText('notes.edit.startRecording');
  fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), 'Recording');
  fireEvent.press(screen.getByText('notes.edit.startRecording'));
  await waitFor(() => expect(screen.getByText('notes.edit.stopRecording')).toBeTruthy());
  const done = screen.getByRole('button', { name: 'notes.edit.done' });
  expect(done).toBeDisabled();
  fireEvent.press(done);
  expect(createNote).not.toHaveBeenCalled();
  expect(mockRouter.back).not.toHaveBeenCalled();
  rendered.unmount();
});

test.each([
  ['ios', 'contact'], ['ios', 'group'], ['android', 'contact'], ['android', 'group'],
] as const)('%s: searching %s cards keeps the picker above the keyboard and allows selection', async (platform, kind) => {
  const platformOverride = jest.replaceProperty(Platform, 'OS', platform);
  const visibility = jest.spyOn(Keyboard, 'isVisible').mockReturnValue(false);
  const listeners = new Map<string, Set<(event: KeyboardEvent) => void>>();
  const subscribe = jest.spyOn(Keyboard, 'addListener').mockImplementation((name, callback) => {
    const callbacks = listeners.get(name) ?? new Set();
    callbacks.add(callback);
    listeners.set(name, callbacks);
    return { remove: () => { callbacks.delete(callback); } } as ReturnType<typeof Keyboard.addListener>;
  });
  signedInDraft();
  mockFetchDraft.mockResolvedValue(reviewDraft());
  mockPickerFriends.mockResolvedValue([
    { id: 'match', nickname: 'Needle contact', remark: '', accountId: 'match' },
    { id: 'other', nickname: 'Other contact', remark: '', accountId: 'other' },
  ]);
  mockPickerCircles.mockResolvedValue([{ id: 'match', name: 'Needle group' }, { id: 'other', name: 'Other group' }]);
  const rendered = render(<EditNoteScreen />);
  try {
    await screen.findByDisplayValue('remote');
    fireEvent.press(screen.getByRole('button', { name: `notes.edit.composer.${kind}` }));
    if (kind === 'contact') fireEvent.press(screen.getByText('notes.edit.addContact'));
    const placeholder = `notes.edit.${kind === 'contact' ? 'contact' : 'group'}SearchPlaceholder`;
    const search = await screen.findByPlaceholderText(placeholder);
    await screen.findByRole('radio', { name: `Needle ${kind}` });
    const modal = screen.UNSAFE_getAllByType(Modal).find((node) => node.findAllByProps({ placeholder }).length > 0)!;
    expect(modal.props.statusBarTranslucent).toBe(true);
    const avoidingView = modal.findByType(KeyboardAvoidingView);
    expect(avoidingView.props.behavior).toBe('padding');
    const root = avoidingView.findAllByType(View)[0];
    await act(async () => {
      fireEvent(root, 'layout', { persist: () => undefined, nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 800 } } });
    });
    const emit = async (show: boolean) => {
      const name = `${platform === 'ios' ? 'keyboardWill' : 'keyboardDid'}${show ? 'Show' : 'Hide'}`;
      await act(async () => {
        for (const callback of listeners.get(name) ?? []) callback({ duration: 0, easing: 'keyboard', endCoordinates: {
          screenX: 0, screenY: show ? 500 : 800, width: 390, height: show ? 300 : 0,
        } });
      });
    };
    await emit(true);
    expect(StyleSheet.flatten(root.props.style).paddingBottom).toBe(300);
    fireEvent.changeText(search, 'Needle');
    expect(screen.queryByRole('radio', { name: `Other ${kind}` })).toBeNull();
    await emit(false);
    expect(StyleSheet.flatten(root.props.style).paddingBottom).toBe(0);
    await emit(true);
    fireEvent.press(screen.getByRole('radio', { name: `Needle ${kind}` }));
    fireEvent.press(screen.getByTestId('bottom-sheet-backdrop'));
    expect(screen.queryByPlaceholderText(placeholder)).toBeNull();
    await emit(false);

    fireEvent.press(screen.getByText(kind === 'contact' ? 'notes.edit.addContact' : 'notes.edit.addGroup'));
    const reopened = await screen.findByPlaceholderText(placeholder);
    expect(reopened.props.value).toBe('');
    const row = await screen.findByRole('radio', { name: `Needle ${kind}` });
    expect(row.props.accessibilityState.checked).toBe(false);
    fireEvent.press(row);
    fireEvent.press(screen.getByText('common.done'));
    expect(screen.queryByPlaceholderText(placeholder)).toBeNull();
    expect(screen.getByText(`Needle ${kind}`)).toBeTruthy();
  } finally {
    rendered.unmount();
    expect([...listeners.values()].every((callbacks) => callbacks.size === 0)).toBe(true);
    subscribe.mockRestore(); visibility.mockRestore(); platformOverride.restore();
  }
});

function mockCollectedNote(sections: Record<string, unknown>) {
  const sender = { id: 'sender', name: 'Default sender', faceURL: 'https://cdn/sender.jpg' };
  const group = { id: 'source-circle', name: 'Default group', faceURL: 'https://cdn/group.jpg' };
  const layout = [{ type: 'noteLayout', props: { blocks: [{ id: 'text-a', kind: 'text' }], order: ['text'] } }];
  mockRouteId = 'collected-note';
  mockFetchNoteDetail.mockResolvedValue({
    id: mockRouteId, title: 'Collected', content: 'Body', contentJson: layout, media: [], groups: [], pinned: false,
    createdAt: '2026-01-01T00:00:00Z', collectedFrom: {
      conversationType: 'group', conversationID: 'source-chat', clientMsgID: 'original', sender, group,
    }, sections: { text: { content: 'Body', contentJson: layout }, ...sections },
  });
  return { sender, group };
}

test('editing a collected note restores stored cards missing from the saved block layout', async () => {
  const { sender, group } = mockCollectedNote({
    contacts: { items: [{ id: 'sender', name: 'Default sender', faceURL: 'https://cdn/sender.jpg' }] },
    groups: { items: [{ id: 'old-group-id', circleId: 'source-circle', name: 'Default group', faceURL: 'https://cdn/group.jpg' }] },
  });
  const view = render(<EditNoteScreen />);
  try {
    await screen.findByText('Default sender');
    expect(screen.getByText('Default group')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
    await waitFor(() => expect(updateNote).toHaveBeenCalled());
    const input = jest.mocked(updateNote).mock.calls.at(-1)![1];
    expect(input.sections?.contacts?.items).toEqual([sender]);
    // 旧版圈子群名片的 id 原样回传，服务端才认得是库里已有的那张。
    expect(input.sections?.groups?.items).toEqual([expect.objectContaining({ ...group, id: 'old-group-id' })]);
    const marker = input.contentJson?.find((block) => block.type === 'noteLayout');
    expect(marker?.props).toMatchObject({ blocks: expect.arrayContaining([
      expect.objectContaining({ kind: 'contact' }), expect.objectContaining({ kind: 'group' }),
    ]) });
  } finally { view.unmount(); }
});

test('editing a legacy collected note without stored cards does not attach source cards the server would reject', async () => {
  mockCollectedNote({});
  const view = render(<EditNoteScreen />);
  try {
    await screen.findByDisplayValue('Collected');
    expect(screen.queryByText('Default sender')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
    await waitFor(() => expect(updateNote).toHaveBeenCalled());
    const input = jest.mocked(updateNote).mock.calls.at(-1)![1];
    expect(input.sections?.contacts?.items ?? []).toEqual([]);
    expect(input.sections?.groups?.items ?? []).toEqual([]);
  } finally { view.unmount(); }
});

test('the group-card toolbar opens the picker directly and displays and saves the chosen group', async () => {
  signedInDraft();
  mockFetchDraft.mockResolvedValue(reviewDraft());
  mockPickerCircles.mockResolvedValue([{ id: 'owned-group', name: 'Selected group', avatarUrl: 'https://cdn.test/group.jpg' }]);
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.composer.group' }));
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Selected group' })).toBeTruthy());
    expect(mockPickerCircles).toHaveBeenCalledWith('owner-a');
    expect(screen.queryByText('notes.edit.groupPickerHint')).toBeNull();
    fireEvent.press(screen.getByRole('radio', { name: 'Selected group' }));
    fireEvent.press(screen.getByText('common.done'));
    expect(screen.queryByRole('radio', { name: 'Selected group' })).toBeNull();
    expect(screen.getByText('Selected group')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
    await waitFor(() => expect(createNote).toHaveBeenCalled());
    expect(jest.mocked(createNote).mock.calls.at(-1)?.[0].sections?.groups?.items).toEqual([
      { id: 'owned-group', name: 'Selected group', faceURL: 'https://cdn.test/group.jpg' },
    ]);
  } finally { rendered.unmount(); }
});

test('the group-card toolbar reopens an existing card without duplicating its section and keeps it on cancel', async () => {
  signedInDraft();
  mockFetchDraft.mockResolvedValue(reviewDraft({ sections: {
    groups: { items: [{ id: 'owned-group', name: 'Existing group', faceURL: null }] },
  } }));
  mockCachedCircles.mockReturnValue([{ id: 'owned-group', name: 'Existing group' }]);
  mockPickerCircles.mockResolvedValue([{ id: 'owned-group', name: 'Existing group' }]);
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByText('Existing group')).toBeTruthy());
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.composer.group' }));
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Existing group' })).toBeTruthy());
    expect(screen.getByRole('radio', { name: 'Existing group' }).props.accessibilityState.checked).toBe(true);
    fireEvent.press(screen.getByText('common.cancel'));
    expect(screen.getByText('Existing group')).toBeTruthy();
    expect(screen.getAllByText('notes.edit.addGroup')).toHaveLength(1);
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
    await waitFor(() => expect(createNote).toHaveBeenCalled());
    expect(jest.mocked(createNote).mock.calls.at(-1)?.[0].sections?.groups?.items).toEqual([
      { id: 'owned-group', name: 'Existing group' },
    ]);
  } finally { rendered.unmount(); }
});

test.each(['contact', 'group'] as const)('clears %s picker rows and ignores the old response after switching accounts', async (kind) => {
  signedInDraft();
  mockFetchDraft.mockResolvedValue(reviewDraft());
  const pending = createDeferred<unknown[]>();
  const load = kind === 'contact' ? mockPickerFriends : mockPickerCircles;
  load.mockReturnValueOnce(pending.promise).mockResolvedValue([]);
  const cached = kind === 'contact' ? mockCachedFriends : mockCachedCircles;
  cached.mockImplementation((id) => id === 'owner-a' ? [kind === 'contact'
    ? { id: 'friend-a', nickname: 'Private A', remark: '', accountId: 'a' }
    : { id: 'circle-a', name: 'Private A' }] : null);
  const rendered = render(<EditNoteScreen />);
  const open = () => {
    fireEvent.press(screen.getByRole('button', { name: `notes.edit.composer.${kind}` }));
  };
  await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
  open();
  await waitFor(() => expect(load).toHaveBeenCalledWith('owner-a'));
  mockDraftAuth.user = { id: 'owner-b', nickname: 'B' }; mockDraftAuth.sessionEpoch += 1;
  rendered.rerender(<EditNoteScreen />);
  await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
  open();
  await waitFor(() => expect(load).toHaveBeenCalledWith('owner-b'));
  await act(async () => { pending.resolve(kind === 'contact'
    ? [{ id: 'late-a', nickname: 'Late Private A', remark: '', accountId: 'a' }]
    : [{ id: 'late-a', name: 'Late Private A' }]); await pending.promise; });
  expect(screen.queryByText('Private A')).toBeNull();
  expect(screen.queryByText('Late Private A')).toBeNull();
  rendered.unmount();
});


test('a legacy note with several contact cards opens the single-select picker with one card and saves one', async () => {
  signedInDraft();
  mockFetchDraft.mockResolvedValue(reviewDraft({ sections: {
    contacts: { items: [{ id: 'friend-1', name: 'One', faceURL: null }, { id: 'friend-2', name: 'Two', faceURL: null }] },
  } }));
  mockCachedFriends.mockReturnValue([
    { id: 'friend-1', nickname: 'One', remark: '', accountId: 'one' },
    { id: 'friend-2', nickname: 'Two', remark: '', accountId: 'two' },
  ]);
  mockPickerFriends.mockResolvedValue([
    { id: 'friend-1', nickname: 'One', remark: '', accountId: 'one' },
    { id: 'friend-2', nickname: 'Two', remark: '', accountId: 'two' },
  ]);
  jest.mocked(createNote).mockImplementationOnce(async (input) => noteResult(input));
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    // 名片已经在了，工具栏的「名片」仍要直接打开选择器（以前这里没反应）。
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.composer.contact' }));
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Two' })).toBeTruthy());
    expect(screen.getAllByText('notes.edit.addContact')).toHaveLength(1);
    // 旧数据两张名片都在，但单选器里只亮第一张。
    expect(screen.getByRole('radio', { name: 'One' }).props.accessibilityState?.checked).toBe(true);
    expect(screen.getByRole('radio', { name: 'Two' }).props.accessibilityState?.checked).toBe(false);
    expect(screen.getAllByRole('radio').filter((row) => row.props.accessibilityState?.checked)).toHaveLength(1);
    // 不做任何点选直接确认：也只保留一张。
    fireEvent.press(screen.getByText('common.done'));
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
    await waitFor(() => expect(createNote).toHaveBeenCalled());
    expect(jest.mocked(createNote).mock.calls.at(-1)?.[0].sections?.contacts?.items?.map((item) => item.id)).toEqual(['friend-1']);
  } finally { rendered.unmount(); }
});

test('a later edit of the same note uses a fresh draft lifecycle ID', async () => {
  mockRouteId = 'same-note';
  const submit = async () => {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('Replacement note'));
    fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), 'Changed');
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
    await waitFor(() => expect(updateNote).toHaveBeenCalled());
    return jest.mocked(updateNote).mock.calls.at(-1)?.[1].clientDraftID;
  };
  const first = render(<EditNoteScreen />);
  const oldId = await submit(); first.unmount();
  jest.mocked(updateNote).mockClear();
  const second = render(<EditNoteScreen />);
  const newId = await submit(); second.unmount();
  expect(oldId).toBeTruthy(); expect(newId).toBeTruthy(); expect(newId).not.toBe(oldId);
});

test('a fresh editor hydrates without requesting an unknown generated draft ID', async () => {
  mockDraftAuth.user = { id: 'owner-a', nickname: 'A' };
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByRole('button', { name: 'notes.edit.composer.title' })).toBeEnabled());
    expect(screen.queryByPlaceholderText('notes.edit.titlePlaceholder')).toBeNull();
    expect(mockFetchDraft).not.toHaveBeenCalled();
  } finally { rendered.unmount(); }
});

test('a resumed draft gates editing and submission until its remote contents arrive', async () => {
  signedInDraft();
  const pending = createDeferred<NoteDraftDetail>();
  mockFetchDraft.mockReturnValueOnce(pending.promise);
  jest.mocked(createNote).mockImplementation(async (input) => noteResult(input));
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(mockFetchDraft).toHaveBeenCalledWith(reviewDraftId));
    expect(screen.queryByPlaceholderText('notes.edit.titlePlaceholder')).toBeNull();
    expect(screen.queryByRole('button', { name: 'notes.edit.done' })).toBeNull();
    expect(createNote).not.toHaveBeenCalled();
    const body = [{ type: 'paragraph', content: [{ type: 'text', text: 'Saved body' }] }];
    await act(async () => {
      pending.resolve(reviewDraft({ sections: {
        text: { content: 'Saved body', contentJson: body },
        media: { items: [{ type: 'IMAGE', objectKey: 'notes/owner-a/saved.jpg', sortOrder: 0 }] },
      } }));
      await pending.promise;
    });
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    expect(mockEditorProps?.initialContent).toEqual(body);
    fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), 'Edited after hydration');
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
    await waitFor(() => expect(createNote).toHaveBeenCalled());
    const input = jest.mocked(createNote).mock.calls.at(-1)?.[0];
    expect(input).toEqual(expect.objectContaining({ title: 'Edited after hydration', content: 'Saved body' }));
    expect(input?.sections?.media?.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ objectKey: 'notes/owner-a/saved.jpg' }),
    ]));
  } finally { rendered.unmount(); }
});

test.each(['contentJson', 'sectionText'] as const)(
  'key-only media in a %s draft survives hydration and publication',
  async (source) => {
    signedInDraft();
    const blocks = [
      { type: 'paragraph', content: [{ type: 'text', text: 'Draft body' }] },
      { type: 'image', props: { objectKey: 'notes/owner-a/photo.jpg', width: 800, height: 600 } },
      { type: 'video', props: { objectKey: 'notes/owner-a/video.mp4', durationMs: 2400 } },
    ];
    const draft = reviewDraft({
      mediaKeys: ['notes/owner-a/photo.jpg', 'notes/owner-a/video.mp4'],
      ...(source === 'contentJson' ? { contentJson: blocks } : {
        sections: { text: { content: 'Draft body', contentJson: blocks } },
      }),
    });
    const record = draftRecordFromServer(draft, reviewDraftId);
    expect(record.mediaItems).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'IMAGE', objectKey: 'notes/owner-a/photo.jpg', width: 800, height: 600 }),
      expect.objectContaining({ type: 'VIDEO', objectKey: 'notes/owner-a/video.mp4', durationMs: 2400 }),
    ]));
    expect(Object.values(record.textBlocksById).flat()).toEqual([blocks[0]]);
    mockFetchDraft.mockResolvedValue(draft);
    jest.mocked(createNote).mockImplementation(async (input) => noteResult(input));
    const rendered = render(<EditNoteScreen />);
    try {
      await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
      fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
      await waitFor(() => expect(createNote).toHaveBeenCalled());
      const input = jest.mocked(createNote).mock.calls.at(-1)?.[0];
      expect(input?.sections?.media?.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ objectKey: 'notes/owner-a/photo.jpg' }),
        expect.objectContaining({ objectKey: 'notes/owner-a/video.mp4' }),
      ]));
      expect(input?.content).toBe('Draft body');
    } finally { rendered.unmount(); }
  },
);

test.each(['contentJson', 'sectionText'] as const)(
  'draft hydration preserves nested children in %s text blocks',
  (source) => {
    const nested = { type: 'paragraph', content: [{ type: 'text', text: 'Parent' }], children: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Child' }], children: [
        { type: 'image', props: { objectKey: 'notes/owner-a/nested.jpg', url: 'https://signed.test/nested.jpg' } },
      ] },
    ] };
    const record = draftRecordFromServer(reviewDraft(source === 'contentJson'
      ? { contentJson: [nested] }
      : { sections: { text: { content: 'Parent\nChild', contentJson: [nested] } } }), reviewDraftId);
    expect(Object.values(record.textBlocksById).flat()).toEqual([nested]);
  },
);

test('Back keeps an active recording available until it is explicitly stopped', async () => {
  signedInDraft();
  mockFetchDraft.mockResolvedValue(reviewDraft());
  mockRequestPresign.mockReset().mockResolvedValue({
    uploadUrl: 'https://storage.test/upload', key: 'notes/owner-a/recording.m4a', requiredHeaders: {},
  });
  mockUploadFile.mockReset().mockResolvedValue(undefined);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), 'Recording draft');
    // Once the region and title are autosaved, their fingerprint cannot warn about the recording.
    await waitFor(() => expect(mockSaveDraft).toHaveBeenCalled(), { timeout: 2500 });
    fireEvent.press(screen.getByText('notes.edit.startRecording'));
    await waitFor(() => expect(screen.getByText('notes.edit.stopRecording')).toBeTruthy());
    const guard = jest.mocked(usePreventRemove).mock.calls.at(-1)?.[1];
    act(() => guard?.({ data: { action: { type: 'GO_BACK' } } } as never));
    expect(alert).toHaveBeenCalledWith('notes.edit.waitForMediaTitle', 'notes.edit.waitForMediaMessage');
    expect(mockRouter.back).not.toHaveBeenCalled();
    expect(mockRecorder.stop).not.toHaveBeenCalled();
    expect(screen.getByText('notes.edit.stopRecording')).toBeTruthy();
    fireEvent.press(screen.getByText('notes.edit.stopRecording'));
    await waitFor(() => expect(mockUploadFile).toHaveBeenCalled());
    expect(mockUploadFile.mock.calls.at(-1)?.[2]).toBe('file:///documents/recording-test.m4a');
    await waitFor(() => expect(jest.mocked(storage.set).mock.calls.some(([, value]) =>
      String(value).includes('notes/owner-a/recording.m4a'))).toBe(true), { timeout: 2500 });
  } finally { rendered.unmount(); alert.mockRestore(); }
});

test.each(['account', 'sessionEpoch', 'route'] as const)(
  'a %s change stops the recorder before clearing its visible recording state',
  async (change) => {
    signedInDraft();
    mockFetchDraft.mockResolvedValue(reviewDraft());
    const rendered = render(<EditNoteScreen />);
    try {
      await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
      fireEvent.press(screen.getByText('notes.edit.startRecording'));
      await waitFor(() => expect(screen.getByText('notes.edit.stopRecording')).toBeTruthy());
      if (change === 'route') {
        mockRouteId = 'replacement-note';
        mockRouteDraftId = undefined;
      } else {
        if (change === 'account') mockDraftAuth.user = { id: 'owner-b', nickname: 'B' };
        mockDraftAuth.sessionEpoch += 1;
      }
      rendered.rerender(<EditNoteScreen />);
      await waitFor(() => expect(mockRecorder.stop).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(screen.queryByText('notes.edit.stopRecording')).toBeNull());
      expect(mockRecorder.record).toHaveBeenCalledTimes(1);
      expect(mockRequestPresign).not.toHaveBeenCalled();
    } finally { rendered.unmount(); }
    expect(mockRecorder.stop).toHaveBeenCalledTimes(1);
  },
);

test('deleting an audio region cancels a recording start whose native preparation is pending', async () => {
  signedInDraft();
  mockFetchDraft.mockResolvedValue(reviewDraft());
  const pending = createDeferred<void>();
  mockRecorder.prepareToRecordAsync.mockReturnValueOnce(pending.promise);
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    fireEvent.press(screen.getByText('notes.edit.startRecording'));
    await waitFor(() => expect(mockRecorder.prepareToRecordAsync).toHaveBeenCalled());
    fireEvent.press(screen.getByRole('button', { name: 'notes.actions.deletenotes.edit.composer.audio' }));
    await act(async () => { pending.resolve(); await pending.promise; });
    await waitFor(() => expect(screen.getByRole('button', { name: 'notes.edit.done' })).toBeEnabled());
    expect(mockRecorder.record).not.toHaveBeenCalled();
    expect(screen.queryByText('notes.edit.stopRecording')).toBeNull();
  } finally {
    await act(async () => { pending.resolve(); await pending.promise; rendered.unmount(); });
  }
});

test.each(['prepare', 'stop'] as const)(
  'a new account waits for the previous recorder %s and stale cleanup cannot disable its recording',
  async (operation) => {
    signedInDraft();
    mockFetchDraft.mockResolvedValue(reviewDraft());
    const pending = createDeferred<void>();
    if (operation === 'prepare') mockRecorder.prepareToRecordAsync.mockReturnValueOnce(pending.promise);
    else mockRecorder.stop.mockReturnValueOnce(pending.promise);
    const rendered = render(<EditNoteScreen />);
    try {
      await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
      fireEvent.press(screen.getByText('notes.edit.startRecording'));
      if (operation === 'prepare') {
        await waitFor(() => expect(mockRecorder.prepareToRecordAsync).toHaveBeenCalledTimes(1));
      } else {
        await waitFor(() => expect(screen.getByText('notes.edit.stopRecording')).toBeTruthy());
        fireEvent.press(screen.getByText('notes.edit.stopRecording'));
        await waitFor(() => expect(mockRecorder.stop).toHaveBeenCalledTimes(1));
      }
      mockDraftAuth.user = { id: 'owner-b', nickname: 'B' };
      mockDraftAuth.sessionEpoch += 1;
      rendered.rerender(<EditNoteScreen />);
      await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
      fireEvent.press(screen.getByText('notes.edit.startRecording'));
      await act(async () => { await Promise.resolve(); });
      expect(mockRecorder.prepareToRecordAsync).toHaveBeenCalledTimes(1);
      expect(mockRecorder.record).toHaveBeenCalledTimes(operation === 'prepare' ? 0 : 1);
      await act(async () => { pending.resolve(); await pending.promise; });
      const recordedCount = operation === 'prepare' ? 1 : 2;
      await waitFor(() => expect(mockRecorder.record).toHaveBeenCalledTimes(recordedCount));
      expect(screen.getByText('notes.edit.stopRecording')).toBeTruthy();
      const newRecordingOrder = mockRecorder.record.mock.invocationCallOrder[recordedCount - 1];
      jest.mocked(setAudioModeAsync).mock.calls.forEach(([mode], index) => {
        if (mode.allowsRecording === false) {
          expect(jest.mocked(setAudioModeAsync).mock.invocationCallOrder[index]).toBeLessThan(newRecordingOrder);
        }
      });
      expect(mockRequestPresign).not.toHaveBeenCalled();
    } finally {
      await act(async () => { pending.resolve(); await pending.promise; rendered.unmount(); });
    }
  },
);

test('deleting a legacy audio region finishes its pending recorder cleanup without recreating an entry', async () => {
  signedInDraft();
  mockFetchDraft.mockResolvedValue(reviewDraft());
  const pending = createDeferred<void>();
  mockRecorder.stop.mockReturnValueOnce(pending.promise);
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    fireEvent.press(screen.getByText('notes.edit.startRecording'));
    await waitFor(() => expect(screen.getByText('notes.edit.stopRecording')).toBeTruthy());
    fireEvent.press(screen.getByRole('button', { name: 'notes.actions.deletenotes.edit.composer.audio' }));
    await waitFor(() => expect(mockRecorder.stop).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('notes.edit.startRecording')).toBeNull();
    expect(screen.queryByRole('button', { name: 'notes.edit.composer.audio' })).toBeNull();
    expect(mockRecorder.prepareToRecordAsync).toHaveBeenCalledTimes(1);
    expect(mockRecorder.record).toHaveBeenCalledTimes(1);
    await act(async () => { pending.resolve(); await pending.promise; });
    await waitFor(() => expect(screen.getByRole('button', { name: 'notes.edit.done' })).toBeEnabled());
    expect(screen.queryByText('notes.edit.stopRecording')).toBeNull();
    expect(mockRecorder.record).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => { pending.resolve(); await pending.promise; rendered.unmount(); });
  }
});

test('a pending recording restores its current durable URI and retries after reopening the draft', async () => {
  signedInDraft();
  mockFetchDraft.mockResolvedValue(reviewDraft());
  const values = new Map<string, string>();
  jest.mocked(storage.set).mockImplementation((key, value) => { values.set(key, String(value)); });
  jest.mocked(storage.getString).mockImplementation((key) => values.get(key));
  mockRequestPresign.mockReset().mockRejectedValue(new Error('offline'));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const first = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    fireEvent.press(screen.getByText('notes.edit.startRecording'));
    await waitFor(() => expect(screen.getByText('notes.edit.stopRecording')).toBeTruthy());
    fireEvent.press(screen.getByText('notes.edit.stopRecording'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'common.retry' })).toBeEnabled());
    await waitFor(() => expect([...values.values()].some((value) => value.includes('recording-test.m4a'))).toBe(true), { timeout: 2500 });
    expect([...values.values()].some((value) => value.includes('file:///'))).toBe(false);
  } finally { first.unmount(); }
  mockRestoreRecording.mockResolvedValue('file:///new-container/documents/recording-test.m4a');
  mockRequestPresign.mockReset().mockResolvedValue({ uploadUrl: 'https://storage.test/upload', key: 'notes/owner-a/resumed.m4a', requiredHeaders: {} });
  mockUploadFile.mockReset().mockResolvedValue(undefined);
  const second = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByRole('button', { name: 'common.retry' })).toBeEnabled());
    expect(mockRestoreRecording).toHaveBeenCalledWith('owner-a', 'recording-test.m4a');
    fireEvent.press(screen.getByRole('button', { name: 'common.retry' }));
    await waitFor(() => expect(mockUploadFile).toHaveBeenCalled());
    expect(mockUploadFile.mock.calls.at(-1)?.[2]).toBe('file:///new-container/documents/recording-test.m4a');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'common.retry' })).toBeNull());
  } finally { second.unmount(); alert.mockRestore(); }
});

test('failed recording storage and upload keep the playable item, and Back explains it instead of leaving', async () => {
  signedInDraft();
  mockFetchDraft.mockResolvedValue(reviewDraft());
  const storageError = new Error('full');
  mockPersistRecording.mockRejectedValue(storageError);
  mockRequestPresign.mockReset().mockRejectedValue(new Error('offline'));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    fireEvent.press(screen.getByText('notes.edit.startRecording'));
    await waitFor(() => expect(screen.getByText('notes.edit.stopRecording')).toBeTruthy());
    fireEvent.press(screen.getByText('notes.edit.stopRecording'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'common.retry' })).toBeEnabled());
    await waitFor(() => expect(mockSaveDraft).toHaveBeenCalled(), { timeout: 2500 });
    expect(jest.mocked(storage.set).mock.calls.some(([, value]) => String(value).includes('recording:'))).toBe(false);
    const guard = jest.mocked(usePreventRemove).mock.calls.at(-1)?.[1];
    act(() => guard?.({ data: { action: { type: 'GO_BACK' } } } as never));
    // 录音没传上去:存成笔记会丢掉它,所以先说清楚,让人选继续编辑(重传)还是不存就走。
    await waitFor(() => expect(alert).toHaveBeenCalledWith(
      'notes.edit.saveFailedTitle',
      'notes.edit.exitMediaNotUploaded',
      [expect.objectContaining({ text: 'notes.edit.keepEditing' }), expect.objectContaining({ text: 'notes.edit.exitWithoutSaving' })],
    ));
    expect(mockReportHandledFailure).toHaveBeenCalledWith('noteEditor', 'audioLocalStorage', storageError);
    expect(mockReportHandledFailure).not.toHaveBeenCalledWith('noteEditor', 'draftLocalSave', expect.anything());
    expect(createNote).not.toHaveBeenCalled();
    expect(mockRouter.back).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'common.retry' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'notes.edit.done' })).toBeDisabled();
  } finally { rendered.unmount(); alert.mockRestore(); }
});

test.each(['account', 'route'] as const)('a stale durable recording copy after a %s change cannot enter the replacement editor', async (change) => {
  signedInDraft();
  mockFetchDraft.mockResolvedValue(reviewDraft());
  const pending = createDeferred<{ localRecordingId: string; uri: string }>();
  mockPersistRecording.mockReturnValueOnce(pending.promise);
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    fireEvent.press(screen.getByText('notes.edit.startRecording'));
    await waitFor(() => expect(screen.getByText('notes.edit.stopRecording')).toBeTruthy());
    fireEvent.press(screen.getByText('notes.edit.stopRecording'));
    await waitFor(() => expect(mockPersistRecording).toHaveBeenCalledWith('owner-a', 'file:///recording.m4a'));
    if (change === 'account') { mockDraftAuth.user = { id: 'owner-b', nickname: 'B' }; mockDraftAuth.sessionEpoch += 1; }
    else { mockRouteId = 'replacement-note'; mockRouteDraftId = undefined; }
    rendered.rerender(<EditNoteScreen />);
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder')).toBeTruthy());
    await act(async () => { pending.resolve({ localRecordingId: 'recording-stale.m4a', uri: 'file:///documents/recording-stale.m4a' }); await pending.promise; });
    await waitFor(() => expect(mockRemoveRecording).toHaveBeenCalledWith('owner-a', 'recording-stale.m4a'));
    expect(screen.queryByRole('button', { name: 'common.retry' })).toBeNull();
    expect(mockRequestPresign).not.toHaveBeenCalled();
  } finally { await act(async () => { pending.resolve({ localRecordingId: 'recording-stale.m4a', uri: 'file:///documents/recording-stale.m4a' }); await pending.promise; rendered.unmount(); }); }
});

test('removing a recorded audio item cleans only its owned durable copy', async () => {
  signedInDraft();
  mockFetchDraft.mockResolvedValue(reviewDraft());
  mockRequestPresign.mockReset().mockRejectedValue(new Error('offline'));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    fireEvent.press(screen.getByText('notes.edit.startRecording'));
    await waitFor(() => expect(screen.getByText('notes.edit.stopRecording')).toBeTruthy());
    fireEvent.press(screen.getByText('notes.edit.stopRecording'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'common.retry' })).toBeEnabled());
    fireEvent.press(screen.getByRole('button', { name: 'notes.actions.deletenotes.edit.audioItem' }));
    expect(mockRemoveRecording).toHaveBeenCalledWith('owner-a', 'recording-test.m4a');
    expect(screen.queryByRole('button', { name: 'common.retry' })).toBeNull();
  } finally { rendered.unmount(); alert.mockRestore(); }
});

test.each(['account', 'route'] as const)('a deferred Save copy cannot persist the replacement editor after a %s change', async (change) => {
  signedInDraft();
  mockFetchDraft.mockResolvedValue(reviewDraft());
  const pending = createDeferred<{ localRecordingId: string; uri: string }>();
  mockPersistRecording.mockRejectedValueOnce(new Error('full')).mockReturnValueOnce(pending.promise);
  mockRequestPresign.mockReset().mockRejectedValue(new Error('offline'));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    fireEvent.press(screen.getByText('notes.edit.startRecording'));
    await waitFor(() => expect(screen.getByText('notes.edit.stopRecording')).toBeTruthy());
    fireEvent.press(screen.getByText('notes.edit.stopRecording'));
    await waitFor(() => expect(mockPersistRecording).toHaveBeenCalledTimes(2), { timeout: 2500 });
    if (change === 'account') { mockDraftAuth.user = { id: 'owner-b', nickname: 'B' }; mockDraftAuth.sessionEpoch += 1; }
    else { mockRouteId = 'replacement-note'; mockRouteDraftId = undefined; }
    rendered.rerender(<EditNoteScreen />);
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder')).toBeTruthy());
    fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), 'Replacement private content');
    await act(async () => { pending.resolve({ localRecordingId: 'recording-stale.m4a', uri: 'file:///documents/stale.m4a' }); await pending.promise; });
    await waitFor(() => expect(mockRemoveRecording).toHaveBeenCalledWith('owner-a', 'recording-stale.m4a'));
    expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('Replacement private content');
    expect(screen.queryByRole('button', { name: 'common.retry' })).toBeNull();
    expect(jest.mocked(storage.set).mock.calls.some(([key, value]) => key.includes('owner-a') && key.includes(reviewDraftId) && String(value).includes('Replacement private content'))).toBe(false);
  } finally { await act(async () => { pending.resolve({ localRecordingId: 'recording-stale.m4a', uri: 'file:///documents/stale.m4a' }); await pending.promise; rendered.unmount(); }); alert.mockRestore(); }
});

test('successful upload remains publishable when the durable recording copy fails', async () => {
  signedInDraft();
  mockFetchDraft.mockResolvedValue(reviewDraft());
  mockPersistRecording.mockRejectedValue(new Error('full'));
  mockRequestPresign.mockReset().mockResolvedValue({ uploadUrl: 'https://storage.test/upload', key: 'notes/owner-a/uploaded.m4a', requiredHeaders: {} });
  mockUploadFile.mockReset().mockResolvedValue(undefined);
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    fireEvent.press(screen.getByText('notes.edit.startRecording'));
    await waitFor(() => expect(screen.getByText('notes.edit.stopRecording')).toBeTruthy());
    fireEvent.press(screen.getByText('notes.edit.stopRecording'));
    await waitFor(() => expect(mockUploadFile).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole('button', { name: 'notes.edit.done' })).toBeEnabled());
    await waitFor(() => expect(jest.mocked(storage.set).mock.calls.some(([, value]) => String(value).includes('notes/owner-a/uploaded.m4a'))).toBe(true), { timeout: 2500 });
    expect(jest.mocked(storage.set).mock.calls.some(([, value]) => String(value).includes('file:///recording.m4a'))).toBe(false);
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
    await waitFor(() => expect(createNote).toHaveBeenCalled());
    expect(jest.mocked(createNote).mock.calls.at(-1)?.[0].sections?.audio?.items[0].objectKey).toBe('notes/owner-a/uploaded.m4a');
  } finally { rendered.unmount(); }
});

test.each(['unmount', 'account', 'route', 'remove'] as const)('a restored recording Blob URL stays active until %s and is then revoked once', async (change) => {
  signedInDraft();
  mockFetchDraft.mockResolvedValue(reviewDraft());
  const record = { ...draftRecordFromServer(reviewDraft(), reviewDraftId), audioItems: [{
    type: 'AUDIO', objectKey: '', clientId: 'recording:restored', localRecordingId: 'recording-restored.webm', uploadStatus: 'PENDING', sortOrder: 0,
  }] };
  jest.mocked(storage.getString).mockImplementation((key) => key.includes('owner-a') && key.includes(reviewDraftId) ? JSON.stringify(record) : undefined);
  mockRestoreRecording.mockResolvedValue('blob:restored-recording');
  const previousWindow = global.window;
  const previousURL = global.URL;
  const revokeObjectURL = jest.fn();
  Object.defineProperty(global, 'window', { configurable: true, value: {} });
  Object.defineProperty(global, 'URL', { configurable: true, value: { revokeObjectURL } });
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByRole('button', { name: 'common.retry' })).toBeEnabled());
    expect(revokeObjectURL).not.toHaveBeenCalled();
    if (change === 'account') { mockDraftAuth.user = { id: 'owner-b', nickname: 'B' }; mockDraftAuth.sessionEpoch += 1; rendered.rerender(<EditNoteScreen />); }
    else if (change === 'route') { mockRouteId = 'replacement-note'; mockRouteDraftId = undefined; rendered.rerender(<EditNoteScreen />); }
    else if (change === 'remove') fireEvent.press(screen.getByRole('button', { name: 'notes.actions.deletenotes.edit.audioItem' }));
    else rendered.unmount();
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:restored-recording'));
    rendered.unmount();
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
  } finally { rendered.unmount(); Object.defineProperty(global, 'window', { configurable: true, value: previousWindow }); Object.defineProperty(global, 'URL', { configurable: true, value: previousURL }); }
});

test('a restored Blob from stale hydration is revoked without entering the new account', async () => {
  signedInDraft();
  mockFetchDraft.mockResolvedValue(reviewDraft());
  const record = { ...draftRecordFromServer(reviewDraft(), reviewDraftId), audioItems: [{
    type: 'AUDIO', objectKey: '', clientId: 'recording:restored', localRecordingId: 'recording-restored.webm', uploadStatus: 'PENDING', sortOrder: 0,
  }] };
  jest.mocked(storage.getString).mockImplementation((key) => key.includes('owner-a') && key.includes(reviewDraftId) ? JSON.stringify(record) : undefined);
  const pending = createDeferred<string>();
  mockRestoreRecording.mockReturnValueOnce(pending.promise);
  const previousWindow = global.window;
  const previousURL = global.URL;
  const revokeObjectURL = jest.fn();
  Object.defineProperty(global, 'window', { configurable: true, value: {} });
  Object.defineProperty(global, 'URL', { configurable: true, value: { revokeObjectURL } });
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(mockRestoreRecording).toHaveBeenCalled());
    mockDraftAuth.user = { id: 'owner-b', nickname: 'B' }; mockDraftAuth.sessionEpoch += 1;
    rendered.rerender(<EditNoteScreen />);
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder')).toBeTruthy());
    await act(async () => { pending.resolve('blob:stale-hydration'); await pending.promise; });
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:stale-hydration');
    expect(screen.queryByRole('button', { name: 'common.retry' })).toBeNull();
  } finally { await act(async () => { pending.resolve('blob:stale-hydration'); await pending.promise; rendered.unmount(); }); Object.defineProperty(global, 'window', { configurable: true, value: previousWindow }); Object.defineProperty(global, 'URL', { configurable: true, value: previousURL }); }
});

test('publish cleans a durable recording that has not reached local draft autosave', async () => {
  signedInDraft();
  mockFetchDraft.mockResolvedValue(reviewDraft());
  mockRequestPresign.mockReset().mockResolvedValue({ uploadUrl: 'https://storage.test/upload', key: 'notes/owner-a/uploaded.m4a', requiredHeaders: {} });
  mockUploadFile.mockReset().mockResolvedValue(undefined);
  jest.mocked(createNote).mockImplementation(async (input) => noteResult(input));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    fireEvent.press(screen.getByText('notes.edit.startRecording'));
    await waitFor(() => expect(screen.getByText('notes.edit.stopRecording')).toBeTruthy());
    fireEvent.press(screen.getByText('notes.edit.stopRecording'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'notes.edit.done' })).toBeEnabled());
    expect(jest.mocked(storage.set).mock.calls.some(([, value]) => String(value).includes('recording-test.m4a'))).toBe(false);
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
    await waitFor(() => expect(createNote).toHaveBeenCalled());
    await waitFor(() => expect(mockRemoveRecording).toHaveBeenCalledWith('owner-a', 'recording-test.m4a'));
  } finally { rendered.unmount(); alert.mockRestore(); }
});

function installStatefulWebRecorder(prepareGate?: ReturnType<typeof createDeferred<void>>, stopGate?: ReturnType<typeof createDeferred<void>>) {
  const platformDescriptor = Object.getOwnPropertyDescriptor(Platform, 'OS');
  const previousWindow = global.window;
  const previousURL = global.URL;
  const revokeObjectURL = jest.fn();
  const outputs: string[] = [];
  const resources: { trackStopped: boolean; listenerRemoved: boolean }[] = [];
  let state: 'empty' | 'inactive' | 'recording' = 'empty';
  let preparedCount = 0;
  let inactiveStopFailures = 0;
  Object.defineProperty(Platform, 'OS', { configurable: true, value: 'web' });
  Object.defineProperty(global, 'window', { configurable: true, value: {} });
  Object.defineProperty(global, 'URL', { configurable: true, value: { revokeObjectURL } });
  mockRecorder.getStatus.mockImplementation(() => ({ canRecord: state !== 'empty', isRecording: state === 'recording', durationMillis: 2400, url: mockRecorder.uri }));
  mockRecorder.prepareToRecordAsync.mockImplementation(async () => {
    if (++preparedCount === 1 && prepareGate) await prepareGate.promise;
    // A new stream may only be acquired after the previous stop event released
    // its stream and devicechange listener, not merely after dataavailable.
    expect(resources.every((resource) => resource.trackStopped && resource.listenerRemoved)).toBe(true);
    resources.push({ trackStopped: false, listenerRemoved: false });
    state = 'inactive';
  });
  mockRecorder.record.mockImplementation(() => {
    if (state !== 'inactive') throw new Error('InvalidStateError');
    state = 'recording';
  });
  mockRecorder.stop.mockImplementation(async () => {
    if (state === 'inactive') { inactiveStopFailures += 1; throw new Error('InvalidStateError'); }
    if (state !== 'recording') throw new Error('No MediaRecorder');
    const resource = resources.at(-1)!;
    state = 'empty';
    if (stopGate) await stopGate.promise;
    mockRecorder.uri = `blob:stopped-recording-${outputs.length}`;
    outputs.push(mockRecorder.uri);
    // Installed Expo creates its URL at dataavailable; tracks and devicechange
    // listener are released by MediaRecorder's following stop event.
    setTimeout(() => { resource.trackStopped = true; resource.listenerRemoved = true; }, 0);
  });
  mockPersistRecording.mockImplementation(async (_owner: string, uri: string) => ({ localRecordingId: 'recording-web.webm', uri }));
  return { outputs, resources, revokeObjectURL, inactiveStopFailures: () => inactiveStopFailures,
    restore: () => {
      if (platformDescriptor) Object.defineProperty(Platform, 'OS', platformDescriptor);
      Object.defineProperty(global, 'window', { configurable: true, value: previousWindow });
      Object.defineProperty(global, 'URL', { configurable: true, value: previousURL });
    },
  };
}

function changeRecordingContext(change: 'account' | 'route' | 'unmount' | 'remove', rendered: ReturnType<typeof render>) {
  if (change === 'account') { mockDraftAuth.user = { id: 'owner-b', nickname: 'B' }; mockDraftAuth.sessionEpoch += 1; rendered.rerender(<EditNoteScreen />); }
  else if (change === 'route') { mockRouteId = 'replacement-note'; mockRouteDraftId = undefined; rendered.rerender(<EditNoteScreen />); }
  else if (change === 'unmount') rendered.unmount();
  else fireEvent.press(screen.getByRole('button', { name: 'notes.actions.deletenotes.edit.composer.audio' }));
}

test.each(['account', 'route', 'unmount', 'remove'] as const)('cancelled web preparation after %s releases microphone and listener and discards its output before the next start', async (change) => {
  signedInDraft(); mockFetchDraft.mockResolvedValue(reviewDraft());
  const prepare = createDeferred<void>();
  const web = installStatefulWebRecorder(prepare);
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    fireEvent.press(screen.getByText('notes.edit.startRecording'));
    await waitFor(() => expect(mockRecorder.prepareToRecordAsync).toHaveBeenCalledTimes(1));
    changeRecordingContext(change, rendered);
    if (change === 'account') {
      await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder')).toBeTruthy());
      fireEvent.press(screen.getByText('notes.edit.startRecording'));
      expect(mockRecorder.prepareToRecordAsync).toHaveBeenCalledTimes(1);
    }
    await act(async () => { prepare.resolve(); await prepare.promise; });
    await waitFor(() => expect(web.resources[0]?.trackStopped).toBe(true));
    await waitFor(() => expect(web.revokeObjectURL.mock.calls.filter(([uri]) => uri === web.outputs[0])).toHaveLength(1));
    expect(web.resources[0].listenerRemoved).toBe(true);
    expect(web.inactiveStopFailures()).toBe(0);
    expect(web.outputs).toHaveLength(1);
    expect(web.revokeObjectURL.mock.calls.filter(([uri]) => uri === web.outputs[0])).toHaveLength(1);
    expect(mockPersistRecording).not.toHaveBeenCalled();
    if (change === 'account') {
      await waitFor(() => expect(screen.getByText('notes.edit.stopRecording')).toBeTruthy());
      expect(web.resources[1].trackStopped).toBe(false);
      expect(mockRecorder.prepareToRecordAsync).toHaveBeenCalledTimes(2);
    }
  } finally {
    await act(async () => { prepare.resolve(); await prepare.promise; rendered.unmount(); });
    await waitFor(() => expect(web.resources.every((resource) => resource.trackStopped && resource.listenerRemoved)).toBe(true));
    web.restore();
  }
});

test.each(['account', 'route', 'unmount', 'remove'] as const)('a deferred explicit web stop discarded after %s revokes its output once', async (change) => {
  signedInDraft(); mockFetchDraft.mockResolvedValue(reviewDraft());
  const stop = createDeferred<void>();
  const web = installStatefulWebRecorder(undefined, stop);
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    fireEvent.press(screen.getByText('notes.edit.startRecording'));
    await waitFor(() => expect(screen.getByText('notes.edit.stopRecording')).toBeTruthy());
    fireEvent.press(screen.getByText('notes.edit.stopRecording'));
    await waitFor(() => expect(mockRecorder.stop).toHaveBeenCalledTimes(1));
    changeRecordingContext(change, rendered);
    expect(web.revokeObjectURL).not.toHaveBeenCalled();
    await act(async () => { stop.resolve(); await stop.promise; });
    await waitFor(() => expect(web.revokeObjectURL).toHaveBeenCalledWith('blob:stopped-recording-0'));
    expect(web.resources[0].trackStopped).toBe(true);
    expect(web.resources[0].listenerRemoved).toBe(true);
    expect(web.outputs).toHaveLength(1);
    expect(web.revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(mockPersistRecording).not.toHaveBeenCalled();
    expect(mockRequestPresign).not.toHaveBeenCalled();
  } finally { await act(async () => { stop.resolve(); await stop.promise; rendered.unmount(); }); web.restore(); }
});

test.each(['account', 'route', 'unmount', 'remove'] as const)('active web recording cleanup after %s waits for stop, releases capture and revokes its discarded output', async (change) => {
  signedInDraft(); mockFetchDraft.mockResolvedValue(reviewDraft());
  const stop = createDeferred<void>();
  const web = installStatefulWebRecorder(undefined, stop);
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    fireEvent.press(screen.getByText('notes.edit.startRecording'));
    await waitFor(() => expect(screen.getByText('notes.edit.stopRecording')).toBeTruthy());
    changeRecordingContext(change, rendered);
    await waitFor(() => expect(mockRecorder.stop).toHaveBeenCalledTimes(1));
    expect(web.revokeObjectURL).not.toHaveBeenCalled();
    await act(async () => { stop.resolve(); await stop.promise; });
    await waitFor(() => expect(web.revokeObjectURL).toHaveBeenCalledWith('blob:stopped-recording-0'));
    expect(web.resources[0].trackStopped).toBe(true);
    expect(web.resources[0].listenerRemoved).toBe(true);
    expect(web.revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(mockPersistRecording).not.toHaveBeenCalled();
  } finally { await act(async () => { stop.resolve(); await stop.promise; rendered.unmount(); }); web.restore(); }
});

test('accepted web stop output remains available for durable save and upload retry until the item is removed', async () => {
  signedInDraft(); mockFetchDraft.mockResolvedValue(reviewDraft());
  const web = installStatefulWebRecorder();
  mockRequestPresign.mockReset().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ uploadUrl: 'https://storage.test/upload', key: 'notes/owner-a/web.webm', requiredHeaders: {} });
  mockUploadFile.mockReset().mockResolvedValue(undefined);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    fireEvent.press(screen.getByText('notes.edit.startRecording'));
    await waitFor(() => expect(screen.getByText('notes.edit.stopRecording')).toBeTruthy());
    fireEvent.press(screen.getByText('notes.edit.stopRecording'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'common.retry' })).toBeEnabled());
    expect(web.resources[0].trackStopped).toBe(true);
    expect(web.resources[0].listenerRemoved).toBe(true);
    expect(web.revokeObjectURL).not.toHaveBeenCalled();
    expect(mockPersistRecording).toHaveBeenCalledWith('owner-a', 'blob:stopped-recording-0');
    fireEvent.press(screen.getByRole('button', { name: 'common.retry' }));
    await waitFor(() => expect(mockUploadFile).toHaveBeenCalled());
    expect(mockUploadFile.mock.calls.at(-1)?.[2]).toBe('blob:stopped-recording-0');
    expect(web.revokeObjectURL).not.toHaveBeenCalled();
    fireEvent.press(screen.getByRole('button', { name: 'notes.actions.deletenotes.edit.audioItem' }));
    expect(web.revokeObjectURL).toHaveBeenCalledWith('blob:stopped-recording-0');
    expect(web.revokeObjectURL).toHaveBeenCalledTimes(1);
  } finally { rendered.unmount(); alert.mockRestore(); web.restore(); }
});

function durableDraftStorage() {
  const values = new Map<string, string>();
  jest.mocked(storage.set).mockImplementation((key, value) => { values.set(key, String(value)); });
  jest.mocked(storage.getString).mockImplementation((key) => values.get(key));
  jest.mocked(storage.remove).mockImplementation((key) => values.delete(key));
  return values;
}
function storedReviewDraft(values: Map<string, string>) {
  const value = [...values.entries()].find(([key]) => key.startsWith('circle-im-note-draft:v1:') && key.endsWith(`:${reviewDraftId}`))?.[1];
  return value ? JSON.parse(value) as { title: string; pendingSubmission?: { noteId: string | null; input: CreateNoteInput } } : undefined;
}

test('leaving without saving keeps a durable deletion record if the remote draft cannot be deleted', async () => {
  signedInDraft();
  const values = durableDraftStorage();
  mockFetchDraft.mockResolvedValue(reviewDraft());
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  jest.mocked(createNote).mockRejectedValueOnce(new ApiError('invalid note', { status: 400, failureKind: 'http' }));
  mockDeleteDraft.mockRejectedValueOnce(new Error('offline'));
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    const guard = jest.mocked(usePreventRemove).mock.calls.at(-1)?.[1];
    await act(async () => { guard?.({ data: { action: { type: 'GO_BACK' } } } as never); });
    const buttons = alert.mock.calls.at(-1)?.[2];
    const discard = buttons?.find((button) => button.text === 'notes.edit.exitWithoutSaving');
    expect(discard?.onPress).toBeDefined();
    await act(async () => { discard?.onPress?.(); });
    await waitFor(() => expect(mockDeleteDraft).toHaveBeenCalledWith(reviewDraftId));
    expect(values.get('circle-im-note-draft-deletions:v1:owner-a')).toContain(reviewDraftId);
    expect(storedReviewDraft(values)).toBeUndefined();
  } finally { rendered.unmount(); alert.mockRestore(); }
});

test.each(['POST', 'PATCH'] as const)('an ambiguous %s freezes keyboard/DOM edits and retries the durably stored original write', async (method) => {
  signedInDraft();
  if (method === 'PATCH') mockRouteId = 'existing-note';
  mockFetchDraft.mockResolvedValue(reviewDraft({ contentJson: [{ type: 'paragraph', content: [{ type: 'text', text: 'Original body', styles: {} }] }] }));
  const values = durableDraftStorage();
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  let committed: NoteDetail;
  if (method === 'POST') jest.mocked(createNote).mockImplementationOnce(async (input) => { committed = noteResult(input); throw new Error('response failed after commit'); }).mockImplementationOnce(async () => committed);
  else jest.mocked(updateNote).mockImplementationOnce(async (id, input) => { committed = noteResult(input, id); throw new Error('response failed after commit'); }).mockImplementationOnce(async () => committed);
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'), { timeout: 5000 });
    const staleDOMChange = mockEditorProps!.onContentChange;
    fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), 'Committed title');
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
    await waitFor(() => expect(screen.getByText('notes.edit.pendingSubmitMessage')).toBeTruthy());
    await waitFor(() => expect(screen.getByRole('button', { name: 'common.retry' })).toBeEnabled());
    expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.editable).toBe(false);
    expect(mockEditorProps?.editable).toBe(false);
    act(() => {
      screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.onChangeText('Must not overwrite');
      staleDOMChange([{ type: 'paragraph', content: [{ type: 'text', text: 'Late keyboard input', styles: {} }] }]);
    });
    pressComposer('image');
    expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('Committed title');
    expect(storedReviewDraft(values)?.pendingSubmission?.input.title).toBe('Committed title');
    expect(JSON.stringify(storedReviewDraft(values))).not.toContain('Late keyboard input');
    expect(mockDeleteDraft).not.toHaveBeenCalled();
    fireEvent.press(screen.getByRole('button', { name: 'common.retry' }));
    await waitFor(() => expect(mockDeleteDraft).toHaveBeenCalledWith(reviewDraftId));
    const inputs = method === 'POST' ? jest.mocked(createNote).mock.calls.map(([input]) => input) : jest.mocked(updateNote).mock.calls.map(([, input]) => input);
    expect(inputs).toHaveLength(2); expect(inputs[1]).toEqual(inputs[0]);
    expect(storedReviewDraft(values)).toBeUndefined();
  } finally { rendered.unmount(); alert.mockRestore(); }
});

test.each(['POST', 'PATCH'] as const)('a pending %s survives safe exit/restart and resumes before remote hydration', async (method) => {
  signedInDraft(); if (method === 'PATCH') mockRouteId = 'existing-note';
  mockFetchDraft.mockResolvedValue(reviewDraft()); const values = durableDraftStorage();
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  // 第一次点完成、和返回时再试的那一次都超时。
  if (method === 'POST') jest.mocked(createNote).mockRejectedValueOnce(new Error('timeout')).mockRejectedValueOnce(new Error('timeout'));
  else jest.mocked(updateNote).mockRejectedValueOnce(new Error('timeout')).mockRejectedValueOnce(new Error('timeout'));
  const first = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), 'Pending saved snapshot');
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'common.retry' })).toBeEnabled());
    const guard = jest.mocked(usePreventRemove).mock.calls.at(-1)?.[1];
    // 返回 = 再试一次这次提交;还是没网就可以「先退出」,提交记录留在本机。
    act(() => guard?.({ data: { action: { type: 'GO_BACK' } } } as never));
    await waitFor(() => expect(alert).toHaveBeenLastCalledWith('notes.edit.saveFailedTitle', 'notes.edit.exitSaveLater', expect.any(Array)));
    const leaveLater = (alert.mock.calls.at(-1)?.[2] as { text: string; onPress?: () => void }[])
      .find((button) => button.text === 'notes.edit.exitAndSaveLater');
    act(() => leaveLater?.onPress?.());
    await waitFor(() => expect(jest.mocked(usePreventRemove).mock.calls.at(-1)?.[0]).toBe(false));
    expect(mockDeleteDraft).not.toHaveBeenCalled(); expect(storedReviewDraft(values)?.pendingSubmission?.input.title).toBe('Pending saved snapshot');
  } finally { first.unmount(); }
  mockFetchDraft.mockClear().mockResolvedValue(reviewDraft({ title: 'Newer remote', updatedAt: '2099-01-01' })); mockFetchNoteDetail.mockClear();
  const second = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('Pending saved snapshot'));
    expect(mockFetchDraft).not.toHaveBeenCalled(); expect(mockFetchNoteDetail).not.toHaveBeenCalled();
    expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.editable).toBe(false);
    fireEvent.press(screen.getByRole('button', { name: 'common.retry' }));
    await waitFor(() => expect(mockDeleteDraft).toHaveBeenCalledWith(reviewDraftId));
  } finally { second.unmount(); alert.mockRestore(); }
});

test('a network timeout keeps the local pending draft and shows the timeout message', async () => {
  signedInDraft();
  mockFetchDraft.mockResolvedValue(reviewDraft());
  const values = durableDraftStorage();
  const timeout = new ApiError('请求超时，请检查网络连接后重试', { status: 0, failureKind: 'timeout' });
  jest.mocked(createNote).mockRejectedValueOnce(timeout);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), 'Offline draft');
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
    await waitFor(() => expect(alert).toHaveBeenCalledWith('notes.edit.saveFailedTitle', timeout.message));
    expect(screen.getByText('notes.edit.pendingSubmitMessage')).toBeTruthy();
    expect(storedReviewDraft(values)?.pendingSubmission?.input.title).toBe('Offline draft');
    expect(mockDeleteDraft).not.toHaveBeenCalled();
  } finally { rendered.unmount(); alert.mockRestore(); }
});

test('a normal save does not show the pending-result prompt while the request is in flight', async () => {
  signedInDraft();
  mockFetchDraft.mockResolvedValue(reviewDraft());
  const save = createDeferred<NoteDetail>();
  jest.mocked(createNote).mockReturnValueOnce(save.promise);
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
    await waitFor(() => expect(createNote).toHaveBeenCalled());
    expect(screen.queryByText('notes.edit.pendingSubmitMessage')).toBeNull();
    await act(async () => {
      save.resolve(noteResult(jest.mocked(createNote).mock.calls[0][0]));
      await save.promise;
    });
    await waitFor(() => expect(mockDeleteDraft).toHaveBeenCalledWith(reviewDraftId));
  } finally { save.resolve(noteResult({ title: 'remote', content: '', contentJson: [], media: [], clientDraftID: reviewDraftId })); rendered.unmount(); }
});

test('a submission is never sent when the durable pending snapshot cannot be stored', async () => {
  signedInDraft(); mockFetchDraft.mockResolvedValue(reviewDraft()); const values = durableDraftStorage();
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined); const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    jest.mocked(storage.set).mockImplementationOnce(() => { throw new Error('storage full'); });
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
    await waitFor(() => expect(alert).toHaveBeenCalledWith('notes.edit.saveFailedTitle', 'notes.edit.pendingSubmitStorageFailed'));
    expect(createNote).not.toHaveBeenCalled(); expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.editable).toBe(true);
    fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), 'Corrected before any request');
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
    await waitFor(() => expect(mockDeleteDraft).toHaveBeenCalled()); expect(jest.mocked(createNote).mock.calls[0][0].title).toBe('Corrected before any request');
    expect(storedReviewDraft(values)).toBeUndefined();
  } finally { rendered.unmount(); alert.mockRestore(); }
});

test('a complete HTTP 400 rejection clears pending durably and permits correction with the unconsumed ID', async () => {
  signedInDraft(); mockFetchDraft.mockResolvedValue(reviewDraft()); const values = durableDraftStorage();
  jest.mocked(createNote).mockRejectedValueOnce(new ApiError('Invalid input', { status: 400, failureKind: 'http' }));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined); const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
    await waitFor(() => expect(alert).toHaveBeenCalled());
    expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.editable).toBe(true); expect(storedReviewDraft(values)?.pendingSubmission).toBeUndefined();
    fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), 'Corrected input'); fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
    await waitFor(() => expect(mockDeleteDraft).toHaveBeenCalled()); expect(jest.mocked(createNote).mock.calls.map(([input]) => input.clientDraftID)).toEqual([reviewDraftId, reviewDraftId]);
  } finally { rendered.unmount(); alert.mockRestore(); }
});

test('an initial publication quota rejection preserves the PATCH draft and keeps it editable', async () => {
  signedInDraft(); mockRouteId = 'existing-note';
  mockFetchDraft.mockResolvedValue(reviewDraft({ sourceNoteId: 'existing-note' }));
  const values = durableDraftStorage();
  jest.mocked(updateNote).mockRejectedValueOnce(new ApiError('Quota reached', { status: 403, errorCode: 'NOTE_PUBLICATION_QUOTA_REACHED', failureKind: 'http' }));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), 'Preserve this edit');
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
    await waitFor(() => expect(alert).toHaveBeenCalled());
    expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.editable).toBe(true);
    expect(storedReviewDraft(values)?.title).toBe('Preserve this edit');
    expect(storedReviewDraft(values)?.pendingSubmission).toBeUndefined();
    expect(mockDeleteDraft).not.toHaveBeenCalled();
    expect(storage.remove).not.toHaveBeenCalled();
  } finally { rendered.unmount(); alert.mockRestore(); }
});

test.each(['conflict', 'different-replay'] as const)('%s keeps the pending draft and exposes a safe path to the saved note', async (failure) => {
  signedInDraft(); mockFetchDraft.mockResolvedValue(reviewDraft()); const values = durableDraftStorage();
  if (failure === 'conflict') jest.mocked(createNote).mockRejectedValueOnce(new ApiError('Consumed', { status: 409, failureKind: 'http' }));
  else jest.mocked(createNote).mockImplementationOnce(async (input) => noteResult({ ...input, title: 'Different committed title' }));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined); const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'common.retry' })).toBeEnabled());
    expect(storedReviewDraft(values)?.pendingSubmission).toBeTruthy(); expect(mockDeleteDraft).not.toHaveBeenCalled(); expect(storage.remove).not.toHaveBeenCalled();
    expect(screen.queryByText('notes.edit.pendingSubmitConflict')).toBeNull();
    expect(alert).toHaveBeenCalledWith('notes.edit.saveFailedTitle', 'notes.edit.pendingSubmitMessage');
    if (failure === 'different-replay') {
      fireEvent.press(screen.getByRole('button', { name: 'notes.edit.openCommittedNote' }));
      await waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/(tabs)/profile/notes/[id]', params: { id: 'saved-note', ownerId: '' } }));
      expect(storedReviewDraft(values)?.pendingSubmission).toBeTruthy();
    }
  } finally { rendered.unmount(); alert.mockRestore(); }
});

test('an old account submit result cannot delete its recovery snapshot or lock the next account editor', async () => {
  signedInDraft(); mockFetchDraft.mockResolvedValue(reviewDraft()); const values = durableDraftStorage(); const gate = createDeferred<NoteDetail>();
  jest.mocked(createNote).mockReturnValueOnce(gate.promise); const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' })); await waitFor(() => expect(createNote).toHaveBeenCalled());
    const oldInput = jest.mocked(createNote).mock.calls[0][0]; mockDraftAuth.user = { id: 'owner-b', nickname: 'B' }; mockDraftAuth.sessionEpoch += 1; mockRouteDraftId = undefined; rendered.rerender(<EditNoteScreen />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'notes.edit.composer.title' })).toBeEnabled());
    expect(screen.queryByPlaceholderText('notes.edit.titlePlaceholder')).toBeNull();
    pressComposer('title');
    expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('');
    fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), 'New account content');
    await act(async () => { gate.resolve(noteResult(oldInput)); await gate.promise; });
    expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('New account content'); expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.editable).toBe(true);
    expect(storedReviewDraft(values)?.pendingSubmission).toBeTruthy(); expect(mockDeleteDraft).not.toHaveBeenCalled();
  } finally { rendered.unmount(); }
});

test('pending audio recovery refreshes uploaded picker media while preserving its original region', async () => {
  signedInDraft();
  const remote = reviewDraft({ contentJson: [{ type: 'noteLayout', props: { blocks: [{ id: 'image-region', kind: 'image' }, { id: 'audio-region', kind: 'audio' }], mediaBlocks: [{ id: 'image-region', target: 'media', objectKeys: ['notes/owner-a/photo'] }] } }], sections: { media: { items: [{ type: 'IMAGE', objectKey: 'notes/owner-a/photo', url: 'https://private.test/photo?fresh', sortOrder: 0 }] } } });
  const local = draftRecordFromServer({ ...remote, title: 'Local pending audio', updatedAt: '2026-10-05' }, reviewDraftId);
  local.mediaItems = local.mediaItems.map((item) => ({ ...item, url: undefined, previewUri: 'blob:revoked-picker' }));
  local.audioItems = [{ type: 'AUDIO', objectKey: '', clientId: 'recording:pending', localRecordingId: 'recording-pending.m4a', uploadStatus: 'PENDING', sortOrder: 0 }];
  jest.mocked(storage.getString).mockImplementation((key) => key.startsWith('circle-im-note-draft:v1:') ? JSON.stringify(local) : undefined); mockFetchDraft.mockResolvedValue(remote);
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('Local pending audio'));
    expect(mockRestoreRecording).toHaveBeenCalledWith('owner-a', 'recording-pending.m4a');
    expect(screen.getByTestId('note-media-preview-image').props.source).toEqual({ uri: 'https://private.test/photo?fresh' });
    expect(screen.getByRole('button', { name: 'common.retry' })).toBeEnabled();
  } finally { rendered.unmount(); }
});

test('a resumed uncertain submit stays frozen on a later HTTP 400/429 instead of discarding its original outcome', async () => {
  signedInDraft(); const values = durableDraftStorage(); const local = draftRecordFromServer(reviewDraft(), reviewDraftId);
  local.pendingSubmission = { noteId: null, input: { title: 'remote', contentJson: [], media: [], clientDraftID: reviewDraftId } };
  values.set(`circle-im-note-draft:v1:owner-a:${reviewDraftId}`, JSON.stringify(local));
  jest.mocked(createNote).mockRejectedValueOnce(new ApiError('Rate limit', { status: 429, failureKind: 'http' })).mockRejectedValueOnce(new ApiError('Invalid input', { status: 400, failureKind: 'http' }));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined); const rendered = render(<EditNoteScreen />);
  try {
    await screen.findByText('notes.edit.pendingSubmitMessage');
    for (let attempt = 0; attempt < 2; attempt++) {
      fireEvent.press(screen.getByRole('button', { name: 'common.retry' }));
      await waitFor(() => expect(alert).toHaveBeenCalledTimes(attempt + 1));
      expect(storedReviewDraft(values)?.pendingSubmission).toBeTruthy(); expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.editable).toBe(false);
    }
    expect(mockDeleteDraft).not.toHaveBeenCalled(); expect(storage.remove).not.toHaveBeenCalled();
  } finally { rendered.unmount(); alert.mockRestore(); }
});

// 自动保存(闪退时的记录)合并连续输入;返回时直接把最新的内容存成笔记再走,不等在途的自动保存。
test('text autosaves coalesce delayed remote requests, and Back saves the latest text as a note before leaving', async () => {
  jest.useFakeTimers(); signedInDraft();
  mockFetchDraft.mockResolvedValue(reviewDraft({ contentJson: [{ type: 'paragraph', content: [{ type: 'text', text: 'Initial', styles: {} }] }] }));
  durableDraftStorage(); const firstSave = createDeferred<unknown>(); mockSaveDraft.mockReturnValueOnce(firstSave.promise);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined); const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(mockEditorProps).toBeTruthy());
    for (let index = 0; index < 6; index++) {
      await act(async () => { mockEditorProps!.onContentChange([{ type: 'paragraph', content: [{ type: 'text', text: 'Burst ' + index, styles: {} }] }]); jest.advanceTimersByTime(200); await Promise.resolve(); });
    }
    expect(mockSaveDraft).not.toHaveBeenCalled();
    await act(async () => { jest.advanceTimersByTime(650); await Promise.resolve(); });
    expect(mockSaveDraft).toHaveBeenCalledTimes(1);
    for (let index = 0; index < 30; index++) {
      await act(async () => { mockEditorProps!.onContentChange([{ type: 'paragraph', content: [{ type: 'text', text: 'Latest ' + index, styles: {} }] }]); jest.advanceTimersByTime(200); await Promise.resolve(); });
    }
    expect(mockSaveDraft).toHaveBeenCalledTimes(1);
    act(() => mockEditorProps!.onContentChange([{ type: 'paragraph', content: [{ type: 'text', text: 'Final before exit', styles: {} }] }]));
    const guard = jest.mocked(usePreventRemove).mock.calls.at(-1)?.[1]; act(() => guard?.({ data: { action: { type: 'GO_BACK' } } } as never));
    await waitFor(() => expect(createNote).toHaveBeenCalledTimes(1));
    expect(jest.mocked(createNote).mock.calls[0][0]).toEqual(expect.objectContaining({ title: 'remote', content: 'Final before exit', clientDraftID: reviewDraftId }));
    await waitFor(() => expect(mockNavigation.dispatch).toHaveBeenCalledWith({ type: 'GO_BACK' }));
    expect(alert).not.toHaveBeenCalled();
  } finally { firstSave.resolve({}); rendered.unmount(); alert.mockRestore(); jest.useRealTimers(); }
});

test.each(['account', 'epoch', 'route'].flatMap((change) => ['success', 'error'].map((outcome) => [change, outcome] as const)))('group create %s %s continuation is fenced', async (change, outcome) => {
  signedInDraft(); mockFetchDraft.mockResolvedValue(reviewDraft()); const pending = createDeferred<unknown>(); mockCreateNoteGroup.mockReturnValueOnce(pending.promise);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined); const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.groupsLabel' })); fireEvent.press(screen.getByText('notes.manageGroups.createNew'));
    fireEvent.changeText(screen.getByPlaceholderText('notes.manageGroups.namePlaceholder'), 'Private A group'); fireEvent.press(screen.getByRole('button', { name: 'common.confirm' }));
    await waitFor(() => expect(mockCreateNoteGroup).toHaveBeenCalledWith('Private A group'));
    if (change === 'account') mockDraftAuth.user = { id: 'owner-b', nickname: 'B' };
    if (change !== 'route') mockDraftAuth.sessionEpoch += 1;
    else mockRouteDraftId = `other-${reviewDraftId}`;
    rendered.rerender(<EditNoteScreen />); await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.groupsLabel' })); fireEvent.press(screen.getByText('notes.manageGroups.createNew')); fireEvent.changeText(screen.getByPlaceholderText('notes.manageGroups.namePlaceholder'), 'New session group');
    const nextPending = createDeferred<unknown>(); mockCreateNoteGroup.mockReturnValueOnce(nextPending.promise); fireEvent.press(screen.getByRole('button', { name: 'common.confirm' }));
    await act(async () => { if (outcome === 'error') pending.reject(new Error('Old session failure')); else pending.resolve({ id: 'private-a-id', name: 'Private A group', sortOrder: 0, noteCount: 0 }); await pending.promise.catch(() => undefined); });
    expect(screen.queryByText('Private A group')).toBeNull(); expect(screen.getByRole('button', { name: 'notes.groupPicker.saving' })).toBeDisabled(); expect(alert).not.toHaveBeenCalled();
    await act(async () => { nextPending.resolve({ id: 'new-session-id', name: 'New session group', sortOrder: 0, noteCount: 0 }); await nextPending.promise; });
    fireEvent.press(screen.getByRole('button', { name: 'common.done' })); fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
    await waitFor(() => expect(createNote).toHaveBeenCalled()); expect(jest.mocked(createNote).mock.calls.at(-1)?.[0].groupIds).toEqual(['new-session-id']);
  } finally { pending.resolve({}); rendered.unmount(); alert.mockRestore(); }
});

test('positive audio duration renders a localized seconds unit instead of an HTML entity', async () => {
  signedInDraft(); mockTranslate = (key, options) => key === 'notes.edit.audioDuration' ? String(options?.seconds) + ' 秒' : key;
  mockFetchDraft.mockResolvedValue(reviewDraft({ sections: { audio: { items: [{ type: 'AUDIO', objectKey: 'notes/owner-a/audio', durationMs: 5100, sortOrder: 0 }] } } }));
  const rendered = render(<EditNoteScreen />);
  try { await screen.findByText('5 秒'); expect(screen.queryByText('5&quot;')).toBeNull(); } finally { rendered.unmount(); }
});

test('a successful canonical response accepts refreshed media metadata and canonical card snapshots', async () => {
  signedInDraft(); mockFetchDraft.mockResolvedValue(reviewDraft({ sections: {
    media: { items: [{ type: 'IMAGE', objectKey: 'notes/owner-a/photo', url: 'https://private.test/photo?old-signature', sortOrder: 0 }] },
    contacts: { items: [{ id: 'owner-a', name: 'Old profile name', faceURL: 'https://old-avatar' }] },
  } }));
  jest.mocked(createNote).mockImplementationOnce(async (input) => {
    const canonical = noteResult(input);
    canonical.sections = { ...canonical.sections, media: { items: input.sections!.media!.items.map((item) => ({ ...item, url: 'https://private.test/photo?fresh-signature', width: 100 })) }, contacts: { items: [{ id: 'owner-a', name: 'Current canonical name', faceURL: 'https://new-avatar' }] } };
    return canonical;
  });
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
    await waitFor(() => expect(mockDeleteDraft).toHaveBeenCalledWith(reviewDraftId));
    expect(screen.queryByText('notes.edit.pendingSubmitConflict')).toBeNull();
  } finally { rendered.unmount(); }
});

test.each(['layout-order', 'media-ownership', 'media-metadata'] as const)('an otherwise identical %s replay keeps the frozen local submission', async (difference) => {
  signedInDraft();
  const body = [{ type: 'paragraph', content: [{ type: 'text', text: 'Same visible body' }] }];
  const layout = { type: 'noteLayout', props: {
    order: ['title', 'text', 'image', 'image'],
    blocks: [{ id: 'title-fixed', kind: 'title' }, { id: 'text-a', kind: 'text' }, { id: 'image-a', kind: 'image' }, { id: 'image-b', kind: 'image' }],
    textBlocks: [{ id: 'text-a', content: body }],
    mediaBlocks: [{ id: 'image-a', target: 'media', objectKeys: ['notes/owner-a/a'] }, { id: 'image-b', target: 'media', objectKeys: ['notes/owner-a/b'] }],
  } };
  mockFetchDraft.mockResolvedValue(reviewDraft({ sections: {
    text: { content: 'Same visible body', contentJson: [...body, layout] },
    media: { items: [{ type: 'IMAGE', objectKey: 'notes/owner-a/a', width: 320, sortOrder: 0 }, { type: 'IMAGE', objectKey: 'notes/owner-a/b', sortOrder: 1 }] },
  } }));
  const values = durableDraftStorage();
  jest.mocked(createNote).mockImplementationOnce(async (input) => {
    const replayInput = JSON.parse(JSON.stringify(input)) as CreateNoteInput;
    const metadata = replayInput.sections!.text!.contentJson!.find((block) => block.type === 'noteLayout')!.props as typeof layout.props;
    if (difference === 'layout-order') [metadata.blocks[2], metadata.blocks[3]] = [metadata.blocks[3], metadata.blocks[2]];
    else if (difference === 'media-ownership') [metadata.mediaBlocks[0].objectKeys, metadata.mediaBlocks[1].objectKeys] = [metadata.mediaBlocks[1].objectKeys, metadata.mediaBlocks[0].objectKeys];
    else { replayInput.media[0].width = 500; replayInput.sections!.media!.items[0].width = 500; }
    return noteResult(replayInput);
  });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined); const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
    await screen.findByText('notes.edit.pendingSubmitMessage');
    expect(storedReviewDraft(values)?.pendingSubmission?.input.sections?.media?.items[0].width).toBe(320);
    expect(mockDeleteDraft).not.toHaveBeenCalled(); expect(storage.remove).not.toHaveBeenCalled();
  } finally { rendered.unmount(); alert.mockRestore(); }
});

test('late consumed draft cleanup cannot navigate away from the next account editor', async () => {
  signedInDraft(); mockFetchDraft.mockResolvedValue(reviewDraft()); const deletion = createDeferred<void>(); mockDeleteDraft.mockReturnValueOnce(deletion.promise);
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' })); await waitFor(() => expect(mockDeleteDraft).toHaveBeenCalled());
    mockDraftAuth.user = { id: 'owner-b', nickname: 'B' }; mockDraftAuth.sessionEpoch += 1; mockRouteDraftId = undefined; rendered.rerender(<EditNoteScreen />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'notes.edit.composer.title' })).toBeEnabled());
    expect(screen.queryByPlaceholderText('notes.edit.titlePlaceholder')).toBeNull();
    pressComposer('title');
    expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('');
    fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), 'Current B content');
    await act(async () => { deletion.resolve(); await deletion.promise; });
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(mockRouter.back).not.toHaveBeenCalled(); expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('Current B content');
  } finally { deletion.resolve(); rendered.unmount(); }
});

// 返回不弹窗：草稿箱已取消，改动直接存成笔记再退出。
test('Back saves an edit as a note without asking', async () => {
  jest.useFakeTimers(); signedInDraft(); mockFetchDraft.mockResolvedValue(reviewDraft({ contentJson: [{ type: 'paragraph', content: [{ type: 'text', text: 'Initial', styles: {} }] }] }));
  const values = durableDraftStorage();
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(mockEditorProps).toBeTruthy());
    await act(async () => { mockEditorProps!.onContentChange([{ type: 'paragraph', content: [{ type: 'text', text: 'Latest before Back', styles: {} }] }]); jest.advanceTimersByTime(180); await Promise.resolve(); });
    const guard = jest.mocked(usePreventRemove).mock.calls.at(-1)?.[1]; act(() => guard?.({ data: { action: { type: 'GO_BACK' } } } as never));
    await waitFor(() => expect(createNote).toHaveBeenCalledWith(expect.objectContaining({ content: 'Latest before Back', status: 'ACTIVE' })));
    await waitFor(() => expect(jest.mocked(usePreventRemove).mock.calls.at(-1)?.[0]).toBe(false));
    // 存成了笔记,闪退时的那份记录也就没用了,不会再被补存一遍。
    expect(storedReviewDraft(values)).toBeFalsy();
    expect(alert).not.toHaveBeenCalled();
  } finally { rendered.unmount(); jest.useRealTimers(); alert.mockRestore(); }
});

test('Back on a new note with content saves it as an untitled note without asking', async () => {
  jest.useFakeTimers();
  mockDraftAuth.user = { id: 'owner-a', nickname: 'A' }; mockRouteDraftId = 'fresh-note-keep'; mockDraftMode = 'new';
  const values = durableDraftStorage();
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByRole('button', { name: 'notes.edit.composer.text' })).toBeEnabled());
    pressComposer('text');
    await waitFor(() => expect(mockEditorProps).toBeTruthy());
    await act(async () => { mockEditorProps!.onContentChange([{ type: 'paragraph', content: [{ type: 'text', text: 'Half written', styles: {} }] }]); jest.advanceTimersByTime(180); await Promise.resolve(); });
    const guard = jest.mocked(usePreventRemove).mock.calls.at(-1)?.[1]; act(() => guard?.({ data: { action: { type: 'GO_BACK' } } } as never));
    await act(async () => { jest.runOnlyPendingTimers(); await Promise.resolve(); });
    await waitFor(() => expect(createNote).toHaveBeenCalledWith(expect.objectContaining({
      title: 'notes.edit.untitledNote',
      content: 'Half written',
      clientDraftID: 'fresh-note-keep',
      status: 'ACTIVE',
    })));
    await waitFor(() => expect(mockNavigation.dispatch).toHaveBeenCalledWith({ type: 'GO_BACK' }));
    expect([...values.keys()].some((key) => key.endsWith(':fresh-note-keep'))).toBe(false);
    expect(alert).not.toHaveBeenCalled();
  } finally { rendered.unmount(); jest.useRealTimers(); alert.mockRestore(); }
});

// 只点出了空的文字栏、图片栏，什么都没写：返回不能发出一篇空的「未命名笔记」。
test('Back on a new note with only empty bars added publishes nothing', async () => {
  jest.useFakeTimers();
  mockDraftAuth.user = { id: 'owner-a', nickname: 'A' }; mockRouteDraftId = 'fresh-note-empty-bars'; mockDraftMode = 'new';
  const values = durableDraftStorage();
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByRole('button', { name: 'notes.edit.composer.text' })).toBeEnabled());
    pressComposer('text');
    // 只加图片栏，不点「添加图片」。
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.composer.image' }));
    expect(screen.getByTestId('note-image-section')).toBeTruthy();
    await waitFor(() => expect(mockEditorProps).toBeTruthy());
    await act(async () => { mockEditorProps!.onContentChange([{ type: 'paragraph', content: [{ type: 'text', text: '  ', styles: {} }] }]); jest.advanceTimersByTime(180); await Promise.resolve(); });
    const guard = jest.mocked(usePreventRemove).mock.calls.at(-1)?.[1]; act(() => guard?.({ data: { action: { type: 'GO_BACK' } } } as never));
    await act(async () => { jest.runOnlyPendingTimers(); await Promise.resolve(); });
    await waitFor(() => expect(mockNavigation.dispatch).toHaveBeenCalledWith({ type: 'GO_BACK' }));
    expect(createNote).not.toHaveBeenCalled();
    await waitFor(() => expect(mockDeleteDraft).toHaveBeenCalledWith('fresh-note-empty-bars'));
    expect([...values.keys()].some((key) => key.endsWith(':fresh-note-empty-bars'))).toBe(false);
    expect(alert).not.toHaveBeenCalled();
  } finally { rendered.unmount(); jest.useRealTimers(); alert.mockRestore(); }
});

test('every non-text section is a bare bar: one add button and a delete, no header or count', () => {
  render(<EditNoteScreen />);
  pressComposer('image');

  const bar = screen.getByTestId('note-image-section');
  expect(within(bar).getByRole('button', { name: 'notes.edit.addImage' })).toBeTruthy();
  expect(within(bar).getByRole('button', { name: 'notes.actions.deletenotes.edit.composer.image' })).toBeTruthy();
  expect(within(bar).queryByText('notes.edit.composer.image')).toBeNull();
  expect(within(bar).queryByText(/notes\.edit\.itemsCount/)).toBeNull();
  expect(within(bar).getAllByRole('button')).toHaveLength(2);
});

// 草稿箱取消前留在服务端的草稿,打开后什么都不改就返回:同样存成笔记,不会凭空丢掉。
test('leaving a resumed draft without changes saves it as a note without asking', async () => {
  signedInDraft(); mockFetchDraft.mockResolvedValue(reviewDraft());
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.value).toBe('remote'));
    const guard = jest.mocked(usePreventRemove).mock.calls.at(-1)?.[1]; act(() => guard?.({ data: { action: { type: 'GO_BACK' } } } as never));
    await waitFor(() => expect(createNote).toHaveBeenCalledWith(expect.objectContaining({ title: 'remote', clientDraftID: reviewDraftId })));
    await waitFor(() => expect(jest.mocked(usePreventRemove).mock.calls.at(-1)?.[0]).toBe(false));
    expect(alert).not.toHaveBeenCalled();
  } finally { rendered.unmount(); alert.mockRestore(); }
});


test('New with an explicit unique route ID is immediately editable offline without a draft GET', async () => {
  mockDraftAuth.user = { id: 'owner-a', nickname: 'A' }; mockRouteDraftId = 'offline-new-route'; mockDraftMode = 'new';
  mockFetchDraft.mockReturnValue(new Promise(() => {}));
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(screen.getByRole('button', { name: 'notes.edit.composer.title' })).toBeEnabled());
    pressComposer('title');
    expect(screen.getByPlaceholderText('notes.edit.titlePlaceholder').props.editable).toBe(true);
    expect(mockFetchDraft).not.toHaveBeenCalled();
    fireEvent.changeText(screen.getByPlaceholderText('notes.edit.titlePlaceholder'), 'New offline draft');
    rendered.rerender(<EditNoteScreen />);
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
    await waitFor(() => expect(createNote).toHaveBeenCalled());
    expect(jest.mocked(createNote).mock.calls[0][0].clientDraftID).toBe('offline-new-route');
  } finally { rendered.unmount(); }
});

test('deleting a locally saved snapshot cancels a queued remote PUT and exit persistence', async () => {
  jest.useFakeTimers(); signedInDraft(); mockRouteDraftId = 'delete-queued-put'; mockFetchDraft.mockResolvedValue(reviewDraft());
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(mockEditorProps).toBeTruthy());
    await act(async () => { mockEditorProps!.onContentChange([{ type: 'paragraph', content: [{ type: 'text', text: 'Private queued text' }] }]); jest.advanceTimersByTime(180); await Promise.resolve(); });
    expect(loadLocalNoteDraft('owner-a', 'delete-queued-put')?.content).toBe('Private queued text');
    act(() => { expect(stageLocalNoteDraftDeletion('owner-a', 'delete-queued-put')).toBe(true); });
    await act(async () => { jest.advanceTimersByTime(2000); await Promise.resolve(); });
    expect(mockSaveDraft).not.toHaveBeenCalled(); expect(loadLocalNoteDraft('owner-a', 'delete-queued-put')).toBeNull();
    rendered.unmount(); await act(async () => { jest.runOnlyPendingTimers(); await Promise.resolve(); });
    expect(mockSaveDraft).not.toHaveBeenCalled();
  } finally { rendered.unmount(); jest.useRealTimers(); }
});

test('an already sent PUT cannot restore a deleted draft or allow publish and Save/Exit to revive it', async () => {
  jest.useFakeTimers(); signedInDraft(); mockRouteDraftId = 'delete-active-put'; mockFetchDraft.mockResolvedValue(reviewDraft());
  const save = createDeferred<unknown>(); mockSaveDraft.mockReturnValueOnce(save.promise);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined); const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(mockEditorProps).toBeTruthy());
    await act(async () => { mockEditorProps!.onContentChange([{ type: 'paragraph', content: [{ type: 'text', text: 'Private in-flight text' }] }]); jest.advanceTimersByTime(180); await Promise.resolve(); });
    await act(async () => { jest.advanceTimersByTime(650); await Promise.resolve(); });
    expect(mockSaveDraft).toHaveBeenCalledTimes(1);
    act(() => { stageLocalNoteDraftDeletion('owner-a', 'delete-active-put'); });
    act(() => { mockEditorProps!.onContentChange([{ type: 'paragraph', content: [{ type: 'text', text: 'Must not resurrect' }] }]); });
    fireEvent.press(screen.getByRole('button', { name: 'notes.edit.done' }));
    await act(async () => { save.resolve({}); await save.promise; jest.advanceTimersByTime(2000); await Promise.resolve(); });
    expect(createNote).not.toHaveBeenCalled(); expect(mockSaveDraft).toHaveBeenCalledTimes(1);
    expect(loadLocalNoteDraft('owner-a', 'delete-active-put')).toBeNull();
    const guard = jest.mocked(usePreventRemove).mock.calls.at(-1)?.[1]; act(() => guard?.({ data: { action: { type: 'GO_BACK' } } } as never));
    await waitFor(() => expect(jest.mocked(usePreventRemove).mock.calls.at(-1)?.[0]).toBe(false));
    expect(loadPendingNoteDraftDeletions('owner-a')).toContain('delete-active-put');
  } finally { save.resolve({}); rendered.unmount(); alert.mockRestore(); jest.useRealTimers(); }
});

test('a late resume GET cannot hydrate private content after deletion', async () => {
  signedInDraft(); mockRouteDraftId = 'delete-loading-get'; const get = createDeferred<NoteDraftDetail>(); mockFetchDraft.mockReturnValueOnce(get.promise);
  const rendered = render(<EditNoteScreen />);
  try {
    await waitFor(() => expect(mockFetchDraft).toHaveBeenCalledWith('delete-loading-get'));
    act(() => { stageLocalNoteDraftDeletion('owner-a', 'delete-loading-get'); });
    await act(async () => { get.resolve(reviewDraft({ title: 'Deleted private title' })); await get.promise; });
    expect(screen.queryByDisplayValue('Deleted private title')).toBeNull(); expect(mockSaveDraft).not.toHaveBeenCalled();
    expect(loadLocalNoteDraft('owner-a', 'delete-loading-get')).toBeNull();
    const guard = jest.mocked(usePreventRemove).mock.calls.at(-1)?.[1]; act(() => guard?.({ data: { action: { type: 'GO_BACK' } } } as never));
    await waitFor(() => expect(jest.mocked(usePreventRemove).mock.calls.at(-1)?.[0]).toBe(false));
  } finally { get.resolve(reviewDraft()); rendered.unmount(); }
});

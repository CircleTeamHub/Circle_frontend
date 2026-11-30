const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readChatDetailSource } = require('./helpers/chat-detail-source');

const source = readChatDetailSource();
const mediaSheetSource = fs.readFileSync(
  path.join(
    process.cwd(),
    'src/features/chat/components/media-source-sheet.tsx',
  ),
  'utf8',
);
const photoEditorSource = fs.readFileSync(
  path.join(
    process.cwd(),
    'src/features/chat/components/photo-editor-modal.tsx',
  ),
  'utf8',
);
const freeCropperSource = fs.readFileSync(
  path.join(
    process.cwd(),
    'src/features/chat/components/free-photo-cropper.tsx',
  ),
  'utf8',
);
const markupEditorSource = fs.readFileSync(
  path.join(
    process.cwd(),
    'src/features/chat/components/photo-markup-editor.tsx',
  ),
  'utf8',
);

const attachmentItems =
  source.match(/const ATTACHMENT_ITEMS:[\s\S]*?^\];/m)?.[0] ?? '';

test('chat attachment panel merges photos, videos, and camera into one media entry', () => {
  const ids = [...attachmentItems.matchAll(/\{ id: '([^']+)'/g)].map(
    (match) => match[1],
  );

  assert.deepEqual(ids.slice(0, 8), [
    'media',
    'voice-call',
    'location',
    'notes',
    'friend-card',
    'favorites',
    'transfer',
    'quick-reply',
  ]);
  assert.equal(ids.length, 8);
  assert.match(attachmentItems, /chat\.attachments\.mediaHub/);
  assert.doesNotMatch(attachmentItems, /id: 'camera'/);

  // 自媒体面板:相册(照片和视频混选,直接发)、拍照、编辑发送,外加取消。
  const sheetIds = [...mediaSheetSource.matchAll(/id: '([^']+)'/g)].map((match) => match[1]);
  assert.deepEqual(sheetIds, ['album', 'camera', 'edit']);
  assert.match(mediaSheetSource, /chat\.attachments\.editAndSend/);
  assert.match(mediaSheetSource, /common\.cancel/);
  assert.match(source, /setMediaSourceSheetVisible\(true\)/);
  assert.match(source, /<MediaSourceSheet/);
  assert.match(source, /onDismiss=\{handleMediaSourceSheetDismiss\}/);
});

test('the album and edit & send go through the in-app gallery; edit & send and the camera open the editor', () => {
  assert.match(source, /<MediaGalleryPicker/);
  assert.match(source, /onConfirm=\{handleGalleryConfirm\}/);
  assert.match(source, /setGalleryMode\(action === 'edit' \? 'edit' : 'send'\)/);
  assert.match(source, /setPhotoEditorAsset\(result\.assets\[0\]\)/);
  assert.match(source, /<PhotoEditorModal/);
  assert.match(source, /onSend=\{handleSendEditedPhoto\}/);
  assert.match(source, /accepted = await uploadAndSendImageAsset\(item, turn\)/);
  // 描述在选图时填,编辑器里不再有描述输入框。
  assert.doesNotMatch(photoEditorSource, /captionPlaceholder|<TextInput/);

  // Gallery, editor and caption ordering are exercised by chat-image-send-order.test.js.
});

test('photo editor copy stays localized in every supported language', () => {
  for (const locale of ['zh', 'en', 'es', 'ja', 'ko']) {
    const messages = JSON.parse(
      fs.readFileSync(
        path.join(process.cwd(), `src/i18n/locales/${locale}.json`),
        'utf8',
      ),
    );
    assert.equal(typeof messages.chat.photoEditor.title, 'string');
    assert.equal(typeof messages.chat.photoEditor.cropSquare, 'string');
    assert.equal(typeof messages.chat.photoEditor.freeCrop, 'string');
    assert.equal(typeof messages.chat.photoEditor.cropHint, 'string');
    assert.equal(typeof messages.chat.photoEditor.mosaic, 'string');
    assert.equal(typeof messages.chat.photoEditor.mosaicHint, 'string');
    assert.equal(typeof messages.chat.photoEditor.draw, 'string');
    assert.equal(typeof messages.chat.photoEditor.drawColor, 'string');
    assert.equal(typeof messages.chat.photoEditor.undo, 'string');
    assert.equal(typeof messages.chat.photoEditor.editFailedMessage, 'string');
  }
});

test('photo editor supports localized blur painting, freehand drawing, and undo', () => {
  assert.match(photoEditorSource, /id: 'mosaic'/);
  assert.match(photoEditorSource, /id: 'draw'/);
  assert.match(photoEditorSource, /<PhotoMarkupEditor/);
  assert.match(photoEditorSource, /markupRef\.current\?\.undo\(\)/);
  assert.match(photoEditorSource, /DRAW_COLORS\.map/);
  assert.match(markupEditorSource, /PanResponder\.create/);
  assert.match(markupEditorSource, /<Mask/);
  assert.match(markupEditorSource, /<Blur/);
  assert.match(markupEditorSource, /tool === 'mosaic'/);
  assert.match(markupEditorSource, /drawAsImage/);
  assert.match(markupEditorSource, /encodeToBytes/);
});

test('photo editor supports a movable free-form crop frame with four resize handles', () => {
  assert.match(photoEditorSource, /<FreePhotoCropper/);
  assert.match(photoEditorSource, /handleApplyCrop/);
  assert.match(photoEditorSource, /freeCropTitle/);
  assert.match(freeCropperSource, /PanResponder\.create/);
  assert.match(freeCropperSource, /createResponder\('topLeft'\)/);
  assert.match(freeCropperSource, /createResponder\('topRight'\)/);
  assert.match(freeCropperSource, /createResponder\('bottomLeft'\)/);
  assert.match(freeCropperSource, /createResponder\('bottomRight'\)/);
  assert.match(freeCropperSource, /moveDisplayCrop/);
  assert.match(freeCropperSource, /mapDisplayCropToPhotoPixels/);
});

test('group chats drop the call and transfer entries from the attachment panel', () => {
  const constants = fs.readFileSync(
    path.join(process.cwd(), 'src/features/chat/chat-detail/constants.ts'),
    'utf8',
  );
  const panel = fs.readFileSync(
    path.join(process.cwd(), 'src/features/chat/chat-detail/components/AttachmentPanel.tsx'),
    'utf8',
  );
  assert.match(constants, /GROUP_HIDDEN_ATTACHMENTS: ReadonlySet<AttachmentId> = new Set\(\['voice-call', 'transfer'\]\)/);
  assert.match(constants, /export const GROUP_ATTACHMENT_PAGES = paginateAttachments\(/);
  assert.match(panel, /const pages = isGroupChat \? GROUP_ATTACHMENT_PAGES : ATTACHMENT_PAGES;/);
  assert.doesNotMatch(panel.slice(panel.indexOf('const pages =')), /ATTACHMENT_PAGES\.(map|length)/);
  assert.match(source, /isGroupChat=\{isGroupChat\}\s*attachmentOpen=/);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readChatDetailSource } = require('./helpers/chat-detail-source');

// 11.16 app 测试清单里的几条小改动,守住接线不被改回去。
const read = (rel) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
const locales = ['zh', 'en', 'ja', 'ko', 'es'].map((code) => [code, JSON.parse(read(`src/i18n/locales/${code}.json`))]);

test('"hide chat avatars" only applies to direct chats', () => {
  const chat = readChatDetailSource();
  const shared = read('src/features/chat/components/bubbles/shared.tsx');
  assert.match(chat, /const hideChatAvatar = hideChatAvatarSetting && !isGroupChat;/);
  assert.match(chat, /<HideChatAvatarContext\.Provider value=\{hideChatAvatar\}>/);
  assert.match(shared, /useContext\(HideChatAvatarContext\) \?\? hideChatAvatarSetting/);
});

test('"show original group name" is a real toggle that the message list reads', () => {
  const appearance = read('src/features/profile/screens/AppearanceSettingsScreen.tsx');
  const messages = read('src/features/messages/screens/MessagesScreen.tsx');
  assert.match(appearance, /onValueChange: \(value\) => setSetting\('showOriginalGroupName', value\)/);
  assert.match(messages, /state\.settings\.showOriginalGroupName/);
  assert.match(messages, /getGroupRemarkWithOriginalName\(raw\)/);
  assert.match(messages, /message: getConversationListPreview\(raw, currentUserID\)/);
});

// 12-06 用户决定:群聊标题只显示「群聊」,不带人数。
test('the group chat header says only "group chat" without a member count', () => {
  const header = read('src/features/chat/chat-detail/hooks/use-chat-header.ts');
  assert.doesNotMatch(header, /statusGroupWithCount|memberCount/);
  for (const [code, json] of locales) {
    assert.equal(json.chat.detail.statusGroupWithCount, undefined, code);
    assert.match(json.messages.previewWithSender, /\{\{name\}\}[\s\S]*\{\{preview\}\}/, code);
    assert.match(json.chat.detail.groupDisappearingMessageNotice, /\{\{duration\}\}/, code);
    assert.match(json.notes.statsWithUnlisted, /\{\{unlistedCount\}\}/, code);
  }
});

test('temp chats are called seat chats in every locale', () => {
  const banned = { zh: /临时聊天/, en: /temporary chat/i, ja: /一時チャット/, ko: /임시 채팅/, es: /chats? temporal(es)?/i };
  for (const [code, json] of locales) {
    assert.doesNotMatch(JSON.stringify(json.tempChats), banned[code], code);
    assert.doesNotMatch(json.serverErrors.TEMP_CHAT_ENDED, banned[code], code);
  }
});

test('circle posts no longer take or show keyword tags', () => {
  const create = read('src/features/social/screens/CreatePostScreen.tsx');
  const card = read('src/features/discover/components/plaza-post-card.tsx');
  const circle = read('src/features/discover/screens/CircleDetailScreen.tsx');
  assert.doesNotMatch(create, /plaza\.create\.tagsLabel|postTags/);
  assert.match(create, /tags: \[\],/);
  assert.doesNotMatch(card, /post\.tags\.map/);
  assert.doesNotMatch(circle, /circle\.tags\.map/);
});

test('rejected note videos say which limit they broke', () => {
  const editor = read('src/features/notes/screens/EditNoteScreen.tsx');
  assert.match(editor, /violations\.has\('size'\)[\s\S]{0,120}notes\.editor\.videoTooLargeMessage/);
  assert.match(editor, /violations\.has\('duration'\)[\s\S]{0,120}notes\.editor\.videoTooLongMessage/);
  for (const [code, json] of locales) {
    assert.match(json.notes.editor.videoTooLargeMessage, /100MB/, code);
  }
});

test('the notes "all" tab shows groups, total and unlisted counts', () => {
  const notes = read('src/features/notes/screens/NotesScreen.tsx');
  assert.match(notes, /fetchNotes\(\{ status: 'UNLISTED' \}\)/);
  assert.match(notes, /notes\.statsWithUnlisted/);
  assert.match(notes, /noteCount: notes\.length \+ unlistedCount/);
});

test('my notes search also matches city and location text', () => {
  const notes = read('src/features/notes/screens/NotesScreen.tsx');
  assert.match(notes, /note\.city,\s*note\.locationLabel,/);
});

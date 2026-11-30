const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('seat management entry points route to the temp chat list screen', () => {
  const messagesSource = fs.readFileSync(
    path.join(process.cwd(), 'src/features/messages/screens/MessagesScreen.tsx'),
    'utf8',
  );
  const contactsSource = fs.readFileSync(
    path.join(process.cwd(), 'src/features/contacts/screens/ContactsScreen.tsx'),
    'utf8',
  );

  assert.match(messagesSource, /id === "seatManagement"[\s\S]{0,120}router\.push\("\/\(tabs\)\/messages\/temp-chats"\)/);
  assert.doesNotMatch(messagesSource, /id === "scan" \|\| id === "seatManagement"/);
  assert.match(contactsSource, /id === 'seats'[\s\S]{0,120}router\.push\('\/\(tabs\)\/contacts\/seats'\)/);
});

// 入口与列表页叫「坐席」,消息页右上角菜单叫「坐席管理」;单个房间叫「坐席聊天」(原「临时聊天」,
// 11.16 测试清单要求改名)。坐席聊天是 TEMP 会话,不是群聊 —— 入口文案里不能再出现「群聊」。
test('the app presents temp chats as seats, never as group chats', () => {
  const zh = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'src/i18n/locales/zh.json'), 'utf8'),
  );

  assert.equal(zh.messages.seatManagement, '坐席管理');
  assert.equal(zh.contacts.seats, '坐席');
  assert.equal(zh.tempChats.title, '坐席');
  assert.equal(zh.tempChats.refresh, '刷新坐席列表');
  assert.doesNotMatch(JSON.stringify(zh.tempChats), /群聊/);
  assert.equal(zh.tempChats.titlePlaceholder, '坐席聊天');
  assert.doesNotMatch(JSON.stringify(zh.tempChats), /临时聊天/);
});

test('temp chat list routes exist and share the same screen implementation', () => {
  const messagesRoute = path.join(
    process.cwd(),
    'app/(tabs)/messages/temp-chats.tsx',
  );
  const contactsRoute = path.join(
    process.cwd(),
    'app/(tabs)/contacts/seats.tsx',
  );

  assert.equal(fs.existsSync(messagesRoute), true);
  assert.equal(fs.existsSync(contactsRoute), true);
  assert.match(fs.readFileSync(messagesRoute, 'utf8'), /TempChatsScreen/);
  assert.match(fs.readFileSync(contactsRoute, 'utf8'), /TempChatsScreen/);
});

test('temp chat list screen exposes a plus action for creating rooms', () => {
  const source = fs.readFileSync(
    path.join(process.cwd(), 'src/features/messages/screens/TempChatsScreen.tsx'),
    'utf8',
  );

  assert.match(source, /createTempChat/);
  assert.match(source, /handleCreateRoom/);
  assert.match(source, /icon:\s*'add-outline'/);
  assert.match(source, /rightActions=/);
  assert.match(source, /creatingRoomRef/);
});

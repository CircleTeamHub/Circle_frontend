const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readChatDetailSource } = require('./helpers/chat-detail-source');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

test('group chat bubbles show sender name (remark first) above received messages', () => {
  const screen = readChatDetailSource();

  // 名字标签：仅群聊。接收消息靠 senderID;自己发的消息(没有 senderID)也带名字行,
  // 取自己的群昵称和群主/管理员身份(11.16 测试清单:群主看不到自己是群主)。
  assert.match(screen, /withGroupSenderLabel/);
  assert.match(screen, /if \(!isGroupChat\) return node;/);
  assert.match(screen, /if \(!message\.senderID\) return node;/);
  // 自己的群昵称以会话 DTO 的 myAlias 为准(关了「显示群成员」时成员表是空的),
  // 字段缺失的老后端才回落成员表，最后回落账号昵称。
  assert.match(screen, /myGroupAlias !== undefined/);
  assert.match(screen, /groupMemberNames\[currentUserID\]/);
  assert.match(screen, /selfGroupAlias \|\| selfName/);
  assert.match(screen, /groupManagerRoles\[currentUserID\]/);
  assert.match(screen, /s\.senderLabelRowOutgoing/);
  // 显示名优先级：本地备注 > 群成员权威昵称 > 消息昵称 > 会话标题。
  // 群成员昵称排在消息自带 senderNickname 之前——后者可能为空而回落成原始 hex id。
  assert.match(
    screen,
    /override\?\.remark \|\| memberName \|\| msg\.senderName \|\| conversationTitle/,
  );
  // 名字标签对所有走 withMessageActions 的气泡类型生效。
  assert.match(screen, /\{withGroupSenderLabel\(message, node\)\}/);
});

test('group chat resolves sender name from the group member list, not just the message', () => {
  const screen = readChatDetailSource();

  // 群聊打开时拉一次成员表，建 senderID(UUID 形式)→昵称映射。
  assert.match(screen, /groupMemberNames/);
  assert.match(screen, /fetchChatMembers\(conversationID\)/);
  // chat-core:成员 userId 本就是 UUID,直接作键即可与 senderID 对上。
  assert.match(screen, /map\[member\.userId\] = nickname/);
  // 显示名从成员表取用同样的 senderID 作键。
  assert.match(screen, /groupMemberNames\[msg\.senderID\]/);
});


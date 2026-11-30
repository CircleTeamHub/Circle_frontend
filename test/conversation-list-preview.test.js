const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

// 11.16 测试清单:群聊列表预览要带发送者(「玫瑰刺：今天开吗」),
// 「群备注显示原始名称」开启时列表名是「备注名(原始群名)」。

function interpolate(template, options) {
  return template.replace(/\{\{(\w+)\}\}/g, (_, name) => String(options?.[name] ?? ''));
}

function loadMappers() {
  const filePath = path.join(process.cwd(), 'src/chat-core/mappers.ts');
  const source = ts.transpileModule(fs.readFileSync(filePath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: filePath,
  }).outputText;
  const context = {
    module: { exports: {} },
    exports: {},
    Date,
    require: (request) => {
      if (request === '@/i18n') {
        return {
          default: {
            language: 'zh',
            t: (key, options) =>
              typeof options?.defaultValue === 'string' ? interpolate(options.defaultValue, options) : key,
          },
        };
      }
      if (request === '@/services/api/utils') return { normalizeMediaUrl: (value) => value };
      if (request === '@/utils/locale') return { getLocalizedDateTimeLocale: () => 'zh-CN' };
      if (request === '@/types' || request === './protocol') return {};
      if (request === './message-mappers') return { systemNoticeText: () => '小王加入了群聊' };
      throw new Error(`unexpected require: ${request}`);
    },
  };
  context.exports = context.module.exports;
  vm.runInNewContext(source, context);
  return context.module.exports;
}

const { getConversationListPreview, getGroupRemarkWithOriginalName } = loadMappers();

function msg(overrides = {}) {
  return {
    id: 'm1',
    conversationId: 'g1',
    height: 1,
    type: 'text',
    content: { text: '今天开吗' },
    sender: { id: 'u2', nickname: '王五', avatarUrl: null, alias: '玫瑰刺' },
    replyToId: null,
    d: null,
    createdAt: '2026-11-29T12:00:00.000Z',
    ...overrides,
  };
}

function group(overrides = {}) {
  return {
    id: 'g1',
    type: 'GROUP',
    name: '上海场地群',
    circle: null,
    circleId: null,
    peer: null,
    tempChat: null,
    lastMessage: msg(),
    unreadCount: 0,
    pinned: false,
    muted: false,
    lastMessageAt: null,
    ...overrides,
  };
}

test('a group preview is prefixed with the sender group alias', () => {
  assert.equal(getConversationListPreview(group(), 'me'), '玫瑰刺：今天开吗');
});

test('the account nickname is used when the sender has no group alias', () => {
  const dto = group({ lastMessage: msg({ sender: { id: 'u2', nickname: '王五', avatarUrl: null, alias: null } }) });
  assert.equal(getConversationListPreview(dto, 'me'), '王五：今天开吗');
});

test('my own messages, system notices and revoked messages are not prefixed', () => {
  assert.equal(
    getConversationListPreview(group({ lastMessage: msg({ sender: { id: 'me', nickname: '我', avatarUrl: null } }) }), 'me'),
    '今天开吗',
  );
  assert.equal(
    getConversationListPreview(group({ lastMessage: msg({ type: 'system', content: { kind: 'joined' } }) }), 'me'),
    '小王加入了群聊',
  );
  assert.doesNotMatch(
    getConversationListPreview(group({ lastMessage: msg({ revokedAt: '2026-11-29T12:01:00.000Z' }) }), 'me'),
    /玫瑰刺/,
  );
});

test('direct chats are never prefixed', () => {
  const dto = group({ type: 'DIRECT', peer: { id: 'u2', nickname: '王五', avatarUrl: null } });
  assert.equal(getConversationListPreview(dto, 'me'), '今天开吗');
});

test('a group with a remark shows remark(original) only when they differ', () => {
  assert.equal(getGroupRemarkWithOriginalName(group({ myRemark: '二店' })), '二店(上海场地群)');
  assert.equal(
    getGroupRemarkWithOriginalName(group({ myRemark: '二店', circle: { name: '浦东圈' } })),
    '二店(浦东圈)',
  );
  assert.equal(getGroupRemarkWithOriginalName(group({ myRemark: '上海场地群' })), undefined);
  assert.equal(getGroupRemarkWithOriginalName(group({ myRemark: null })), undefined);
  assert.equal(getGroupRemarkWithOriginalName(group({ type: 'DIRECT', myRemark: '二店' })), undefined);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

// 11.16 测试清单:开了全局消息自毁,群聊里也要提示;群聊从发出时刻计时,文案与单聊不同。
function loadUseBurnNotice() {
  const filePath = path.join(process.cwd(), 'src/features/chat/chat-detail/hooks/use-burn-notice.ts');
  const source = ts.transpileModule(fs.readFileSync(filePath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: filePath,
  }).outputText;
  const context = {
    module: { exports: {} },
    exports: {},
    require: (request) => {
      if (request === '@/chat-core/burn-durations') return { formatBurnDuration: (sec) => `${sec}s` };
      if (request === 'i18next' || request === '@/features/chat/chat-detail/types') return {};
      throw new Error(`unexpected require: ${request}`);
    },
  };
  context.exports = context.module.exports;
  vm.runInNewContext(source, context);
  return context.module.exports.useBurnNotice;
}

const useBurnNotice = loadUseBurnNotice();
const t = (key, options) => `${key}:${options.duration}`;
const base = {
  t,
  conversationBurnEnabled: false,
  conversationBurnDurationSec: 0,
  viewerSelfDestructSec: 0,
  remoteBurnPolicy: null,
  conversationType: 'group',
  isTempChat: false,
};

test('a group chat shows the group notice when the global self-destruct is on', () => {
  const { conversationBurnNoticeText } = useBurnNotice({ ...base, viewerSelfDestructSec: 3600 });
  assert.equal(conversationBurnNoticeText, 'chat.detail.groupDisappearingMessageNotice:3600s');
});

test('the shorter of the seat and global durations wins in a group too', () => {
  const { conversationBurnNoticeText } = useBurnNotice({
    ...base,
    conversationBurnEnabled: true,
    conversationBurnDurationSec: 60,
    viewerSelfDestructSec: 3600,
  });
  assert.equal(conversationBurnNoticeText, 'chat.detail.groupDisappearingMessageNotice:60s');
});

test('temp rooms and chats without self-destruct show nothing', () => {
  assert.equal(useBurnNotice({ ...base, isTempChat: true, viewerSelfDestructSec: 3600 }).conversationBurnNoticeText, null);
  assert.equal(useBurnNotice(base).conversationBurnNoticeText, null);
});

test('direct chats keep their read-based wording', () => {
  const { conversationBurnNoticeText } = useBurnNotice({
    ...base,
    conversationType: 'single',
    viewerSelfDestructSec: 3600,
  });
  assert.equal(conversationBurnNoticeText, 'chat.detail.personalDisappearingMessageNotice:3600s');
});

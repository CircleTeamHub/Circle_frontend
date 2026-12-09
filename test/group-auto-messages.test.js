const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = process.cwd();
const read = (relPath) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');
const SCOPES = ['messages', 'contacts', 'discover', 'explore', 'profile'];
const LOCALES = ['zh', 'en', 'ja', 'ko', 'es'];
const SCREENS = {
  'group-welcome': 'GroupWelcomeScreen',
  'group-auto-reply': 'GroupAutoReplyScreen',
};

// 入群欢迎语/关键词自动回复从群管理页 push 进去,必须与群日志一样留在来源栈。
test('auto-message screens exist in every tab stack', () => {
  for (const scope of SCOPES) {
    for (const [segment, screen] of Object.entries(SCREENS)) {
      const route = read(`app/(tabs)/${scope}/${segment}.tsx`);
      assert.match(
        route,
        new RegExp(`export \\{ default \\} from '@/features/chat/screens/${screen}'`),
      );
    }
  }
});

test('href builders cover all five stacks and route segments are registered', () => {
  const routes = read('src/features/user/utils/routes.ts');
  const segments = read('src/observability/route-segments.ts');
  for (const [segment] of Object.entries(SCREENS)) {
    for (const scope of SCOPES) {
      assert.ok(
        routes.includes(`'/(tabs)/${scope}/${segment}'`),
        `routes.ts lacks /(tabs)/${scope}/${segment}`,
      );
    }
    assert.ok(segments.includes(`'${segment}'`), `route-segments lacks ${segment}`);
  }
  assert.match(routes, /export function getGroupWelcomeHref\(/);
  assert.match(routes, /export function getGroupAutoReplyHref\(/);
});

test('group manage screen links to both auto-message screens', () => {
  const manage = read('src/features/chat/screens/GroupManageScreen.tsx');
  assert.match(manage, /router\.push\(getGroupWelcomeHref\(scope, \{ conversationID/);
  assert.match(manage, /router\.push\(getGroupAutoReplyHref\(scope, \{ conversationID/);
  assert.match(manage, /testID="group-manage-welcome"/);
  assert.match(manage, /testID="group-manage-auto-reply"/);
});

test('api calls the agreed auto-message endpoints', () => {
  const api = read('src/chat-core/api.ts');
  assert.match(api, /\/chat\/conversations\/\$\{conversationId\}\/auto-messages`/);
  assert.match(api, /\/auto-messages\/welcome`,\s*\{ method: 'PUT', body: \{ text \} \}/);
  assert.match(api, /\/auto-messages\/replies`,\s*\{ method: 'PUT', body: \{ rules, replyRevision \} \}/);
});

test('auto-message i18n keys exist in every locale', () => {
  const flatten = (obj, prefix = '') =>
    Object.entries(obj).flatMap(([key, value]) =>
      value && typeof value === 'object'
        ? flatten(value, `${prefix}${key}.`)
        : [`${prefix}${key}`],
    );
  const sources = [
    'src/features/chat/screens/GroupWelcomeScreen.tsx',
    'src/features/chat/screens/GroupAutoReplyScreen.tsx',
    'src/features/chat/screens/GroupManageScreen.tsx',
    'src/features/chat/components/group-manage/AutoReplyRuleForm.tsx',
    'src/features/chat/components/group-manage/AutoReplyRuleRow.tsx',
  ].map(read).join('\n');
  const used = [...sources.matchAll(/t\('(groupAutoMessages\.[a-zA-Z0-9_.]+)'/g)].map((m) => m[1]);
  assert.ok(used.length >= 10, 'expected the screens to use groupAutoMessages.* keys');
  for (const locale of LOCALES) {
    const keys = new Set(flatten(JSON.parse(read(`src/i18n/locales/${locale}.json`))));
    for (const key of used) {
      assert.ok(keys.has(key), `${locale}.json lacks ${key}`);
    }
  }
});

// ── 跨仓契约:双仓并排检出时核对三个端点与请求体字段;仅前端 CI 时跳过 ──
const BACKEND_ROOT =
  process.env.CIRCLE_BE_PATH ?? path.join(process.cwd(), '..', 'circle_be');
const hasBackend = fs.existsSync(path.join(BACKEND_ROOT, 'src/chat/chat.controller.ts'));

test(
  'backend serves the group auto-message endpoints with the fields the client sends',
  { skip: !hasBackend && 'circle_be not checked out beside circle-im' },
  () => {
    const backend = (rel) => fs.readFileSync(path.join(BACKEND_ROOT, rel), 'utf8');
    const controller = backend('src/chat/chat.controller.ts');
    assert.match(controller, /@Get\('conversations\/:id\/auto-messages'\)/);
    assert.match(controller, /@Put\('conversations\/:id\/auto-messages\/welcome'\)/);
    assert.match(controller, /@Put\('conversations\/:id\/auto-messages\/replies'\)/);
    const dto = backend('src/chat/dto/group-auto-messages.dto.ts');
    assert.match(dto, /\btext!: string;/);
    assert.match(dto, /\brules!: GroupAutoReplyRuleDto\[\];/);
    assert.match(dto, /\breplyRevision!: string;/);
    assert.match(dto, /\bkeyword!: string;/);
    assert.match(dto, /\breplyText!: string;/);
    const types = backend('src/chat/chat.types.ts');
    assert.match(types, /interface ChatGroupAutoMessagesDto \{[\s\S]*?welcomeText: string;[\s\S]*?autoReplies: \{ id: string; keyword: string; replyText: string \}\[\];\s+replyRevision: string;/);
    // 前端的长度/条数上限必须与后端一致,否则前端放行的内容会被后端 400。
    const service = backend('src/chat/chat-group-auto-message.service.ts');
    const limits = fs.readFileSync(path.join(process.cwd(), 'src/features/chat/group-auto-messages.ts'), 'utf8');
    const pairs = {
      GROUP_WELCOME_MAX_LENGTH: 'GROUP_WELCOME_MAX_LENGTH',
      GROUP_AUTO_REPLY_MAX: 'AUTO_REPLY_MAX_RULES',
      GROUP_AUTO_REPLY_KEYWORD_MAX_LENGTH: 'AUTO_REPLY_KEYWORD_MAX_LENGTH',
      GROUP_AUTO_REPLY_TEXT_MAX_LENGTH: 'AUTO_REPLY_TEXT_MAX_LENGTH',
    };
    const valueOf = (source, name) => source.match(new RegExp(`\\b${name} = (\\d+)`))?.[1];
    for (const [backendName, clientName] of Object.entries(pairs)) {
      const backendValue = valueOf(service, backendName);
      assert.ok(backendValue, `backend lacks ${backendName}`);
      assert.equal(valueOf(limits, clientName), backendValue, `${clientName} should equal backend ${backendName}`);
    }
  },
);

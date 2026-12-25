const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readChatDetailSource } = require('./helpers/chat-detail-source');

const read = (relativePath) =>
  fs.readFileSync(path.join(process.cwd(), relativePath), 'utf8');

test('registration enters the app without requiring the optional profile step', () => {
  const source = read('src/hooks/use-auth.ts');

  assert.match(
    source,
    /await onAuthSuccess\(tokens,\s*\{[\s\S]*onboardingRequired:\s*false/,
  );
  assert.doesNotMatch(
    source,
    /onboardingRequired:\s*true,\s*startAppServices:\s*false/,
  );
});

test('explore owns moments while the circles tab owns the plaza and circle management', () => {
  const contacts = read('src/features/contacts/screens/ContactsScreen.tsx');
  // 圈子 tab（路由目录 discover）的根屏就是圈子广场本身（不再有中转的入口列表）。
  const discover = read('src/features/discover/screens/CirclePlazaScreen.tsx');
  const explore = read('src/features/explore/screens/ExploreScreen.tsx');

  // 朋友圈从联系人页迁到探索 tab：首页两张卡片，朋友圈在前、AI小助手在后。
  assert.doesNotMatch(contacts, /id: 'moments'/);
  assert.doesNotMatch(contacts, /id: 'circles'/);
  assert.match(read('app/(tabs)/explore/index.tsx'), /ExploreScreen/);
  assert.ok(
    explore.indexOf('E2E_TEST_IDS.exploreMomentsEntry') < explore.indexOf('E2E_TEST_IDS.exploreAssistantEntry'),
    '朋友圈卡片排在 AI小助手前面',
  );
  assert.match(explore, /router\.push\('\/\(tabs\)\/explore\/moments'\)/);
  assert.match(explore, /router\.push\('\/\(tabs\)\/explore\/assistant'\)/);
  assert.match(read('app/(tabs)/explore/moments.tsx'), /MomentsScreen/);
  // 旧的联系人栈朋友圈路由保留，老链接仍能打开。
  assert.match(read('app/(tabs)/contacts/moments.tsx'), /MomentsScreen/);
  assert.match(read('app/(tabs)/discover/index.tsx'), /CirclePlazaScreen/);
  assert.doesNotMatch(discover, /\/\(tabs\)\/discover\/moments/);
  assert.match(discover, /handleOpenCircleManagement/);
  assert.match(discover, /\/\(tabs\)\/discover\/management/);
});

// 「我的群聊」列的是群聊会话，不是圈子。分类按本人在群里的角色分，角色来自
// 会话 DTO 的 myRole（圈子群读 CircleMember，独立群读群主/座位管理员）。
// 申请中的圈子在「圈子管理」那屏，不在这里。
test('groups screen lists group conversations by my role, never circles', () => {
  const source = read('src/features/contacts/screens/GroupsScreen.tsx');

  assert.match(source, /loadChatConversations/);
  assert.match(source, /selectGroupConversations/);
  assert.doesNotMatch(source, /fetchMyCircles/);
  assert.match(source, /role === 'OWNER' \|\| role === 'ADMIN'/);
  for (const key of ['allGroups', 'myJoined', 'myCreated', 'myManaged']) {
    assert.match(source, new RegExp(`contacts\\.groupsScreen\\.${key}`));
  }
  // 点开群聊留在联系人栈，返回回得来。
  assert.match(source, /getChatDetailHref\(\s*'contacts',/);
  assert.doesNotMatch(source, /'\/\(tabs\)\/messages\/chat-detail'/);
});

test('chat input remains keyboard-safe and pinned rows use one surface color', () => {
  const chat = readChatDetailSource();
  const messages = read('src/features/messages/screens/MessagesScreen.tsx');

  assert.match(chat, /<KeyboardAvoidingContainer/);
  assert.match(chat, /keyboardVisible/);
  assert.match(messages, /pinnedSurface:\s*\{\s*backgroundColor:\s*colors\.pinnedSurface/);
  assert.doesNotMatch(
    messages,
    /pinnedSurface:\s*\{[\s\S]{0,100}colors\.surfaceBorder/,
  );
});

test('group chat offers local and two-sided deletion plus management log access', () => {
  const info = read('src/features/chat/screens/ChatInfoScreen.tsx');
  const messages = read('src/features/messages/screens/MessagesScreen.tsx');
  const logScreen = read('src/features/chat/screens/GroupLogScreen.tsx');
  const logRoute = read('app/(tabs)/messages/group-log.tsx');
  const api = read('src/chat-core/api.ts');

  // 确认流程在聊天信息页和输入栏快捷键共用的函数里。
  assert.match(info, /confirmClearChatHistory\(/);
  const clearFlow = read('src/features/chat/utils/clear-chat-history.ts');
  assert.match(clearFlow, /clearHistoryForMe/);
  assert.match(clearFlow, /clearHistoryForEveryone/);
  assert.match(clearFlow, /forEveryone/);
  assert.match(api, /pendingHistoryClears/);
  assert.match(api, /targetHeight/);
  // 本地水位未知时必须**不带** targetHeight：服务端对 undefined 退到会话顶端，
  // 对 0 走 `clearThrough <= 0` 一条都不清，而客户端仍会清空本地并提示成功。
  assert.doesNotMatch(api, /getKnownClearTargetHeight\([\s\S]*?\)\s*\?\?\s*0/);
  assert.match(
    api,
    /operation\.targetHeight !== undefined[\s\S]{0,80}targetHeight: operation\.targetHeight/,
  );
  // 群日志入口在群管理页(只有群主/管理员进得去)。
  assert.match(read('src/features/chat/screens/GroupManageScreen.tsx'), /getGroupLogHref/);
  assert.match(messages, /deleteForEveryone/);
  // 群日志读的是独立于聊天记录的事件账本,不再从 system 消息里筛。
  assert.match(logScreen, /fetchChatGroupEvents/);
  assert.doesNotMatch(logScreen, /searchChatMessages/);
  assert.match(logRoute, /GroupLogScreen/);
});

test('new messages keep sound and badge feedback wired', () => {
  assert.match(
    read('src/features/notifications/hooks/use-notification-feedback.ts'),
    /notification_swift_gesture\.wav/,
  );
  assert.match(read('src/chat-core/app-badge.ts'), /setBadgeCountAsync/);
});

test('chat image bubble opens the full-screen viewer on tap', () => {
  const source = read('src/features/chat/components/bubbles/image-bubble.tsx');

  assert.match(source, /ImageViewer/);
  assert.match(source, /onPress=\{handleOpenPreview\}/);
  assert.match(source, /previewVisible \? \(/);
  assert.match(source, /visible/);
  assert.match(source, /privacyMode=\{ephemeral \? 'ephemeral' : 'standard'\}/);
});

test('post expiry is optional: no auto-delete by default, times remain selectable', () => {
  const source = read('src/features/social/screens/CreatePostScreen.tsx');

  // 9 月定的默认 6 小时已被 11.16 清单第 9 条取代：不强制设到期时间。
  assert.match(source, /setExpiresInHours\] = useState<number \| null>\(null\)/);
  assert.match(source, /value:\s*6/);
  assert.match(source, /value:\s*24/);
  assert.match(source, /selectedValue=\{expiresInHours\}/);
});

test('account settings use server-authoritative direct-message auto reply', () => {
  const appSettings = read('src/features/profile/screens/AppSettingsScreen.tsx');
  const autoReplyScreen = read(
    'src/features/profile/screens/DirectMessageAutoReplyScreen.tsx',
  );
  const privacyApi = read('src/services/api/privacy.ts');
  const store = read(
    'src/features/profile/store/use-direct-message-auto-reply-store.ts',
  );
  const dispatcher = read('src/chat-core/dispatcher.ts');

  assert.match(appSettings, /settings-auto-reply/);
  assert.match(autoReplyScreen, /DirectMessageAutoReplyScreen/);
  assert.match(autoReplyScreen, /TextInput/);
  assert.match(autoReplyScreen, /fetchPrivacySettings/);
  assert.match(autoReplyScreen, /updatePrivacySettings/);
  assert.match(autoReplyScreen, /!loaded/);
  assert.match(autoReplyScreen, /common\.retry/);
  assert.match(autoReplyScreen, /common\.save/);
  assert.doesNotMatch(autoReplyScreen, /onBlur=/);
  assert.match(privacyApi, /directMessageAutoReplyEnabled/);
  assert.match(privacyApi, /directMessageAutoReplyText/);
  assert.doesNotMatch(store, /persist\s*\(/);
  assert.doesNotMatch(store, /mmkvJsonStorage/);
  assert.doesNotMatch(dispatcher, /maybeSendDirectMessageAutoReply/);
});

test('profile contact fields use fill-in wording', () => {
  const zh = JSON.parse(read('src/i18n/locales/zh.json'));

  assert.equal(zh.profileFields.notBound, '未填写');
  assert.match(zh.profileFields.wechat, /微信/);
  assert.match(zh.profileFields.qq, /QQ/);
});

test('add-friend QR entry reaches in-app personal-card sharing', () => {
  const addFriend = read('src/features/social/screens/AddFriendScreen.tsx');
  const qr = read('src/features/qr/screens/QrCodeScreen.tsx');

  assert.match(addFriend, /handleOpenMyQr/);
  assert.match(addFriend, /handleOpenScan/);
  assert.match(qr, /ShareQrSheet/);
  assert.match(qr, /handleShare/);
});

test('friend-tag list can create a tag directly', () => {
  const source = read('src/features/contacts/screens/FriendTagsScreen.tsx');

  assert.match(source, /createFriendTag/);
  assert.match(source, /newTagName/);
  assert.match(source, /createTagVisible/);
  assert.match(source, /createInFlightRef\.current/);
});

test('auto-reply status and error copy exists in every supported locale', () => {
  for (const locale of ['zh', 'en', 'ja', 'ko', 'es']) {
    const dict = JSON.parse(read(`src/i18n/locales/${locale}.json`));
    for (const key of ['loadFailed', 'saveFailed', 'unsaved']) {
      assert.ok(dict?.settingsDetails?.autoReply?.[key], `${locale} autoReply.${key}`);
    }
  }
});

test('appearance settings wire all four requested chat display controls', () => {
  const screen = read('src/features/profile/screens/AppearanceSettingsScreen.tsx');
  const settingsStore = read(
    'src/features/profile/store/use-app-settings-store.ts',
  );
  const chatPrefs = read(
    'src/features/chat/store/use-chat-preferences-store.ts',
  );
  const chat = readChatDetailSource();
  const messages = read('src/features/messages/screens/MessagesScreen.tsx');

  for (const key of [
    'globalChatBackground',
    'hideChatAvatar',
    'mergeAvatar',
    'pinnedFoldCount',
  ]) {
    assert.match(screen, new RegExp(`settingsDetails\\.appearance\\.${key}`));
  }
  assert.match(settingsStore, /pinnedFoldCount/);
  assert.match(chatPrefs, /globalBackgroundPreference/);
  assert.match(chat, /suppressAvatar/);
  assert.match(messages, /collapsedPinnedCount/);
});

test('groups screen tabs use the short PM labels and keep long section titles', () => {
  const source = read('src/features/contacts/screens/GroupsScreen.tsx');

  // 页签是横向滚动的，长文案会把第四个分类挤出屏幕，PM 要求的是短文案。
  for (const key of ['tabAll', 'tabMyJoined', 'tabMyCreated', 'tabMyManaged']) {
    assert.match(source, new RegExp(`contacts\\.groupsScreen\\.${key}`));
  }
  // FilterTabs 只吃短文案，分区标题仍用完整文案。
  assert.match(source, /tabs=\{categories\.map\(\(category\) => category\.tabLabel\)\}/);

  const zh = JSON.parse(read('src/i18n/locales/zh.json')).contacts.groupsScreen;
  assert.equal(zh.tabAll, '全部');
  assert.equal(zh.tabMyJoined, '我加入的');
  assert.equal(zh.tabMyCreated, '我创建的');
  assert.equal(zh.tabMyManaged, '我管理的');

  for (const locale of ['zh', 'en', 'ja', 'ko', 'es']) {
    const groupsScreen = JSON.parse(
      read(`src/i18n/locales/${locale}.json`),
    ).contacts.groupsScreen;
    for (const key of ['tabAll', 'tabMyJoined', 'tabMyCreated', 'tabMyManaged']) {
      assert.ok(groupsScreen[key], `${locale} ${key}`);
    }
  }
});

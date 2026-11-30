const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { withObservabilityStubs } = require('./helpers/observability-stubs');
const { readChatDetailSource } = require('./helpers/chat-detail-source');

function read(rel) {
  return fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
}

function load(rel) {
  const filePath = path.join(process.cwd(), rel);
  const source = read(rel);
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
    fileName: filePath,
  }).outputText;
  const context = {
    module: { exports: {} },
    exports: {},
    require: withObservabilityStubs((specifier) =>
      specifier.startsWith('@/') ? {} : require(specifier),
    ),
  };
  context.exports = context.module.exports;
  vm.runInNewContext(transpiled, context, { filename: filePath });
  return context.module.exports;
}

test('moment detail scrolls to and highlights a target comment', () => {
  const source = read('src/features/discover/screens/MomentDetailScreen.tsx');

  assert.match(source, /targetCommentId/);
  assert.match(source, /highlightedCommentId/);
  assert.match(source, /scrollToIndex/);
  // 整行铺一层淡主色、自己褪掉,不再是贴在评论上的硬色块。
  assert.match(source, /<CommentHighlight active=\{item\.comment\.id === highlightedCommentId\} \/>/);
  assert.doesNotMatch(source, /targetCommentHighlight/);
});

test('chat detail highlights a searched notification message after scrolling', () => {
  const source = readChatDetailSource();

  assert.match(source, /highlightedMessageID/);
  assert.match(source, /flashHighlight\(searchedMsgID\)/);
  assert.match(source, /targetMessageHighlight/);
  assert.match(source, /message\.id === highlightedMessageID/);
});

test('every jump highlight fades after HIGHLIGHT_VISIBLE_MS, even when the message list keeps updating', () => {
  const timeline = read('src/features/chat/chat-detail/hooks/use-chat-timeline.ts');
  const searchEffect = timeline.slice(
    timeline.indexOf('// 搜索定位'),
    timeline.indexOf('}, [messages, searchedMsgID, conversationID, flashHighlight]);'),
  );
  assert.ok(searchEffect.length > 0, 'search-jump effect not found');
  // 搜索定位 effect 依赖 messages:它自己不能挂会被重跑清理掉的定时器。
  assert.doesNotMatch(searchEffect, /setTimeout|clearTimeout/);
  // 搜索、引用翻页、窗口内跳转(引用块 / 置顶横幅)都走同一个会自动褪去的高亮。
  assert.equal((timeline.match(/flashHighlight\((searchedMsgID|targetId)\)/g) ?? []).length, 3);
  assert.match(timeline, /highlightClearTimerRef\.current = setTimeout\(\(\) => \{[\s\S]*?setHighlightedMessageID\(null\);[\s\S]*?\}, HIGHLIGHT_VISIBLE_MS\);/);
  assert.equal((timeline.match(/setHighlightedMessageID\(/g) ?? []).length, 2);
  assert.match(read('src/features/chat/chat-detail/constants.ts'), /HIGHLIGHT_VISIBLE_MS = 3000;/);
});

test('push notification data resolves to app routes with anchors', () => {
  const { resolvePushNotificationRoute } = load(
    'src/features/notifications/utils/push-notification-route.ts',
  );

  const traceRoute = resolvePushNotificationRoute({
    route: 'trace',
    traceId: 'moment-1',
    replyId: 'comment-9',
  });
  // 朋友圈住在探索 tab，系统推送直接落在那里。
  assert.equal(traceRoute.pathname, '/(tabs)/explore/moment/[id]');
  assert.equal(traceRoute.params.id, 'moment-1');
  assert.equal(traceRoute.params.targetCommentId, 'comment-9');

  const chatRoute = resolvePushNotificationRoute({
    route: 'squad',
    squadId: 'group-1',
    messageId: 'client-msg-1',
    title: 'Group',
  });
  assert.equal(chatRoute.pathname, '/(tabs)/messages/chat-detail');
  assert.equal(chatRoute.params.sourceID, 'group-1');
  assert.equal(chatRoute.params.conversationType, 'group');
  assert.equal(chatRoute.params.searchedMsgID, 'client-msg-1');

  const tempChatRoute = resolvePushNotificationRoute({
    type: 'chat',
    conversationId: 'conv-temp',
    sourceID: 'conv-temp',
    conversationType: 'group',
    conversationKind: 'temp',
    title: '周末临时群',
  });
  assert.equal(tempChatRoute.pathname, '/(tabs)/messages/chat-detail');
  assert.equal(tempChatRoute.params.conversationID, 'conv-temp');
  assert.equal(tempChatRoute.params.conversationType, 'group');
  assert.equal(tempChatRoute.params.conversationKind, 'temp');

  const mentionRoute = resolvePushNotificationRoute({
    type: 'MEMBER_MENTION',
    groupID: 'group-2',
    clientMsgID: 'client-msg-2',
    title: 'Mentions',
  });
  assert.equal(mentionRoute.pathname, '/(tabs)/messages/chat-detail');
  assert.equal(mentionRoute.params.sourceID, 'group-2');
  assert.equal(mentionRoute.params.conversationType, 'group');
  assert.equal(mentionRoute.params.searchedMsgID, 'client-msg-2');

  const verificationRoute = resolvePushNotificationRoute({
    notificationType: 'CIRCLE_VERIFICATION_REQUESTED',
    invitationID: 'inv-3',
  });
  assert.equal(verificationRoute.pathname, '/(tabs)/discover/verification/[id]');
  assert.equal(verificationRoute.params.id, 'inv-3');

  const friendMessageRoute = resolvePushNotificationRoute({
    type: 'FRIEND_REQUEST_MESSAGE',
  });
  assert.equal(friendMessageRoute, '/(tabs)/contacts/new-friends');

  for (const type of ['CIRCLE_POST_SIGNUP_CREATED', 'CIRCLE_POST_AUTO_ENDED']) {
    const signupRoute = resolvePushNotificationRoute({
      type,
      postId: 'post-7',
    });
    assert.equal(signupRoute.pathname, '/(tabs)/messages/post-signups');
    assert.equal(signupRoute.params.postId, 'post-7');
  }

  // New-post pushes are no longer sent, but ones delivered before the upgrade stay in the tray.
  assert.deepEqual(
    JSON.parse(JSON.stringify(resolvePushNotificationRoute({
      type: 'CIRCLE_POST_PUBLISHED',
      postId: 'post-1',
    }))),
    { pathname: '/(tabs)/messages/plaza-post-detail', params: { id: 'post-1' } },
  );

  const profileLikeRoute = resolvePushNotificationRoute({
    type: 'PROFILE_LIKE',
    fromUserId: 'user / 8',
    fromUserNickname: 'Ada',
  });
  assert.equal(profileLikeRoute.pathname, '/(tabs)/messages/user/[id]');
  assert.equal(profileLikeRoute.params.id, 'user / 8');
  assert.equal(profileLikeRoute.params.name, 'Ada');

  assert.equal(
    resolvePushNotificationRoute({ type: 'PROFILE_LIKE' }),
    '/(tabs)/messages/notifications',
  );

  const traceMentionRoute = resolvePushNotificationRoute({
    type: 'TRACE_MENTION',
    traceId: 'moment-mention',
    replyId: 'reply-mention',
  });
  assert.equal(traceMentionRoute.pathname, '/(tabs)/explore/moment/[id]');
  assert.equal(traceMentionRoute.params.id, 'moment-mention');
  assert.equal(traceMentionRoute.params.targetCommentId, 'reply-mention');
});

test('root layout mounts system push notification response routing', () => {
  const rootLayout = read('app/_layout.tsx');
  const host = read(
    'src/features/notifications/components/PushNotificationRouteHandler.tsx',
  );
  const listener = read(
    'src/features/notifications/utils/push-response-listener.ts',
  );
  const nativeWiring = `${host}\n${listener}`;

  assert.match(rootLayout, /PushNotificationRouteHandler/);
  assert.match(nativeWiring, /addNotificationResponseReceivedListener/);
  assert.match(nativeWiring, /getLastNotificationResponse/);
  assert.match(nativeWiring, /clearLastNotificationResponse/);
  assert.match(host, /resolvePushNotificationRoute/);
  assert.match(host, /setNotificationHandler/);
  assert.match(host, /shouldShowBanner:\s*false/);
  assert.match(host, /logClientDiagnostic\('notification_open'/);
  assert.match(host, /usePathname/);
  assert.match(host, /routerRef\.current\.replace/);
  assert.match(host, /createPushResponseController/);
  assert.match(host, /controllerRef/);
  assert.match(host, /setReadiness\(navReady, authenticatedUserId\)/);
  assert.match(host, /state\.user\?\.id/);
  assert.match(host, /initializePushResponseListener/);
  assert.match(host, /controller\.activate\(\)/);
  assert.match(host, /controller\.dispose\(\)/);
  assert.match(host, /markInteractiveReadLocal/);
  assert.match(host, /markNotificationRead/);
  assert.match(host, /verifyNotificationOpenOwnership/);
  assert.match(host, /reportNotificationFailure\('notification_mark_read_failed'/);
  // 「点了推送跳不过去」曾经只有 dev 日志(logClientDiagnostic 生产是 no-op),
  // 于是推送最核心的失败在生产全黑。这几条锁住它们真的接进了生产 sink。
  assert.match(host, /reportNotificationFailure\('notification_navigate_failed'/);
  assert.match(
    host,
    /reportNotificationFailure\(\s*'notification_ownership_verify_failed'/,
  );
  assert.match(host, /reportNotificationFailure\(\s*'notification_payload_invalid'/);
  // 重试耗尽的终态要能和「抛一次后重试成功」区分开,否则 Sentry 里两者一模一样。
  assert.match(host, /reportNotificationFailure\(\s*'notification_navigate_abandoned'/);
  // 设计内的正常行为不该进 Sentry:切号收到旧号推送 / 后端判定非本人 / 校验期间切号。
  assert.doesNotMatch(host, /reportNotificationFailure\('notification_response_dropped'/);
});

test('root layout registers and unregisters native push tokens', () => {
  const rootLayout = read('app/_layout.tsx');
  const registrar = read(
    'src/features/notifications/components/PushNotificationTokenRegistrar.tsx',
  );
  const registrationService = read(
    'src/features/notifications/services/push-token-registration.ts',
  );
  const appConfig = JSON.parse(read('app.json'));

  assert.match(rootLayout, /PushNotificationTokenRegistrar/);
  assert.ok(appConfig.expo.plugins.includes('expo-notifications'));
  assert.match(registrationService, /getExpoPushTokenAsync/);
  assert.match(registrationService, /registerPushToken/);
  assert.match(registrationService, /revokePushToken/);
  assert.match(registrationService, /Crypto\.randomUUID/);
  assert.match(registrar, /useAppSettingsStore/);
  assert.match(registrar, /useAuthStore/);
  assert.match(registrar, /registerLogoutHandler/);
});

test('seen target matcher supports moment, chat, invitation, signup, and friend targets', () => {
  const { notificationMatchesSeenTarget } = load(
    'src/features/notifications/utils/seen-target.ts',
  );

  assert.equal(
    notificationMatchesSeenTarget(
      {
        id: 'n1',
        type: 'COMMENT_REPLY',
        read: false,
        fromTrace: { id: 'trace-1' },
        fromReply: { id: 'reply-1' },
      },
      { traceId: 'trace-1', replyId: 'reply-1' },
    ),
    true,
  );
  assert.equal(
    notificationMatchesSeenTarget(
      {
        id: 'n2',
        type: 'MEMBER_MENTION',
        read: false,
        fromMessage: {
          conversationID: 'conv-1',
          sourceID: 'group-1',
          clientMsgID: 'msg-1',
        },
      },
      { conversationID: 'conv-1', sourceID: 'group-1', messageID: 'msg-1' },
    ),
    true,
  );
  assert.equal(
    notificationMatchesSeenTarget(
      {
        id: 'n3',
        type: 'CIRCLE_VERIFICATION_REQUESTED',
        read: false,
        fromInvitation: { id: 'inv-1' },
      },
      { invitationId: 'inv-1' },
    ),
    true,
  );
  assert.equal(
    notificationMatchesSeenTarget(
      {
        id: 'n4',
        type: 'CIRCLE_POST_SIGNUP_CREATED',
        read: false,
        fromCirclePost: { id: 'post-1' },
      },
      { circlePostId: 'post-1' },
    ),
    true,
  );
  assert.equal(
    notificationMatchesSeenTarget(
      { id: 'n5', type: 'FRIEND_REQUEST_RECEIVED', read: false },
      { friendRequests: true },
    ),
    true,
  );
});

test('target screens mark matching notifications read when opened directly', () => {
  const moment = read('src/features/discover/screens/MomentDetailScreen.tsx');
  const chat = readChatDetailSource();
  const verification = read('src/features/discover/screens/VerificationRequestScreen.tsx');
  const invitation = read('src/features/discover/screens/InvitationVerificationScreen.tsx');
  const signups = read('src/features/notifications/screens/PostSignupsScreen.tsx');
  const friends = read('src/features/contacts/screens/NewFriendsScreen.tsx');

  for (const source of [moment, chat, verification, invitation, signups, friends]) {
    assert.match(source, /markMatchingTargetNotificationsRead/);
  }
});

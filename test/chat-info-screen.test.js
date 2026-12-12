const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readChatDetailSource } = require('./helpers/chat-detail-source');

// 契约随自研栈迁移更新(意图不变):会话事实源从 OpenIM imStore 换成 chat-core
// store(ChatConversationDto),置顶/免打扰走 updateChatConversationPreferences;
// 阅后即焚与清空聊天记录在自研栈无后端支持,UI 整块删除(不留假开关)。
test('chat info screen uses real conversation state instead of local placeholder toggles', () => {
  const filePath = path.join(process.cwd(), 'src/features/chat/screens/ChatInfoScreen.tsx');
  const source = fs.readFileSync(filePath, 'utf8');

  // 看不见时停订阅(页面不冻结,见 navigation-no-freeze-on-blur.test.js)。
  assert.match(source, /useStoreWhileActive\(useChatStore, selectConversations, useScreenLive\(\)\)/);
  assert.doesNotMatch(source, /useIMStore/);
  assert.doesNotMatch(source, /@\/im\//);
  assert.doesNotMatch(source, /@openim\/rn-client-sdk/);
  assert.match(
    source,
    /conversations?\.find\(\s*\(\s*conversation\s*\)\s*=>\s*conversation\.id\s*===\s*conversationID\s*\)/,
  );
  assert.match(source, /const routeSourceID = friendId;/);
  assert.match(
    source,
    /conversations?\.find\(\s*\(\s*conversation\s*\)\s*=>[\s\S]{0,120}conversation\.peer\?\.id\s*===\s*routeSourceID\s*\|\|\s*conversation\.circleId\s*===\s*routeSourceID[\s\S]{0,40}\)/,
  );
  assert.doesNotMatch(source, /conversation\.sourceID\s*===\s*routeSourceID/);
  // 群聊从圈子详情等入口进来时 store 可能还没有该会话:get-or-create 结果兜底。
  assert.match(source, /const activeConversation = conversation \?\? groupConversation;/);
  assert.match(source, /const resolvedConversationID = activeConversation\?\.id \?\? '';/);
  assert.match(source, /conversationID/);
  assert.match(source, /const basePinned = activeConversation\?\.pinned \?\? false;/);
  assert.match(source, /const baseMuted = activeConversation\?\.muted \?\? false;/);
  assert.match(source, /toggleValue={[^}]*pinned[^}]*}/);
  assert.match(source, /toggleValue={[^}]*muted[^}]*}/);
  assert.match(source, /const handleTogglePinned = useCallback/);
  assert.match(
    source,
    /updateChatConversationPreferences\(resolvedConversationID,\s*\{\s*pinned:\s*nextPinned\s*\}\)/,
  );
  assert.match(source, /const handleToggleMuted = useCallback/);
  assert.match(
    source,
    /updateChatConversationPreferences\(resolvedConversationID,\s*\{\s*muted:\s*nextMuted\s*\}\)/,
  );
  assert.match(
    source,
    /if \(nextMuted\) \{\s*Alert\.alert\(t\('chat\.messagesThatNotify'\),\s*t\('chat\.messagesThatNotifyHint'\)\);/s,
  );
  assert.doesNotMatch(source, /buildChatInfoState/);
  assert.doesNotMatch(source, /toggleConversationPinned/);
  assert.doesNotMatch(source, /setConversationMute/);
  assert.doesNotMatch(source, /setConversationBurnDuration/);
  assert.doesNotMatch(source, /clearConversationMessages/);
  // 批3 起阅后即焚回到会话级(S-01):必须走 REST 真开关,值来自会话 DTO,
  // 依旧不允许本地 useState 假开关。
  assert.match(source, /setChatBurnDuration/);
  assert.match(
    source,
    /const burnDurationSec = activeConversation\?\.burnDurationSec \?\? null;/,
  );
  assert.doesNotMatch(source, /useState[^\n]*[Bb]urn/);
  assert.doesNotMatch(source, /const \[pinChat, setPinChat\] = useState\(false\)/);
  assert.doesNotMatch(source, /const \[muteNotifications, setMuteNotifications\] = useState\(false\)/);
  assert.doesNotMatch(source, /toggleValue={pinChat}/);
  assert.doesNotMatch(source, /toggleValue={muteNotifications}/);
});

test('chat info screen renders a dedicated group info layout for group conversations', () => {
  const filePath = path.join(process.cwd(), 'src/features/chat/screens/ChatInfoScreen.tsx');
  const source = fs.readFileSync(filePath, 'utf8');

  assert.match(source, /isGroupConversation/);
  // 契约随自研栈迁移更新(意图不变):群信息=圈子详情,成员目录=会话成员表。
  assert.match(source, /createCircleChatConversation\(groupID\)/);
  assert.match(source, /fetchChatMembers\(conversationDto\.id\)/);
  assert.match(source, /fetchCircleDetail\(groupID\)/);
  assert.match(source, /const GROUP_MEMBER_COLUMNS = 5/);
  assert.match(source, /const COLLAPSED_GROUP_MEMBER_ROWS = 4/);
  assert.match(
    source,
    /const collapsedGroupMemberLimit =\s*GROUP_MEMBER_COLUMNS \* COLLAPSED_GROUP_MEMBER_ROWS - \(canManageGroup \? 2 : 0\)/,
  );
  assert.match(source, /groupMembers\.slice\(0,\s*collapsedGroupMemberLimit\)/);
  assert.match(source, /groupMembers\.length > collapsedGroupMemberLimit/);
  assert.match(source, /groupMemberGrid/);
  assert.match(source, /title=\{t\('chat\.groupInfoWithCount',\s*\{\s*count: memberCount\s*\}\)\}/);
  assert.doesNotMatch(source, /style=\{s\.groupHeader\}/);
  assert.doesNotMatch(source, /s\.groupHeaderName/);
  assert.doesNotMatch(source, /s\.groupHeaderMeta/);
  assert.doesNotMatch(source, /t\('chat\.groupMembersCount',\s*\{\s*count: memberCount\s*\}\)/);
  // 群名称放在副标题里：长群名不会把左侧标题挤没。
  assert.match(source, /label=\{t\('chat\.groupName'\)\}\s*subtitle=\{groupTitle\}/);
  assert.match(source, /t\('chat\.groupNotice'\)/);
  assert.match(source, /t\('chat\.searchHistory'\)/);
  assert.match(source, /t\('chat\.moreGroupMembers'/);
  assert.match(source, /canViewMemberDirectory && groupID \? 'search-outline' : undefined/);
  assert.match(
    source,
    /canViewMemberDirectory && groupID\s*\? handleOpenSearchGroupMembers\s*: undefined/,
  );
  assert.match(source, /getGroupMemberSearchHref/);
});

test('temporary chat info copies its invite link without treating the room as a circle', () => {
  const infoPath = path.join(process.cwd(), 'src/features/chat/screens/ChatInfoScreen.tsx');
  const infoSource = fs.readFileSync(infoPath, 'utf8');
  const detailSource = readChatDetailSource();

  assert.match(detailSource, /isTempChat \? \{ conversationKind: 'temp' \} : \{\}/);
  assert.match(
    infoSource,
    /params\.conversationKind === 'temp' \|\| conversation\?\.type === 'TEMP'/,
  );
  assert.match(
    infoSource,
    /const groupID = isGroupConversation && !isTempConversation/,
  );
  assert.match(infoSource, /fetchMyTempChats\(\)/);
  assert.match(infoSource, /Clipboard\.setStringAsync\(room\.shareUrl\)/);
  assert.match(infoSource, /label=\{t\('tempChats\.inviteLink'\)\}/);
  assert.match(infoSource, /rightText=\{t\('tempChats\.copyLink'\)\}/);
});

// 临时房走群布局但不是圈子:groupID 被清空,圈子那条成员目录路径整条不跑。
// 不单独给它接会话成员端点的话,本页就是「群信息(0)」+ 空白 —— 而同一个 PR
// 的 ChatDetailScreen 已经放开了临时房的成员资料查看。
test('temporary chat info loads its member directory from the conversation endpoint', () => {
  const source = fs.readFileSync(
    path.join(process.cwd(), 'src/features/chat/screens/ChatInfoScreen.tsx'),
    'utf8',
  );

  // 临时房与独立群聊由服务端座位校验兜底,圈子群看活体角色;「是否显示群成员」
  // 再叠一层(群主/管理员不受限),判据与服务端 listMembers 一致。
  assert.match(
    source,
    /const canViewMemberDirectory =\s*\(isTempConversation \|\| isStandaloneGroup\s*\? \(standaloneDirectoryAccess === 'allowed'[\s\S]*?: canViewCircleMemberDirectory\) &&/,
  );
  assert.match(source, /if \(isTempConversation\) \{[\s\S]{0,700}fetchChatMembers\(tempConversationID\)/);
  // 临时房没有圈子,这两条圈子专属请求绝不能落到 tmp... id 上。
  assert.doesNotMatch(
    source,
    /if \(isTempConversation\) \{[\s\S]{0,700}(fetchCircleDetail|createCircleChatConversation)/,
  );
  // 成员搜索页按圈子 id 检索,临时房没有 —— 不要渲染一个点了没反应的图标。
  assert.match(source, /canViewMemberDirectory && groupID \? 'search-outline'/);
});

// 契约随自研栈迁移更新(意图不变):成员昵称/头像以 fetchChatMembers 返回为准
// (后端即事实源),不再需要 OpenIM 时代的逐成员 profile 二次刷新。
test('chat info screen serves the member directory straight from chat-core members', () => {
  const filePath = path.join(process.cwd(), 'src/features/chat/screens/ChatInfoScreen.tsx');
  const source = fs.readFileSync(filePath, 'utf8');

  assert.doesNotMatch(source, /fetchUserProfile/);
  assert.doesNotMatch(source, /refreshGroupMemberProfiles/);
  assert.doesNotMatch(source, /fromImUserId/);
  // review R2：权限走活体 hook；目录只有 canViewMemberDirectory=true 才拉，
  // 撤权时 focus 回调重跑并清空目录。
  assert.match(source, /useGroupMemberViewAccess\(\{/);
  // 中间允许重拉闸门的记账行;撤权翻转 canViewMemberDirectory 会改变闸门的失效键,
  // 所以撤权后回到本页一定重跑、清空目录,不会被「30 秒内刚拉过」跳过。
  // 撤权时连同内存缓存里的名单一起清掉,下次进来不会先显示旧名单。
  // 活体角色还没确认(或圈子校验失败)时先不动名单——渲染层此时本来就不展示它。
  assert.match(source, /if \(!canViewMemberDirectory\) \{\s*\n\s*if \(!liveGroupRoleResolved \|\| circleVerificationFailed\) return;\s*\n\s*setGroupMembers\(\[\]\);[\s\S]{0,120}?evictGroupInfoCache\(sessionEpoch, groupDataKey\);[\s\S]{0,160}?\n\s*return;/);
  // 换群/首次进入可以先装载缓存数据，但目录权限必须回到 pending；只有本次进入后的
  // 活体角色/座位校验通过，渲染层才能把缓存名单展示出来。
  assert.match(source, /useLayoutEffect\(\(\) => \{\s*const cached = readGroupInfoCache\(sessionEpoch, groupDataKey\);/);
  assert.match(source, /setStandaloneDirectoryAccess\('pending'\);/);
  assert.match(source, /groupReloadGate = useFocusReloadGate\(\{\s*key: `\$\{groupDataKey\}:\$\{canViewMemberDirectory\}/);
  assert.match(source, /const members = await fetchChatMembers\(conversationDto\.id\);/);
  assert.match(source, /uri=\{member\.avatarUrl \?\? undefined\}/);
});

test('chat info screen keeps member access live while mounted', () => {
  const filePath = path.join(process.cwd(), 'src/features/chat/screens/ChatInfoScreen.tsx');
  const source = fs.readFileSync(filePath, 'utf8');

  // 自己的角色来自订阅驱动的 selfMember——群主撤权时 canManageGroup /
  // canViewMemberDirectory 立即翻转，不等重新聚焦。
  assert.match(source, /selfMember: liveGroupMember,/);
  assert.match(source, /canViewMembers: liveCanViewCircleMemberDirectory,/);
  // 会话缓存里的 myRole 不是当前授权证明：活体结果回来前不展示目录或管理入口。
  assert.doesNotMatch(source, /cachedCircleRole/);
  assert.match(source, /const currentGroupMember = liveGroupRoleResolved \? liveGroupMember : null;/);
  assert.match(source, /const canViewCircleMemberDirectory =\s*liveGroupRoleResolved && liveCanViewCircleMemberDirectory;/);
  assert.match(source, /standaloneDirectoryAccess === 'allowed'/);
  assert.match(source, /revalidate: revalidateMemberAccess,/);
  assert.doesNotMatch(source, /setCurrentGroupMember/);
  // 打开成员资料前 fail-closed 现场重查。
  assert.match(source, /if \(!\(await revalidateMemberAccess\(\)\)\) \{\s*\n\s*return;/);
});

test('chat info screen lets the current user open their own profile from the group member grid', () => {
  const filePath = path.join(process.cwd(), 'src/features/chat/screens/ChatInfoScreen.tsx');
  const source = fs.readFileSync(filePath, 'utf8');

  assert.match(source, /const handleOpenMemberProfile = useCallback/);
  // 群成员 → profile 必须按本屏所在 tab 栈(originScope=scope)推断，chat-info 在
  // messages/contacts/discover/profile 都有 re-export；写死 'messages' 会把 profile
  // 推进 messages 栈、串栈污染(与 AddFriend 同类 bug)。
  // 契约随自研栈迁移更新(意图不变):id 已是后端 UUID,无需 fromImUserId 转换。
  assert.match(source, /router\.navigate\(\s*getUserProfileHref\(scope,\s*member\.userId/);
  // 从群里点进资料页要带上 viaConversationID:资料页据此按本群的
  // 「成员可添加好友」决定要不要放加好友入口(服务端同样按它把关)。
  assert.match(source, /viaConversationID: resolvedConversationID \|\| conversationID/);
  assert.doesNotMatch(source, /getUserProfileHref\(\s*['"]messages['"]/);
  assert.doesNotMatch(
    source,
    /handleOpenMemberProfile[\s\S]{0,160}member\.userId === currentUserID/,
  );
});

test('chat info screen gives group rows real actions instead of unsupported placeholders', () => {
  const filePath = path.join(process.cwd(), 'src/features/chat/screens/ChatInfoScreen.tsx');
  const source = fs.readFileSync(filePath, 'utf8');

  assert.match(source, /title=\{t\('chat\.groupInfoWithCount',\s*\{\s*count: memberCount\s*\}\)\}/);
  assert.match(source, /handleEditGroupName/);
  // 契约随自研栈迁移更新(意图不变):群名即圈子名,改名走 updateCircle。
  assert.match(source, /updateCircle\(groupID,\s*\{\s*name:\s*trimmed\s*\}\)/);
  assert.match(source, /handleEditGroupNotice/);
  assert.match(source, /getEditGroupNoticeHref/);
  assert.doesNotMatch(source, /updateGroupNotice\(groupID,\s*trimmed\)/);
  // 「我在群里的昵称」曾因自研栈无后端支持整块删掉;现在 ChatMember.alias 与
  // PATCH /chat/conversations/:id/my-alias 都有了,入口回来了,且接的是真端点。
  assert.match(source, /handleEditMyGroupAlias/);
  assert.match(source, /chat\.myAliasInGroup/);
  assert.match(source, /setMyGroupChatAlias\(target, value\)/);
  assert.doesNotMatch(source, /updateGroupMemberAlias/);
  assert.doesNotMatch(source, /handleMinimizeGroupChat/);
  assert.doesNotMatch(source, /hideConversation\(resolvedConversationID\)/);
  assert.doesNotMatch(source, /label=\{t\('chat\.minimizeChat'\)\}/);
  assert.doesNotMatch(source, /handleSaveGroupToContacts/);
  assert.doesNotMatch(source, /saveGroupToContacts/);
  assert.doesNotMatch(source, /chat\.saveToContacts/);
  assert.doesNotMatch(source, /handleResetGroupNotifyMessages/);
  assert.doesNotMatch(source, /resetConversationGroupAtType/);
  assert.doesNotMatch(source, /label=\{t\('chat\.messagesThatNotify'\)\}/);
  assert.doesNotMatch(source, /subtitle=\{t\('chat\.messagesThatNotifyHint'\)\}/);
  assert.match(source, /handleOpenGroupReport/);
  assert.match(source, /groupID/);
  assert.doesNotMatch(source, /handleOpenUnsupportedGroupAction/);
});

test('chat info screen always shows group member nicknames without a toggle', () => {
  const filePath = path.join(process.cwd(), 'src/features/chat/screens/ChatInfoScreen.tsx');
  const source = fs.readFileSync(filePath, 'utf8');

  assert.doesNotMatch(source, /showOnScreenNames/);
  assert.doesNotMatch(source, /setShowOnScreenNames/);
  assert.doesNotMatch(source, /savedShowOnScreenNames/);
  assert.doesNotMatch(source, /chat\.onScreenNames/);
});

test('chat info screen opens a dedicated group notice editor route', () => {
  const infoPath = path.join(process.cwd(), 'src/features/chat/screens/ChatInfoScreen.tsx');
  const routeHelperPath = path.join(process.cwd(), 'src/features/user/utils/routes.ts');
  const routeFiles = [
    'app/(tabs)/messages/edit-group-notice.tsx',
    'app/(tabs)/contacts/edit-group-notice.tsx',
    'app/(tabs)/discover/edit-group-notice.tsx',
    'app/(tabs)/profile/edit-group-notice.tsx',
  ];
  const infoSource = fs.readFileSync(infoPath, 'utf8');
  const routeSource = fs.readFileSync(routeHelperPath, 'utf8');

  assert.match(infoSource, /router\.push\(\s*getEditGroupNoticeHref\(scope,/);
  assert.match(infoSource, /groupID/);
  assert.match(infoSource, /groupTitle/);
  assert.match(infoSource, /groupNotice/);
  assert.doesNotMatch(infoSource, /promptForText\(\s*t\('chat\.groupNotice'\)/);
  assert.match(routeSource, /function getEditGroupNoticeHref/);
  assert.match(routeSource, /edit-group-notice/);
  for (const relativePath of routeFiles) {
    assert.equal(fs.existsSync(path.join(process.cwd(), relativePath)), true);
  }
});

test('chat info screen uses the shared primary switch color for group toggles', () => {
  const filePath = path.join(process.cwd(), 'src/features/chat/screens/ChatInfoScreen.tsx');
  const source = fs.readFileSync(filePath, 'utf8');

  // 开关统一走 ThemedSwitch(默认 primary 轨道 + 白滑块);原本此处断言
  // trackColor 字面量,收口后改为守住"不得回退成绿色系"这个原意。
  // 群聊与私聊现在都用 MenuRow 的开关,由它渲染 ThemedSwitch。
  assert.match(source, /hasToggle=\{!actionPending\.pin\}/);
  const menuRow = fs.readFileSync(path.join(process.cwd(), 'src/components/ui/menu-row.tsx'), 'utf8');
  assert.match(menuRow, /<ThemedSwitch/);
  assert.doesNotMatch(source, /trackColor=/);
  assert.doesNotMatch(source, /tint=\{colors\.(?:success|green)\}/);
});

// 两种群都走公告专用接口；服务端在同一事务保存正文与播报状态。
test('group notice editor saves text and broadcast state atomically and returns', () => {
  const screenPath = path.join(process.cwd(), 'src/features/chat/screens/EditGroupNoticeScreen.tsx');
  const source = fs.readFileSync(screenPath, 'utf8');

  assert.match(source, /useLocalSearchParams/);
  assert.match(source, /TextInput/);
  assert.match(source, /multiline/);
  assert.match(source, /setGroupChatNotice\(targetID, nextNotice, nextPinned\)/);
  assert.match(source, /createCircleChatConversation\(groupID\)/);
  assert.doesNotMatch(source, /@\/im\//);
  assert.match(source, /router\.back\(\)/);
  assert.match(source, /NavHeader/);
});

// 契约再度更新(独立群聊回归):圈子群的「加群成员」仍走担保邀请进圈;
// 独立群聊(无 circleId 的 GROUP)按微信语义好友多选直接进群 —— 两条分支
// 都在 handleOpenInviteGroupMembers 里,按 isStandaloneGroup 分流。
// 建群/邀请两张屏在 features/chat 下重建(OpenIM 时代的 features/messages 版本仍不存在)。
test('chat info screen routes the add-member entry by group kind', () => {
  const infoPath = path.join(process.cwd(), 'src/features/chat/screens/ChatInfoScreen.tsx');
  const legacyScreenPath = path.join(process.cwd(), 'src/features/messages/screens/InviteGroupMembersScreen.tsx');
  const legacyNewGroupScreenPath = path.join(process.cwd(), 'src/features/messages/screens/NewGroupScreen.tsx');
  const infoSource = fs.readFileSync(infoPath, 'utf8');

  assert.match(infoSource, /handleOpenInviteGroupMembers/);
  // 圈子群:担保邀请进圈。
  assert.match(infoSource, /getCircleInviteFriendsHref\(/);
  // 独立群聊:好友多选直接进群,邀请页开在群资料页所在的栈里(每个栈都有镜像)。
  assert.match(infoSource, /isStandaloneGroup/);
  assert.match(infoSource, /pathname: `\/\(tabs\)\/\$\{scope\}\/invite-group-members`/);
  assert.doesNotMatch(infoSource, /'\/\(tabs\)\/messages\/invite-group-members'/);
  // 圈子群的担保邀请页同样留在本栈,不再把联系人/我的折到消息栈。
  assert.match(infoSource, /getCircleInviteFriendsHref\(scope, groupID, groupTitle\)/);
  assert.doesNotMatch(infoSource, /toCircleScope/);
  assert.doesNotMatch(infoSource, /promptForText\(t\('chat\.addGroupMember'\)/);
  for (const rel of [
    ...['messages', 'contacts', 'discover', 'explore', 'profile'].map(
      (scope) => `app/(tabs)/${scope}/invite-group-members.tsx`,
    ),
    'app/(tabs)/messages/new-group.tsx',
    'src/features/chat/screens/InviteGroupMembersScreen.tsx',
    'src/features/chat/screens/NewGroupScreen.tsx',
  ]) {
    assert.equal(fs.existsSync(path.join(process.cwd(), rel)), true, `${rel} missing`);
  }
  assert.equal(fs.existsSync(legacyScreenPath), false);
  assert.equal(fs.existsSync(legacyNewGroupScreenPath), false);
});

test('chat info screen right search opens group member search instead of chat history', () => {
  const infoPath = path.join(process.cwd(), 'src/features/chat/screens/ChatInfoScreen.tsx');
  const routeHelperPath = path.join(process.cwd(), 'src/features/user/utils/routes.ts');
  const routeFiles = [
    'app/(tabs)/messages/search-group-members.tsx',
    'app/(tabs)/contacts/search-group-members.tsx',
    'app/(tabs)/discover/search-group-members.tsx',
    'app/(tabs)/profile/search-group-members.tsx',
  ];
  const infoSource = fs.readFileSync(infoPath, 'utf8');
  const routeSource = fs.readFileSync(routeHelperPath, 'utf8');

  assert.match(infoSource, /const handleOpenSearchGroupMembers = useCallback/);
  assert.match(infoSource, /router\.push\(\s*getGroupMemberSearchHref\(scope,/);
  assert.match(
    infoSource,
    /canViewMemberDirectory && groupID\s*\? handleOpenSearchGroupMembers\s*: undefined/,
  );
  assert.doesNotMatch(infoSource, /onRightPress=\{handleOpenSearchHistory\}/);
  assert.match(routeSource, /function getGroupMemberSearchHref/);
  assert.match(routeSource, /search-group-members/);
  for (const relativePath of routeFiles) {
    assert.equal(fs.existsSync(path.join(process.cwd(), relativePath)), true);
  }
});

test('group member search screen loads and filters group members', () => {
  const screenPath = path.join(process.cwd(), 'src/features/chat/screens/SearchGroupMembersScreen.tsx');
  const source = fs.readFileSync(screenPath, 'utf8');

  assert.match(source, /createCircleChatConversation\(groupID\)/);
  assert.match(source, /fetchChatMembers\(conversation\.id\)/);
  // 过滤收进共用解析器:群昵称、账号昵称、userId 任一命中即可 —— 只按账号昵称
  // 搜的话,给自己起了群昵称的人在群里就搜不到。
  assert.match(source, /groupMemberMatchesQuery\(member, trimmedQuery\)/);
  assert.match(source, /getUserProfileHref\(scope,/);
  assert.match(source, /member\.userId, member\.nickname/);
  assert.doesNotMatch(source, /fromImUserId\(item\.userID\)/);
  assert.doesNotMatch(source, /rowSubtitle/);
  assert.match(source, /t\('chat\.searchGroupMembers'\)/);
});

test('group member search keeps authorization live and revalidates before opening profiles', () => {
  const screenPath = path.join(process.cwd(), 'src/features/chat/screens/SearchGroupMembersScreen.tsx');
  const source = fs.readFileSync(screenPath, 'utf8');

  // review R2 P1：authorized 来自活体 hook（订阅角色变化），撤权即清结果；
  // 点开成员资料前还要 fail-closed 现场重查。
  assert.match(source, /useGroupMemberViewAccess\(\{/);
  // 圈子群的授权来自活体角色 + 「显示群成员」策略;独立群聊没有圈子角色,
  // 目录全员可见(服务端座位校验)。
  assert.match(source, /canViewMembers: liveCircleAuthorized,/);
  // 活体角色和会话 DTO 可以决定是否发起目录请求，但缓存名单本身不能充当授权；
  // 只有本次成员接口成功后才切到 allowed 并渲染。
  assert.match(
    source,
    /const circleAuthorized = accessResolved\s*\n\s*\? liveCircleAuthorized\s*\n\s*: canViewCircleMembers\(cachedRole\)/,
  );
  assert.match(source, /const authorized = directoryAccess === 'allowed' && \(isStandaloneGroup \|\| circleAuthorized\);/);
  assert.match(source, /setDirectoryAccess\('allowed'\);/);
  assert.match(source, /setDirectoryAccess\('denied'\);/);
  // 即使当前还没权限也要先取到圈子会话 DTO,否则策略打开后没有机会重跑。
  assert.match(source, /if \(!circleAuthorized && conversation\.policies\?\.membersCanViewRoster !== true\)/);
  // 圈子群走活体重查;独立群聊没有圈子角色,改成现场重查自己还在不在座位上。
  assert.match(
    source,
    /\} else if \(!\(await revalidate\(\)\)\) \{[\s\S]{0,240}?\n\s*return;/,
  );
  assert.match(
    source,
    /const seated = await fetchChatMembers\(standaloneConversationID\);/,
  );
});

// 契约随自研栈迁移更新(意图不变):踢人/退群的事实源就是业务后端本身,
// OpenIM 双写与 result.handled 回落链路已删——单一调用成功即生效。
test('group member mutations go straight to the backend without an OpenIM fallback', () => {
  const infoPath = path.join(process.cwd(), 'src/features/chat/screens/ChatInfoScreen.tsx');
  const apiPath = path.join(process.cwd(), 'src/services/api/groups.ts');
  const infoSource = fs.readFileSync(infoPath, 'utf8');
  const apiSource = fs.readFileSync(apiPath, 'utf8');

  assert.match(apiSource, /function leaveGroup/);
  assert.match(apiSource, /`\/group\/\$\{groupID\}\/leave`/);
  assert.match(apiSource, /function removeGroupMember/);
  assert.match(apiSource, /`\/group\/\$\{groupID\}\/members\/\$\{userID\}`/);

  assert.match(infoSource, /leaveGroup\(groupID\)/);
  // 独立群聊退的是会话本身(/chat/conversations/:id/leave),与退圈并存。
  assert.match(infoSource, /leaveGroupChatConversation\(conversationID\)/);
  // 踢人收进 useGroupAdminActions:圈子群仍直连 /group/:id/members/:userId,
  // 独立群聊走 /chat/conversations/:id/members/:userId;群信息页只消费 hook。
  const hookSource = fs.readFileSync(
    path.join(process.cwd(), 'src/features/chat/hooks/use-group-admin-actions.ts'),
    'utf8',
  );
  assert.match(infoSource, /useGroupAdminActions\(\{/);
  assert.match(hookSource, /await removeGroupMember\(groupID, member\.userId\)/);
  assert.match(hookSource, /await removeGroupChatMember\(conversationID, member\.userId\)/);
  assert.doesNotMatch(infoSource, /kickGroupMembers/);
  assert.doesNotMatch(infoSource, /result\.handled/);
  assert.doesNotMatch(hookSource, /result\.handled/);
});


test('non-chat filesystem features keep deferring native filesystem loading', () => {
  const uploadSource = fs.readFileSync(
    path.join(process.cwd(), 'src/services/api/upload.ts'),
    'utf8',
  );

  assert.doesNotMatch(
    uploadSource,
    /^import\s+(?!type\b)[^\n]*from\s+['"]react-native-fs['"]/m,
  );
  assert.doesNotMatch(uploadSource, /import\(['"]react-native-fs['"]\)/);
  assert.doesNotMatch(uploadSource, /require\(['"]react-native-fs['"]\)/);
  assert.match(uploadSource, /FileSystem\.createUploadTask/);
  assert.match(uploadSource, /task\.cancelAsync/);
  assert.match(uploadSource, /expo-file-system\/legacy/);

  const checkedFiles = ['src/services/cache/clear-app-cache.ts'];

  for (const relativePath of checkedFiles) {
    const source = fs.readFileSync(path.join(process.cwd(), relativePath), 'utf8');

    assert.doesNotMatch(source, /import\s+RNFS\s+from\s+['"]react-native-fs['"]/);
    // 延迟加载即可，机制不限：动态 import() 或函数内 require() 都满足
    // “不要在模块顶层 eager 加载原生 fs”这一目标（Web/SSR 渲染时不触达原生模块）。
    assert.match(source, /(?:import|require)\('react-native-fs'\)/);
    assert.match(source, /loadNativeFS/);
  }
});

test('i18n avoids synchronous storage reads during web server rendering', () => {
  const filePath = path.join(process.cwd(), 'src/i18n/index.ts');
  const source = fs.readFileSync(filePath, 'utf8');

  assert.match(source, /function canUseSynchronousStorage\(\)/);
  assert.match(source, /typeof window !== 'undefined'/);
  assert.match(source, /if \(!canUseSynchronousStorage\(\)\) \{\s*return DEFAULT_APP_LANGUAGE;\s*\}/s);
  assert.match(source, /if \(canUseSynchronousStorage\(\)\) \{\s*storage\.set\(LANGUAGE_KEY, lang\);/s);
  assert.match(source, /if \(!canUseSynchronousStorage\(\)\) \{\s*return;\s*\}/s);
});

test('i18n defaults to Chinese while preserving an explicit system preference', () => {
  const filePath = path.join(process.cwd(), 'src/i18n/index.ts');
  const source = fs.readFileSync(filePath, 'utf8');

  assert.match(source, /export const APP_LANGUAGE_OPTIONS/);
  for (const lang of ['zh', 'en', 'ja', 'ko', 'es']) {
    assert.match(source, new RegExp(`value:\\s*'${lang}'`));
    assert.match(source, new RegExp(`resources[\\s\\S]*${lang}:\\s*\\{\\s*translation:\\s*${lang}\\s*\\}`));
  }
  assert.match(source, /export type AppLanguagePreference = 'system' \| AppLanguage/);
  assert.match(source, /function getSavedLanguagePreference\(\): AppLanguagePreference/);
  assert.match(source, /if \(!canUseSynchronousStorage\(\)\) \{\s*return DEFAULT_APP_LANGUAGE;\s*\}/s);
  assert.match(source, /if \(isAppLanguage\(saved\)\) return saved;/);
  assert.match(source, /const DEFAULT_APP_LANGUAGE: AppLanguage = 'zh';/);
  assert.match(source, /if \(storage\.getString\(LANGUAGE_SYSTEM_KEY\) === '1'\) return 'system';/);
  assert.match(source, /return DEFAULT_APP_LANGUAGE;/);
  assert.match(source, /export function getCurrentLanguagePreference\(\): AppLanguagePreference/);
  assert.match(source, /export function setLanguage\(lang: AppLanguagePreference\)/);
  assert.match(source, /if \(lang === 'system'\) \{[\s\S]*storage\.remove\(LANGUAGE_KEY\);[\s\S]*i18n\.changeLanguage\(getDeviceLanguage\(\)\);[\s\S]*return;/);
});

test('note block editor defers DOM editor imports during web server rendering', () => {
  const filePath = path.join(process.cwd(), 'src/features/notes/components/NoteBlockEditor.tsx');
  const source = fs.readFileSync(filePath, 'utf8');

  assert.doesNotMatch(source, /import\s+NoteBlockEditorDOM\s+from/);
  assert.match(source, /function canLoadDOMEditor\(\)/);
  assert.match(source, /Platform\.OS !== 'web' \|\| typeof window !== 'undefined'/);
  const nativeLoader = fs.readFileSync(path.join(process.cwd(), 'src/features/notes/components/note-editor-loader.tsx'), 'utf8');
  assert.match(nativeLoader, /require\('@\/features\/notes\/dom\/NoteBlockEditor\.dom'\)/);
  assert.match(source, /if \(!canLoadDOMEditor\(\)\) \{\s*return <View style=\{containerStyle\} \/>;\s*\}/s);
});

// 契约随自研栈迁移更新(意图不变):pin/mute 仍走 pending 守卫;阅后即焚与
// 清空聊天记录在自研栈无后端支持,相关词条/开关必须整块消失(不留假开关)。
test('chat info screen constrains conversation actions with pending guards', () => {
  const filePath = path.join(process.cwd(), 'src/features/chat/screens/ChatInfoScreen.tsx');
  const source = fs.readFileSync(filePath, 'utf8');

  assert.match(source, /t\('chat\.pending'\)/);
  assert.match(source, /pin: false,\s*mute: false,\s*\}/s);
  assert.match(source, /actionPending\.pin \? undefined : handleTogglePinned/);
  assert.match(source, /actionPending\.mute \? undefined : handleToggleMuted/);
  assert.match(source, /hasToggle={!actionPending\.pin}/);
  assert.match(source, /hasToggle={!actionPending\.mute}/);
  assert.doesNotMatch(source, /burnDurationOptions/);
  assert.doesNotMatch(source, /chat\.burnMessage/);
  assert.doesNotMatch(source, /chat\.selectBurnTime/);
  assert.doesNotMatch(source, /handleOpenBurnDurationPicker/);
  assert.doesNotMatch(source, /handleConfirmClearHistory/);
  assert.doesNotMatch(source, /chat\.clearHistoryWarning/);
  assert.doesNotMatch(source, /actionPending\.burn/);
  assert.doesNotMatch(source, /actionPending\.clear/);
});

test('chat info screen reconciles optimistic conversation state after live updates catch up', () => {
  const filePath = path.join(process.cwd(), 'src/features/chat/screens/ChatInfoScreen.tsx');
  const source = fs.readFileSync(filePath, 'utf8');

  assert.match(source, /const hasOptimisticConversationState =/);
  assert.match(source, /useEffect\(\(\) => \{/);
  assert.match(source, /if \(!hasOptimisticConversationState\) \{/);
  assert.match(source, /const nextState = \{ \.\.\.current \};/);
  // 契约随自研栈迁移更新(意图不变):基线值来自 chat-core 会话 dto 的
  // pinned/muted 布尔,不再经 buildChatInfoState 换算。
  assert.match(source, /if \(current\.pinned !== undefined && current\.pinned === basePinned\) \{/);
  assert.match(source, /delete nextState\.pinned;/);
  assert.match(source, /if \(current\.muted !== undefined && current\.muted === baseMuted\) \{/);
  assert.match(source, /delete nextState\.muted;/);
  assert.match(source, /return nextState;/);
});

test('chat info screen applies optimistic pin and mute updates only after the ref-based guard claims the action', () => {
  const filePath = path.join(process.cwd(), 'src/features/chat/screens/ChatInfoScreen.tsx');
  const source = fs.readFileSync(filePath, 'utf8');

  assert.match(source, /const runConversationAction = useCallback/);
  assert.match(source, /setConversationActionPending\(action, true\);[\s\S]{0,120}await task\(\);/);
  // 契约随自研栈迁移更新(意图不变):task 换成 updateChatConversationPreferences
  // 后正文更长,窗口放宽,守卫顺序断言不变。
  assert.match(
    source,
    /void runConversationAction\(\s*'pin',[\s\S]{0,240}setOptimisticConversationState\(\(current\) => \(\{/,
  );
  assert.match(
    source,
    /void runConversationAction\(\s*'mute',[\s\S]{0,400}setOptimisticConversationState\(\(current\) => \(\{/,
  );
  assert.doesNotMatch(
    source,
    /const previousPinned = pinned;[\s\S]{0,120}setOptimisticConversationState\(\(current\) => \(\{[\s\S]{0,80}pinned: nextPinned/,
  );
  assert.doesNotMatch(
    source,
    /const previousMuted = muted;[\s\S]{0,120}setOptimisticConversationState\(\(current\) => \(\{[\s\S]{0,80}muted: nextMuted/,
  );
});

test('chat info screen rollback drops optimistic overrides instead of restoring stale snapshots', () => {
  const filePath = path.join(process.cwd(), 'src/features/chat/screens/ChatInfoScreen.tsx');
  const source = fs.readFileSync(filePath, 'utf8');

  assert.match(source, /const dropOptimisticConversationStateKey = useCallback/);
  assert.match(source, /if \(current\[key\] === undefined\) \{/);
  assert.match(source, /delete nextState\[key\];/);
  assert.match(
    source,
    /void runConversationAction\(\s*'pin',[\s\S]{0,400}dropOptimisticConversationStateKey\('pinned'\)/,
  );
  assert.match(
    source,
    /void runConversationAction\(\s*'mute',[\s\S]{0,600}dropOptimisticConversationStateKey\('muted'\)/,
  );
  assert.doesNotMatch(source, /pinned: previousPinned/);
  assert.doesNotMatch(source, /muted: previousMuted/);
});

test('chat info screen ignores stale async completions after the conversation changes', () => {
  const filePath = path.join(process.cwd(), 'src/features/chat/screens/ChatInfoScreen.tsx');
  const source = fs.readFileSync(filePath, 'utf8');

  assert.match(source, /const currentConversationIDRef = useRef\(''\);/);
  // 契约随自研栈迁移更新(意图不变):会话 id 字段由 conversationID 换成 dto.id。
  assert.match(
    source,
    /const resolvedConversationID = activeConversation\?\.id \?\? '';\s*currentConversationIDRef\.current = resolvedConversationID;/s,
  );
  assert.match(source, /currentConversationIDRef\.current = resolvedConversationID;/);
  assert.match(source, /const isActionConversationCurrent = useCallback/);
  assert.match(source, /currentConversationIDRef\.current === conversationID/);
  assert.match(source, /const actionConversationID = resolvedConversationID;/);
  assert.match(
    source,
    /if \(\s*isActionConversationCurrent\(actionConversationID\) &&[\s\S]{0,120}isLatestActionRequest\(action, actionRequestToken\)\s*\) \{\s*rollback\?\.?\(\);/s,
  );
  assert.match(
    source,
    /if \(\s*isActionConversationCurrent\(actionConversationID\) &&[\s\S]{0,120}isLatestActionRequest\(action, actionRequestToken\)\s*\) \{\s*setConversationActionPending\(action, false\);/s,
  );
  assert.doesNotMatch(source, /useEffect\(\(\) => \{\s*currentConversationIDRef\.current = resolvedConversationID;/s);
});

test('chat info screen only lets the latest request for an action finish cleanup', () => {
  const filePath = path.join(process.cwd(), 'src/features/chat/screens/ChatInfoScreen.tsx');
  const source = fs.readFileSync(filePath, 'utf8');

  // 契约随自研栈迁移更新(意图不变):burn/clear 动作已随功能删除,只剩 pin/mute。
  assert.match(source, /const actionRequestTokenRef = useRef\(\{\s*pin: 0,\s*mute: 0,\s*\}\);/s);
  assert.match(source, /const startActionRequest = useCallback/);
  assert.match(source, /const nextToken = actionRequestTokenRef\.current\[action\] \+ 1;/);
  assert.match(
    source,
    /actionRequestTokenRef\.current = \{\s*\.\.\.actionRequestTokenRef\.current,\s*\[action\]: nextToken,\s*\};/s,
  );
  assert.match(source, /return nextToken;/);
  assert.match(source, /const isLatestActionRequest = useCallback/);
  assert.match(source, /actionRequestTokenRef\.current\[action\] === requestToken/);
  assert.match(source, /const actionRequestToken = startActionRequest\(action\);/);
  assert.match(
    source,
    /if \(\s*isActionConversationCurrent\(actionConversationID\) &&\s*isLatestActionRequest\(action, actionRequestToken\)\s*\) \{\s*rollback\?\.?\(\);/s,
  );
  assert.match(
    source,
    /if \(\s*isActionConversationCurrent\(actionConversationID\) &&\s*isLatestActionRequest\(action, actionRequestToken\)\s*\) \{\s*setConversationActionPending\(action, false\);/s,
  );
});

test('chat info screen opens chat background selection without a status label', () => {
  const filePath = path.join(process.cwd(), 'src/features/chat/screens/ChatInfoScreen.tsx');
  const source = fs.readFileSync(filePath, 'utf8');

  assert.match(source, /getChatBackgroundHref/);
  assert.match(source, /handleOpenChatBackground/);
  assert.match(source, /label=\{t\('chat\.chatBackground'\)\}/);
  assert.doesNotMatch(source, /backgroundLabel/);
  assert.doesNotMatch(source, /rightText={backgroundLabel}/);
  assert.match(source, /onPress={handleOpenChatBackground}/);
});

test('chat info screen wires recommend-friend navigation from the friend recommendation row', () => {
  const filePath = path.join(process.cwd(), 'src/features/chat/screens/ChatInfoScreen.tsx');
  const source = fs.readFileSync(filePath, 'utf8');

  assert.match(source, /getRecommendFriendHref/);
  assert.match(source, /const handleOpenRecommendFriend = useCallback/);
  assert.match(source, /router\.push\(\s*getRecommendFriendHref\(/);
  assert.match(source, /label=\{t\('chat\.recommendFriend'\)\}/);
  assert.match(source, /onPress={handleOpenRecommendFriend}/);
  assert.doesNotMatch(source, /openUnsupportedAction\(t\('chat\.recommendFriend'\)\)/);
});

test('chat info screen wires search-history navigation from the new row', () => {
  const filePath = path.join(process.cwd(), 'src/features/chat/screens/ChatInfoScreen.tsx');
  const source = fs.readFileSync(filePath, 'utf8');

  assert.match(source, /getChatHistorySearchHubHref/);
  // 契约随自研栈迁移更新(意图不变):单聊 get-or-create 走 chat-core 的
  // ensureDirectConversation。
  assert.match(source, /ensureDirectConversation/);
  assert.match(source, /const resolveConversationIDForNavigation = useCallback/);
  assert.match(source, /const existingConversationID = resolvedConversationID\.trim\(\);/);
  assert.match(source, /const conversation = await ensureDirectConversation\(friendId\);/);
  assert.match(source, /return conversation\.conversationID;/);
  assert.match(source, /const handleOpenSearchHistory = useCallback/);
  assert.match(source, /const nextConversationID = await resolveConversationIDForNavigation\(\);/);
  assert.match(source, /if \(!nextConversationID\) \{\s*return;\s*\}/s);
  assert.match(source, /router\.push\(\s*getChatHistorySearchHubHref\(/);
  assert.match(source, /label=\{t\('chat\.searchHistory'\)\}/);
  assert.match(source, /onPress={handleOpenSearchHistory}/);
});

test('chat info screen resolves back navigation from the explicit origin instead of the current stack state', () => {
  const filePath = path.join(process.cwd(), 'src/features/chat/screens/ChatInfoScreen.tsx');
  const source = fs.readFileSync(filePath, 'utf8');

  assert.match(source, /originScope\?: string;/);
  assert.match(source, /const originScope: UserProfileScope =/);
  assert.match(source, /getUserProfileHref/);
  assert.match(source, /const backHref = useMemo/);
  assert.match(source, /originScope === 'messages'/);
  assert.match(source, /getChatDetailHref\(/);
  assert.match(source, /getUserProfileHref\(originScope, friendId, friendName\)/);
  assert.match(source, /<NavHeader[\s\S]{0,200}fallbackHref=\{backHref\}/s);
  assert.doesNotMatch(source, /<NavHeader[\s\S]{0,200}onBackPress=/s);
});

test('chat info only exposes group logs to members allowed by the backend', () => {
  const source = fs.readFileSync(
    path.join(process.cwd(), 'src/features/chat/screens/ChatInfoScreen.tsx'),
    'utf8',
  );

  // 群日志的门禁已从「能看成员名单」收紧成「能管理群」(isOwner || isAdmin):
  // 日志里是踢人/禁言这类管理动作的留痕,普通成员看得到名单不等于该看到这些。
  // 入口随之挪进只有群主/管理员进得去的群管理页,群资料页不再有。
  assert.doesNotMatch(source, /chat\.groupLog/);
  const manage = fs.readFileSync(
    path.join(process.cwd(), 'src/features/chat/screens/GroupManageScreen.tsx'),
    'utf8',
  );
  assert.match(manage, /onPress=\{handleOpenLog\}\s*testID="group-manage-log"/);
  assert.match(manage, /router\.push\(getGroupLogHref\(scope, \{ conversationID, title: params\.title \}\)\)/);
  assert.match(source, /const canManageGroup = isOwner \|\| isAdmin;/);
  assert.match(source, /const canViewMemberDirectory =\s*\(isTempConversation \|\| isStandaloneGroup\s*\? \(standaloneDirectoryAccess === 'allowed'[\s\S]*?: canViewCircleMemberDirectory\) &&/s);
  assert.match(source, /rosterVisibleToMembers/);
  assert.match(source, /const \[silenceClock, setSilenceClock\] = useState\(\(\) => Date\.now\(\)\);/);
  assert.match(source, /const silenceOptions = SILENCE_DURATION_OPTIONS\.map\(\(seconds\) => \(\{/);
});

test('messages layout registers chat history search routes', () => {
  const filePath = path.join(process.cwd(), 'app/(tabs)/messages/_layout.tsx');
  const source = fs.readFileSync(filePath, 'utf8');

  assert.match(source, /<Stack\.Screen name="chat-history-search" \/>/);
  assert.match(source, /<Stack\.Screen name="chat-history-text" \/>/);
  assert.match(source, /<Stack\.Screen name="chat-history-media" \/>/);
  assert.match(source, /<Stack\.Screen name="chat-history-files" \/>/);
  assert.match(source, /<Stack\.Screen name="chat-history-date" \/>/);
});

test('chat history search screens exist with dedicated titles and empty states', () => {
  const hubSource = fs.readFileSync(
    path.join(process.cwd(), 'src/features/chat/screens/ChatHistorySearchHubScreen.tsx'),
    'utf8',
  );
  const textSource = fs.readFileSync(
    path.join(process.cwd(), 'src/features/chat/screens/ChatHistoryTextScreen.tsx'),
    'utf8',
  );
  const mediaSource = fs.readFileSync(
    path.join(process.cwd(), 'src/features/chat/screens/ChatHistoryMediaScreen.tsx'),
    'utf8',
  );
  const filesSource = fs.readFileSync(
    path.join(process.cwd(), 'src/features/chat/screens/ChatHistoryFilesScreen.tsx'),
    'utf8',
  );
  const dateSource = fs.readFileSync(
    path.join(process.cwd(), 'src/features/chat/screens/ChatHistoryDateScreen.tsx'),
    'utf8',
  );

  assert.match(hubSource, /NavHeader[\s\S]*title=\{t\('chat\.history\.findTitle'\)\}/);
  assert.match(hubSource, /fallbackHref={getChatDetailHref\(scope, sourceID, title, undefined, conversationID, undefined, conversationType\)}/);
  assert.match(hubSource, /t\('chat\.history\.textTitle'\)/);
  assert.match(hubSource, /t\('chat\.history\.mediaTitle'\)/);
  assert.match(hubSource, /t\('chat\.history\.files'\)/);
  assert.match(hubSource, /t\('chat\.history\.dateTitle'\)/);

  assert.match(textSource, /searchChatMessages\(conversationID, \{\s*keyword/);
  assert.match(textSource, /t\('chat\.history\.noMatches'\)/);

  // 三条请求路径共用同一份图片/视频类型过滤。
  assert.match(
    mediaSource,
    /searchChatMessages\(conversationID, \{ types: MEDIA_HISTORY_TYPES/,
  );
  assert.match(mediaSource, /t\('chat\.history\.noMedia'\)/);
  assert.match(mediaSource, /const MEDIA_HISTORY_TYPES = \['image', 'video'\]/);

  assert.match(filesSource, /searchChatMessages\(conversationID, \{ types: \['file'\]/);
  assert.match(filesSource, /暂无文件记录/);

  // 日历页现在是纯选择器：点日期跳「当天记录」结果页，搜索逻辑搬去结果页了。
  assert.match(dateSource, /getChatHistoryDateResultsHref/);
  assert.match(dateSource, /t\('chat\.history\.pickDate'\)/);
});

test('chat history hub has a top keyword search box', () => {
  const hubSource = fs.readFileSync(
    path.join(process.cwd(), 'src/features/chat/screens/ChatHistorySearchHubScreen.tsx'),
    'utf8',
  );

  assert.match(hubSource, /const \[keyword, setKeyword\] = useState\(''\)/);
  assert.match(hubSource, /TextInput/);
  assert.match(hubSource, /placeholder=\{t\('chat\.history\.searchPlaceholder'\)\}/);
  assert.match(hubSource, /handleSubmitKeywordSearch/);
  assert.match(hubSource, /getChatHistoryTextHref\(scope, conversationID, sourceID, title, nextKeyword\)/);
});

test('chat history date screen uses an inline calendar grid instead of typed date search', () => {
  const dateSource = fs.readFileSync(
    path.join(process.cwd(), 'src/features/chat/screens/ChatHistoryDateScreen.tsx'),
    'utf8',
  );

  assert.match(dateSource, /CALENDAR_COLUMNS/);
  assert.match(dateSource, /buildCalendarDays/);
  assert.match(dateSource, /calendarGrid/);
  assert.match(dateSource, /handleMonthOffset/);
  assert.match(dateSource, /handleSelectDate/);
  // 有记录的日子上色所需的当月记录集合（取代旧的 selectedDate 内联选中态）。
  assert.match(dateSource, /recordDays/);
  assert.match(dateSource, /formatCalendarMonthTitle/);
  assert.doesNotMatch(dateSource, /placeholder="YYYY-MM-DD"/);
  assert.doesNotMatch(dateSource, /keyboardType="numbers-and-punctuation"/);
});

test('chat history media screen groups media by month in a three-column grid', () => {
  const mediaSource = fs.readFileSync(
    path.join(process.cwd(), 'src/features/chat/screens/ChatHistoryMediaScreen.tsx'),
    'utf8',
  );

  assert.match(mediaSource, /MEDIA_GRID_COLUMNS = 3/);
  assert.match(mediaSource, /groupMediaMessagesByMonth/);
  assert.match(mediaSource, /SectionList/);
  assert.match(mediaSource, /renderSectionHeader/);
  assert.match(mediaSource, /mediaGrid/);
  assert.match(mediaSource, /aspectRatio:\s*1/);
  assert.match(mediaSource, /play-circle/);
  assert.match(mediaSource, /formatChatHistoryMonth/);
});

test('chat history media grid sanitizes urls and falls back across image candidates', () => {
  const mediaSource = fs.readFileSync(
    path.join(process.cwd(), 'src/features/chat/screens/ChatHistoryMediaScreen.tsx'),
    'utf8',
  );
  const helper = fs.readFileSync(
    path.join(process.cwd(), 'src/features/chat/chat-history.ts'),
    'utf8',
  );

  assert.match(mediaSource, /getChatMediaThumbnailUris/);
  // 候选解析搬去 chat-history.ts 才测得动行为(见 chat-history-media-thumbnails)。
  // 关键是它过的是白名单而不是 normalizeMediaUrl —— 后者对外部 https 原样放行。
  assert.match(helper, /allowPeerMediaUrl/);
  assert.match(helper, /allowLocalMediaUri/);
  assert.doesNotMatch(mediaSource, /normalizeMediaUrl/);
  // chat-core:缩略 → 原图 → 乐观期本地 uri 的降级链。
  assert.match(helper, /content\['thumbUrl'\]/);
  assert.match(helper, /content\['url'\]/);
  assert.match(helper, /content\['localUri'\]/);
  assert.match(mediaSource, /handleImageError/);
  assert.match(mediaSource, /onError=\{handleImageError\}/);
});

test('group admin actions revalidate the live role before mutating a member', () => {
  const source = fs.readFileSync(
    path.join(process.cwd(), 'src/features/chat/hooks/use-group-admin-actions.ts'),
    'utf8',
  );

  // review R3：action sheet 打开到点确认之间可能失去群主身份，PATCH 前
  // 现场重查自己的角色（不吃挂载时捕获的 selfRole），fail-closed。
  // 契约随群管理 hook 迁移更新(意图不变):圈子群重查 fetchCircleDetail 的
  // myRole/myStatus,独立群聊重查成员目录里自己的角色;查询抛错按无权处理。
  assert.match(source, /const detail = await fetchCircleDetail\(groupID\);/);
  assert.match(source, /return detail\.myStatus === 'ACTIVE' \? detail\.myRole : null;/);
  assert.match(source, /const members = await fetchChatMembers\(conversationID\);/);
  assert.match(source, /freshRole = await revalidateSelfRole\(\);[\s\S]{0,80}catch \{\s*freshRole = null;/);
  assert.match(source, /if \(!allowed\(freshRole\)\) \{\s*\n\s*Alert\.alert\(/);
  // 重查通过后才发 PATCH / DELETE。
  assert.match(
    source,
    /\(fresh\) => canAssignGroupRole\(fresh, targetRole\(member\)\)[\s\S]{0,400}await updateGroupMemberRole\(groupID, member\.userId, nextRole\)/,
  );
  assert.match(
    source,
    /\(fresh\) => canManageGroupTarget\(fresh, targetRole\(member\)\)[\s\S]{0,500}await removeGroupMember\(groupID, member\.userId\)/,
  );
});

// 群主/管理员的两个管理入口紧跟群公告,不用滚到群成员、聊天记录、群昵称后面去找。
test('note management and group manage rows sit right under the group notice', () => {
  const source = fs.readFileSync(
    path.join(process.cwd(), 'src/features/chat/screens/ChatInfoScreen.tsx'),
    'utf8',
  );
  const notice = source.indexOf("label={t('chat.groupNotice')}");
  const noteManagement = source.indexOf("t('chat.groupManagement.noteManagement'");
  const groupManage = source.indexOf("t('chat.groupManage', {");
  const members = source.indexOf("t('chat.groupMembersRow'");
  assert.ok(notice > 0 && noteManagement > 0 && groupManage > 0 && members > 0);
  assert.ok(notice < noteManagement, '笔记管理应在群公告之后');
  assert.ok(noteManagement < groupManage, '群管理紧跟笔记管理');
  assert.ok(groupManage < members, '两个管理入口应排在群成员之前');
});

// 会话快照里的人数不随踢人/拉人刷新:独立群聊/临时房必须以成员目录为准,快照只在
// 目录还没回来时顶一下。
test('group info member count prefers the live directory over the conversation snapshot', () => {
  const source = fs.readFileSync(
    path.join(process.cwd(), 'src/features/chat/screens/ChatInfoScreen.tsx'),
    'utf8',
  );
  assert.match(
    source,
    /const memberCount =\s*groupInfo\?\.memberCount \?\? \(groupMembers\.length \|\| conversation\?\.memberCount \|\| 0\);/,
  );
});

// 拉成员失败可能是已被移出:服务端确认失权(401/403/404)时缓存作废、名单清空、本次授权置为
// denied;断网之类的失败只标 failed,保留只读快照,不把用户自己的群名单清掉。
test('a failed member directory fetch drops the cached roster only when access is definitively gone', () => {
  const source = fs.readFileSync(
    path.join(process.cwd(), 'src/features/chat/screens/ChatInfoScreen.tsx'),
    'utf8',
  );
  const denied = /const denied = isDefinitiveAuthFailure\(error\) \|\| \(error instanceof ApiError && error\.status === 404\);\s*\n\s*setStandaloneDirectoryAccess\(denied \? 'denied' : 'failed'\);\s*\n\s*if \(denied\) \{ evictGroupInfoCache\(sessionEpoch, groupDataKey\); setGroupMembers\(\[\]\); \}/g;
  assert.equal(source.match(denied)?.length, 3, 'temp, standalone and circle directory failures');
  const catches = source.match(/\.catch\(\(error\) => \{[\s\S]{0,400}?if \(denied\) \{ evictGroupInfoCache/g) ?? [];
  assert.equal(catches.length, 2, 'temp + standalone fetch failures evict');
  assert.match(source, /\} catch \(error\) \{[\s\S]{0,300}?if \(denied\) \{ evictGroupInfoCache\(sessionEpoch, groupDataKey\); setGroupMembers\(\[\]\); \}\n\s*\}\n\s*\};\n\s*void loadMemberDirectory\(\);/);
  // 只有 pending/failed 才允许先画缓存名单;denied 一律不画。
  assert.match(source, /standaloneDirectoryAccess === 'pending' \|\| standaloneDirectoryAccess === 'failed'/);
});

test('group managers remove members from the ➖ cell and from the group management row', () => {
  const source = fs.readFileSync(
    path.join(process.cwd(), 'src/features/chat/screens/ChatInfoScreen.tsx'),
    'utf8',
  );
  const manage = fs.readFileSync(
    path.join(process.cwd(), 'src/features/chat/screens/GroupManageScreen.tsx'),
    'utf8',
  );
  assert.match(source, /testID="chat-info-remove-member"/);
  assert.match(source, /<Ionicons name="remove"/);
  assert.match(source, /groupMembers\.filter\(\(member\) => groupAdmin\.canKick\(member\)\)/);
  assert.match(source, /groupAdmin\.kick\(member\)/);
  // 群管理里原来的「移出群成员」那一行也保留(12-06 用户要求两处都有)。
  assert.match(manage, /testID="group-manage-remove-member"/);
  assert.match(manage, /else if \(mode === 'remove'\) groupAdmin\.kick\(member\)/);
});

/* global __dirname */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

test('NotesScreen renders 我的笔记 title', () => {
  const src = read('src/features/notes/screens/NotesScreen.tsx');
  assert.match(src, /我的笔记/);
});

test('NotesScreen has search input placeholder', () => {
  const src = read('src/features/notes/screens/NotesScreen.tsx');
  // 提示里写上名片和群名:不知道能按名片搜,这个入口就等于没有。
  assert.match(src, /搜索标题、内容、名片或群名/);
});

test('NotesScreen has 新建 button', () => {
  const src = read('src/features/notes/screens/NotesScreen.tsx');
  assert.match(src, /新建/);
});

test('NotesScreen has 已下架 entry button', () => {
  const src = read('src/features/notes/screens/NotesScreen.tsx');
  assert.match(src, /<NotesHeaderActions/);
  assert.match(read('src/features/notes/components/NotesHeaderActions.tsx'), /notes\.unlisted.*已下架/);
});

test('NotesScreen opens a standalone unlisted notes page instead of filtering inline', () => {
  const src = read('src/features/notes/screens/NotesScreen.tsx');

  // trash-outline 曾被禁止:那会儿删除只活在回收站流程里。现在列表有正当的
  // 删除入口(动作菜单软删 + 多选批量删,都进回收站),不再断言它不存在。
  assert.doesNotMatch(src, /deletedNotes/);
  assert.doesNotMatch(src, /showUnlisted/);
  assert.doesNotMatch(src, /status: showUnlisted \? 'UNLISTED' : 'ACTIVE'/);
  assert.match(src, /fetchNotes\(\{ status: 'ACTIVE' \}\)/);
  // 已下架页开在笔记列表所在的栈里(每个栈都有镜像),不跨到「我的」tab。
  assert.match(src, /`\/\(tabs\)\/\$\{scope\}\/notes\/unlisted`/);
  for (const scope of ['messages', 'contacts', 'discover', 'explore', 'profile']) {
    assert.ok(fs.existsSync(path.join(ROOT, `app/(tabs)/${scope}/notes/unlisted.tsx`)), scope);
  }
  assert.doesNotMatch(src, /notes\.unlistedAutoDeleteHint/);
});

test('UnlistedNotesScreen lists unlisted notes, searches them and relists in batch', () => {
  const screen = read('src/features/notes/screens/UnlistedNotesScreen.tsx');
  const route = read('app/(tabs)/profile/notes/unlisted.tsx');
  const zh = read('src/i18n/locales/zh.json');

  assert.match(route, /UnlistedNotesScreen/);
  assert.match(screen, /fetchNotes\(\{ status: 'UNLISTED' \}\)/);
  // 2026-12-06 测试清单第 37 条:取代 11-25「上架只到群笔记管理」——这里搜索+多选批量上架,单条菜单仍只有删除。
  assert.match(screen, /notes\.unlistedBatchRelist/);
  assert.match(screen, /filterNotesByQuery\(notes, query\)/);
  assert.doesNotMatch(screen, /notes\.actions\.relist/);
  assert.match(screen, /notes\.unlistedAutoDeleteHint/);
  assert.match(screen, /notes\.empty\.noUnlisted/);
  // 语义拍板（2026-11-13，取代 08-16 的「不自动删除」）：下架 60 天后自动删除，回收站取消。
  assert.match(JSON.parse(zh).notes.unlistedAutoDeleteHint, /下架 60 天后自动删除.*在这里重新上架/);
  assert.doesNotMatch(zh, /已下架笔记不会自动删除/);
  assert.match(zh, /上架/);
});

test('NotesScreen bottom bar keeps only the 新建 button', () => {
  const src = read('src/features/notes/screens/NotesScreen.tsx');

  // 底栏只留「新建」；整表分享 + 二维码入口移除（分享改走单条：卡片⋯菜单 + 详情页头部）。
  assert.match(src, /notes\.actions\.new/);
  assert.doesNotMatch(src, /notes\.actions\.qrCode/);
  assert.doesNotMatch(src, /qr-code-outline/);
  // 整表分享/二维码相关逻辑已清理干净。
  assert.doesNotMatch(src, /handleShareNotes\b/);
  assert.doesNotMatch(src, /buildShareInput/);
  assert.doesNotMatch(src, /ensureShareLink/);
  assert.doesNotMatch(src, /openQrSheet/);
  assert.doesNotMatch(src, /qrVisible/);
  // 单条笔记分享改为「弹会话选择器发给好友/群聊」：不再生成网页分享链接。
  assert.match(src, /handleShareNote\b/);
  assert.match(src, /<ShareNoteSheet request=\{shareNoteRequest\}/);
  assert.match(src, /setShareNoteRequest\(\{ notes: \[note\], options: NOTE_SHARE_CARD_ONLY \}\)/);
  assert.doesNotMatch(src, /createNoteShareLink/);
});

test('NotesScreen no longer exposes the old notes settings page', () => {
  const src = read('src/features/notes/screens/NotesScreen.tsx');

  assert.doesNotMatch(src, /useNotesSettingsStore/);
  assert.equal(
    fs.existsSync(
      path.join(ROOT, 'src/features/notes/screens/NotesSettingsScreen.tsx'),
    ),
    false,
  );
  assert.equal(
    fs.existsSync(
      path.join(ROOT, 'src/features/notes/store/use-notes-settings-store.ts'),
    ),
    false,
  );
});

test('the notes settings entry opens the collect preferences page', () => {
  const src = read('src/features/notes/screens/NotesScreen.tsx');
  assert.match(src, /onOpenSettings=\{openSettings\}/);
  assert.match(src, /`\/\(tabs\)\/\$\{scope\}\/notes\/settings`/);
  for (const scope of ['messages', 'contacts', 'discover', 'explore', 'profile']) {
    assert.match(
      read(`app/(tabs)/${scope}/notes/settings.tsx`),
      /features\/notes\/screens\/NoteSettingsScreen/,
      scope,
    );
  }
});

test('NotesScreen fetches notes and groups', () => {
  const src = read('src/features/notes/screens/NotesScreen.tsx');
  assert.match(src, /fetchNotes/);
  assert.match(src, /fetchNoteGroups/);
});

test('NotesScreen passes the current user as owner when opening note details', () => {
  const src = read('src/features/notes/screens/NotesScreen.tsx');

  assert.match(src, /useAuthStore/);
  assert.match(src, /currentUserId/);
  // 详情开在列表所在的栈里,返回回到列表。
  assert.match(src, /pathname: `\/\(tabs\)\/\$\{scope\}\/notes\/\[id\]`/);
  assert.doesNotMatch(src, /'\/\(tabs\)\/profile\/notes/);
  // NoteCard 已 memo，跳转回调改为稳定 useCallback（携带 note 参数）。
  // 多选模式加入后卡片 onPress 先走 handleCardPress 分流：选择态勾选、常态进详情。
  assert.match(src, /params: \{ id: note\.id, ownerId: currentUserId \?\? '' \}/);
  assert.match(src, /onPress=\{handleCardPress\}/);
  assert.match(src, /openNote\(note\);/);
});

test('NotesScreen refreshes notes and groups when returning from note edits', () => {
  const src = read('src/features/notes/screens/NotesScreen.tsx');
  assert.match(src, /useFocusEffect/);
  assert.match(src, /void load\(\)/);
  // 失败时除了停 spinner 还要标记错误态（列表区提供重试入口），不再静默吞掉。
  assert.match(
    src,
    /if \(mountedRef\.current\) \{\s*setLoadError\(true\);\s*setLoading\(false\);/,
  );
  assert.match(src, /notes\.loadFailed/);
  assert.doesNotMatch(src, /useEffect\(\(\) => \{\s*let cancelled = false;[\s\S]*load\(\)\.catch/);
});

test('NotesScreen supports pull-to-refresh for notes and groups', () => {
  const src = read('src/features/notes/screens/NotesScreen.tsx');

  assert.match(src, /const \[refreshing, setRefreshing\] = useState\(false\)/);
  assert.match(src, /handleRefreshNotes/);
  assert.match(src, /const mountedRef = useRef\(true\)/);
  assert.match(src, /mountedRef\.current = false/);
  assert.match(src, /refreshInFlightRef/);
  assert.match(src, /if \(refreshInFlightRef\.current\) return;/);
  assert.match(src, /setRefreshing\(true\)/);
  assert.match(src, /await load\(\)/);
  assert.match(src, /if \(!mountedRef\.current\) return;/);
  assert.match(src, /if \(mountedRef\.current\) setRefreshing\(false\)/);
  assert.match(src, /refreshing=\{refreshing\}/);
  assert.match(src, /onRefresh=\{handleRefreshNotes\}/);
});

test('NotesScreen supports group management and multi-group filtering', () => {
  // 拆分后 NotesScreen 只保留列表 + tab 视图；group CRUD + drag/reorder + Animated.Value
  // 全部下沉到 GroupManagerSheet.tsx（review #60）。
  const screenSrc = read('src/features/notes/screens/NotesScreen.tsx');
  assert.match(screenSrc, /管理|ellipsis-horizontal/);
  assert.match(screenSrc, /note\.groups|n\.groups/);
  assert.match(screenSrc, /groups\.length === 0/);
  assert.match(screenSrc, /GroupManagerSheet/);

  const sheetSrc = read('src/features/notes/components/GroupManagerSheet.tsx');
  assert.match(sheetSrc, /createNoteGroup/);
  assert.match(sheetSrc, /updateNoteGroup/);
  assert.match(sheetSrc, /deleteNoteGroup/);
  assert.match(sheetSrc, /reorderNoteGroups/);
  assert.match(sheetSrc, /PanResponder/);
  assert.match(sheetSrc, /Animated\.Value|new Animated\.Value/);
});

test('GroupManagerSheet lets a group directly choose which notes belong to it', () => {
  const src = read('src/features/notes/components/GroupManagerSheet.tsx');
  assert.match(src, /editingMembershipGroup/);
  assert.match(src, /openGroupMembershipEditor/);
  assert.match(src, /toggleMembershipNote/);
  assert.match(src, /handleSaveGroupMemberships/);
  assert.match(src, /选择笔记/);
  assert.match(src, /保存选择/);
  // review #59: 不再 fetchNoteDetail，直接调 PATCH /note/:id/groups（updateNoteGroupIds）。
  assert.match(src, /updateNoteGroupIds/);
  assert.doesNotMatch(src, /fetchNoteDetail/);
});

test('GroupManagerSheet reloads memberships after a partial save failure', () => {
  const src = read('src/features/notes/components/GroupManagerSheet.tsx');
  assert.match(src, /let shouldReloadAfterFailure = false/);
  assert.match(src, /shouldReloadAfterFailure = true/);
  assert.match(src, /if \(shouldReloadAfterFailure\) \{\s*await onMembershipsChanged\(\);/);
});

test('GroupManagerSheet optimizes group note assignment for larger note lists', () => {
  const src = read('src/features/notes/components/GroupManagerSheet.tsx');
  assert.match(src, /membershipSearch/);
  assert.match(src, /filteredMembershipNotes/);
  assert.match(src, /renderMembershipNote/);
  assert.match(src, /membershipList/);
  assert.match(src, /搜索笔记/);
  assert.match(src, /runWithConcurrencyLimit/);
  assert.match(src, /MEMBERSHIP_SAVE_CONCURRENCY/);
  assert.match(src, /keyExtractor=\{\(item\) => item\.id\}/);
});

test('NotesScreen keeps group management action fixed beside the scrollable tabs', () => {
  const src = read('src/features/notes/screens/NotesScreen.tsx');
  assert.match(src, /<View style=\{s\.tabsRow\}>/);
  assert.match(src, /style=\{s\.tabsScroll\}/);
  assert.match(src, /<Pressable style=\{s\.manageTab\} onPress=\{\(\) => setManagerVisible\(true\)\}>/);
  assert.match(src, /tabsScroll:\s*{[^}]*flex:\s*1/);
  assert.match(src, /manageTab:\s*{[^}]*width:\s*40/);

  const scrollStart = src.indexOf('<ScrollView');
  const scrollEnd = src.indexOf('</ScrollView>', scrollStart);
  const manageButton = src.indexOf('<Pressable style={s.manageTab}', scrollStart);
  assert.ok(scrollStart >= 0 && scrollEnd > scrollStart);
  assert.ok(manageButton > scrollEnd);
});

test('GroupManagerSheet is a full-screen page without backdrop chrome', () => {
  const src = read('src/features/notes/components/GroupManagerSheet.tsx');

  // 已从底部弹层升级为全屏页：无遮罩/backdrop，安全区内自带标题栏与关闭按钮。
  assert.match(src, /animationType="slide"/);
  assert.doesNotMatch(src, /transparent/);
  assert.doesNotMatch(src, /modalBackdrop/);
  assert.doesNotMatch(src, /modalOverlay/);
  assert.match(src, /screen:\s*{[\s\S]*?flex:\s*1/);
  assert.match(src, /insets\.top/);
  assert.match(src, /name="close"/);
});

test('GroupManagerSheet lets fixed tabs (all/ungrouped) join drag reordering', () => {
  const src = read('src/features/notes/components/GroupManagerSheet.tsx');
  const screen = read('src/features/notes/screens/NotesScreen.tsx');
  const zh = read('src/i18n/locales/zh.json');

  // 固定 tab 与分组同列表拖动：整条顺序本地持久化，分组相对顺序才写服务端。
  assert.match(src, /mergeTabOrder/);
  assert.match(src, /NOTES_TAB_ALL/);
  assert.match(src, /setTabOrderIds\(finalRows\.map\(\(row\) => row\.id\)\)/);
  assert.match(src, /groupOrderChanged/);
  // 固定 tab 行不渲染 成员/改名/删除 动作（group 为空时整块隐藏）。
  assert.match(src, /\{group \? \(\s*<View style=\{s\.groupRowActions\}>/);
  // NotesScreen 的 tab 顺序同样经 mergeTabOrder 还原。
  assert.match(screen, /mergeTabOrder/);
  assert.match(screen, /useNotesTabOrderStore/);
  assert.match(zh, /全部和未分组也可拖动排序，但不能改名或删除。/);
  assert.match(zh, /输入分组名添加新的分组/);
});

test('GroupManagerSheet keeps the add group button pressable and focuses the input for empty names', () => {
  const src = read('src/features/notes/components/GroupManagerSheet.tsx');
  assert.match(src, /groupNameInputRef/);
  assert.match(src, /handleSubmitGroupPress/);
  assert.match(src, /onPress=\{handleSubmitGroupPress\}/);
  assert.match(src, /disabled=\{savingGroup\}/);
  assert.doesNotMatch(src, /disabled=\{savingGroup \|\| !draftGroupName\.trim\(\)\}/);
});

test('GroupManagerSheet limits custom note groups to ten', () => {
  const src = read('src/features/notes/components/GroupManagerSheet.tsx');
  const constants = read('src/features/notes/constants.ts');

  assert.match(constants, /MAX_NOTE_GROUPS\s*=\s*10/);
  assert.match(src, /MAX_NOTE_GROUPS/);
  assert.match(src, /isCreatingGroupAtLimit/);
  assert.match(src, /groups\.length\s*>=\s*MAX_NOTE_GROUPS/);
  assert.match(src, /notes\.alerts\.groupLimitTitle/);
  assert.match(src, /notes\.alerts\.groupLimitMessage/);

  const submitBlock = src.slice(
    src.indexOf('const handleSubmitGroupPress'),
    src.indexOf('const openGroupMembershipEditor'),
  );
  assert.ok(submitBlock.includes('isCreatingGroupAtLimit'));
  assert.ok(submitBlock.indexOf('isCreatingGroupAtLimit') < submitBlock.indexOf('void handleSaveGroup()'));

  const saveBlock = src.slice(
    src.indexOf('const handleSaveGroup'),
    src.indexOf('const handleSubmitGroupPress'),
  );
  assert.ok(saveBlock.includes('createNoteGroup'));
  assert.ok(saveBlock.indexOf('isCreatingGroupAtLimit') < saveBlock.indexOf('createNoteGroup'));
});

test('GroupManagerSheet uses stable drag responders directly on each row handle', () => {
  const src = read('src/features/notes/components/GroupManagerSheet.tsx');
  assert.match(src, /dragRespondersRef/);
  assert.match(src, /getDragResponder/);
  assert.match(src, /currentRows\.findIndex/);
  assert.match(src, /getDragResponder\(row\.id\)\.panHandlers/);
  assert.doesNotMatch(src, /pendingDragRef/);
});

test('GroupManagerSheet prevents ScrollView from stealing row drag gestures', () => {
  const src = read('src/features/notes/components/GroupManagerSheet.tsx');
  assert.match(src, /scrollEnabled=\{!draggingRowId\}/);
  assert.match(src, /onMoveShouldSetPanResponderCapture:\s*\(\) => true/);
  assert.match(src, /onShouldBlockNativeResponder:\s*\(\) => true/);
});

test('GroupManagerSheet resets drag offset synchronously when releasing a group', () => {
  const src = read('src/features/notes/components/GroupManagerSheet.tsx');
  assert.match(src, /dragY\.stopAnimation\(\)/);
  assert.match(src, /dragY\.setValue\(0\)/);
  assert.doesNotMatch(src, /Animated\.spring\(dragY/);
});

test('EditNoteScreen loads and submits multiple group ids', () => {
  const src = read('src/features/notes/screens/EditNoteScreen.tsx');
  assert.match(src, /fetchNoteGroups/);
  assert.match(src, /selectedGroupIds|groupIds/);
  assert.match(src, /groupIds:/);
});

test('EditNoteScreen renders a compact group button with a summary', () => {
  const src = read('src/features/notes/screens/EditNoteScreen.tsx');

  assert.match(src, /selectedGroupNames/);
  assert.match(src, /groupSummary/);
  assert.match(src, /notes\.edit\.noGroups/);
  assert.match(src, /<BottomSheetModal/);
});

test('EditNoteScreen moves group choices into a bottom sheet', () => {
  const src = read('src/features/notes/screens/EditNoteScreen.tsx');

  assert.match(src, /folder-outline/);
  assert.match(src, /groupButton/);
  assert.match(src, /groupSheet/);
  assert.match(src, /groupSheetRow/);
  assert.match(src, /accessibilityRole="checkbox"/);
  assert.doesNotMatch(src, /groupChipsWrap/);
});

// 标题卡只留标题和一枚分组小胶囊：编辑页不再显示创建日期。
test('EditNoteScreen title card drops the date line', () => {
  const src = read('src/features/notes/screens/EditNoteScreen.tsx');

  assert.match(src, /titleInput:\s*\{[\s\S]*paddingBottom:\s*Spacing\.xs/);
  assert.match(src, /titleInput:\s*\{\s*color:\s*colors\.text\s*\}/);
  assert.doesNotMatch(src, /calendar-outline|formatNoteFullDate|metaRow|dateStr/);
});

test('EditNoteScreen group selector is a content-width pill sharing a row with the city', () => {
  const src = read('src/features/notes/screens/EditNoteScreen.tsx');

  const row = src.match(/titleChipRow:\s*\{[^}]*\}/);
  assert.ok(row, 'titleChipRow style block not found');
  assert.match(row[0], /flexDirection:\s*'row'/);
  const block = src.match(/groupButton:\s*\{\s*flexDirection:\s*'row',[^}]*\}/);
  assert.ok(block, 'groupButton style block not found');
  assert.match(block[0], /flexShrink:\s*1/);
  assert.match(block[0], /height:\s*28/);
  assert.match(block[0], /borderRadius:\s*Radius\.pill/);
  assert.doesNotMatch(block[0], /flex:\s*1|alignSelf:\s*'stretch'/);
  assert.doesNotMatch(src, /groupSection:|groupButtonSummary/);
});

test('EditNoteScreen group rows expose selected state accessibly', () => {
  const src = read('src/features/notes/screens/EditNoteScreen.tsx');

  assert.match(src, /accessibilityState=\{\{ checked: selected \}\}/);
  assert.match(src, /name=\{selected \? 'checkmark-circle' : 'ellipse-outline'\}/);
});

test('EditNoteScreen keeps structured regions with separate image and video actions and no recording toolbar entry', () => {
  const src = read('src/features/notes/screens/EditNoteScreen.tsx');

  assert.match(src, /ScrollView/);
  assert.match(src, /renderSectionBar/);
  assert.match(src, /sectionBar/);
  assert.match(src, /notes\.edit\.sections\.text/);
  assert.match(src, /notes\.edit\.composer\.image/);
  assert.match(src, /notes\.edit\.composer\.video/);
  assert.match(src, /notes\.edit\.sections\.showcase/);
  assert.match(src, /notes\.edit\.sections\.location/);
  const actions = src.match(/const COMPOSER_ACTIONS:[\s\S]*?\[([\s\S]*?)\n\];/);
  assert.ok(actions, 'composer actions not found');
  assert.match(actions[1], /kind: 'image',[^\n]*translationKey: 'image'/);
  assert.match(actions[1], /kind: 'video',[^\n]*translationKey: 'video'/);
  assert.doesNotMatch(actions[1], /translationKey: 'media'/);
  assert.match(src, /COMPOSER_ACTIONS\.filter\(\(action\) => action\.kind !== 'audio'\)\.map/);
  // Existing audio remains editable even though it cannot be inserted from the toolbar.
  assert.match(src, /case 'audio':/);
  assert.doesNotMatch(src, /editSections/);
  assert.doesNotMatch(src, /sectionGrid/);
});

test('EditNoteScreen keeps location selection map-only with a read-only selected-location card', () => {
  const src = read('src/features/notes/screens/EditNoteScreen.tsx');

  assert.match(src, /mediaItems/);
  assert.match(src, /showcaseItems/);
  assert.match(src, /handleAddSectionMedia/);
  assert.match(src, /renderMediaTiles/);
  assert.match(src, /mediaToolbarEnabled=\{false\}/);
  assert.match(src, /locationDraft/);
  assert.match(src, /notes\.edit\.sections\.location.*defaultValue: '位置'/);
  assert.match(src, /notes\.edit\.pickLocation/);
  // 位置只显示地名和地址本身，不再加「地点名称 / 详细地址」小标签。
  assert.doesNotMatch(src, /notes\.edit\.locationPlaceNameLabel/);
  assert.doesNotMatch(src, /notes\.edit\.locationAddressLabel/);
  // 选好位置后：整行信息可点开换位置（≥44pt），删除只走区块自己的垃圾桶，
  // 不再另起一行「清除位置」。
  assert.match(src, /handleClearLocation/);
  assert.match(src, /accessibilityRole="button"/);
  assert.match(src, /locationInfoRow:\s*\{[\s\S]*?minHeight:\s*44/);
  assert.doesNotMatch(src, /locationClearAction/);
  assert.doesNotMatch(src, /from 'expo-location'/);
  assert.doesNotMatch(src, /handleUseCurrentLocation/);
  assert.doesNotMatch(src, /notes\.edit\.useCurrentLocation/);
  assert.doesNotMatch(src, /locationTitlePlaceholder/);
  assert.doesNotMatch(src, /locationAddressPlaceholder/);
  assert.doesNotMatch(src, /locationCoordinatePill/);
  assert.match(src, /const nextLocation =/);
  assert.match(src, /location: nextLocation/);
});

test('EditNoteScreen keeps showcase video-only when rendering and saving stale drafts', () => {
  const src = read('src/features/notes/screens/EditNoteScreen.tsx');

  assert.match(src, /normalizeNoteMediaSections/);
  assert.doesNotMatch(src, /'showcase',\s*'image'/);
  assert.match(src, /normalizeNoteMediaSections\(\{\s*media: rawSectionMedia,\s*showcase: rawSectionShowcase/);
  assert.match(src, /showcase: \{ items: sectionShowcase \}/);
});

test('EditNoteScreen can select a real map location and save the existing location payload', () => {
  const src = read('src/features/notes/screens/EditNoteScreen.tsx');

  assert.match(src, /useNoteLocationPickerStore/);
  assert.match(src, /useFocusEffect/);
  assert.match(src, /handleOpenLocationPicker/);
  assert.match(src, /latitude: locationDraft\.latitude/);
  assert.match(src, /longitude: locationDraft\.longitude/);
  // 选位置页压进编辑页所在的那个 tab 栈。
  assert.match(src, /router\.push\(getNoteLocationPickerHref\(scope, \{/);
});

test('EditNoteScreen renders every non-text section as a bare bar like the text bar', () => {
  const src = read('src/features/notes/screens/EditNoteScreen.tsx');

  // 所有区块都和文字条同款：白色圆角条，内容在上，最下一行是一个「＋ 添加…」
  // 和右侧红色删除。没有小节头、计数、虚线添加格和内框。
  assert.match(src, /const renderSectionBar = \(/);
  assert.match(src, /const renderSectionAdd = \(/);
  assert.match(src, /sectionBar:\s*\{[\s\S]*?borderRadius:\s*Radius\.lg/);
  assert.match(src, /<View testID=\{testID\} style=\{\[s\.sectionBar, d\.textBar\]\}>/);
  assert.match(src, /name="trash-outline" size=\{20\} color=\{colors\.danger\}/);
  assert.doesNotMatch(src, /renderSectionHeader|sectionHeaderMeta|sectionCountPill|secondarySection/);
  assert.doesNotMatch(src, /emptyTray|mediaAddTile|notes\.edit\.itemsCount|notes\.edit\.textCount/);
  assert.match(src, /flexDirection:\s*'row'/);
});

test('EditNoteScreen stacks full-width media previews and opens images in the viewer', () => {
  const src = read('src/features/notes/screens/EditNoteScreen.tsx');

  assert.match(src, /expo-image/);
  assert.match(src, /<View style=\{s\.mediaPreviewList\}>/);
  assert.match(src, /mediaPreviewList:\s*\{\s*gap: Spacing\.sm,\s*\}/);
  assert.doesNotMatch(src, /mediaPreviewGrid/);
  assert.match(src, /mediaPreviewTile/);
  assert.match(src, /mediaPreviewTile:\s*\{\s*width: '100%'/);
  assert.match(src, /aspectRatio: item\.width \/ item\.height/);
  assert.match(src, /mediaThumb/);
  assert.match(src, /mediaRemoveButton/);
  assert.match(src, /testID="note-media-preview-image"[\s\S]*?contentFit="contain"/);
  assert.match(src, /setEditorImageViewer\(\{/);
  assert.match(src, /initialIndex=\{editorImageViewer\.index\}/);
  assert.match(src, /cacheKeys=\{editorImageViewer\.images\.map\(\(item\) => item\.objectKey\)\}/);
});

test('EditNoteScreen reports upload state in the affected media section without remounting its controls', () => {
  const src = read('src/features/notes/screens/EditNoteScreen.tsx');

  // 上传状态落在这一区块自己的添加按钮文案上，按钮本身不重挂。
  assert.match(src, /renderMediaAdd\('media', 'image', block\.id/);
  assert.match(src, /renderMediaAdd\('media', 'video', block\.id/);
  assert.match(src, /renderMediaAdd\('showcase', 'video', block\.id/);
  assert.match(src, /uploadingSection === `\$\{target\}:\$\{kind\}`\s*\?\s*t\('notes\.edit\.mediaUploading'/);
  assert.match(src, /const renderMediaTiles = useCallback/);
});

test('EditNoteScreen batches bounded media selection and keeps local previews out of the payload', () => {
  const src = read('src/features/notes/screens/EditNoteScreen.tsx');

  assert.match(src, /allowsMultipleSelection:\s*true/);
  // 单次最多 10 个,且不超过这一类剩下的名额(照片 9 / 视频 5 / 验证视频 5)。
  assert.match(src, /selectionLimit:\s*Math\.min\(MAX_NOTE_MEDIA_SELECTION, remaining\)/);
  assert.match(src, /splitPickerAssets/);
  assert.match(src, /overflowAssets/);
  assert.match(src, /selectionLimitExceededMessage/);
  assert.match(src, /createPickerPreviewDisposer/);
  assert.match(src, /uploadNoteMediaBatch/);
  assert.match(src, /item\.previewUri\s*\?\?/);
  assert.match(src, /stripEditorMediaDrafts/);
  assert.match(src, /orderedSelection:\s*true/);
  assert.match(src, /uploadingSection !== null/);
  assert.match(src, /createNoteMediaUploadOperationGuard/);
  assert.match(src, /VideoDraftPreview/);
  assert.match(src, /item\.type === 'VIDEO' \? item\.posterUrl : item\.previewUri \?\? item\.url/);
  assert.match(src, /key=\{item\.clientId\}/);
});

test('EditNoteScreen resets media upload ownership when its route loses focus', () => {
  const src = read('src/features/notes/screens/EditNoteScreen.tsx');

  assert.match(src, /const invalidateUploadOwnership = useCallback\(\(\) => \{[\s\S]*?invalidate\(\)[\s\S]*?uploadInFlightRef\.current = false/);
  assert.match(src, /const resetUploadOwnership = useCallback\(\(\) => \{[\s\S]*?invalidateUploadOwnership\(\)[\s\S]*?setUploadingSection\(null\)/);
  assert.match(src, /const leaveEditor = \(\) => \{\s*invalidateUploadOwnership\(\);\s*setEditorVideoViewer\(null\);/);
  assert.match(src, /useFocusEffect\(\s*useCallback\(\(\) => \{\s*resetUploadOwnership\(\);[\s\S]*?return leaveEditor/);
  assert.match(src, /if \(pendingSubmissionRef\.current \|\| saveInFlightRef\.current \|\| !isRouteDataReady \|\| uploadInFlightRef\.current\) return;[\s\S]*?router\.push/);
  assert.match(src, /const locationPickerDisabled = !isRouteDataReady \|\| uploadingSection !== null;/);
  assert.match(src, /onPress: handleOpenLocationPicker,\s*disabled: locationPickerDisabled,/);
  assert.match(src, /onPress=\{handleOpenLocationPicker\}\s*disabled=\{locationPickerDisabled\}/);
  assert.match(src, /loading \|\|\s*!isRouteDataReady \|\|\s*isSubmitting/);
});

test('EditNoteScreen gates its map preview behind an explicit tap', () => {
  const src = read('src/features/notes/screens/EditNoteScreen.tsx');

  // 底图瓦片走共享助手，而不是笔记页自带的第二套地图机制。旧实现直接拼
  // staticmap.openstreetmap.de 的 URL 并无条件渲染，打开笔记就把精确坐标交给
  // 了第三方；那个 host 不许再出现。
  assert.match(src, /getOpenStreetMapPreviewTiles/);
  assert.doesNotMatch(src, /staticmap\.openstreetmap\.de/);
  assert.doesNotMatch(src, /buildMapPreviewUrl/);

  // 门禁本身：未展开就不算出瓦片，展开由用户点击驱动。
  assert.match(src, /const \[mapRevealed, setMapRevealed\] = useState\(false\)/);
  assert.match(src, /mapRevealed &&/);
  assert.match(src, /onPress(?:=\{|: )revealMap/);
  // 例外只有一处：本次会话里刚在选点页选好的位置。
  assert.match(src, /consumePickedLocation\(\)[\s\S]*?setMapRevealed\(true\)/);

  assert.match(src, /locationPreview/);
  assert.match(src, /locationMapPreview/);
  assert.doesNotMatch(src, /locationCoordinatePill/);
});

test('NoteCard renders title and meta', () => {
  const src = read('src/features/notes/components/NoteCard.tsx');
  assert.match(src, /note\.title/);
  assert.match(src, /buildNoteMeta/);
});

test('NoteCard exposes a single more-actions button (not per-action buttons)', () => {
  const card = read('src/features/notes/components/NoteCard.tsx');
  const screen = read('src/features/notes/screens/NotesScreen.tsx');
  const sheet = read('src/features/notes/components/NoteActionsSheet.tsx');

  // 卡片上两个按钮（置顶/编辑）收敛成一个「⋯」，打开动作菜单。
  assert.match(card, /onMorePress\?: \(note: NoteSummary\) => void/);
  assert.match(card, /ellipsis-horizontal/);
  assert.doesNotMatch(card, /onPinPress/);
  assert.doesNotMatch(card, /onEditPress/);

  // 菜单承载置顶/多选/备注/编辑/分组/分享/删除；删除是软删进回收站
  // (30 天可恢复),用 notes.actions.delete 专属文案,不复用 common.delete。
  assert.match(screen, /<NoteActionsSheet/);
  assert.match(screen, /onMorePress=\{openMenu\}/);
  assert.doesNotMatch(screen, /unlistNote|handleUnlistNote|handleSetWorkStatus/);
  assert.match(sheet, /notes\.actions\.pin/);
  assert.match(sheet, /notes\.actions\.edit/);
  assert.match(sheet, /notes\.actions\.share/);
  assert.doesNotMatch(sheet, /notes\.actions\.unlist|archive-outline/);
  assert.match(sheet, /notes\.actions\.delete/);
  assert.match(sheet, /trash-outline/);
  assert.match(sheet, /onDelete/);
  assert.doesNotMatch(screen, /onSetWorkStatus|onUnlist|onBatchUnlist/);
  assert.doesNotMatch(sheet, /chat\.groupManagement\.noteClosed|chat\.groupManagement\.noteWorking/);
  assert.match(sheet, /!note\.collectedFrom/);
  assert.doesNotMatch(sheet, /common\.delete/);
});

test('ProfileScreen navigates to notes on menu item press', () => {
  const src = read('src/features/profile/screens/ProfileScreen.tsx');
  assert.match(src, /profile\/notes/);
  assert.match(src, /handleMenuPress/);
});

test('ProfileScreen does not include the assistant menu item', () => {
  const src = read('src/features/profile/screens/ProfileScreen.tsx');
  assert.doesNotMatch(src, /profile\.assistant/);
});

test('NoteDetailScreen presents a continuous document with per-material labels', () => {
  const detail = read('src/features/notes/screens/NoteDetailScreen.tsx');
  const renderer = read('src/features/notes/components/NoteDocumentBody.tsx');
  const blockRenderer = read('src/features/notes/components/NoteBlockRenderer.tsx');

  assert.match(detail, /scrollContent:\s*\{\s*paddingHorizontal:\s*Spacing\.sm/);
  assert.match(renderer, /<NoteMaterialBadge/);
  assert.doesNotMatch(renderer, /sectionIconChip|renderSectionHeader|virtualSectionDivider/);

  // 来源卡片整块从正文移除：来源与下载都收进右下角悬浮列，
  // 原来的浅底卡片与 primaryDeep CTA 胶囊一并删除。
  assert.doesNotMatch(detail, /sourceCard/);
  assert.doesNotMatch(detail, /sourceBtn:/);
  // 悬浮钮用不透明 surface 底 + 细边，压在图片上也不透字。
  assert.match(detail, /floatingBtn: \{\s*backgroundColor: colors\.surface/);

  // 分组标签：方形品牌紫实心块 + 白字（brandPurple = 会员卡渐变核心 #7C5CF0）。
  assert.match(renderer, /backgroundColor: colors\.brandPurple/);
  assert.match(renderer, /color: colors\.white/);
  assert.match(renderer, /groupTag:\s*\{[\s\S]*?borderRadius:\s*Radius\.xs/);
  const colorsSrc = read('src/theme/colors.ts');
  assert.match(colorsSrc, /brandPurple: '#7C5CF0'/);

  // 媒体满宽圆角，按真实宽高比渲染（比例夹在 3:4 与 16:9 之间），
  // 无尺寸信息回退方图。
  assert.match(blockRenderer, /resolveMediaAspectRatio/);
  assert.match(blockRenderer, /Math\.min\(16 \/ 9, Math\.max\(3 \/ 4, width \/ height\)\)/);
  assert.match(blockRenderer, /mediaFrame:\s*\{\s*borderRadius:\s*Radius\.lg,\s*overflow:\s*'hidden'/);

  // 纯素材笔记直接展示素材，整篇没有内容时才展示空态。
  assert.match(renderer, /getNoteSectionAvailability\(own\)\.hasText/);
  assert.match(renderer, /notes\.section\.emptyText/);
  assert.doesNotMatch(renderer, /textSectionHasContent/);
  assert.doesNotMatch(detail, /extractPlainText\(/);
  assert.doesNotMatch(detail, /import \{ extractPlainText \}/);
});

test('NoteDetailScreen header adds a share button left of download', () => {
  const src = read('src/features/notes/screens/NoteDetailScreen.tsx');

  // 分享按钮在下载按钮左边，点开弹会话选择器发给好友/群聊（非网页链接/系统面板）。
  assert.match(src, /handleShareNote/);
  assert.match(src, /<ShareNoteSheet\s+request=\{shareRequest\}/);
  assert.match(src, /options: NOTE_SHARE_CARD_ONLY/);
  assert.doesNotMatch(src, /createNoteShareLink/);
  const shareIdx = src.indexOf("name=\"share-outline\"");
  const downloadIdx = src.indexOf("name=\"download-outline\"");
  assert.ok(shareIdx > 0 && downloadIdx > 0, 'both header icons exist');
  assert.ok(shareIdx < downloadIdx, 'share sits before download');
});

test('long-image export is handled as media instead of share text', () => {
  const src = read('src/features/notes/screens/NoteDetailScreen.tsx');

  assert.match(src, /const saveLongImageExport = useCallback/);
  assert.match(src, /saveMediaToLibrary\(result\.url, \{\s*mimeType: result\.mimeType/);
  assert.match(src, /if \(format === 'IMAGE'\) \{\s*if \(!\(await saveLongImageExport\(result\)\)\) return;/);
  // The URL is kept out of Share.message for the long-image branch, which is
  // what prevents iOS/Android from presenting the generated artifact as text.
  const imageBranch = src.match(/if \(format === 'IMAGE'\) \{([\s\S]*?)\n\s*\} else \{/);
  assert.ok(imageBranch, 'long-image branch exists');
  assert.doesNotMatch(imageBranch[1], /message:\s*result\.url/);
});

test('GroupManagerSheet name input is a visible shadowed pill', () => {
  const src = read('src/features/notes/components/GroupManagerSheet.tsx');

  // 可见边框 + 阴影 + 胶囊圆角；全屏页底是 background，输入底翻成 surface 立出来。
  assert.match(src, /modalInput:\s*\{[\s\S]*?borderColor:\s*colors\.surfaceBorder/);
  assert.match(src, /modalInput:\s*\{[\s\S]*?backgroundColor:\s*colors\.surface/);
  assert.match(src, /modalInput:\s*\{[\s\S]*?borderRadius:\s*Radius\.full[\s\S]*?shadowOpacity/);
});

test('ShareNoteSheet sends the note as a card to a chosen friend/group', () => {
  const sheet = read('src/features/notes/components/ShareNoteSheet.tsx');
  const sources = read('src/features/chat/components/chat-target-picker/use-chat-target-sources.ts');
  const pipeline = read('src/features/chat/utils/send-notes-to-conversation.ts');

  // 契约随统一「选择一个聊天」页更新(意图不变):选择页列出 chat-core 会话,
  // 选中后把笔记以 note-card 发进所选会话。
  assert.match(sheet, /<ChatTargetPicker\b/);
  assert.match(sources, /loadChatConversations/);
  assert.match(sheet, /sendNotesToConversation\(/);
  assert.match(sheet, /export const NOTE_SHARE_CARD_ONLY: NoteSendOptions = \{\s*card: true,/);
  assert.match(pipeline, /sendCardMessage/);
  assert.match(pipeline, /type: 'note-card'/);
  // 全屏选择页,不再是底部面板。
  assert.match(sheet, /<Modal\b/);
  assert.doesNotMatch(sheet, /BottomSheetModal/);
  // 面板顶部不再放「分享给好友或群聊」标题。
  assert.doesNotMatch(sheet, /notes\.shareToChat\.title/);
});

test('ShareNoteSheet maps send failures to stable user-facing copy', () => {
  const sheet = read('src/features/notes/components/ShareNoteSheet.tsx');
  assert.match(sheet, /t\('notes\.shareToChat\.partialFailed', \{\s*count: failures/);
  assert.match(sheet, /getChatSendErrorMessage\(firstError, countMessage\)/);
  assert.doesNotMatch(sheet, /error instanceof Error\s*\?\s*error\.message/);
});

test('EditNoteScreen: 个人名片和群名片都单选，选另一个即替换；标题字号收小一档', () => {
  const src = read('src/features/notes/screens/EditNoteScreen.tsx');

  // 联系人选择器是单选：点选只保留这一个 id，再点同一个则取消。
  assert.match(
    src,
    /filteredContactPickerItems\.map[\s\S]*?onPress=\{\(\) => setSelectedCardIds\(selected \? \[\] : \[item\.id\]\)\}\s*accessibilityRole="radio"/,
  );
  // 群名片同样单选。
  assert.match(
    src,
    /filteredGroupItems\.map[\s\S]*?onPress=\{\(\) => setSelectedCardIds\(selected \? \[\] : \[item\.id\]\)\}\s*accessibilityRole="radio"/,
  );
  assert.doesNotMatch(src, /setSelectedCardIds\(\(current\) => selected \? current\.filter/);

  // 标题用 h2 档（20/26），不再是 24 号大字。
  assert.match(src, /titleInput:\s*\{[\s\S]*?fontSize: 20,[\s\S]*?lineHeight: 26,/);
});

test('EditNoteScreen: 笔记块排序的拖动把手在行首', () => {
  const src = read('src/features/notes/screens/EditNoteScreen.tsx');
  // 把手 → 序号 → 名称；把手不能再排在名称后面。
  assert.match(
    src,
    /style=\{\[s\.composerSortDragHandle[\s\S]*?<\/View>\s*<Text style=\{\[s\.composerSortIndex[\s\S]*?<Text style=\{\[s\.composerSortRowLabel/,
  );
  assert.doesNotMatch(
    src,
    /<Text style=\{\[s\.composerSortRowLabel[\s\S]{0,200}<\/Text>\s*<View\s+style=\{\[s\.composerSortDragHandle/,
  );
});

// 回归：拖动换完顺序，被拖的行先跳回原位再落到新位置，整块排序面板像刷新了一下。
test('EditNoteScreen: 松手后被拖的行先滑进空位再提交新顺序，不会跳一下', () => {
  const src = read('src/features/notes/screens/EditNoteScreen.tsx');

  // 松手走 settle：先动画到目标空位，结束后才提交顺序。
  assert.match(src, /onPanResponderRelease: settleComposerDrag,/);
  assert.match(src, /onPanResponderTerminate: settleComposerDrag,/);
  assert.match(
    src,
    /const targetDy = \(meta\.activeIndex - meta\.startIndex\) \* COMPOSER_SORT_ROW_HEIGHT;[\s\S]*?Animated\.timing\(composerDragY, \{\s*toValue: targetDy,[\s\S]*?\}\)\.start\(\(\) => \{[\s\S]*?finishComposerDrag\(\);/,
  );
  // 收尾时不能先把位移清零（会先于新顺序作用到原生视图上）。
  const finish = src.slice(
    src.indexOf('const finishComposerDrag = useCallback'),
    src.indexOf('const settleComposerDrag = useCallback'),
  );
  assert.doesNotMatch(finish, /composerDragY\.setValue\(0\)/);
});

// 源笔记可改选或移除群名片，收藏副本的来源群名片锁定。
test('EditNoteScreen: 源笔记可添加已加入群聊的名片，收藏副本的来源群保留锁定', () => {
  const src = read('src/features/notes/screens/EditNoteScreen.tsx');
  const cache = read('src/features/notes/utils/note-card-picker-cache.ts');

  assert.match(src, /setSourceGroupCardLocked\(Boolean\(note\.collectedFrom\?\.group\)\);/);
  assert.doesNotMatch(src, /setSourceGroupCardLocked\(Boolean\(note\.sourceConversationID/);
  assert.doesNotMatch(src, /t\('notes\.edit\.groupPickerHint'/);
  assert.match(cache, /selectGroupConversations\(conversations\)/);
  assert.doesNotMatch(cache, /conversation\.myRole === 'OWNER'/);
});

test('the notes list reuses unchanged rows and skips focus reloads while nothing changed', () => {
  // 笔记多:进出编辑页每次都整页重拉几百条、整表重渲染,很费电。
  const source = fs.readFileSync(
    path.join(process.cwd(), 'src/features/notes/screens/NotesScreen.tsx'),
    'utf8',
  );
  assert.match(source, /setNotes\(\(current\) => reuseUnchanged\(current, notesData\)\)/);
  assert.match(source, /setGroups\(\(current\) => reuseUnchanged\(current, groupsData\)\)/);
  // 跳过重拉的四个条件缺一不可:两个失效信号没变、在窗口内、之后没有任何笔记写请求。
  assert.match(source, /last\.version === noteListVersion/);
  assert.match(source, /last\.recovery === noteStatusRecovery/);
  assert.match(source, /last\.epoch === epoch/);
  assert.match(source, /age >= 0 &&\s*age <= NOTES_FOCUS_RELOAD_FRESH_MS/);
  assert.match(source, /!notesMutatedSince\(last\.at\)/);
});

// 白底按钮在 #F8F9FA 页面上几乎融掉：多选态的全选 / 取消 / 其他选项和编辑页的预览
// 都改成品牌浅紫底 + 紫字（link 在两种主题下都有足够对比度）。
test('secondary note buttons use the tonal brand fill instead of white', () => {
  const notes = read('src/features/notes/screens/NotesScreen.tsx');
  const editor = read('src/features/notes/screens/EditNoteScreen.tsx');

  assert.match(notes, /unlistedBtn: \{\s*backgroundColor: colors\.primaryLight,\s*\}/);
  assert.match(notes, /unlistedBtnText: \{\s*color: colors\.link,\s*\}/);
  assert.match(notes, /secondaryBtn: \{ backgroundColor: colors\.primaryLight \}/);
  assert.match(notes, /secondaryBtnText: \{ color: colors\.link \}/);
  assert.match(editor, /composerPreviewButton: \{ backgroundColor: colors\.primaryLight \}/);
  assert.match(editor, /composerPreviewButtonContent: \{ color: colors\.link \}/);
});

test('the showcase composer tool is labelled 展示 and its material badge uses 展示视频', () => {
  const zh = JSON.parse(read('src/i18n/locales/zh.json'));

  assert.equal(zh.notes.edit.composer.showcase, '展示');
  assert.equal(zh.notes.edit.sections.showcase, '展示视频');
  assert.equal(zh.notes.edit.textPlaceholder, undefined);
});

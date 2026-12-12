import type { Href } from 'expo-router';

export type UserProfileScope =
  | 'messages'
  | 'contacts'
  | 'profile'
  | 'discover'
  | 'explore';

type UserProfileHref = {
  pathname:
    | '/(tabs)/messages/user/[id]'
    | '/(tabs)/contacts/user/[id]'
    | '/(tabs)/profile/user/[id]'
    | '/(tabs)/discover/user/[id]'
    | '/(tabs)/explore/user/[id]';
  params: { id: string; name?: string; viaConversationID?: string };
};

type ChatDetailHref = {
  pathname:
    | '/(tabs)/messages/chat-detail'
    | '/(tabs)/contacts/chat-detail'
    | '/(tabs)/profile/chat-detail'
    | '/(tabs)/discover/chat-detail'
    | '/(tabs)/explore/chat-detail';
  params: {
    sourceID: string;
    conversationType: 'private' | 'group';
    title?: string;
    avatarUrl?: string;
    conversationID?: string;
    searchedMsgID?: string;
  };
};

export function getUserProfileHref(
  scope: UserProfileScope,
  id: string,
  name?: string,
  opts?: {
    /** 从哪个群点进来的:资料页据此按该群的「成员可添加好友」策略决定要不要放加好友入口。 */
    viaConversationID?: string;
  },
): UserProfileHref {
  const params = {
    id,
    ...(name ? { name } : {}),
    ...(opts?.viaConversationID
      ? { viaConversationID: opts.viaConversationID }
      : {}),
  };

  switch (scope) {
    case 'contacts':
      return { pathname: '/(tabs)/contacts/user/[id]', params };
    case 'profile':
      return { pathname: '/(tabs)/profile/user/[id]', params };
    case 'discover':
      return { pathname: '/(tabs)/discover/user/[id]', params };
    case 'explore':
      return { pathname: '/(tabs)/explore/user/[id]', params };
    case 'messages':
    default:
      return { pathname: '/(tabs)/messages/user/[id]', params };
  }
}

export function getSendFriendRequestHref(
  scope: UserProfileScope,
  id: string,
  name?: string,
  opts?: {
    /** 扫名片码进来的加好友:透传给申请页,提交时带给服务端换 addMeByQrCode 放行。 */
    qrToken?: string;
    /** 从群成员资料发起的加好友:提交时带给服务端按该群策略把关。 */
    viaConversationID?: string;
  },
): Href {
  const params = {
    id,
    ...(name ? { name } : {}),
    ...(opts?.qrToken ? { qrToken: opts.qrToken } : {}),
    ...(opts?.viaConversationID
      ? { viaConversationID: opts.viaConversationID }
      : {}),
  };

  switch (scope) {
    case 'contacts':
      return { pathname: '/(tabs)/contacts/user/[id]/request', params };
    case 'profile':
      return { pathname: '/(tabs)/profile/user/[id]/request', params };
    case 'discover':
      return { pathname: '/(tabs)/discover/user/[id]/request', params };
    case 'explore':
      return { pathname: '/(tabs)/explore/user/[id]/request', params };
    case 'messages':
    default:
      return { pathname: '/(tabs)/messages/user/[id]/request', params };
  }
}

export function getEditFriendRemarkHref(
  scope: UserProfileScope,
  id: string,
  name?: string,
  fallbackName?: string,
): Href {
  const params = {
    id,
    ...(name ? { name } : {}),
    ...(fallbackName ? { fallbackName } : {}),
  };

  switch (scope) {
    case 'contacts':
      return { pathname: '/(tabs)/contacts/user/[id]/remark', params };
    case 'profile':
      return { pathname: '/(tabs)/profile/user/[id]/remark', params };
    case 'discover':
      return { pathname: '/(tabs)/discover/user/[id]/remark', params };
    case 'explore':
      return { pathname: '/(tabs)/explore/user/[id]/remark', params };
    case 'messages':
    default:
      return { pathname: '/(tabs)/messages/user/[id]/remark', params };
  }
}

export function getEditFriendTagsHref(
  scope: UserProfileScope,
  id: string,
  name?: string,
): Href {
  const params = name ? { id, name } : { id };

  switch (scope) {
    case 'contacts':
      return { pathname: '/(tabs)/contacts/user/[id]/tags', params };
    case 'profile':
      return { pathname: '/(tabs)/profile/user/[id]/tags', params };
    case 'discover':
      return { pathname: '/(tabs)/discover/user/[id]/tags', params };
    case 'explore':
      return { pathname: '/(tabs)/explore/user/[id]/tags', params };
    case 'messages':
    default:
      return { pathname: '/(tabs)/messages/user/[id]/tags', params };
  }
}

export function getEditFriendPermissionHref(
  scope: UserProfileScope,
  id: string,
  name?: string,
): Href {
  const params = name ? { id, name } : { id };

  switch (scope) {
    case 'contacts':
      return { pathname: '/(tabs)/contacts/user/[id]/permission', params };
    case 'profile':
      return { pathname: '/(tabs)/profile/user/[id]/permission', params };
    case 'discover':
      return { pathname: '/(tabs)/discover/user/[id]/permission', params };
    case 'explore':
      return { pathname: '/(tabs)/explore/user/[id]/permission', params };
    case 'messages':
    default:
      return { pathname: '/(tabs)/messages/user/[id]/permission', params };
  }
}

export function getUserMomentsHref(
  scope: UserProfileScope,
  id: string,
  name?: string,
): Href {
  const params = name ? { id, name } : { id };
  const href = (pathname: string): Href => ({ pathname, params }) as Href;

  switch (scope) {
    case 'contacts':
      return href('/(tabs)/contacts/user/[id]/moments');
    case 'profile':
      return href('/(tabs)/profile/user/[id]/moments');
    case 'discover':
      return href('/(tabs)/discover/user/[id]/moments');
    case 'explore':
      return href('/(tabs)/explore/user/[id]/moments');
    case 'messages':
    default:
      return href('/(tabs)/messages/user/[id]/moments');
  }
}

/**
 * 朋友圈详情在每个栈都有镜像，从哪个栈点进来就在哪个栈打开。跨到圈子栈的话，
 * 圈子 tab 已打开过时返回会落到圈子动态，而不是来时的个人相册。
 */
export function getMomentDetailHref(
  scope: UserProfileScope,
  id: string,
  targetCommentId?: string,
): Href {
  const params = { id, ...(targetCommentId ? { targetCommentId } : {}) };
  switch (scope) {
    case 'contacts':
      return { pathname: '/(tabs)/contacts/moment/[id]', params };
    case 'profile':
      return { pathname: '/(tabs)/profile/moment/[id]', params };
    case 'discover':
      return { pathname: '/(tabs)/discover/moment/[id]', params };
    case 'explore':
      return { pathname: '/(tabs)/explore/moment/[id]', params };
    case 'messages':
    default:
      return { pathname: '/(tabs)/messages/moment/[id]', params };
  }
}

/** 通知列表:消息页的「通知」叫 notifications,其余栈是同一个页面,叫 notification-center。 */
export function getNotificationCenterHref(scope: UserProfileScope, domain?: string): Href {
  if (scope === 'messages') {
    return domain
      ? { pathname: '/(tabs)/messages/notifications', params: { domain } }
      : '/(tabs)/messages/notifications';
  }
  return domain
    ? { pathname: `/(tabs)/${scope}/notification-center`, params: { domain } }
    : `/(tabs)/${scope}/notification-center`;
}

/** 「新的朋友」每个栈都有一份:从哪个栈点进来就在哪个栈打开,返回回到来处。 */
export function getNewFriendsHref(scope: UserProfileScope): Href {
  return `/(tabs)/${scope}/new-friends`;
}

export function getFriendActivityDetailHref(id: string, scope: UserProfileScope): Href {
  return { pathname: `/(tabs)/${scope}/new-friends/[id]`, params: { id } };
}

export function getChatDetailHref(
  scope: UserProfileScope,
  sourceID: string,
  title?: string,
  avatarUrl?: string,
  conversationID?: string,
  searchedMsgID?: string,
  conversationType: 'private' | 'group' = 'private',
): ChatDetailHref {
  // 私聊页在每个 tab 栈下都有 re-export 路由，按来源 scope 入对应栈，
  // 这样返回时回到进入前的上一级，而不是跳到消息首页。
  const params = {
    sourceID,
    conversationType,
    ...(title ? { title } : {}),
    ...(avatarUrl ? { avatarUrl } : {}),
    ...(conversationID ? { conversationID } : {}),
    ...(searchedMsgID ? { searchedMsgID } : {}),
  };

  switch (scope) {
    case 'contacts':
      return { pathname: '/(tabs)/contacts/chat-detail', params };
    case 'profile':
      return { pathname: '/(tabs)/profile/chat-detail', params };
    case 'discover':
      return { pathname: '/(tabs)/discover/chat-detail', params };
    case 'explore':
      return { pathname: '/(tabs)/explore/chat-detail', params };
    case 'messages':
    default:
      return { pathname: '/(tabs)/messages/chat-detail', params };
  }
}

/**
 * 扫码落地页。每个 tab 栈各镜像一份 —— 落地页自己还要往下跳(看资料 / 加好友 /
 * 进群聊),它得和调用它的页面在同一个栈里,下一跳才不会把用户甩去别的 tab、返回
 * 也才落在上一层。外部系统相机的深链另走顶层 app/qr.tsx:那种进入方式本来就没有
 * 来源栈。App 内扫码器(#202)走的 messages 这一份,就是本函数 scope='messages'。
 */
export function getQrLandingHref(
  scope: UserProfileScope,
  token: string,
): Href {
  const params = { t: token };

  switch (scope) {
    case 'contacts':
      return { pathname: '/(tabs)/contacts/qr', params };
    case 'profile':
      return { pathname: '/(tabs)/profile/qr', params };
    case 'discover':
      return { pathname: '/(tabs)/discover/qr', params };
    case 'explore':
      return { pathname: '/(tabs)/explore/qr', params };
    case 'messages':
    default:
      return { pathname: '/(tabs)/messages/qr', params };
  }
}

/**
 * 编辑笔记页。和笔记详情一样每个 tab 栈各挂一份,按来源 scope 压进同一个栈:从聊天里的
 * 笔记点编辑,原来固定压进「我的」那一栈 —— 保存/返回时的 back 要跨 tab,编辑页没被
 * 移走,停在「编辑器已卸载、按钮保存中」的样子,下次再点编辑打开的还是它。
 */
export function getNoteEditHref(
  scope: UserProfileScope,
  params: Record<string, string>,
): Href {
  switch (scope) {
    case 'contacts':
      return { pathname: '/(tabs)/contacts/notes/edit', params };
    case 'discover':
      return { pathname: '/(tabs)/discover/notes/edit', params };
    case 'explore':
      return { pathname: '/(tabs)/explore/notes/edit', params };
    case 'messages':
      return { pathname: '/(tabs)/messages/notes/edit', params };
    case 'profile':
    default:
      return { pathname: '/(tabs)/profile/notes/edit', params };
  }
}

/** 主人的「查看差评」页:压进笔记详情所在的同一个栈,back 回到详情。 */
export function getNoteBadRatingsHref(scope: UserProfileScope, id: string): Href {
  const params = { id };
  switch (scope) {
    case 'contacts':
      return { pathname: '/(tabs)/contacts/notes/bad-ratings', params };
    case 'discover':
      return { pathname: '/(tabs)/discover/notes/bad-ratings', params };
    case 'explore':
      return { pathname: '/(tabs)/explore/notes/bad-ratings', params };
    case 'messages':
      return { pathname: '/(tabs)/messages/notes/bad-ratings', params };
    case 'profile':
    default:
      return { pathname: '/(tabs)/profile/notes/bad-ratings', params };
  }
}

/** 编辑页里的选位置页:跟编辑页在同一个栈,选完 back 回到编辑页。 */
export function getNoteLocationPickerHref(
  scope: UserProfileScope,
  params: Record<string, string>,
): Href {
  switch (scope) {
    case 'contacts':
      return { pathname: '/(tabs)/contacts/notes/location-picker', params };
    case 'discover':
      return { pathname: '/(tabs)/discover/notes/location-picker', params };
    case 'explore':
      return { pathname: '/(tabs)/explore/notes/location-picker', params };
    case 'messages':
      return { pathname: '/(tabs)/messages/notes/location-picker', params };
    case 'profile':
    default:
      return { pathname: '/(tabs)/profile/notes/location-picker', params };
  }
}

/** 笔记标题里的城市：同栈打开城市选择（单选），当前城市带过去用于回显。 */
export function getNoteCityPickerHref(scope: UserProfileScope, city: string | null): Href {
  const params = { target: 'note', ...(city ? { city } : {}) };
  switch (scope) {
    case 'contacts':
      return { pathname: '/(tabs)/contacts/notes/city-picker', params };
    case 'discover':
      return { pathname: '/(tabs)/discover/notes/city-picker', params };
    case 'explore':
      return { pathname: '/(tabs)/explore/notes/city-picker', params };
    case 'messages':
      return { pathname: '/(tabs)/messages/notes/city-picker', params };
    case 'profile':
    default:
      return { pathname: '/(tabs)/profile/notes/city-picker', params };
  }
}

export function getNoteDetailHref(
  scope: UserProfileScope,
  id: string,
  ownerId = '',
  section = '',
  source?: { conversationId: string; messageId: string; messageHeight?: number },
): Href {
  const params = {
    id,
    ownerId,
    ...(section ? { section } : {}),
    ...(source ? {
      sourceConversationId: source.conversationId,
      sourceMessageId: source.messageId,
      ...(source.messageHeight ? { sourceMessageHeight: String(source.messageHeight) } : {}),
    } : {}),
  };

  switch (scope) {
    case 'contacts':
      return { pathname: '/(tabs)/contacts/notes/[id]', params };
    case 'profile':
      return { pathname: '/(tabs)/profile/notes/[id]', params };
    case 'discover':
      return { pathname: '/(tabs)/discover/notes/[id]', params };
    case 'explore':
      return { pathname: '/(tabs)/explore/notes/[id]', params };
    case 'messages':
    default:
      return { pathname: '/(tabs)/messages/notes/[id]', params };
  }
}

/** Tab home route for a scope — used as a back fallback when there's no stack. */
export function getTabHomeHref(scope: UserProfileScope): Href {
  switch (scope) {
    case 'contacts':
      return '/(tabs)/contacts';
    case 'profile':
      return '/(tabs)/profile';
    case 'discover':
      return '/(tabs)/discover';
    case 'explore':
      return '/(tabs)/explore';
    case 'messages':
    default:
      return '/(tabs)/messages';
  }
}

/**
 * Top-level (conversation-based) chat-info route per scope. Distinct from
 * getChatInfoHref, which is the friend [id]-based variant. Used by the chat
 * screen so 群信息 stays in the originating tab's stack.
 */
export function getChatInfoTopHref(
  scope: UserProfileScope,
  params: Record<string, string>,
): Href {
  switch (scope) {
    case 'contacts':
      return { pathname: '/(tabs)/contacts/chat-info', params };
    case 'profile':
      return { pathname: '/(tabs)/profile/chat-info', params };
    case 'discover':
      return { pathname: '/(tabs)/discover/chat-info', params };
    case 'explore':
      return { pathname: '/(tabs)/explore/chat-info', params };
    case 'messages':
    default:
      return { pathname: '/(tabs)/messages/chat-info', params };
  }
}

/** 已读成员整页:留在聊天所在的 tab 栈里,返回才能回到原聊天。 */
export function getMessageReadersHref(
  scope: UserProfileScope,
  params: { conversationId: string; messageId: string },
): Href {
  switch (scope) {
    case 'contacts':
      return { pathname: '/(tabs)/contacts/message-readers', params };
    case 'profile':
      return { pathname: '/(tabs)/profile/message-readers', params };
    case 'discover':
      return { pathname: '/(tabs)/discover/message-readers', params };
    case 'explore':
      return { pathname: '/(tabs)/explore/message-readers', params };
    case 'messages':
    default:
      return { pathname: '/(tabs)/messages/message-readers', params };
  }
}

export function getChatInfoHref(
  scope: UserProfileScope,
  id: string,
  name?: string,
  conversationID?: string,
  fallbackName?: string,
): Href {
  const params = {
    id,
    ...(name ? { name } : {}),
    ...(conversationID ? { conversationID } : {}),
    ...(fallbackName ? { fallbackName } : {}),
    originScope: scope,
  };

  switch (scope) {
    case 'contacts':
      return { pathname: '/(tabs)/contacts/user/[id]/chat-info', params };
    case 'profile':
      return { pathname: '/(tabs)/profile/user/[id]/chat-info', params };
    case 'discover':
      return { pathname: '/(tabs)/discover/user/[id]/chat-info', params };
    case 'explore':
      return { pathname: '/(tabs)/explore/user/[id]/chat-info', params };
    case 'messages':
    default:
      return { pathname: '/(tabs)/messages/chat-info', params };
  }
}

export function getChatBackgroundHref(
  scope: UserProfileScope,
  conversationID: string,
  sourceID?: string,
  title?: string,
): Href {
  return {
    pathname: `/(tabs)/${scope}/chat-background`,
    params: {
      conversationID,
      ...(sourceID ? { sourceID } : {}),
      ...(title ? { title } : {}),
    },
  };
}

/** 群公告详情页(只读;群主/管理员在页里再进编辑页)。公告正文按会话 id 从 store 实时读。 */
export function getGroupNoticeHref(scope: UserProfileScope, conversationID: string): Href {
  return {
    pathname: `/(tabs)/${scope}/group-notice`,
    params: { conversationID },
  } as unknown as Href;
}

export function getEditGroupNoticeHref(
  scope: UserProfileScope,
  params: {
    /** 圈子 id;独立群聊传空串并给 conversationID。 */
    groupID: string;
    /** 独立群聊的会话 id(公告写在会话上)。 */
    conversationID?: string;
    groupTitle?: string;
    notice?: string;
    noticePinned?: boolean;
  },
): Href {
  const routeParams = {
    groupID: params.groupID,
    ...(params.conversationID ? { conversationID: params.conversationID } : {}),
    ...(params.groupTitle ? { groupTitle: params.groupTitle } : {}),
    ...(params.notice ? { notice: params.notice } : {}),
    ...(params.noticePinned === undefined ? {} : { noticePinned: String(params.noticePinned) }),
  };

  switch (scope) {
    case 'contacts':
      return { pathname: '/(tabs)/contacts/edit-group-notice', params: routeParams } as unknown as Href;
    case 'profile':
      return { pathname: '/(tabs)/profile/edit-group-notice', params: routeParams } as unknown as Href;
    case 'discover':
      return { pathname: '/(tabs)/discover/edit-group-notice', params: routeParams } as unknown as Href;
    case 'explore':
      return { pathname: '/(tabs)/explore/edit-group-notice', params: routeParams } as unknown as Href;
    case 'messages':
    default:
      return { pathname: '/(tabs)/messages/edit-group-notice', params: routeParams } as unknown as Href;
  }
}

/**
 * 圈子通知设置。入口在联系人页的圈子页（#195 把圈子管理迁到了联系人栈）和
 * 圈子通知页右上角（圈子动态的铃铛、消息页的飞机都进这一页），但屏幕本身仍住在
 * discover 域下，所以要按当前栈解析 —— 直接 push discover 路由会把用户甩进
 * 另一个 tab，返回时也回不到他出发的那一栈。
 */
export function getCircleNotificationSettingsHref(
  scope: UserProfileScope,
): Href {
  switch (scope) {
    case 'messages':
      return '/(tabs)/messages/circle-notifications' as unknown as Href;
    case 'contacts':
      return '/(tabs)/contacts/circle-notifications' as unknown as Href;
    case 'explore':
      return '/(tabs)/explore/circle-notifications' as unknown as Href;
    case 'profile':
      return '/(tabs)/profile/circle-notifications' as unknown as Href;
    case 'discover':
    default:
      return '/(tabs)/discover/notifications' as unknown as Href;
  }
}

/** 圈子玩法说明。与上面同理：它是从通知设置页里点进去的，得留在同一栈。 */
export function getCircleGuideHref(scope: UserProfileScope): Href {
  switch (scope) {
    case 'messages':
      return '/(tabs)/messages/circle-guide' as unknown as Href;
    case 'contacts':
      return '/(tabs)/contacts/circle-guide' as unknown as Href;
    case 'explore':
      return '/(tabs)/explore/circle-guide' as unknown as Href;
    case 'profile':
      return '/(tabs)/profile/circle-guide' as unknown as Href;
    case 'discover':
    default:
      return '/(tabs)/discover/guide' as unknown as Href;
  }
}

export function getGroupLogHref(
  scope: UserProfileScope,
  params: { conversationID: string; title?: string },
): Href {
  const routeParams = {
    conversationID: params.conversationID,
    ...(params.title ? { title: params.title } : {}),
  };

  switch (scope) {
    case 'contacts':
      return { pathname: '/(tabs)/contacts/group-log', params: routeParams } as unknown as Href;
    case 'profile':
      return { pathname: '/(tabs)/profile/group-log', params: routeParams } as unknown as Href;
    case 'discover':
      return { pathname: '/(tabs)/discover/group-log', params: routeParams } as unknown as Href;
    case 'explore':
      return { pathname: '/(tabs)/explore/group-log', params: routeParams } as unknown as Href;
    case 'messages':
    default:
      return { pathname: '/(tabs)/messages/group-log', params: routeParams } as unknown as Href;
  }
}

/** 入群欢迎语(群主/管理员)。与群日志同栈:从群管理页 push 进去。 */
export function getGroupWelcomeHref(
  scope: UserProfileScope,
  params: { conversationID: string },
): Href {
  const routeParams = { conversationID: params.conversationID };

  switch (scope) {
    case 'contacts':
      return { pathname: '/(tabs)/contacts/group-welcome', params: routeParams } as unknown as Href;
    case 'profile':
      return { pathname: '/(tabs)/profile/group-welcome', params: routeParams } as unknown as Href;
    case 'discover':
      return { pathname: '/(tabs)/discover/group-welcome', params: routeParams } as unknown as Href;
    case 'explore':
      return { pathname: '/(tabs)/explore/group-welcome', params: routeParams } as unknown as Href;
    case 'messages':
    default:
      return { pathname: '/(tabs)/messages/group-welcome', params: routeParams } as unknown as Href;
  }
}

/** 关键词自动回复(群主/管理员)。与群日志同栈:从群管理页 push 进去。 */
export function getGroupAutoReplyHref(
  scope: UserProfileScope,
  params: { conversationID: string },
): Href {
  const routeParams = { conversationID: params.conversationID };

  switch (scope) {
    case 'contacts':
      return { pathname: '/(tabs)/contacts/group-auto-reply', params: routeParams } as unknown as Href;
    case 'profile':
      return { pathname: '/(tabs)/profile/group-auto-reply', params: routeParams } as unknown as Href;
    case 'discover':
      return { pathname: '/(tabs)/discover/group-auto-reply', params: routeParams } as unknown as Href;
    case 'explore':
      return { pathname: '/(tabs)/explore/group-auto-reply', params: routeParams } as unknown as Href;
    case 'messages':
    default:
      return { pathname: '/(tabs)/messages/group-auto-reply', params: routeParams } as unknown as Href;
  }
}

/** 群管理(设管理员/禁言/移出)。与群日志同栈:从群设置页 push 进去。 */
export function getGroupManageHref(
  scope: UserProfileScope,
  params: { conversationID: string; groupID?: string; title?: string },
): Href {
  const routeParams = {
    conversationID: params.conversationID,
    ...(params.groupID ? { groupID: params.groupID } : {}),
    ...(params.title ? { title: params.title } : {}),
    originScope: scope,
  };

  switch (scope) {
    case 'contacts':
      return { pathname: '/(tabs)/contacts/group-manage', params: routeParams } as unknown as Href;
    case 'profile':
      return { pathname: '/(tabs)/profile/group-manage', params: routeParams } as unknown as Href;
    case 'discover':
      return { pathname: '/(tabs)/discover/group-manage', params: routeParams } as unknown as Href;
    case 'explore':
      return { pathname: '/(tabs)/explore/group-manage', params: routeParams } as unknown as Href;
    case 'messages':
    default:
      return { pathname: '/(tabs)/messages/group-manage', params: routeParams } as unknown as Href;
  }
}

/** 群主专用的笔记管理页,与群成员/群策略管理保持独立路由。 */
export function getNoteManagementHref(
  scope: UserProfileScope,
  params: { conversationID: string; groupID?: string; title?: string },
): Href {
  const routeParams = {
    conversationID: params.conversationID,
    ...(params.groupID ? { groupID: params.groupID } : {}),
    ...(params.title ? { title: params.title } : {}),
  };

  switch (scope) {
    case 'contacts':
      return { pathname: '/(tabs)/contacts/note-management', params: routeParams } as unknown as Href;
    case 'profile':
      return { pathname: '/(tabs)/profile/note-management', params: routeParams } as unknown as Href;
    case 'discover':
      return { pathname: '/(tabs)/discover/note-management', params: routeParams } as unknown as Href;
    case 'explore':
      return { pathname: '/(tabs)/explore/note-management', params: routeParams } as unknown as Href;
    case 'messages':
    default:
      return { pathname: '/(tabs)/messages/note-management', params: routeParams } as unknown as Href;
  }
}

export function getGroupMemberSearchHref(
  scope: UserProfileScope,
  params: {
    /** 圈子 id;独立群聊传空串并给 conversationID。 */
    groupID: string;
    /** 独立群聊的会话 id(成员目录直接按会话取)。 */
    conversationID?: string;
    groupTitle?: string;
  },
): Href {
  const routeParams = {
    groupID: params.groupID,
    ...(params.conversationID ? { conversationID: params.conversationID } : {}),
    ...(params.groupTitle ? { groupTitle: params.groupTitle } : {}),
  };

  switch (scope) {
    case 'contacts':
      return { pathname: '/(tabs)/contacts/search-group-members', params: routeParams } as unknown as Href;
    case 'profile':
      return { pathname: '/(tabs)/profile/search-group-members', params: routeParams } as unknown as Href;
    case 'discover':
      return { pathname: '/(tabs)/discover/search-group-members', params: routeParams } as unknown as Href;
    case 'explore':
      return { pathname: '/(tabs)/explore/search-group-members', params: routeParams } as unknown as Href;
    case 'messages':
    default:
      return { pathname: '/(tabs)/messages/search-group-members', params: routeParams } as unknown as Href;
  }
}

export function getRecommendFriendHref(
  scope: UserProfileScope,
  conversationID: string,
  friendId: string,
  friendName?: string,
): Href {
  return {
    pathname: `/(tabs)/${scope}/recommend-friend`,
    params: {
      conversationID,
      friendId,
      ...(friendName ? { friendName } : {}),
    },
  };
}

function buildChatHistoryParams(
  conversationID: string,
  sourceID?: string,
  title?: string,
) {
  return {
    conversationID,
    ...(sourceID ? { sourceID } : {}),
    ...(title ? { title } : {}),
  };
}

export function getChatHistorySearchHubHref(
  scope: UserProfileScope,
  conversationID: string,
  sourceID?: string,
  title?: string,
): Href {
  return {
    pathname: `/(tabs)/${scope}/chat-history-search`,
    params: buildChatHistoryParams(conversationID, sourceID, title),
  };
}

export function getChatHistoryTextHref(
  scope: UserProfileScope,
  conversationID: string,
  sourceID?: string,
  title?: string,
  keyword?: string,
): Href {
  return {
    pathname: `/(tabs)/${scope}/chat-history-text`,
    params: {
      ...buildChatHistoryParams(conversationID, sourceID, title),
      ...(keyword ? { keyword } : {}),
    },
  };
}

export function getChatHistoryMediaHref(
  scope: UserProfileScope,
  conversationID: string,
  sourceID?: string,
  title?: string,
): Href {
  return {
    pathname: `/(tabs)/${scope}/chat-history-media`,
    params: buildChatHistoryParams(conversationID, sourceID, title),
  };
}

export function getChatHistoryFilesHref(
  scope: UserProfileScope,
  conversationID: string,
  sourceID?: string,
  title?: string,
): Href {
  return {
    pathname: `/(tabs)/${scope}/chat-history-files`,
    params: buildChatHistoryParams(conversationID, sourceID, title),
  };
}

export function getChatHistoryDateHref(
  scope: UserProfileScope,
  conversationID: string,
  sourceID?: string,
  title?: string,
): Href {
  return {
    pathname: `/(tabs)/${scope}/chat-history-date`,
    params: buildChatHistoryParams(conversationID, sourceID, title),
  };
}

// 按日期日历里点某天 → 进入「当天聊天记录」结果页（date = 'YYYY-MM-DD'）。
export function getChatHistoryDateResultsHref(
  scope: UserProfileScope,
  conversationID: string,
  sourceID: string | undefined,
  title: string | undefined,
  date: string,
): Href {
  return {
    pathname: `/(tabs)/${scope}/chat-history-date-results`,
    params: {
      ...buildChatHistoryParams(conversationID, sourceID, title),
      date,
    },
  };
}

export function getUserProfileScopeFromSegments(
  segments: readonly string[] | undefined,
): UserProfileScope {
  const scope = segments?.find(
    (segment) =>
      segment === 'contacts' ||
      segment === 'profile' ||
      segment === 'messages' ||
      segment === 'discover' ||
      segment === 'explore',
  );

  if (
    scope === 'contacts' ||
    scope === 'profile' ||
    scope === 'discover' ||
    scope === 'explore'
  ) {
    return scope;
  }

  return 'messages';
}

// ── Circle scope routes ──────────────────────────────────────────────────────
// 圈子详情及其子页在每个 tab 栈都有镜像：聊天里的圈子名片、
// 笔记里的圈子来源都必须在本 tab 内打开（从哪进从哪出），不允许跨 tab 压栈。

export function getCircleDetailHref(scope: UserProfileScope, circleId: string): Href {
  return {
    pathname: `/(tabs)/${scope}/circle/[id]` as const,
    params: { id: circleId },
  };
}

export function getPlazaPostDetailHref(
  scope: UserProfileScope,
  postId: string,
): Href {
  return {
    pathname: `/(tabs)/${scope}/plaza-post-detail` as const,
    params: { id: postId },
  };
}

export function getCircleEditHref(scope: UserProfileScope, circleId: string): Href {
  return {
    pathname: `/(tabs)/${scope}/circle/[id]/edit` as const,
    params: { id: circleId },
  };
}

export function getCirclePostsHref(
  scope: UserProfileScope,
  circleId: string,
  circleName: string,
): Href {
  return {
    pathname: `/(tabs)/${scope}/circle/[id]/posts` as const,
    params: { id: circleId, name: circleName },
  };
}

export function getCircleAdminHref(scope: UserProfileScope, circleId: string): Href {
  return {
    pathname: `/(tabs)/${scope}/circle/[id]/admin` as const,
    params: { id: circleId },
  };
}

export function getCircleInviteHref(
  scope: UserProfileScope,
  circleId: string,
  title: string,
  avatar: string,
  // 圈内角色透传给邀请菜单：菜单据此只对 owner/admin 放行"邀请通讯录好友"
  // （读成员目录），"发送圈子名片"对全体活跃成员开放。
  myRole?: 'OWNER' | 'ADMIN' | 'MEMBER' | null,
): Href {
  return {
    pathname: `/(tabs)/${scope}/circle/[id]/invite` as const,
    params: { id: circleId, title, avatar, ...(myRole ? { myRole } : {}) },
  };
}

export function getCircleShareHref(
  scope: UserProfileScope,
  circleId: string,
  title: string,
  avatar: string,
): Href {
  return {
    pathname: `/(tabs)/${scope}/circle/[id]/share` as const,
    params: { id: circleId, title, avatar },
  };
}

export function getCircleInviteFriendsHref(
  scope: UserProfileScope,
  circleId: string,
  title: string,
): Href {
  return {
    pathname: `/(tabs)/${scope}/circle/[id]/invite-friends` as const,
    params: { id: circleId, title },
  };
}

export function getInvitationDetailHref(
  scope: UserProfileScope,
  invitationId: string,
): Href {
  return {
    pathname: `/(tabs)/${scope}/invitation/[id]` as const,
    params: { id: invitationId },
  };
}

export function getSelectVerifierHref(
  scope: UserProfileScope,
  params: { id: string; circleId: string; circleName: string },
): Href {
  return {
    pathname: `/(tabs)/${scope}/invitation/[id]/select-verifier` as const,
    params,
  };
}

export function getVerificationDetailHref(
  scope: UserProfileScope,
  invitationId: string,
): Href {
  return {
    pathname: `/(tabs)/${scope}/verification/[id]` as const,
    params: { id: invitationId },
  };
}


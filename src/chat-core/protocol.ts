/**
 * 自研聊天线上协议（与 circle_be src/chat/chat.constants.ts + chat.types.ts 镜像）。
 * 事件名与载荷字段是跨仓契约：改动必须两仓同步，
 * test/chat-core-protocol-contract.test.js 在双仓并排检出时会对齐校验。
 */

export const CHAT_WS_PATH = '/chat-ws';

export const CHAT_EVENTS = {
  /** 客户端 → 服务端：发消息（带 ack） */
  send: 'chat:send',
  /** 双向：已读水位（客户端上报带 ack；服务端广播成员推进） */
  read: 'chat:read',
  /** Server expiry update; fetch the revision stream. */
  burnStarted: 'chat:burn_started',
  /** 双向：正在输入 */
  typing: 'chat:typing',
  /** 服务端 → 客户端：新消息 */
  message: 'chat:msg',
  /** 双向：在线状态（客户端带 ack 查询；服务端上下线广播） */
  presence: 'chat:presence',
  /** 服务端 → 客户端（个人房定向）：本人的会话成员关系变化 */
  conversation: 'chat:conversation',
  /** 双向：消息撤回（客户端带 ack 发起；服务端广播到会话房） */
  revoke: 'chat:revoke',
  /** 双向：送达水位（客户端收到 chat:msg 后上报，无 ack；服务端广播推进） */
  delivered: 'chat:delivered',
  /** 双向：表情回应（客户端带 ack；服务端广播到会话房） */
  reaction: 'chat:reaction',
  /** 双向：消息编辑（客户端带 ack；服务端广播到会话房） */
  edit: 'chat:edit',
  /** 服务端 → 客户端：私聊任一方清空后，双方设备同步清空到该水位 */
  historyCleared: 'chat:history_cleared',
  /** 服务端 → 客户端（在座成员个人房）：阅后即焚到期消息的墓碑已提交，删本地副本 */
  burnedMessages: 'chat:burned_messages',
  /**
   * 客户端 → 服务端：App 退到后台 / 回到前台。连接不断，但后台连接收不到投递，
   * 服务端推送据此把这台设备当离线。握手 auth.appState 带同样的初始状态。
   */
  background: 'chat:background',
  foreground: 'chat:foreground',
  /** 服务端 → 客户端：access token 到期，紧接着断开。收到后刷新 token 再连。 */
  sessionExpired: 'chat:session_expired',
} as const;

export interface ChatSendPayload {
  conversationId: string;
  type: string;
  content: Record<string, unknown>;
  /** 客户端生成的幂等键（deliveryId）：断线重发同一 d，服务端撞库去重。 */
  d: string;
  replyToId?: string;
  /** 媒体转发源消息；服务端重新校验可见性并复制对象。 */
  forwardFromMessageId?: string;
}

export interface ChatReadPayload {
  conversationId: string;
  height: number;
}

export interface ChatSendAckOk {
  ok: true;
  messageId: string;
  height: number;
  d: string;
}

export interface ChatAckError {
  ok: false;
  /** circle_be ChatErrorCode 字符串码（serverErrors.<code> 词表键）。 */
  code: string;
  message?: string;
}

export type ChatSendAck = ChatSendAckOk | ChatAckError;
export type ChatReadAck = { ok: true } | ChatAckError;

export interface ChatSenderInfo {
  id: string;
  nickname: string;
  avatarUrl: string | null;
  /**
   * 发送者在**这个会话**里的群昵称(ChatMember.alias,对全群可见);
   * null/缺省 = 用账号昵称。只有在会话上下文里解析出来的发送者才带值
   * (气泡 / 群日志 / 系统提示),单聊对端与跨会话的引用快照一律为 null。
   *
   * 气泡上方的名字不能只靠成员表:「是否显示群成员」关掉后普通成员根本拉不到
   * 目录,名字就会退回账号昵称 —— 群里所有人看到的明明是群昵称。
   * 可选是为了兼容还没升级的后端。
   */
  alias?: string | null;
}

/** 被引用消息的只读快照（G-09 真引用），服务端读路径批量附带。 */
export interface ChatReplyToSnapshot {
  id: string;
  height: number;
  senderNickname: string;
  type: string;
  /** 服务端生成的短摘要；原消息已撤回时为空串。 */
  preview: string;
  revoked: boolean;
}

/** chat:revoke 客户端载荷（带 ack）。 */
export interface ChatRevokePayload {
  conversationId: string;
  messageId: string;
}

/** chat:revoke 服务端广播。 */
export interface ChatRevokeBroadcast {
  conversationId: string;
  messageId: string;
  revokedBy: string;
  /** 被撤消息的位置与作者：本机没加载过它时，据此判断要不要从未读里扣掉。可选兼容老后端。 */
  height?: number;
  senderId?: string | null;
  /** 撤回后消息的 revision（推进同步游标）。可选兼容老后端。 */
  revision?: number;
}

/** chat:delivered 服务端广播（C→S 上报为 {conversationId, height}）。 */
export interface ChatDeliveredBroadcast {
  conversationId: string;
  userId: string;
  height: number;
}

/** chat:reaction 双向载荷（广播多带 userId）。 */
export interface ChatReactionBroadcast {
  conversationId: string;
  messageId: string;
  emoji: string;
  op: 'add' | 'remove';
  userId: string;
  /** 这次回应变动给消息分配的 revision。可选兼容老后端。 */
  revision?: number;
}

/** chat:edit 服务端广播。 */
export interface ChatEditBroadcast {
  conversationId: string;
  messageId: string;
  content: Record<string, unknown>;
  editedAt: string;
  /** 编辑后消息的 revision。可选兼容老后端。 */
  revision?: number;
}

/** 消息上的表情回应聚合（服务端读路径批量附带）。 */
export interface ChatReactionSummary {
  emoji: string;
  userIds: string[];
}

export interface ChatMessageDto {
  id: string;
  conversationId: string;
  /** 会话内单调递增序号；排序 / 已读水位 / 补拉共用坐标系。本地乐观消息为 0。 */
  height: number;
  type: string;
  content: Record<string, unknown>;
  sender: ChatSenderInfo | null;
  replyToId: string | null;
  /** 被引用消息快照（原消息被物理删除时缺省，回落 content.quotedText）。 */
  replyTo?: ChatReplyToSnapshot;
  /** 撤回时间（ISO）；未撤回为 null/缺省。撤回消息仍占 height，content 为空对象。 */
  revokedAt?: string | null;
  revokedBy?: string | null;
  /** 焚毁墓碑：只出现在增量同步里，正文恒为空，收到就删本地副本。 */
  deleted?: boolean;
  /**
   * 这条消息最近一次可见变更占用的会话序号（新消息、撤回、编辑、回应、焚毁都会换号）。
   * 合并时拿它判新旧：旧快照不能把新状态盖回去。本地乐观消息与老后端缺省。
   */
  revision?: number;
  /** 编辑时间（ISO）；未编辑缺省。height 不变。 */
  editedAt?: string | null;
  /** 表情回应聚合；无回应缺省。 */
  reactions?: ChatReactionSummary[];
  /** 发送者首次发送时确定的时长；媒体缓存/转发限制逐条读取，不继承查看者设置。 */
  burnDurationSec?: number | null;
  /** 服务端固定的到期时间；单聊首次已读前为 null，是否启用由 burnDurationSec 判断。 */
  burnExpiresAt?: string | null;
  /** 幂等键：本地乐观消息靠它与服务端回执/广播对账替换。 */
  d: string | null;
  createdAt: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): boolean {
  return typeof value === 'string' && value.length > 0;
}

/**
 * sender 可以是 null,但**不能缺**。
 *
 * null 是后端的正常输出:系统消息没有发送者,普通消息的发送者也可能已注销
 * (`senders.get(id) ?? null`)—— 所以不能按「非系统消息必须有 sender」去卡,
 * 那会把注销用户发过的历史消息整条丢掉。
 *
 * 缺字段则一定是畸形载荷:后端 toMessageDto 永远显式写 sender 这个键。
 * 原来把 undefined 也放行了,而一条没有 sender 的普通消息进 store 之后,
 * 「这是不是我自己发的回声」判不出来 —— 自己发的会被当成对方来的,
 * 多加一次未读、还弹一条前台横幅。
 */
function isValidSender(value: unknown): boolean {
  if (value === null) return true;
  if (value === undefined) return false;
  if (!isPlainObject(value)) return false;
  return (
    isNonEmptyString(value['id']) &&
    typeof value['nickname'] === 'string' &&
    (value['avatarUrl'] === null ||
      value['avatarUrl'] === undefined ||
      typeof value['avatarUrl'] === 'string') &&
    // alias 会被显示名解析 trim(),非字符串的话崩在渲染期(分发器 try/catch 之外)。
    (value['alias'] === null ||
      value['alias'] === undefined ||
      typeof value['alias'] === 'string')
  );
}

/**
 * chat:msg 载荷的运行时校验。
 *
 * 分发器原来只看两个 id 就往 store 里写,于是 content 为 null、height 非法、
 * sender 形状错、createdAt 不可解析的载荷都会被原样落库。最典型的一条:
 * 一个 content=null 的文本消息进了 store,之后 MessagesScreen 渲染时
 * getChatMessagePreview 里 `message.content['text']` 抛异常 —— 那已经在
 * 分发器的 try/catch 之外了,一条畸形广播就能让消息页每次进都白屏。
 *
 * 校验的严格程度按「渲染路径会不会因此炸」来定:
 * - id/conversationId/type/content/height/createdAt 必须可用,缺一不可;
 * - sender 允许为 null(系统消息),但给了就必须是完整形状;
 * - replyToId/d 允许缺省(服务端可能省略 null),类型错才拒。
 */
export function isChatMessageDto(value: unknown): value is ChatMessageDto {
  if (!isPlainObject(value)) return false;
  if (!isNonEmptyString(value['id'])) return false;
  if (!isNonEmptyString(value['conversationId'])) return false;
  if (!isNonEmptyString(value['type'])) return false;
  if (!isPlainObject(value['content'])) return false;
  const height = value['height'];
  if (typeof height !== 'number' || !Number.isInteger(height) || height < 0) {
    return false;
  }
  // 时间参与排序与分组;不可解析的话日期分隔线与「昨天」判定会算出 NaN。
  const createdAt = value['createdAt'];
  if (typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt))) {
    return false;
  }
  if (!isValidSender(value['sender'])) return false;
  const replyToId = value['replyToId'];
  if (replyToId !== null && replyToId !== undefined && typeof replyToId !== 'string') {
    return false;
  }
  const d = value['d'];
  if (d !== null && d !== undefined && typeof d !== 'string') return false;
  if (!isValidReactions(value['reactions'])) return false;
  if (!isValidReplySnapshot(value['replyTo'])) return false;
  if (!isOptionalTimestamp(value['revokedAt'])) return false;
  if (!isOptionalTimestamp(value['editedAt'])) return false;
  if (!isOptionalTimestamp(value['burnExpiresAt'])) return false;
  const revokedBy = value['revokedBy'];
  if (
    revokedBy !== null &&
    revokedBy !== undefined &&
    typeof revokedBy !== 'string'
  ) {
    return false;
  }
  if (value['deleted'] !== undefined && typeof value['deleted'] !== 'boolean') {
    return false;
  }
  // revision 参与「新旧快照谁赢」的判定;小数/负数/字符串会让合并规则失效。
  const revision = value['revision'];
  if (
    revision !== undefined &&
    (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0)
  ) {
    return false;
  }
  return true;
}

/**
 * 后来加的这几个可选字段一个都没校验过,而它们都在渲染路径上被直接解引用:
 * `reactions: [{ emoji: '👍', userIds: null }]` 这样的载荷能一路存进 store,
 * 然后在 mapChatMessageDtoToUI 读 `r.userIds.length` 时把会话页整个炸掉。
 */
function isValidReactions(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (!Array.isArray(value)) return false;
  return value.every(
    (entry) =>
      isPlainObject(entry) &&
      isNonEmptyString(entry['emoji']) &&
      Array.isArray(entry['userIds']) &&
      (entry['userIds'] as unknown[]).every((id) => typeof id === 'string'),
  );
}

function isValidReplySnapshot(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (!isPlainObject(value)) return false;
  const height = value['height'];
  return (
    isNonEmptyString(value['id']) &&
    typeof height === 'number' &&
    Number.isInteger(height) &&
    height >= 0 &&
    typeof value['senderNickname'] === 'string' &&
    typeof value['type'] === 'string' &&
    typeof value['preview'] === 'string' &&
    typeof value['revoked'] === 'boolean'
  );
}

function isOptionalTimestamp(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

export interface ChatReadBroadcast {
  conversationId: string;
  userId: string;
  height: number;
}

/** 清空聊天记录广播：全员清空发会话房；只清自己发本人个人房（同步本人其它设备）。 */
export interface ChatHistoryClearedBroadcast {
  conversationId: string;
  clearedBeforeHeight: number;
  clearedBy: string;
}

/** 阅后即焚到期消息删除通知，按会话成员个人房定向广播。 */
export interface ChatBurnedMessagesBroadcast {
  conversationId: string;
  messageIds: string[];
  /** 与 messageIds 一一对应的 revision。可选兼容老后端。 */
  revisions?: number[];
}

/**
 * chat:conversation 的变化种类（镜像 circle_be chat.types.ts）:
 * joined=入座 / left=本人主动退出 / removed=被移出·解散·停用 / updated=预留。
 */
export type ChatConversationChangeKind =
  | 'joined'
  | 'left'
  | 'removed'
  | 'updated';

/** chat:conversation 服务端定向下发:接收者本人的会话成员关系变化。 */
export interface ChatConversationBroadcast {
  kind: ChatConversationChangeKind;
  conversationId: string;
  userId: string;
  /** 只跟 removed 一起出现:群(圈子)被解散。老后端不带,按「被移出」提示。 */
  reason?: 'dissolved';
}

export interface ChatTypingBroadcast {
  conversationId: string;
  userId: string;
}

/**
 * 增量同步(REST GET /chat/conversations/:id/sync)。镜像 circle_be 的 ChatSyncPageDto。
 *
 * 回 (afterRevision, throughRevision] 里变过的消息的当前状态;墓碑带 deleted:true、
 * 正文为空。游标只按扫描进度前进,与可见性无关。
 */
export interface ChatSyncPageDto {
  messages: ChatMessageDto[];
  /** 下一次请求的 afterRevision。 */
  nextRevision: number;
  /** 请求时会话已提交的最高 revision。 */
  throughRevision: number;
  hasMore: boolean;
  /** 游标比服务端序号还新(库被恢复过):丢掉这个会话的缓存,从最新一页重来。 */
  resetRequired: boolean;
  /** 本人已读水位(只前进合并)。 */
  readHeight: number;
  /** 本人视角的清空水位:水位之下的本地缓存要删掉。 */
  clearedBeforeHeight: number;
}

/** 历史分页(REST GET /chat/conversations/:id/messages)。 */
export interface ChatHistoryPageDto {
  messages: ChatMessageDto[];
  /** 继续向前翻页的 beforeHeight;没有更早消息时为 null。 */
  nextBeforeHeight: number | null;
  /** afterHeight 增量补拉的续拉游标;已追平为 null(仅 afterHeight 查询返回)。 */
  nextAfterHeight?: number | null;
}

/**
 * chat:presence 客户端查询载荷。detail=true 时 ack 回 {[userId]: ChatPresenceDetail};
 * 旧服务端不认 detail,仍回 {[userId]: boolean} —— 两种形状 socket-manager 都收。
 */
export interface ChatPresenceQuery {
  userIds: string[];
  detail?: boolean;
}

export interface ChatPresenceDetail {
  online: boolean;
  /** 最近在线时刻(ISO);在线为 null,服务端没记录过也为 null。 */
  lastSeenAt: string | null;
}

/**
 * detail 查询的 ack:被请求的每个 userId 都有条目,值为 null = 不可见
 * (对方关了「显示在线时间」、互相拉黑、或与本人不同处任何会话)。
 * 整个 ack 是空对象 = 服务端这次没答上来(限流/出错),不是「都不可见」。
 */
export type ChatPresenceDetailAck = Record<string, ChatPresenceDetail | null>;

/** chat:presence 服务端广播。镜像 circle_be chat.types.ts 的 ChatPresenceBroadcast。 */
export interface ChatPresenceBroadcast {
  userId: string;
  online: boolean;
  /** 下线时刻(ISO)。在线广播与旧版服务端不带这一项。 */
  lastSeenAt?: string | null;
  /** 对方刚关掉「显示在线时间」:忘掉此人,界面回到「未知」而不是「离线」。 */
  hidden?: boolean;
}

const CHAT_CONVERSATION_CHANGE_KINDS = new Set<ChatConversationChangeKind>([
  'joined',
  'left',
  'removed',
  'updated',
]);

function isSafeHeight(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isNonEmptyStringValue(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

export function isChatReadBroadcast(value: unknown): value is ChatReadBroadcast {
  return (
    isPlainObject(value) &&
    isNonEmptyStringValue(value.conversationId) &&
    isNonEmptyStringValue(value.userId) &&
    isSafeHeight(value.height)
  );
}

export function isChatHistoryClearedBroadcast(
  value: unknown,
): value is ChatHistoryClearedBroadcast {
  return (
    isPlainObject(value) &&
    isNonEmptyStringValue(value.conversationId) &&
    isNonEmptyStringValue(value.clearedBy) &&
    isSafeHeight(value.clearedBeforeHeight)
  );
}

export function isChatBurnedMessagesBroadcast(
  value: unknown,
): value is ChatBurnedMessagesBroadcast {
  return (
    isPlainObject(value) &&
    isNonEmptyStringValue(value.conversationId) &&
    Array.isArray(value.messageIds) &&
    value.messageIds.length > 0 &&
    value.messageIds.length <= 500 &&
    value.messageIds.every(isNonEmptyStringValue) &&
    (value.revisions === undefined ||
      (Array.isArray(value.revisions) &&
        value.revisions.length === value.messageIds.length &&
        value.revisions.every((revision) =>
          typeof revision === 'number' && Number.isSafeInteger(revision) && revision >= 0,
        )))
  );
}

export function isChatBurnStartedBroadcast(
  value: unknown,
): value is { conversationId: string; revision: number } {
  return (
    isPlainObject(value) &&
    isNonEmptyStringValue(value.conversationId) &&
    typeof value.revision === 'number' &&
    Number.isSafeInteger(value.revision) &&
    value.revision > 0
  );
}

export function isChatPresenceBroadcast(value: unknown): value is ChatPresenceBroadcast {
  return (
    isPlainObject(value) &&
    isNonEmptyStringValue(value.userId) &&
    typeof value.online === 'boolean' &&
    (value.lastSeenAt === undefined || value.lastSeenAt === null || isOptionalTimestamp(value.lastSeenAt)) &&
    (value.hidden === undefined || typeof value.hidden === 'boolean')
  );
}

export function isChatTypingBroadcast(value: unknown): value is ChatTypingBroadcast {
  return (
    isPlainObject(value) &&
    isNonEmptyStringValue(value.conversationId) &&
    isNonEmptyStringValue(value.userId)
  );
}

export function isChatDeliveredBroadcast(value: unknown): value is ChatDeliveredBroadcast {
  return (
    isPlainObject(value) &&
    isNonEmptyStringValue(value.conversationId) &&
    isNonEmptyStringValue(value.userId) &&
    isSafeHeight(value.height)
  );
}

export function isChatReactionBroadcast(value: unknown): value is ChatReactionBroadcast {
  return (
    isPlainObject(value) &&
    isNonEmptyStringValue(value.conversationId) &&
    isNonEmptyStringValue(value.messageId) &&
    isNonEmptyStringValue(value.emoji) &&
    isNonEmptyStringValue(value.userId) &&
    (value.op === 'add' || value.op === 'remove') &&
    (value.revision === undefined ||
      (typeof value.revision === 'number' && Number.isSafeInteger(value.revision) && value.revision >= 0))
  );
}

export function isChatEditBroadcast(value: unknown): value is ChatEditBroadcast {
  return (
    isPlainObject(value) &&
    isNonEmptyStringValue(value.conversationId) &&
    isNonEmptyStringValue(value.messageId) &&
    isPlainObject(value.content) &&
    isOptionalTimestamp(value.editedAt) &&
    typeof value.editedAt === 'string' &&
    (value.revision === undefined ||
      (typeof value.revision === 'number' && Number.isSafeInteger(value.revision) && value.revision >= 0))
  );
}

export function isChatRevokeBroadcast(value: unknown): value is ChatRevokeBroadcast {
  return (
    isPlainObject(value) &&
    isNonEmptyStringValue(value.conversationId) &&
    isNonEmptyStringValue(value.messageId) &&
    isNonEmptyStringValue(value.revokedBy) &&
    (value.height === undefined || isSafeHeight(value.height)) &&
    (value.senderId === undefined || value.senderId === null || typeof value.senderId === 'string') &&
    (value.revision === undefined ||
      (typeof value.revision === 'number' && Number.isSafeInteger(value.revision) && value.revision >= 0))
  );
}

export function isChatConversationBroadcast(
  value: unknown,
): value is ChatConversationBroadcast {
  return (
    isPlainObject(value) &&
    isNonEmptyStringValue(value.conversationId) &&
    isNonEmptyStringValue(value.userId) &&
    typeof value.kind === 'string' &&
    CHAT_CONVERSATION_CHANGE_KINDS.has(value.kind as ChatConversationChangeKind)
  );
}

/** 会话成员(GET /chat/conversations/:id/members);role 仅 GROUP 有值。 */
export interface ChatMemberDto {
  userId: string;
  nickname: string;
  /** 本人在该群设的群昵称(群备注),对全群可见;缺省/null = 用账号昵称。 */
  alias?: string | null;
  avatarUrl: string | null;
  /** 群角色:圈子群来自 CircleMember;独立群聊 = ownerId / 座位上的管理员标记。 */
  role: 'OWNER' | 'ADMIN' | 'MEMBER' | null;
  /** 禁言中(不能发言;与免打扰无关)。可选兼容老后端。 */
  silenced?: boolean;
  /** 禁言到期时刻;silenced 且为 null = 直到解除。 */
  silencedUntil?: string | null;
}

/** 群主/管理员一行(GET /chat/conversations/:id/managers);只含仍在群里的人。 */
export interface ChatGroupManagerDto {
  userId: string;
  role: 'OWNER' | 'ADMIN';
}

/** 群策略开关(PATCH /chat/conversations/:id/policies;群主/管理员可改)。 */
export interface ChatGroupPoliciesDto {
  /** 普通成员能否拉人进群(圈子群 = Circle.memberCanInvite)。 */
  memberCanInvite: boolean;
  /** 群二维码能否入群。 */
  qrJoinEnabled: boolean;
  cardJoinEnabled?: boolean;
  joinApprovalRequired?: boolean;
  /** 普通成员能否看到群成员名单本身。 */
  membersCanViewRoster: boolean;
  /** 普通成员能否从群里打开其他成员资料。 */
  membersCanViewProfiles: boolean;
  /** 普通成员能否通过群加其他成员为好友。 */
  membersCanAddFriends: boolean;
}

/** 关键词自动回复一条:成员消息含 keyword 时群主身份回复 replyText。 */
export interface ChatGroupAutoReplyRuleDto {
  id: string;
  keyword: string;
  replyText: string;
}

/** 群自动消息设置(GET/PUT /chat/conversations/:id/auto-messages*;群主/管理员)。 */
export interface ChatGroupAutoMessagesDto {
  /** 入群欢迎语;空串 = 关闭。 */
  welcomeText: string;
  autoReplies: ChatGroupAutoReplyRuleDto[];
  replyRevision: string;
}

/** 禁言/解除禁言的响应:目标成员的最新禁言状态。 */
export interface ChatMemberSilenceDto {
  userId: string;
  silenced: boolean;
  silencedUntil: string | null;
}

/** 「长期未登录」可选天数,与后端 ABNORMAL_INACTIVE_DAY_OPTIONS 逐值镜像(契约测试守住)。 */
export const ABNORMAL_INACTIVE_DAY_OPTIONS = [7, 30, 90] as const;
export type AbnormalInactiveDays = (typeof ABNORMAL_INACTIVE_DAY_OPTIONS)[number];
export type ChatAbnormalMemberReason = 'INACTIVE' | 'LOW_CREDIT';

/** 异常成员一行(GET /chat/conversations/:id/abnormal-members):只有判定结果,展示信息用成员目录补。 */
export interface ChatAbnormalMemberDto {
  userId: string;
  reasons: ChatAbnormalMemberReason[];
  /** 命中「长期未登录」且有在线记录时的最近在线时刻。 */
  lastActiveAt: string | null;
  /** 命中「信誉值低」时的分数;正常成员的分数不下发。 */
  creditScore: number | null;
}

export interface ChatAbnormalMembersDto {
  inactiveDays: number;
  creditThreshold: number;
  /** 只含本人有权移出的成员(管理员看不到其他管理员/群主)。 */
  members: ChatAbnormalMemberDto[];
}

/**
 * 群事件账本(群日志)的种类 —— 与后端 ChatGroupEventKind 逐项镜像。
 * 未知种类(后端先发新版本)由 groupEventText 兜底成「群聊活动」,不会渲染空行。
 */
export type ChatGroupEventKind =
  | 'group-created'
  | 'member-joined'
  | 'member-left'
  | 'member-removed'
  | 'member-role-changed'
  | 'member-silenced'
  | 'member-unsilenced'
  | 'owner-transferred'
  | 'group-renamed'
  | 'group-notice-updated'
  | 'group-avatar-updated'
  | 'mute-all-changed'
  | 'policy-changed'
  | 'history-cleared'
  | 'admission-reviewed'
  | 'member-banned'
  | 'message-pinned'
  | 'message-unpinned';

/** 群日志一条(GET /chat/conversations/:id/events)。 */
export interface ChatGroupEventDto {
  id: string;
  kind: ChatGroupEventKind | (string & {});
  /** 操作者;null = 系统/圈子对账。已注销账号昵称为空串。 */
  actor: ChatSenderInfo | null;
  /** 受影响成员(进群可多人)。 */
  targets: ChatSenderInfo[];
  /** {name} / {role} / {durationSec} / {via} / {status, source, inviterId, blacklisted}。 */
  payload: Record<string, unknown> | null;
  review?: {
    status: string;
    source: string;
    inviter: ChatSenderInfo | null;
    operator: ChatSenderInfo | null;
    blacklisted: boolean;
  };
  createdAt: string;
}

export interface ChatGroupEventsPageDto {
  events: ChatGroupEventDto[];
  /** 继续向更早翻页的游标;到头为 null。 */
  nextCursor: string | null;
}

export type ChatConversationType = 'DIRECT' | 'GROUP' | 'TEMP' | 'SUPPORT';

/**
 * 会话 id 是不透明的 UUID —— **看 id 判断不出会话类型**。
 *
 * 这里原来有个 `isDirectConversationId()`,断言 1:1 会话 id 形如
 * `direct:<uuid>:<uuid>`。那个断言是错的:后端 `ChatConversation.id` 是
 * `@default(uuid())`,`直连防重键 directKey`(`<low>:<high>`)只做唯一约束、
 * 从不出服务端。于是它对**每一个**真实会话都返回 false,依赖它的分支全是死代码。
 *
 * 需要知道会话类型时,只能读 `ChatConversationDto.type`(即先要有会话元信息);
 * 元信息还没到就等补拉,别从 id 上猜。
 */

export interface ChatCircleInfo {
  id: string;
  name: string;
  avatarUrl: string | null;
}

export interface ChatTempChatInfo {
  id: string;
  title: string;
}

export interface ChatConversationDto {
  id: string;
  type: ChatConversationType;
  peer: ChatSenderInfo | null;
  circleId: string | null;
  /** GROUP 会话的圈子展示信息(群名/群头像);其余类型为 null。 */
  circle: ChatCircleInfo | null;
  /** 独立群聊(GROUP 且 circleId=null)的群名;可选兼容老后端。 */
  name?: string | null;
  /** 独立群聊的群主 userId;可选兼容老后端。 */
  ownerId?: string | null;
  /** TEMP 会话的房间名。可选用于兼容尚未升级的后端。 */
  tempChat?: ChatTempChatInfo | null;
  lastMessage: ChatMessageDto | null;
  unreadCount: number;
  pinned: boolean;
  muted: boolean;
  /** 本人在该会话被禁言(仅 GROUP 会为 true)。可选兼容老后端。 */
  silenced?: boolean;
  /** 本人禁言到期时刻;silenced 且为 null = 直到解除。 */
  silencedUntil?: string | null;
  /** 全员禁言中(仅 GROUP;群主/管理员不受限)。可选兼容老后端。 */
  muteAll?: boolean;
  /** 我给这个群起的备注,只有我看得见;缺省/null = 用群名。 */
  myRemark?: string | null;
  /**
   * 我在这个群里的群昵称(自己座位上的 alias,对全群可见);缺省/null = 用账号昵称。
   *
   * 必须从会话行读,不能从成员目录里捞自己:「是否显示群成员」关掉后普通成员
   * 拿到的是空目录(圈子群跳过 fetch、独立群 403),那时「我的群昵称」会永远
   * 显示未设置、改名 prompt 的默认值也是空的。成员表只当兜底。
   */
  myAlias?: string | null;
  /** 群公告；圈子群由服务端映射圈子简介。 */
  notice?: string | null;
  /** 公告是否在群聊天顶部滚动播报。旧服务端缺省为关闭。 */
  noticePinned?: boolean;
  /** 会话里置顶的消息(所有人可见),最新置顶的在前,最多 5 条(后端 CHAT_PINNED_MESSAGES_MAX);旧服务端没有这个字段。 */
  pinnedMessages?: ChatPinnedMessageDto[];
  /** 独立群聊头像;圈子群走 circle.avatarUrl。 */
  avatarUrl?: string | null;
  /** 独立群聊成员上限;圈子群走圈子详情。 */
  memberLimit?: number | null;
  /** 在座成员数(仅 GROUP);可选兼容还没带这个字段的后端。 */
  memberCount?: number | null;
  /** 本人在该群的角色(仅 GROUP)。 */
  myRole?: 'OWNER' | 'ADMIN' | 'MEMBER' | null;
  /** 群策略开关(仅 GROUP)。 */
  policies?: ChatGroupPoliciesDto | null;
  /** 本人发送的新消息的阅后即焚秒数；null/缺省 = 关。 */
  burnDurationSec?: number | null;
  /** 本人当前发送策略的设置时刻；不改变已发送消息的到期时间。 */
  burnStartedAt?: string | null;
  /**
   * DIRECT 会话对端座位的已读水位；冷启动恢复「已读」用。可选：兼容还没带它的后端。
   */
  peerReadHeight?: number | null;
  /** DIRECT 会话对端的送达水位；离线期间对端的送达推进靠它补回。可选兼容老后端。 */
  peerDeliveredHeight?: number | null;
  /** 本人已读水位：另一台设备读过时本机据此收敛红点（只前进合并）。可选兼容老后端。 */
  readHeight?: number;
  /** 本人视角的清空水位 = max(座位, 会话级)：水位之下的本地缓存要删掉。可选兼容老后端。 */
  clearedBeforeHeight?: number;
  /** 会话当前最高 revision：本地同步游标比它小，这个会话才需要增量同步。可选兼容老后端。 */
  syncRevision?: number;
  lastMessageAt: string | null;
  /**
   * 本人入群时刻（后端 ChatMember.joinedAt）。「新的群组」按它倒序；
   * 可选是为了兼容还没带上这个字段的后端，缺失时回落 lastMessageAt 排序。
   */
  joinedAt?: string | null;
}

/**
 * GET / POST /chat/conversations/:id/burn 的回执：会话级焚毁档位。
 * 不外露对端的全局阅后即焚 —— 那只是对端本人视图上的读过滤，不会烧掉会话
 * 另一方的消息。
 */
export interface ChatBurnPolicyDto {
  burnDurationSec: number | null;
  burnStartedAt: string | null;
}

/**
 * 服务端签发的回执类消息 —— 客户端**不发**这些类型。
 *
 * 它们断言的是已经发生过的服务端事实(钱已划走、某人被邀请当验证人),
 * 后端把它们收在 SERVER_MESSAGE_TYPES 里,客户端发一律被拒。转账卡由
 * CoinService 结算提交后签发,验证卡由 CircleInvitationService 加验证人后签发。
 *
 * 这份清单现在**只剩一个用途**:清理旧版本客户端留在本地 outbox 里的脏条目。
 * 那些版本会把这两类卡当普通消息发,发送必失败、条目就永远留在队列里 ——
 * 而 outbox 回放的自愈判据是「同 d 已确认」,后端那张卡用的却是
 * `gift_card_<id>` / `verification_card_<...>`,两个键永远对不上。结果是每次
 * 冷启动都还原出一张发不出去的幽灵卡,赖在时间线最底下(height=0 排最后),
 * 会话列表还一直挂着「发送失败」前缀。见 socket-manager 的 outbox 回放。
 *
 * 发送路径上已经没有它的位置了(没有任何类型能命中),所以别再往回加排除分支;
 * 装机量里没有旧版本之后,这份清单连同那处清理一起删掉即可。
 */
export const SERVER_COMPENSATED_TYPES = new Set<string>([
  'transfer-card',
  'verification-card',
]);

/** 置顶栏里的一条:点它跳到这条消息。 */
export interface ChatPinnedMessageDto {
  messageId: string;
  height: number;
  preview: string;
  pinnedAt: string;
}

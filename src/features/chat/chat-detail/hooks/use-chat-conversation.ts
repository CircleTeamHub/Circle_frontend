import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useIsFocused } from '@react-navigation/native';
import { resolveChatDetailIdentity } from '@/features/chat/chat-detail-identity';
import { useChatStore } from '@/chat-core/store';
import { useScreenLive } from '@/hooks/use-screen-live';
import { useStoreWhileActive } from '@/hooks/use-store-while-active';
import type { ChatConversationDto, ChatMessageDto } from '@/chat-core/protocol';
import { isGroupManager } from '@/features/chat/group-admin-permissions';
// 消息数据面已切到 chat-core;成员目录 / @ 候选 / 在线状态仍走 OpenIM 双轨
// (OpenIM groupID === circle.id,ID 同值,Phase 3 随成员子系统一起迁)。
import {
  useGroupMemberViewAccess,
} from '@/features/chat/hooks/use-group-member-view-access';
import { allowsMemberProfiles } from '@/features/chat/utils/group-policy';
import { useFriendRemarkStore } from '@/stores/friendRemarkStore';
import { ensureCircleConversation, ensureDirectConversation } from '@/chat-core/client';
import { reportHandledFailure } from '@/observability/report-failure';
import { type TFunction } from 'i18next';
import type { ChatDetailRouteParams, ConversationKind } from '@/features/chat/chat-detail/types';

export interface ChatConversationParams {
  t: TFunction<"translation", undefined>;
  params: ChatDetailRouteParams;
  currentUserID: string | null;
}

function parseNonNegativeRouteNumber(value: string | undefined): number | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

/**
 * 聊天页正在看的是哪个会话、它现在处于什么状态:会话 id 归一与就地解析、单聊/群聊/临时房/独立群,
 * 禁言与全员禁言(输入区是否锁住)、阅后即焚开关、对端已读/送达水位、标题与头像、查看成员资料的权限。
 */
export function useChatConversation({
  t,
  params,
  currentUserID,
}: ChatConversationParams) {
  // 迁移窗口的旧 OpenIM 推送(si_/sg_ 会话 id)会被路由原样带进来,直接拿去
  // 订阅只会得到一个空会话 —— 归一规则连同理由都在 resolveChatDetailIdentity。
  const { conversationID: paramConversationID, sourceID } = useMemo(
    () =>
      resolveChatDetailIdentity({
        conversationID: params.conversationID,
        sourceID: params.sourceID,
        currentUserID,
      }),
    [params.conversationID, params.sourceID, currentUserID],
  );
  // 有些入口（联系人/群聊列表/报名管理等）只传了 sourceID 没传 conversationID，
  // 这里就地解析会话，避免聊天页停在预览占位。IM 未接通时解析失败 → 保持预览。
  const [resolvedConversationID, setResolvedConversationID] =
    useState(paramConversationID);
  const conversationID = paramConversationID || resolvedConversationID;
  // 只按 id 取一次本会话对象,其余字段在渲染时派生。原来十来个选择器各自在每次 store
  // 写入(含「正在输入」「在线」这类高频事件)时把整个会话数组 find 一遍,群一多就是
  // 每次写入上千次比较。会话对象是不可变更新:别的会话变了,这个引用不变。
  const selectConversation = useCallback(
    (state: { conversations: ChatConversationDto[] }) =>
      state.conversations.find((candidate) => candidate.id === conversationID),
    [conversationID],
  );
  // 看不见时（切到别的 tab、上面压着别的页）不跟着本会话的每条消息、回执重渲染，露出来时按最新值取。
  // 已读上报、活跃会话标记按焦点或直接读 store，不受影响。
  const live = useScreenLive();
  const conversation = useStoreWhileActive(useChatStore, selectConversation, live);
  const routeInitialUnreadCount = parseNonNegativeRouteNumber(
    params.initialUnreadCount,
  );
  const routeInitialReadHeight = parseNonNegativeRouteNumber(
    params.initialReadHeight,
  );
  // The conversation row and the local read-watermark map are updated through
  // different async paths. Capture the higher value once at entry so a stale
  // row cannot make messages already read on this device look unread again.
  const selectLocalReadHeight = useCallback(
    (state: { readWatermarks: Record<string, Record<string, number>> }) =>
      (currentUserID && conversationID
        ? state.readWatermarks[conversationID]?.[currentUserID]
        : 0) ?? 0,
    [conversationID, currentUserID],
  );
  const localReadHeight = useStoreWhileActive(useChatStore, selectLocalReadHeight, live);
  const entryUnreadCountRef = useRef<number | null>(routeInitialUnreadCount);
  // 路由带了水位就只信它:消息列表在点击前已取好 max(会话 readHeight, 本机水位),
  // 随后才标已读 —— 首帧这里读到的本机水位已被推到最新一条。再和它取 max,入口水位
  // 就等于最新,找不到未读起点,「未读 N 条」按钮永远不出。不带参数的入口(通知等)
  // 首帧还没标已读,才回落到本机水位。
  const entryReadHeightRef = useRef<number | null>(
    routeInitialReadHeight ?? (localReadHeight > 0 ? localReadHeight : null),
  );
  const [entryUnreadCount, setEntryUnreadCount] = useState<number | null>(
    routeInitialUnreadCount,
  );
  const [entryReadHeight, setEntryReadHeight] = useState<number | null>(
    entryReadHeightRef.current,
  );
  useEffect(() => {
    if (entryUnreadCountRef.current === null && conversation) {
      const value = Math.max(0, conversation.unreadCount);
      entryUnreadCountRef.current = value;
      setEntryUnreadCount(value);
    }
    if (entryReadHeightRef.current === null && conversation) {
      const conversationReadHeight = parseNonNegativeRouteNumber(
        typeof conversation.readHeight === 'number'
          ? String(conversation.readHeight)
          : undefined,
      );
      const value = Math.max(conversationReadHeight ?? 0, localReadHeight);
      entryReadHeightRef.current = value;
      setEntryReadHeight(value);
    }
  }, [conversation, localReadHeight]);
  const storedConversationType = conversation?.type;
  const isAssistantConversation =
    params.conversationKind === 'support' || storedConversationType === 'SUPPORT';
  const isTempChat =
    params.conversationKind === 'temp' || storedConversationType === 'TEMP';
  // 独立群聊(微信群):GROUP 会话但不挂圈子。circleId 从会话缓存读 ——
  // 从消息列表进来时缓存必有;推送冷启动短暂未知时按圈子群处理,
  // 缓存到位后本判定即时翻转。
  const storedCircleId = conversation?.circleId;
  const membersCanViewRoster = conversation?.policies?.membersCanViewRoster ?? null;
  const isStandaloneGroup =
    storedConversationType === 'GROUP' && storedCircleId === null;
  // 本人被禁言(群主/管理员施加):输入区锁住并说明原因,免得每次都撞服务端拒绝。
  // 到期后的禁言服务端读侧已按未禁言返回;缓存里的旧值在这里再兜一次。
  const selfSilencedFlag = Boolean(conversation?.silenced);
  const selfSilencedUntil = conversation?.silencedUntil ?? null;
  const [silenceClock, setSilenceClock] = useState(() => Date.now());
  useEffect(() => {
    if (!selfSilencedFlag || !selfSilencedUntil) return;
    const expiresAt = new Date(selfSilencedUntil).getTime();
    const remaining = expiresAt - Date.now();
    if (!Number.isFinite(remaining) || remaining <= 0) {
      setSilenceClock(Date.now());
      return;
    }
    const timer = setTimeout(() => setSilenceClock(Date.now()), remaining + 1);
    return () => clearTimeout(timer);
  }, [selfSilencedFlag, selfSilencedUntil]);
  const selfSilenced = useMemo(() => {
    if (!selfSilencedFlag) return false;
    if (!selfSilencedUntil) return true;
    const until = new Date(selfSilencedUntil).getTime();
    return Number.isNaN(until) || until > silenceClock;
  }, [selfSilencedFlag, selfSilencedUntil, silenceClock]);
  // 全员禁言:群主/管理员豁免,其余人和被单独禁言一样锁输入区。
  // myRole 缺省(老后端)时按普通成员处理 —— 服务端照样会拒,提前锁住不会更糟。
  const groupMuteAllActive =
    Boolean(conversation?.muteAll) && !isGroupManager(conversation?.myRole ?? null);
  // 输入区是否锁住:被单独禁言,或全员禁言且自己不是管理员。
  const composerLocked = selfSilenced || groupMuteAllActive;
  const viewerSelfDestructSec = useChatStore(
    (state) => state.viewerSelfDestructSec,
  );
  const viewerSelfDestructStartedAt = useChatStore(
    (state) => state.viewerSelfDestructStartedAt,
  );
  const storeUserId = useChatStore((state) => state.currentUserId);
  const conversationBurnDurationSec = conversation?.burnDurationSec ?? 0;
  const selfDestructEnabled =
    viewerSelfDestructSec > 0 || conversationBurnDurationSec > 0;
  // 本人的发送策略用于设置/提示；转发、收藏和媒体缓存按每条消息的时长判定。
  const conversationBurnEnabled = conversationBurnDurationSec > 0;
  // 「这张图片能不能落盘」的策略指纹:账号、查看者全局阅后即焚(何时开的)、本会话
  // 焚毁(何时开的)。跨冷启动稳定,只在策略真的变了时才变 —— 图片气泡按它记
  // 「这个策略下清过磁盘缓存」,不能拿每次启动都从 0 重数的 selfDestructPolicyEpoch。
  const selfDestructCacheKey = (() => {
    const viewer =
      viewerSelfDestructSec > 0 ? `on@${viewerSelfDestructStartedAt ?? ''}` : 'off';
    const burn =
      conversationBurnDurationSec > 0
        ? `on@${conversation?.burnStartedAt ?? ''}`
        : 'off';
    return `${storeUserId ?? ''}|viewer:${viewer}|burn:${conversationID}@${burn}`;
  })();
  const [remoteBurnPolicy, setRemoteBurnPolicy] = useState<{
    burnDurationSec: number | null;
    burnStartedAt: string | null;
  } | null>(null);
  // 只订阅当前会话的消息切片，而非整个 messagesByConversation map。
  // 其他会话来消息时 ingestMessages 会新建顶层对象，但本会话的数组引用不变，
  // zustand 的 Object.is 相等判断因此不会触发本页重渲染——这是聊天页最大的流畅提升。
  const selectConversationMessages = useCallback(
    (state: { messagesByConversation: Record<string, ChatMessageDto[]> }) =>
      state.messagesByConversation[conversationID],
    [conversationID],
  );
  const conversationMessages = useStoreWhileActive(useChatStore, selectConversationMessages, live);
  const peerWatermarkID = params.conversationType !== 'group' ? sourceID : '';
  // 对端已读水位(单聊「已读」标记):服务端 chat:read 广播驱动。
  const selectPeerReadHeight = useCallback(
    (state: { readWatermarks: Record<string, Record<string, number>> }) =>
      peerWatermarkID ? (state.readWatermarks[conversationID]?.[peerWatermarkID] ?? 0) : 0,
    [conversationID, peerWatermarkID],
  );
  const peerReadHeight = useStoreWhileActive(useChatStore, selectPeerReadHeight, live);
  // 对端送达水位(单聊「已送达」标记,G-07):chat:delivered 广播驱动。
  const selectPeerDeliveredHeight = useCallback(
    (state: { deliveredWatermarks: Record<string, Record<string, number>> }) =>
      peerWatermarkID ? (state.deliveredWatermarks[conversationID]?.[peerWatermarkID] ?? 0) : 0,
    [conversationID, peerWatermarkID],
  );
  const peerDeliveredHeight = useStoreWhileActive(useChatStore, selectPeerDeliveredHeight, live);
  const paramTitle =
    typeof params.title === 'string'
      ? params.title
      : t('chat.detail.title', { defaultValue: '聊天详情' });
  const conversationType: ConversationKind =
    params.conversationType === 'group' ? 'group' : 'single';
  const isGroupChat = conversationType === 'group';

  // 权限重查只在页面在前台时兜底轮询,角色变了立刻重查(见 useGroupMemberViewAccess)。
  const isFocused = useIsFocused();
  const cachedRole = conversation?.myRole ?? null;
  const {
    canViewMembers: canViewCircleMembers,
    revalidate: revalidateCircleMemberAccess,
  } = useGroupMemberViewAccess({
      // 独立群聊的 sourceID 是会话 id 而非圈子 id,绝不能拿去请求 /circle/:id。
      enabled: isGroupChat && !isTempChat && !isStandaloneGroup,
      groupID: sourceID,
      currentUserID,
      membersCanViewRoster,
      active: isFocused,
      roleHint: cachedRole,
    });
  // TEMP 不是圈子，不得拿 tmp... groupId 请求 /circle/:uuid。临时房成员目录本身
  // 由 /chat/conversations/:id/members 的座位校验保护，房内成员可直接使用。
  // 独立群聊同理;圈子群由活体角色与「显示群成员」策略共同决定。
  const canViewGroupMemberProfiles =
    isTempChat || isStandaloneGroup || canViewCircleMembers;
  // 「成员可查看他人资料」:三张屏共用 allowsMemberProfiles(群主/管理员豁免;
  // 策略缺省=老后端,按开放处理)。
  const canViewMemberProfilesByPolicy = allowsMemberProfiles({
    role: conversation?.myRole,
    policies: conversation?.policies,
  });
  const revalidateMemberViewAccess = useCallback(
    () =>
      isTempChat || isStandaloneGroup
        ? Promise.resolve(true)
        : revalidateCircleMemberAccess(),
    [isTempChat, isStandaloneGroup, revalidateCircleMemberAccess],
  );

  // 单聊标题响应式吃备注覆盖：用户在资料页改备注后即时刷新（参数仅作初始快照）。
  // 非空覆盖 → 用备注；空串（备注被清除）→ 回退到参数快照；未改过 → 用参数快照。
  // 群聊标题不是好友备注，保持参数原值。
  const remarkOverride = useFriendRemarkStore((state) =>
    isGroupChat ? undefined : state.remarks[sourceID],
  );
  const conversationTitle = remarkOverride
    ? remarkOverride.remark ?? remarkOverride.fallbackName ?? paramTitle
    : paramTitle;
  const avatarUrl =
    typeof params.avatarUrl === 'string' ? params.avatarUrl : undefined;
  const searchedMsgID =
    typeof params.searchedMsgID === 'string' ? params.searchedMsgID : '';
  const isPreviewMode = !conversationID;

  // 入口只给了 sourceID 时，就地把会话解析出来（单聊按对端 userID、群聊按圈子 id）。
  // 独立群聊的 sourceID 就是会话 id,没有「按圈子 get-or-create」一说 —— 它的
  // 入口(消息列表/推送)都带 conversationID,走不到这里。
  useEffect(() => {
    if (paramConversationID || !sourceID || isTempChat || isStandaloneGroup)
      return;
    let cancelled = false;
    (async () => {
      try {
        const conv = isGroupChat
          ? await ensureCircleConversation(sourceID)
          : await ensureDirectConversation(sourceID);
        if (!cancelled) setResolvedConversationID(conv.conversationID);
      } catch (error) {
        // 未连通等：保持预览模式，不阻断页面。
        reportHandledFailure('chatDetail', 'resolveConversation', error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [paramConversationID, sourceID, isGroupChat, isTempChat, isStandaloneGroup]);

  return {
    sourceID,
    conversationID,
    isTempChat,
    isAssistantConversation,
    selfSilencedUntil,
    selfSilenced,
    composerLocked,
    selfDestructEnabled,
    conversationBurnEnabled,
    conversationBurnDurationSec,
    selfDestructCacheKey,
    viewerSelfDestructSec,
    remoteBurnPolicy,
    setRemoteBurnPolicy,
    conversationMessages,
    peerReadHeight,
    peerDeliveredHeight,
    conversationType,
    isGroupChat,
    canViewGroupMemberProfiles,
    canViewMemberProfilesByPolicy,
    revalidateMemberViewAccess,
    conversationTitle,
    avatarUrl,
    myGroupAlias: conversation?.myAlias,
    searchedMsgID,
    entryUnreadCount: entryUnreadCount ?? 0,
    entryReadHeight: entryReadHeight ?? 0,
    isPreviewMode,
  };
}

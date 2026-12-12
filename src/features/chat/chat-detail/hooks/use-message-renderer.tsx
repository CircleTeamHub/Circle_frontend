import { useChatStore } from '@/chat-core/store';
import { GroupInvitationBubble } from '@/features/groups/GroupInvitationBubble';
import { useConversationImageViewer } from './use-conversation-image-viewer';
import {
  collectQuoteSources,
  type QuoteSources,
} from '@/features/chat/components/bubbles/quoted-message-block';
import type { NoteCardSection } from '@/features/chat/components/bubbles/note-card-body';
import { getGroupEntryHref } from '@/features/groups/routes';
import { FailedMessageRetry } from '@/features/chat/components/FailedMessageRetry';
import { messageRowKey } from '@/chat-core/local-message-id';
import { useFriendRemarkStore } from '@/stores/friendRemarkStore';
import { memo, type ReactElement, useCallback, useMemo } from 'react';
import { type ChatMessage, type NoteCardData } from '@/types';
import { type GestureResponderEvent, Platform, Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { MemberName } from '@/components/ui/member-name';
import { GroupRoleTag } from '@/features/chat/chat-detail/components/GroupRoleTag';
import type { GroupManagerRoles } from './use-group-manager-roles';
import { chatDetailStyles as s } from '@/features/chat/chat-detail/styles';
import {
  CallRecordBubble,
  CircleCardBubble,
  DatePill,
  FriendCardBubble,
  ImageBubble,
  LocationCard,
  NoteCardBubble,
  PlazaPostCardBubble,
  QrCardBubble,
  ReceivedBubble,
  SentBubble,
  SystemNoticePill,
  TransferCardBubble,
  VerificationCardBubble,
  VideoBubble,
  VoiceBubble,
} from '@/features/chat/components/chat-bubble';
import { useChatRouter } from '@/features/chat/chat-detail/hooks/use-chat-router';
import {
  getCircleDetailHref,
  getInvitationDetailHref,
  getNoteDetailHref,
  getPlazaPostDetailHref,
  getQrLandingHref,
  getVerificationDetailHref,
  type UserProfileScope,
} from '@/features/user/utils/routes';
import { type ThemeColors } from '@/theme';
import type { NoteCardSendSection } from '@/features/chat/chat-detail/hooks/use-note-batch-send';
import { ClearRequestNotice } from '@/features/chat/components/bubbles/clear-request-notice';
import {
  type ChatDetailThemedStyles,
} from '@/features/chat/chat-detail/hooks/use-chat-detail-themed-styles';

interface MessageRowProps {
  item: ChatMessage;
  renderMessage: (item: ChatMessage) => ReactElement | null;
  handleRetryMessage: (message: ChatMessage) => void;
  selectionMode: boolean;
  selected: boolean;
  onToggleSelected: (id: string) => void;
  selectionColor: string;
}

/**
 * 一行消息。按 item 与渲染函数记忆:新消息插到最前面时后面每个单元格的 index 都变,
 * FlatList 的单元格会整体重渲染;挡在这一层,气泡只在自己的消息对象换了时才渲染。
 */
const MessageRow = memo(function MessageRow({
  item,
  renderMessage,
  handleRetryMessage,
  selectionMode,
  selected,
  onToggleSelected,
  selectionColor,
}: MessageRowProps) {
  const content = (
    <FailedMessageRetry message={item} onRetry={handleRetryMessage}>
      {renderMessage(item)}
    </FailedMessageRetry>
  );
  if (!selectionMode || item.type === 'date' || item.type === 'system-notice') return content;
  return (
    <Pressable onPress={() => onToggleSelected(item.id)} accessibilityRole="checkbox" accessibilityLabel={item.text ?? item.time} accessibilityState={{ checked: selected }} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Ionicons name={selected ? 'checkmark-circle' : 'ellipse-outline'} size={24} color={selectionColor} />
      <View pointerEvents="none" style={{ flex: 1 }}>{content}</View>
    </Pressable>
  );
});

export interface MessageRendererParams {
  messages: ChatMessage[];
  handleImageViewed: (messageID: string) => void;
  selectedMessageIds: Set<string> | null;
  handleToggleSelectedMessage: (id: string) => void;
  colors: ThemeColors;
  scope: UserProfileScope;
  conversationID: string;
  groupMemberNames: Record<string, string>;
  /** 群主/管理员 userId → 角色:名字前标【群主】【管理员】。 */
  groupManagerRoles: GroupManagerRoles;
  selfDestructEnabled: boolean;
  selfDestructCacheKey: string;
  isGroupChat: boolean;
  isAssistantConversation?: boolean;
  conversationTitle: string;
  avatarUrl: string | undefined;
  handleOpenMessageSender: (msg: ChatMessage) => Promise<void>;
  onMentionSender?: (message: ChatMessage) => void;
  handleOpenSelfProfile: () => void;
  handleOpenUserCard: (userID: string, nickname?: string) => Promise<void>;
  hideChatAvatar: boolean;
  d: ChatDetailThemedStyles;
  highlightedMessageID: string | null;
  handleQuotePress: (item: ChatMessage) => void;
  selfAvatarUri: string | undefined;
  selfName: string | undefined;
  /** 群聊里自己发的消息也要带名字行:用它查自己的群昵称和群主/管理员身份。 */
  currentUserID: string | null | undefined;
  /** 会话 DTO 上自己的群昵称:null=没设;undefined=老后端没下发，才回落成员表。 */
  myGroupAlias?: string | null;
  handleToggleReaction: (message: ChatMessage, emoji: string) => void;
  getMessageLongPressHandler: (message: ChatMessage) => (event: GestureResponderEvent) => void;
  handleStartCall: () => void;
  handleRetryMessage: (message: ChatMessage) => void;
  /** 卡片下方的「视频 / 展示 / 位置」:以我的名义把这块内容发到当前聊天。 */
  handleSendNoteSection: (note: NoteCardData, section: NoteCardSendSection) => void;
}

/**
 * 消息列表的行渲染(FlatList renderItem):按消息类型选气泡,群聊接收消息带发送者名字,
 * 包一层长按菜单与定位高亮。
 */
export function useMessageRenderer({
  messages,
  handleImageViewed,
  selectedMessageIds,
  handleToggleSelectedMessage,
  colors,
  scope,
  conversationID,
  groupMemberNames,
  groupManagerRoles,
  selfDestructEnabled,
  selfDestructCacheKey,
  isGroupChat,
  isAssistantConversation = false,
  conversationTitle,
  avatarUrl,
  handleOpenMessageSender,
  onMentionSender,
  handleOpenSelfProfile,
  handleOpenUserCard,
  hideChatAvatar,
  d,
  highlightedMessageID,
  handleQuotePress,
  selfAvatarUri,
  selfName,
  currentUserID,
  myGroupAlias,
  handleToggleReaction,
  getMessageLongPressHandler,
  handleStartCall,
  handleRetryMessage,
  handleSendNoteSection,
}: MessageRendererParams) {
  const chatRouter = useChatRouter();
  const { imageViewer, openMedia } = useConversationImageViewer(messages, selfDestructEnabled, selfDestructCacheKey, handleImageViewed);
  /**
   * 点笔记卡片(聊天里那张,或引用块里展开的同一张):整卡 / 「笔记」打开详情,
   * 其余三块直接以我的名义发到当前聊天。来源坐标始终是那条笔记卡片消息本身。
   */
  const openNoteCard = useCallback(
    (message: ChatMessage, note: NoteCardData, section: NoteCardSection | '' = '') => {
      if (section && section !== 'text') {
        handleSendNoteSection(note, section);
        return;
      }
      chatRouter.push(getNoteDetailHref(scope, note.noteId, note.ownerId ?? '', section, {
        conversationId: conversationID, messageId: message.id,
        messageHeight: useChatStore.getState().messagesByConversation[conversationID]
          ?.find((stored) => stored.id === message.id)?.height,
      }));
    },
    [chatRouter, conversationID, handleSendNoteSection, scope],
  );
  // 引用块要原消息的缩略图、标题和整张笔记卡片:经 context 下发,不进 renderMessage 的依赖。
  const quoteSources = useMemo<QuoteSources>(
    () => ({ byId: collectQuoteSources(messages), openMedia, openNoteCard, selfDestructEnabled }),
    [messages, openMedia, openNoteCard, selfDestructEnabled],
  );
  // 群聊接收消息的显示名：本地备注覆盖 > 群成员权威昵称 > 消息自带昵称 > 会话标题。
  // 群成员昵称排在消息自带 senderNickname 之前——后者可能为空而回落成原始 hex id，
  // 成员表里的昵称才是能稳定显示的「对方名字」。
  const allRemarkOverrides = useFriendRemarkStore((state) => state.remarks);
  const receivedDisplayName = useCallback(
    (msg: ChatMessage) => {
      const override = msg.senderID
        ? allRemarkOverrides[msg.senderID]
        : undefined;
      const memberName = msg.senderID
        ? groupMemberNames[msg.senderID]
        : undefined;
      return (
        override?.remark || memberName || msg.senderName || conversationTitle
      );
    },
    [allRemarkOverrides, groupMemberNames, conversationTitle],
  );

  // 群聊头像用发送者本人的（新消息自带最新头像）；单聊沿用会话头像参数。
  const receivedAvatarUri = useCallback(
    (msg: ChatMessage) =>
      isGroupChat ? msg.senderAvatarUrl : (avatarUrl ?? msg.senderAvatarUrl),
    [isGroupChat, avatarUrl],
  );

  const getAvatarLongPressHandler = useCallback((message: ChatMessage) =>
    !message.outgoing && onMentionSender ? () => onMentionSender(message) : undefined,
  [onMentionSender]);

  // 群聊在气泡上方显示发送者名字。接收消息靠 senderID;自己发的消息不带 senderID,
  // 名字取自己的群昵称再回落到账号昵称，右对齐到自己气泡的起点。群昵称以会话 DTO 的
  // myAlias 为准(与聊天信息页同口径):关了「显示群成员」时成员表是空的，取不到自己。
  const selfGroupAlias = myGroupAlias !== undefined
    ? myGroupAlias?.trim()
    : currentUserID ? groupMemberNames[currentUserID] : undefined;
  const selfGroupName = selfGroupAlias || selfName;
  const selfRole = currentUserID ? groupManagerRoles[currentUserID] : undefined;
  const withGroupSenderLabel = useCallback(
    (message: ChatMessage, node: ReactElement): ReactElement => {
      if (!isGroupChat) return node;
      if (message.outgoing) {
        if (!selfGroupName) return node;
        return (
          <View>
            <View
              style={[
                s.senderLabelRow,
                s.senderLabelRowOutgoing,
                hideChatAvatar && s.senderLabelOutgoingWithoutAvatarColumn,
              ]}
            >
              {selfRole ? <GroupRoleTag role={selfRole} /> : null}
              <MemberName
                name={selfGroupName}
                userId={currentUserID ?? undefined}
                style={[s.senderLabel, { color: colors.text }]}
              />
            </View>
            {node}
          </View>
        );
      }
      if (!message.senderID) return node;
      const role = groupManagerRoles[message.senderID];
      return (
        <View>
          <View
            style={[
              s.senderLabelRow,
              hideChatAvatar && s.senderLabelWithoutAvatarColumn,
            ]}
          >
            {role ? <GroupRoleTag role={role} /> : null}
            <MemberName
              name={receivedDisplayName(message)}
              userId={message.senderID}
              style={[s.senderLabel, { color: colors.text }]}
            />
          </View>
          {node}
        </View>
      );
    },
    [
      isGroupChat,
      groupManagerRoles,
      receivedDisplayName,
      colors.text,
      hideChatAvatar,
      selfGroupName,
      selfRole,
      currentUserID,
    ],
  );

  const withMessageActions = useCallback(
    (message: ChatMessage, node: ReactElement) => {
      const openActions = getMessageLongPressHandler(message);
      // 电脑浏览器上用户会右键消息：打开同一个操作菜单，并拦下浏览器自带的右键菜单。
      // 鼠标事件同样带 pageX/pageY，菜单定位在点击处。
      const webContextMenu =
        Platform.OS === 'web'
          ? {
              onContextMenu: (event: GestureResponderEvent & { preventDefault: () => void }) => {
                // 手机网页触摸长按后浏览器还会补发 contextmenu:Pressable 已按长按开过菜单并
                // preventDefault 了,这里跳过,只处理电脑上的鼠标右键。
                if ((event.nativeEvent as { defaultPrevented?: boolean }).defaultPrevented) return;
                event.preventDefault();
                openActions(event);
              },
            }
          : null;
      return (
        <Pressable
          style={
            message.id === highlightedMessageID
              ? [s.targetMessageHighlight, d.targetMessageHighlight]
              : undefined
          }
          onLongPress={openActions}
          delayLongPress={350}
          {...webContextMenu}
        >
          {withGroupSenderLabel(message, node)}
        </Pressable>
      );
    },
    [
      d.targetMessageHighlight,
      getMessageLongPressHandler,
      highlightedMessageID,
      withGroupSenderLabel,
    ],
  );

  // 已经有答复提示的双向清空申请,不再给「同意 / 拒绝」。先算成字符串:每来一条消息
  // messages 都会换,集合若跟着换,行渲染函数就跟着换、所有气泡都要重渲染。
  const answeredClearRequestKey = useMemo(
    () =>
      messages
        .flatMap((message) =>
          message.clearRequestAnswer ? [message.clearRequestAnswer.requestId] : [],
        )
        .join('\n'),
    [messages],
  );
  const answeredClearRequests = useMemo(
    () => new Set(answeredClearRequestKey ? answeredClearRequestKey.split('\n') : []),
    [answeredClearRequestKey],
  );

  const renderMessage = useCallback((item: ChatMessage) => {
    switch (item.type) {
      case 'date': return <DatePill text={item.text ?? ''} />;
      case 'system-notice':
        if (item.clearRequest) {
          return (
            <ClearRequestNotice
              text={item.text ?? ''}
              requestId={item.clearRequest.requestId}
              actionable={!item.clearRequest.fromSelf && !answeredClearRequests.has(item.clearRequest.requestId)}
            />
          );
        }
        return <SystemNoticePill text={item.text ?? ''} />;
      case 'received':
        return withMessageActions(item, (
          <ReceivedBubble
            message={item}
            senderName={receivedDisplayName(item)}
            senderAvatarUri={receivedAvatarUri(item)}
            onAvatarPress={() => handleOpenMessageSender(item)}
            onAvatarLongPress={getAvatarLongPressHandler(item)}
            onQuotePress={
              item.quoteMessageId && !item.quoteRevoked
                ? () => handleQuotePress(item)
                : undefined
            }
            onReactionPress={(emoji) => handleToggleReaction(item, emoji)}
          />
        ));
      case 'sent':
        return withMessageActions(item, (
          <SentBubble
            message={item}
            selfName={selfName}
            selfAvatarUri={selfAvatarUri}
            onAvatarPress={handleOpenSelfProfile}
            hideStatus={isGroupChat || isAssistantConversation}
            onQuotePress={
              item.quoteMessageId && !item.quoteRevoked
                ? () => handleQuotePress(item)
                : undefined
            }
            onReactionPress={(emoji) => handleToggleReaction(item, emoji)}
          />
        ));
      case 'location':
        return withMessageActions(item, (
          <LocationCard
            message={item}
            outgoing={Boolean(item.outgoing)}
            senderName={receivedDisplayName(item)}
            senderAvatarUri={receivedAvatarUri(item)}
            selfName={selfName}
            selfAvatarUri={selfAvatarUri}
            onAvatarPress={item.outgoing ? handleOpenSelfProfile : () => handleOpenMessageSender(item)}
            onAvatarLongPress={getAvatarLongPressHandler(item)}
            onLongPress={getMessageLongPressHandler(item)}
          />
        ));
      case 'image':
        return withMessageActions(item, (
          <ImageBubble
            onImagePress={openMedia}
            message={item}
            outgoing={Boolean(item.outgoing)}
            senderName={receivedDisplayName(item)}
            senderAvatarUri={receivedAvatarUri(item)}
            selfName={selfName}
            selfAvatarUri={selfAvatarUri}
            onAvatarPress={item.outgoing ? handleOpenSelfProfile : () => handleOpenMessageSender(item)}
            onAvatarLongPress={getAvatarLongPressHandler(item)}
            onLongPress={getMessageLongPressHandler(item)}
            hideStatus={isGroupChat || isAssistantConversation}
            selfDestructEnabled={selfDestructEnabled}
            selfDestructCacheKey={selfDestructCacheKey}
          />
        ));
      case 'video':
        return withMessageActions(item, (
          <VideoBubble
            onVideoPress={openMedia}
            message={item}
            outgoing={Boolean(item.outgoing)}
            senderName={receivedDisplayName(item)}
            senderAvatarUri={receivedAvatarUri(item)}
            selfName={selfName}
            selfAvatarUri={selfAvatarUri}
            onAvatarPress={item.outgoing ? handleOpenSelfProfile : () => handleOpenMessageSender(item)}
            onAvatarLongPress={getAvatarLongPressHandler(item)}
            onLongPress={getMessageLongPressHandler(item)}
            hideStatus={isGroupChat || isAssistantConversation}
            selfDestructEnabled={selfDestructEnabled}
            selfDestructCacheKey={selfDestructCacheKey}
          />
        ));
      case 'voice':
        return withMessageActions(item, (
          <VoiceBubble
            message={item}
            outgoing={Boolean(item.outgoing)}
            senderName={receivedDisplayName(item)}
            senderAvatarUri={receivedAvatarUri(item)}
            selfName={selfName}
            selfAvatarUri={selfAvatarUri}
            onAvatarPress={item.outgoing ? handleOpenSelfProfile : () => handleOpenMessageSender(item)}
            onAvatarLongPress={getAvatarLongPressHandler(item)}
            onLongPress={getMessageLongPressHandler(item)}
            hideStatus={isGroupChat || isAssistantConversation}
          />
        ));
      case 'note-card':
        return withMessageActions(item, (
          <NoteCardBubble
            message={item}
            outgoing={Boolean(item.outgoing)}
            senderName={receivedDisplayName(item)}
            senderAvatarUri={receivedAvatarUri(item)}
            selfName={selfName}
            selfAvatarUri={selfAvatarUri}
            onAvatarPress={item.outgoing ? handleOpenSelfProfile : () => handleOpenMessageSender(item)}
            onAvatarLongPress={getAvatarLongPressHandler(item)}
            onLongPress={getMessageLongPressHandler(item)}
            onPress={(note) => openNoteCard(item, note)}
            onSectionPress={(note, section) => openNoteCard(item, note, section)}
            hideStatus={isGroupChat || isAssistantConversation}
          />
        ));
      case 'friend-card':
        return withMessageActions(item, (
          <FriendCardBubble
            message={item}
            outgoing={Boolean(item.outgoing)}
            senderName={receivedDisplayName(item)}
            senderAvatarUri={receivedAvatarUri(item)}
            selfName={selfName}
            selfAvatarUri={selfAvatarUri}
            onAvatarPress={item.outgoing ? handleOpenSelfProfile : () => handleOpenMessageSender(item)}
            onAvatarLongPress={getAvatarLongPressHandler(item)}
            onLongPress={getMessageLongPressHandler(item)}
            onPress={(card) => handleOpenUserCard(card.userID, card.nickname)}
            hideStatus={isGroupChat || isAssistantConversation}
          />
        ));
      case 'group-invitation':
        return withMessageActions(item, (<GroupInvitationBubble message={item} onLongPress={getMessageLongPressHandler(item)} senderName={receivedDisplayName(item)} senderAvatarUri={receivedAvatarUri(item)} selfName={selfName} selfAvatarUri={selfAvatarUri} onPress={(admissionId, circle) => { if (circle) chatRouter.push(getInvitationDetailHref(scope, admissionId)); else chatRouter.push(getGroupEntryHref(scope, { admissionId })); }} />));
      case 'circle-card':
        return withMessageActions(item, (
          <CircleCardBubble
            message={item}
            outgoing={Boolean(item.outgoing)}
            senderName={receivedDisplayName(item)}
            senderAvatarUri={receivedAvatarUri(item)}
            selfName={selfName}
            selfAvatarUri={selfAvatarUri}
            onAvatarPress={item.outgoing ? handleOpenSelfProfile : () => handleOpenMessageSender(item)}
            onAvatarLongPress={getAvatarLongPressHandler(item)}
            onLongPress={getMessageLongPressHandler(item)}
            onPress={(card) =>
              // 在当前栈内打开圈子详情（从哪进从哪出），不跨 tab 压栈。
              chatRouter.push(
                getCircleDetailHref(
                  scope,
                  card.circleId,
                ),
              )
            }
            hideStatus={isGroupChat || isAssistantConversation}
          />
        ));
      case 'qr-card':
        return withMessageActions(item, (
          <QrCardBubble
            message={item}
            outgoing={Boolean(item.outgoing)}
            senderName={receivedDisplayName(item)}
            senderAvatarUri={receivedAvatarUri(item)}
            selfName={selfName}
            selfAvatarUri={selfAvatarUri}
            onAvatarPress={item.outgoing ? handleOpenSelfProfile : () => handleOpenMessageSender(item)}
            onAvatarLongPress={getAvatarLongPressHandler(item)}
            onLongPress={getMessageLongPressHandler(item)}
            // 点卡片 = 扫这张码:走扫码同一条落地页,由落地页按令牌自己判类型与有效性。
            // 进本栈那一份镜像,不能跳顶层 /qr:本页在四个 tab 栈和 (chat) 下都有挂载
            // 点,而落地页自己还要往下跳(看资料 / 加好友 / 进群聊)—— 从顶层进去那些
            // 下一跳只会落回 messages 栈,把用户甩出他出发的 tab,返回也不是上一层。
            // 同理 push 不能改成 replace:顶掉当前页,落地页走完就没有可返回的上一层
            // 了,正是 #202 修掉的那个 bug。
            onPress={(card) => chatRouter.push(getQrLandingHref(scope, card.token))}
            hideStatus={isGroupChat || isAssistantConversation}
          />
        ));
      case 'plaza-post-card':
        return withMessageActions(item, (
          <PlazaPostCardBubble
            message={item}
            outgoing={Boolean(item.outgoing)}
            senderName={receivedDisplayName(item)}
            senderAvatarUri={receivedAvatarUri(item)}
            selfName={selfName}
            selfAvatarUri={selfAvatarUri}
            onAvatarPress={item.outgoing ? handleOpenSelfProfile : () => handleOpenMessageSender(item)}
            onAvatarLongPress={getAvatarLongPressHandler(item)}
            onLongPress={getMessageLongPressHandler(item)}
            onPress={(card) =>
              chatRouter.push(
                getPlazaPostDetailHref(
                  scope,
                  card.postId,
                ),
              )
            }
            hideStatus={isGroupChat || isAssistantConversation}
          />
        ));
      case 'verification-card':
        return withGroupSenderLabel(item,
          <VerificationCardBubble
            message={item}
            outgoing={Boolean(item.outgoing)}
            senderName={receivedDisplayName(item)}
            senderAvatarUri={receivedAvatarUri(item)}
            selfName={selfName}
            selfAvatarUri={selfAvatarUri}
            onAvatarPress={item.outgoing ? handleOpenSelfProfile : () => handleOpenMessageSender(item)}
            onAvatarLongPress={getAvatarLongPressHandler(item)}
            onPress={(card) =>
              chatRouter.push(
                getVerificationDetailHref(
                  scope,
                  card.invitationId,
                ),
              )
            }
            hideStatus={isGroupChat || isAssistantConversation}
          />
        );
      case 'transfer-card':
        return withMessageActions(item, (
          <TransferCardBubble
            message={item}
            outgoing={Boolean(item.outgoing)}
            senderName={receivedDisplayName(item)}
            senderAvatarUri={receivedAvatarUri(item)}
            selfName={selfName}
            selfAvatarUri={selfAvatarUri}
            onAvatarPress={item.outgoing ? handleOpenSelfProfile : () => handleOpenMessageSender(item)}
            onAvatarLongPress={getAvatarLongPressHandler(item)}
            onLongPress={getMessageLongPressHandler(item)}
            hideStatus={isGroupChat || isAssistantConversation}
          />
        ));
      case 'call-record':
        return (
          <CallRecordBubble
            message={item}
            outgoing={Boolean(item.outgoing)}
            senderName={receivedDisplayName(item)}
            senderAvatarUri={receivedAvatarUri(item)}
            selfName={selfName}
            selfAvatarUri={selfAvatarUri}
            onAvatarPress={item.outgoing ? handleOpenSelfProfile : () => handleOpenMessageSender(item)}
            onAvatarLongPress={getAvatarLongPressHandler(item)}
            // 1:1 里点通话记录 = 回拨；群聊回拨走标题栏通话入口，避免误触发全群振铃。
            onCallBack={isGroupChat ? undefined : handleStartCall}
            onLongPress={getMessageLongPressHandler(item)}
            hideStatus={isGroupChat || isAssistantConversation}
          />
        );
      default: return null;
    }
  }, [chatRouter, 
    receivedAvatarUri,
    receivedDisplayName,
    withGroupSenderLabel,
    handleOpenMessageSender,
    openNoteCard,
    answeredClearRequests,
    getAvatarLongPressHandler,
    handleOpenSelfProfile,
    handleOpenUserCard,
    handleQuotePress,
    handleToggleReaction,
    isGroupChat,
    isAssistantConversation,
    selfDestructCacheKey,
    selfDestructEnabled,
    selfAvatarUri,
    selfName,
    scope,
    getMessageLongPressHandler,
    withMessageActions,
    handleStartCall,
    openMedia,
  ]);

  const renderItem = useCallback(
    ({ item }: { item: ChatMessage }) => (
      <MessageRow
        item={item}
        renderMessage={renderMessage}
        handleRetryMessage={handleRetryMessage}
        selectionMode={selectedMessageIds !== null}
        selected={selectedMessageIds?.has(item.id) ?? false}
        onToggleSelected={handleToggleSelectedMessage}
        selectionColor={colors.iconAccent}
      />
    ),
    [renderMessage, handleRetryMessage, selectedMessageIds, handleToggleSelectedMessage, colors.iconAccent],
  );

  return {
    imageViewer,
    quoteSources,
    renderItem,
    keyExtractor: messageRowKey,
  };
}

import {
  View,
  Text,
  StyleSheet,
  Pressable,
  type GestureResponderEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { createContext, useContext } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme, Spacing, Typography, Radius } from '@/theme';
import { Avatar } from '@/components/ui/avatar';
import type { ChatMessage } from '@/types';
import { useAppSettingsStore } from '@/features/profile/store/use-app-settings-store';

export const AVATAR_SIZE = 36;
export const AVATAR_COLUMN_SIZE = 44;
/** 合并头像时的等宽占位：这一条不画头像，但那一列的宽度必须留着。 */
const sAvatar = StyleSheet.create({
  container: {
    width: AVATAR_COLUMN_SIZE,
    height: AVATAR_COLUMN_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mergedPlaceholder: { width: AVATAR_COLUMN_SIZE },
});
/**
 * 聊天页按会话类型算好的「这一页隐藏头像列」。「隐藏聊天头像」只管私聊(设置文案就是
 * 「私聊中不显示……」),群聊要靠头像认人,所以聊天页对群聊传 false。没有 Provider 时
 * (聊天页以外复用气泡的地方)回落到设置项本身。
 */
export const HideChatAvatarContext = createContext<boolean | null>(null);

export const CHAT_CARD_STANDARD_WIDTH = 260;
export const LOCATION_CARD_WIDTH = 248;
export const CHAT_CARD_PADDING_VERTICAL = 10;
export const CHAT_CARD_GAP = 8;

interface MessageAvatarProps {
  message: ChatMessage;
  outgoing: boolean;
  selfName?: string;
  selfAvatarUri?: string;
  senderName?: string;
  senderAvatarUri?: string;
  onPress?: () => void;
}

/**
 * 消息行左/右侧的那颗头像 —— **所有气泡类型必须共用这一个**。
 *
 * 所有消息气泡共用这一颗圆角方形头像，避免不同消息类型产生形状差异。
 */
export const MessageAvatar: React.FC<MessageAvatarProps> = ({
  message,
  outgoing,
  selfName,
  selfAvatarUri,
  senderName,
  senderAvatarUri,
  onPress,
}) => {
  const { t } = useTranslation();
  const hideChatAvatarSetting = useAppSettingsStore(
    (state) => state.settings.hideChatAvatar,
  );
  const hideChatAvatar = useContext(HideChatAvatarContext) ?? hideChatAvatarSetting;
  // 两件事，处理方式相反。
  //
  // 「隐藏聊天头像」是把这一列整个去掉，气泡本来就该左移到贴边。
  //
  // 合并头像只是这一条不画：同一个人连着发的那一串必须仍然对齐在同一条竖线上，
  // 否则第一条缩进、后面几条贴边，一串消息看着像来自两个人。之前两种情况都返回
  // null，行里的头像位和 gap 一起塌掉，而群聊的发送者名字仍按「头像宽 + 间距」
  // 缩进 —— 名字和它自己的气泡对不上。合并时留一个等宽占位。
  if (hideChatAvatar) return null;
  if (message.suppressAvatar) {
    return <View style={sAvatar.mergedPlaceholder} />;
  }
  const avatar = (
    <Avatar
      size={AVATAR_SIZE}
      name={outgoing ? selfName : senderName}
      uri={outgoing ? selfAvatarUri : senderAvatarUri}
    />
  );

  // 头像按钮要有可读的名字，读屏才知道点了会打开谁的资料。
  const accessibilityLabel = outgoing
    ? t('chat.avatarA11y.self', { defaultValue: '查看我的资料' })
    : t('chat.avatarA11y.user', {
        name: senderName ?? '',
        defaultValue: '查看{{name}}的资料',
      });

  return onPress ? (
    <Pressable
      style={sAvatar.container}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
    >
      {avatar}
    </Pressable>
  ) : (
    <View style={sAvatar.container}>{avatar}</View>
  );
};

interface BubbleStatusTextProps {
  message: ChatMessage;
}

/**
 * 自己发出去的消息底下显示状态文字：发送中 / 未读 / 已读 / 发送失败。
 * 接收消息不显示状态。
 */
export const BubbleStatusText: React.FC<BubbleStatusTextProps> = ({ message }) => {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const { sendStatus, isRead } = message;
  let text: string;
  let color = colors.text;
  // 只分「未读 / 已读」两档:发送中、已发送、已送达都算未读。原来四个字样在一两秒内依次跳,
  // 每发一条消息状态字都闪几下。发送失败不是进度状态(旁边有红色重发按钮),文字保留,
  // 免得把没发出去的说成「未读」。
  if (sendStatus === 3) {
    text = t('chat.message.sendFailed', { defaultValue: '发送失败' });
    color = colors.error;
  } else if (isRead) {
    text = t('chat.message.read', { defaultValue: '已读' });
  } else {
    text = t('chat.message.unread', { defaultValue: '未读' });
  }
  return (
    <Text style={{ ...Typography.tinyRegular, color, marginLeft: 4 }}>
      {text}
    </Text>
  );
};

export const sFriendCard = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: Spacing.sm,
  },
  rowOutgoing: { justifyContent: 'flex-end' },
  body: { maxWidth: CHAT_CARD_STANDARD_WIDTH },
  bodyOutgoing: { alignItems: 'flex-end' },
  card: {
    width: CHAT_CARD_STANDARD_WIDTH,
    borderRadius: Radius.md,
    paddingVertical: CHAT_CARD_PADDING_VERTICAL,
    paddingHorizontal: Spacing.md,
    gap: CHAT_CARD_GAP,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: CHAT_CARD_GAP,
  },
  textCol: { flex: 1, gap: 1 },
  nickname: { ...Typography.body, fontWeight: '600' },
  persona: { ...Typography.small, lineHeight: 17 },
  iconsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
  },
  iconChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: Radius.full,
    gap: 4,
  },
  iconImage: {
    width: 14,
    height: 14,
    borderRadius: 7,
  },
  iconLabel: { ...Typography.tiny, fontWeight: '600' },
  divider: { height: StyleSheet.hairlineWidth, marginTop: 2 },
  footer: { ...Typography.tinyRegular, paddingTop: 1 },
  avatarSlot: { paddingBottom: 2 },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    marginTop: Spacing.xs,
  },
});

// 卡片气泡通用外壳样式：左右方向布局、头像位、底部时间/状态行。
// 由 CardBubbleFrame 使用；圈子卡 / 帖子卡 / verification 卡共享同一外壳，
// 只是卡片本体各不相同。
export const sCardFrame = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: Spacing.sm,
  },
  rowOutgoing: { justifyContent: 'flex-end' },
  body: {},
  bodyOutgoing: { alignItems: 'flex-end' },
  avatarSlot: { paddingBottom: 2 },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    marginTop: Spacing.xs,
  },
});

export const sCircleCard = StyleSheet.create({
  body: { maxWidth: CHAT_CARD_STANDARD_WIDTH },
  card: {
    width: CHAT_CARD_STANDARD_WIDTH,
    borderRadius: Radius.md,
    paddingVertical: CHAT_CARD_PADDING_VERTICAL,
    paddingHorizontal: Spacing.md,
    gap: CHAT_CARD_GAP,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: CHAT_CARD_GAP,
  },
  textCol: { flex: 1, gap: 1 },
  nickname: { ...Typography.body, fontWeight: '600' },
  persona: { ...Typography.small, lineHeight: 17 },
  divider: { height: StyleSheet.hairlineWidth, marginTop: 2 },
  media: { alignItems: 'center' },
  footer: { ...Typography.tinyRegular, paddingTop: 1 },
  leadingIcon: {
    width: 48,
    height: 48,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

export interface CardBubbleFrameProps {
  message: ChatMessage;
  outgoing: boolean;
  // 卡片旁的小头像（发送者 / 自己），尺寸 AVATAR_SIZE。
  avatarNode: React.ReactNode;
  onAvatarPress?: () => void;
  onAvatarLongPress?: () => void;
  hideStatus?: boolean;
  // 约束卡片本体宽度 / 对齐的 body 容器样式（各卡片传入自己的 maxWidth）。
  bodyStyle?: StyleProp<ViewStyle>;
  // 卡片本体（通常是一个可点的 Pressable 卡片）。
  children: React.ReactNode;
}

// 卡片气泡外壳：负责头像行、左右方向布局、底部时间 + 发送状态。
// 卡片本体（children）由各卡片自定义，从而在共享外壳下拥有各自的视觉：
// 圈子卡 / verification 卡走紧凑气泡（CompactCardBubble），帖子卡走海报卡。
export const CardBubbleFrame: React.FC<CardBubbleFrameProps> = ({
  message,
  outgoing,
  avatarNode,
  onAvatarPress,
  onAvatarLongPress,
  hideStatus,
  bodyStyle,
  children,
}) => {
  const { colors } = useTheme();

  const body = (
    <View
      style={[
        sCardFrame.body,
        outgoing ? sCardFrame.bodyOutgoing : null,
        bodyStyle,
      ]}
    >
      {children}

      {message.time ? (
        <View style={sCardFrame.timeRow}>
          <Text
            style={{ ...Typography.tinyRegular, color: colors.text }}
          >
            {message.time}
          </Text>
          {outgoing && !hideStatus ? (
            <BubbleStatusText message={message} />
          ) : null}
        </View>
      ) : null}
    </View>
  );

  if (outgoing) {
    return (
      <View style={[sCardFrame.row, sCardFrame.rowOutgoing]}>
        {body}
        <View style={sCardFrame.avatarSlot}>{avatarNode}</View>
      </View>
    );
  }

  return (
    <View style={sCardFrame.row}>
      {onAvatarPress || onAvatarLongPress ? (
        <Pressable style={sCardFrame.avatarSlot} onPress={onAvatarPress} onLongPress={onAvatarLongPress} delayLongPress={350}>
          {avatarNode}
        </Pressable>
      ) : (
        <View style={sCardFrame.avatarSlot}>{avatarNode}</View>
      )}
      {body}
    </View>
  );
};

export interface CompactCardBubbleProps {
  message: ChatMessage;
  outgoing: boolean;
  // 48×48 leading visual: a circle avatar, a friend avatar, or an icon tile.
  leading: React.ReactNode;
  title: string;
  subtitle: string;
  footer: string;
  // 可选主视觉(目前只有二维码卡在用):夹在标题行与 footer 之间,
  // 让「这是什么卡」不必全靠文字表达。
  media?: React.ReactNode;
  // The small sender/self avatar shown beside the bubble (AVATAR_SIZE).
  avatarNode: React.ReactNode;
  onPress?: () => void;
  onAvatarPress?: () => void;
  onAvatarLongPress?: () => void;
  onLongPress?: (event: GestureResponderEvent) => void;
  hideStatus?: boolean;
}

// Shared compact-card scaffold for circle-share and verification-invite cards.
// Both render the same topRow/divider/footer layout (sCircleCard) inside the
// common CardBubbleFrame; only the leading visual and three text slots differ.
export const CompactCardBubble: React.FC<CompactCardBubbleProps> = ({
  message,
  outgoing,
  leading,
  title,
  subtitle,
  footer,
  media,
  avatarNode,
  onPress,
  onAvatarPress,
  onAvatarLongPress,
  onLongPress,
  hideStatus,
}) => {
  const { colors } = useTheme();

  const cardBg = outgoing ? colors.sentBubble : colors.receivedBubble;
  const onCardColor = outgoing ? colors.white : colors.text;
  const onCardSecondary = outgoing
    ? 'rgba(255,255,255,0.78)'
    : colors.text;
  const dividerColor = outgoing ? 'rgba(255,255,255,0.25)' : colors.divider;

  return (
    <CardBubbleFrame
      message={message}
      outgoing={outgoing}
      avatarNode={avatarNode}
      onAvatarPress={onAvatarPress}
      onAvatarLongPress={onAvatarLongPress}
      hideStatus={hideStatus}
      bodyStyle={sCircleCard.body}
    >
      <Pressable
        style={[sCircleCard.card, { backgroundColor: cardBg }]}
        onPress={onPress}
        onLongPress={onLongPress}
        delayLongPress={350}
      >
        <View style={sCircleCard.topRow}>
          {leading}
          <View style={sCircleCard.textCol}>
            <Text
              style={[sCircleCard.nickname, { color: onCardColor }]}
              numberOfLines={1}
            >
              {title}
            </Text>
            <Text
              style={[sCircleCard.persona, { color: onCardSecondary }]}
              numberOfLines={1}
            >
              {subtitle}
            </Text>
          </View>
        </View>
        <View style={[sCircleCard.divider, { backgroundColor: dividerColor }]} />
        {media ? <View style={sCircleCard.media}>{media}</View> : null}
        <Text style={[sCircleCard.footer, { color: onCardSecondary }]}>
          {footer}
        </Text>
      </Pressable>
    </CardBubbleFrame>
  );
};

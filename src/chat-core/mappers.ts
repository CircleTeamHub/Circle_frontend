import i18n from '@/i18n';
import { normalizeMediaUrl } from '@/services/api/utils';
import { getLocalizedDateTimeLocale } from '@/utils/locale';
import type { Conversation } from '@/types';
import type { ChatConversationDto, ChatMessageDto } from './protocol';
// 与 message-mappers 互相引用：两边都只在调用时取对方的函数，模块初始化不依赖彼此。
import { systemNoticeText } from './message-mappers';

/**
 * chat-core DTO → UI 类型的映射(替代 src/im/mappers 的会话侧)。
 * UI `Conversation` 形状不变,聊天列表组件零改动。
 */

function tPreview(
  key: string,
  fallback: string,
  params?: Record<string, string>,
): string {
  const full = `im.preview.${key}`;
  const value = i18n.t(full, params);
  return value === full ? fallback : value;
}

/** 列表一行的长度上限(与 file 分支同口径)。 */
const PREVIEW_FIELD_MAX = 60;

/**
 * 带插值的卡片预览。
 *
 * `im.preview.note` 这类词条本体是「[笔记] {{title}}」—— 只给 key 不给值的话
 * i18next 会把 `{{title}}` **原样**留在结果里(defaultValue 只在 key 缺失时才
 * 用得上,而这些 key 都是存在的),列表上就显示成「[笔记] {{title}}」。
 * 值缺失/不是字符串时退回不带占位的纯标签,而不是留一个空插值。
 *
 * 兜底同样要过 i18n(codex review 修正)。原来是 `if (!text) return fallback`
 * 直接吐硬编码中文,于是英/日/韩/西语用户遇到旧数据或字段残缺的卡片时,会话
 * 列表里冒出一行中文标签。改成拿同一条词条、插一个空值再 trim ——
 * 五种语言的模板占位符都在末尾,裁掉即得纯标签(「[Note] {{title}}」→「[Note]」)。
 * 硬编码的 fallback 退居真正的最后一道:词条本身缺失时才用得上。
 */
function tCardPreview(
  key: string,
  fallback: string,
  name: string,
  raw: unknown,
): string {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return tPreview(key, fallback, { [name]: '' }).trim() || fallback;
  const clamped =
    text.length > PREVIEW_FIELD_MAX
      ? `${text.slice(0, PREVIEW_FIELD_MAX)}…`
      : text;
  return tPreview(key, `${fallback} ${clamped}`, { [name]: clamped }).trim();
}

function tImTime(key: string, fallback: string): string {
  const full = `im.time.${key}`;
  const value = i18n.t(full);
  return value === full ? fallback : value;
}

/** 与旧 im/mappers.formatTimestamp 同规则:今天→时刻,昨天→「昨天」,更早→月/日。 */
export function formatChatTimestamp(iso: string | null): string {
  if (!iso) return '';
  const timestamp = Date.parse(iso);
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '';

  const date = new Date(timestamp);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString(getLocalizedDateTimeLocale(i18n.language), {
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) {
    return tImTime('yesterday', '昨天');
  }
  return date.toLocaleDateString(getLocalizedDateTimeLocale(i18n.language), {
    month: 'numeric',
    day: 'numeric',
  });
}

/** 末条消息 → 列表预览文本(媒体/卡片走 im.preview.* 既有词条)。 */
/**
 * Assistant note reminders, shared by the list preview and the chat bubble.
 * New ones are only CLOSED / WORKING; the other statuses stay so reminders
 * already in someone's history still read right.
 */
export function noteStatusPreviewText(status: unknown): [string, string] {
  switch (status) {
    case 'CLOSED':
      return ['assistant.noteClosed', '你添加的笔记《{{title}}》已打烊。'];
    case 'WORKING':
      return ['assistant.noteReopened', '你添加的笔记《{{title}}》已开工。'];
    case 'DELETED':
      return ['assistant.noteDeleted', '你添加的笔记《{{title}}》已被作者删除。'];
    case 'MODERATION_REMOVED':
      return ['assistant.noteUnavailable', '你添加的笔记《{{title}}》当前不可用。'];
    default:
      return ['assistant.noteUnlisted', '你添加的笔记《{{title}}》已被作者下架。'];
  }
}

export function getChatMessagePreview(message: ChatMessageDto | null): string {
  if (!message) return '';
  if (message.revokedAt) return tPreview('revoked', '[消息已撤回]');
  switch (message.type) {
    case 'text':
    case 'quote': {
      const text = message.content['text'];
      return typeof text === 'string' ? text : '';
    }
    case 'image':
      return tPreview('image', '[图片]');
    case 'video':
      return tPreview('video', '[视频]');
    case 'voice':
      return tPreview('voice', '[语音]');
    case 'location':
      return tPreview('location', '[位置]');
    case 'file': {
      // 文件历史页整列都靠这个标题区分条目 —— 没有 file 分支的话每一行都是
      // 通用的「[消息]」,同一个会话里的多个文件在列表里完全无法辨认
      // (被替换掉的 OpenIM 映射是显示文件名的)。
      const name = message.content['fileName'];
      if (typeof name !== 'string' || name.trim().length === 0) {
        return tPreview('file', '[文件]');
      }
      const trimmed = name.trim();
      // 文件名是对端可控文本,列表里截断,别让一条超长名字撑坏整行。
      return trimmed.length > 60 ? `${trimmed.slice(0, 60)}…` : trimmed;
    }
    case 'system':
      // 建群、进群、改群名等：列表里显示聊天页同一句通知，不再是「[消息]」。
      return systemNoticeText(message.content) || tPreview('default', '[消息]');
    case 'transfer-card':
      return tPreview('transfer', '[转账]');
    case 'note-card':
      return tCardPreview('note', '[笔记]', 'title', message.content['title']);
    case 'group-invitation':
      return i18n.t(typeof message.content['circleInvitationId'] === 'string' && message.content['circleInvitationId'].trim()
        ? 'groupAdmission.circlePreview'
        : 'groupAdmission.preview');
    case 'verification-card':
      return tCardPreview(
        'verification',
        '[验证消息]',
        'name',
        message.content['applicantName'],
      );
    case 'plaza-post-card':
      return tCardPreview(
        'plazaPost',
        '[广场帖]',
        'title',
        message.content['title'],
      );
    case 'assistant-note-status':
      {
        const title =
          typeof message.content['title'] === 'string'
            ? message.content['title'].trim().slice(0, PREVIEW_FIELD_MAX)
            : '';
        const [key, fallback] = noteStatusPreviewText(message.content['status']);
        const localized = i18n.t(key, {
          defaultValue: fallback,
          title: title || '这篇笔记',
        });
        return localized.length > PREVIEW_FIELD_MAX
          ? `${localized.slice(0, PREVIEW_FIELD_MAX)}…`
          : localized;
      }
    case 'assistant-info-alert':
      return tCardPreview(
        'assistant',
        '[AI小助手提醒]',
        'title',
        message.content['title'],
      );
    case 'assistant-command-result':
      return i18n.t('assistant.generic', {
        defaultValue: 'AI小助手有一条新提醒。',
      });
    case 'friend-card':
      return tCardPreview('card', '[卡片]', 'name', message.content['nickname']);
    case 'circle-card':
      return tCardPreview('card', '[卡片]', 'name', message.content['name']);
    case 'qr-card':
      return tCardPreview('qr', '[二维码]', 'name', message.content['name']);
    default:
      return tPreview('default', '[消息]');
  }
}

/**
 * 「群备注显示原始名称」开启时群聊的列表名:「备注名(原始群名)」。没设备注、拿不到原名、
 * 或备注和原名相同时返回 undefined,调用方沿用 mapChatConversationToUI 的名字。
 */
export function getGroupRemarkWithOriginalName(dto: ChatConversationDto): string | undefined {
  if (dto.type !== 'GROUP') return undefined;
  const remark = dto.myRemark?.trim();
  const original = dto.circle?.name?.trim() || dto.name?.trim();
  if (!remark || !original || remark === original) return undefined;
  return `${remark}(${original})`;
}

/**
 * 消息列表里群聊(含临时房)的末条预览带上发送者:「玫瑰刺：今天开吗」。
 * 自己发的、系统通知、撤回不加 —— 系统通知那句话本身就带人名,撤回只是一个状态。
 * 名字取发送者在本群的群昵称,没有就用账号昵称。
 */
export function getConversationListPreview(
  dto: ChatConversationDto,
  selfId: string | null | undefined,
): string {
  const preview = getChatMessagePreview(dto.lastMessage);
  const last = dto.lastMessage;
  if (!last || !preview || (dto.type !== 'GROUP' && dto.type !== 'TEMP')) return preview;
  if (last.type === 'system' || last.revokedAt || !last.sender || last.sender.id === selfId) {
    return preview;
  }
  const name = last.sender.alias?.trim() || last.sender.nickname.trim();
  if (!name) return preview;
  return i18n.t('messages.previewWithSender', {
    name,
    preview,
    defaultValue: '{{name}}：{{preview}}',
  });
}

/**
 * 会话 DTO → 列表项。四种会话类型要分开对待,不能拿 `type !== 'DIRECT'` 一刀切:
 * circle 只在 GROUP 上有值,TEMP / SUPPORT 都是 null。当成圈子群处理的话它们会
 * 拿到空名字空头像、sourceID 退化成 conversation id、混进群聊筛选,
 * 点进去还按「圈子群」的语义走(查圈子详情、成员目录),整条路都是错的。
 */
export function mapChatConversationToUI(dto: ChatConversationDto): Conversation {
  const isCircleGroup = dto.type === 'GROUP';
  const isAssistant = dto.type === 'SUPPORT';
  const isDirectLike = dto.type === 'DIRECT' || dto.type === 'SUPPORT';

  let name: string;
  let avatarRaw: string | null;
  let sourceID: string;
  if (isAssistant) {
    name = i18n.t('assistant.name', { defaultValue: 'AI小助手' });
    avatarRaw = dto.avatarUrl ?? null;
    sourceID = dto.id;
  } else if (isCircleGroup) {
    // 群备注优先:那是我给这个群起的名字,只有我看得见,和好友备注同一语义。
    // 没设置才用群名 —— 圈子群走 Circle,独立群聊用会话自己的 name,
    // 空群名兜底通用「群聊」标题(微信语义,建群可以不起名)。
    name =
      dto.myRemark?.trim() ||
      dto.circle?.name ||
      dto.name?.trim() ||
      i18n.t('messages.newGroupDefaultName', { defaultValue: '群聊' });
    // 独立群聊可以自设头像(会话上的 avatarUrl);没设就交给 GroupChatAvatar 兜底。
    avatarRaw = dto.circle?.avatarUrl ?? dto.avatarUrl ?? null;
    // 圈子群的 sourceID = 圈子 id(圈子详情/成员目录都按它取);
    // 独立群聊没有圈子,sourceID = 会话 id。
    sourceID = dto.circleId ?? dto.id;
  } else if (isDirectLike) {
    // SUPPORT 也是一对一:对端就是客服账号,展示与跳转都按单聊走。
    name = dto.peer?.nickname ?? '';
    avatarRaw = dto.peer?.avatarUrl ?? null;
    sourceID = dto.peer?.id ?? '';
  } else {
    // TEMP 没有固定对端，但有自己的稳定房间名。绝不能拿末条发送者当标题：
    // 房主发完消息后列表会看起来像「和自己聊天」，访客发言又会让房名反复变化。
    // 通用房间名兜底兼容 App 先于后端发布的短暂窗口(与后端默认房名一致)。
    // 不能用列表页标题 tempChats.title(坐席):那是入口名,不是会话名。
    name =
      dto.tempChat?.title.trim() ||
      i18n.t('tempChats.titlePlaceholder', { defaultValue: '坐席聊天' });
    avatarRaw = null;
    sourceID = dto.id;
  }

  return {
    id: dto.id,
    sourceID,
    name,
    message: getChatMessagePreview(dto.lastMessage),
    time: formatChatTimestamp(dto.lastMessageAt),
    avatarUrl: normalizeMediaUrl(avatarRaw) ?? undefined,
    unreadCount: dto.unreadCount,
    // 群语义(成员目录、@提及、群设置)只属于圈子群与临时房这种多人会话;
    // SUPPORT 走单聊 UI。
    conversationType: isCircleGroup || dto.type === 'TEMP' ? 'group' : 'private',
    isTempChat: dto.type === 'TEMP',
    pinned: dto.pinned,
    muted: dto.muted,
    ...(isAssistant ? { isAssistant: true } : {}),
  };
}

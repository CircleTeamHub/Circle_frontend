export type NoteStatus = 'ACTIVE' | 'UNLISTED' | 'DELETED';
/** 老板给场地设置的订单状态；未设置不会阻止发布或转发。下架只是其中一种状态。 */
export type NoteWorkStatus = 'WORKING' | 'CLOSED' | 'OFF_SHELF' | 'UNSET';
export type NoteMediaType = 'IMAGE' | 'VIDEO' | 'AUDIO';

export interface NoteMediaSummary {
  id: string;
  type: NoteMediaType;
  url: string;
  /** 封面的小图（列表用）；老笔记和旧服务端没有，退回 url。 */
  thumbUrl?: string | null;
}

export interface NoteMedia {
  id: string;
  type: NoteMediaType;
  objectKey: string;
  url: string;
  mimeType: string | null;
  size: number | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  posterUrl: string | null;
  sortOrder: number;
}

export interface NoteTextSection {
  content: string | null;
  contentJson: Record<string, unknown>[] | null;
}

export interface NoteMediaSection {
  items: (NoteMedia | CreateNoteMediaInput)[];
}

export interface NoteShowcaseSection {
  items: (NoteMedia | CreateNoteMediaInput)[];
}

/** Audio recordings use the same private object-key/signing flow as images and videos. */
export interface NoteAudioSection {
  items: (NoteMedia | CreateNoteMediaInput)[];
}

/** A resolved user card attached to a note. The API intentionally returns a small snapshot. */
export interface NoteContactCard {
  id: string;
  name: string;
  faceURL?: string | null;
  avatarUrl?: string | null;
  userId?: string | null;
  username?: string | null;
  subtitle?: string | null;
}

/** A resolved group card attached to a note. The API intentionally returns a small snapshot. */
export interface NoteGroupCard {
  id: string;
  name: string;
  faceURL?: string | null;
  avatarUrl?: string | null;
  groupId?: string | null;
  subtitle?: string | null;
  memberCount?: number | null;
}

export interface NoteContactSection {
  items: NoteContactCard[];
}

export interface NoteGroupCardSection {
  items: NoteGroupCard[];
}

export interface NoteLocationSection {
  title?: string | null;
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}

export interface NoteSections {
  text: NoteTextSection;
  media: NoteMediaSection;
  showcase: NoteShowcaseSection;
  audio: NoteAudioSection;
  contacts: NoteContactSection;
  groups: NoteGroupCardSection;
  location: NoteLocationSection | null;
}

export interface NoteGroup {
  id: string;
  name: string;
  sortOrder: number;
  noteCount: number;
}

/** 收藏来源名片主体：群或用户 */
export interface NoteCollectPeer {
  id: string;
  name: string;
  faceURL?: string | null;
}

/**
 * 聊天里收藏笔记时随请求上送的来源信息。
 * 群聊必带 group（详情页展示群名片）；私聊 sender 即会话对方（展示用户名片）。
 */
export interface CollectNoteSource {
  conversationType: 'private' | 'group';
  conversationID: string;
  clientMsgID: string;
  sender: NoteCollectPeer;
  group?: NoteCollectPeer;
}

/** 后端落库后的来源快照（笔记详情/列表随 note 返回） */
export interface NoteCollectedFrom {
  kind?: 'chat';
  conversationType: 'private' | 'group';
  conversationID: string;
  clientMsgID: string;
  sender: NoteCollectPeer;
  group?: NoteCollectPeer | null;
  sourceNoteId?: string;
  sourceOwnerId?: string | null;
  collectedAt?: string;
}

/** 列表卡片上的名片摘要（个人名片 / 群名片），只有展示所需字段。 */
export interface NoteCardPeer {
  id: string;
  name: string;
  faceURL?: string | null;
  /** 仅独立群名片：服务端标注的群会话 id（卡片 id 就是会话 id，不是圈子 id）。 */
  conversationID?: string | null;
  /** 仅圈子群名片：规范圈子 UUID。旧版卡片的 id 是 OpenIM groupID 时靠它路由。 */
  circleId?: string | null;
}

export interface NoteCardPreview {
  contacts: NoteCardPeer[];
  groups: NoteCardPeer[];
}

export interface NoteSummary {
  id: string;
  title: string;
  contentPreview: string | null;
  status: NoteStatus;
  available: boolean;
  /** 来源笔记的开工/打烊提示；旧接口缺省时按 UNSET 兼容。 */
  workStatus?: NoteWorkStatus | null;
  sourceConversationID?: string | null;
  pinned: boolean;
  /** 仅笔记主人可见的私人备注；他人视角后端恒回 null */
  remark?: string | null;
  groups: { id: string; name: string }[];
  cover: NoteMediaSummary | null;
  imageCount: number;
  videoCount: number;
  audioCount?: number;
  mediaCount: number;
  hasText?: boolean;
  showcaseCount?: number;
  hasLocation?: boolean;
  /** 笔记里个人名片 / 群名片的总数；旧接口缺省按 0 处理。 */
  contactCount?: number;
  groupCardCount?: number;
  /** 名片摘要（每类最多 3 个），仅笔记主人可见；旧接口缺省时不展示。 */
  cardPreview?: NoteCardPreview | null;
  createdAt: string;
  updatedAt: string;
  ownerId?: string | null;
  canEdit?: boolean;
  sections?: Partial<NoteSections> | null;
  /** 从聊天收藏来的笔记带来源快照；自建笔记为 null/缺省 */
  collectedFrom?: NoteCollectedFrom | null;
  /** 来源笔记本月（上海时区）的好评 / 差评数；旧接口缺省按 0。 */
  goodCount?: number;
  badCount?: number;
  /** 作者在标题里选的城市；选了城市才进该城市的大众点评月榜（全国榜不看城市）。旧接口缺省按未选。 */
  city?: string | null;
  /** 位置名称 + 地址，只回给笔记主人，供「我的笔记」按地址搜索；旧接口缺省。 */
  locationLabel?: string | null;
  /** 下架时间（status=UNLISTED 时有值）；60 天后服务端自动永久删除。 */
  unlistedAt?: string | null;
}

/** 榜单一条：笔记摘要 + 聊天笔记卡片同款的四宫格预览图（服务端现签，已过媒体白名单）。 */
export interface NoteRankingItem extends NoteSummary {
  previewUrls: string[];
}

/** 大众点评的两张月榜：good = 好评榜（好评最多），bad = 差评榜（差评最多）。 */
export type NoteRankingBoard = 'good' | 'bad';

/** 大众点评月榜：本月（上海时区）好评最多（差评榜：差评最多）的笔记，已按名次排好。 */
export interface NoteRanking {
  /** YYYY-MM */
  month: string;
  /** null = 全国 */
  city: string | null;
  items: NoteRankingItem[];
}

export interface NoteDetail extends NoteSummary {
  content: string | null;
  contentJson: Record<string, unknown>[] | null;
  media: NoteMedia[];
  sections?: Partial<NoteSections> | null;
}

/** A lightweight server representation used by the editor draft box. */
export interface NoteDraftSummary {
  id: string;
  sourceNoteId?: string | null;
  title: string;
  contentPreview: string | null;
  mediaCount: number;
  updatedAt: string;
  createdAt: string;
  city?: string | null;
}

export interface NoteDraftDetail extends NoteDraftSummary {
  content: string | null;
  contentJson: Record<string, unknown>[] | null;
  sections: Partial<NoteSections> | null;
  groupIds: string[];
  mediaKeys: string[];
}

export interface SaveNoteDraftInput {
  title?: string;
  content?: string;
  contentJson?: Record<string, unknown>[];
  sections?: Partial<NoteSections>;
  groupIds?: string[];
  sourceNoteId?: string | null;
  mediaKeys?: string[];
  city?: string | null;
}

export interface CreateNoteMediaInput {
  type: NoteMediaType;
  objectKey: string;
  /**
   * 可选：notes/ 是私有目录，直连地址一律 403，读取靠服务端按 objectKey 现签。
   * 新上传的媒体只上送 objectKey，落库地址由服务端派生；这里的 url 只在编辑既有
   * 笔记时出现 —— 那是服务端读接口回给我们的短时签名地址，原样带回即可。
   */
  url?: string;
  mimeType?: string;
  size?: number;
  width?: number;
  height?: number;
  durationMs?: number;
  posterUrl?: string;
  /** 图片随原图上传的小图的 object key；服务端校验后存成这张图的 posterUrl。 */
  thumbObjectKey?: string;
  sortOrder: number;
}

/** Local-only state used while media is being uploaded in the note editor. */
export interface EditorNoteMediaDraft extends CreateNoteMediaInput {
  clientId: string;
  uploadStatus: 'PENDING' | 'UPLOADED';
  previewUri?: string;
  /** Relative ID in this account's durable recording store; never sent to the API. */
  localRecordingId?: string;
}

export interface CreateNoteInput {
  title: string;
  content?: string;
  contentJson?: Record<string, unknown>[];
  sections?: Partial<NoteSections>;
  groupIds?: string[];
  status?: 'ACTIVE' | 'UNLISTED';
  pinned?: boolean;
  media: CreateNoteMediaInput[];
  /** Stable local draft id; the server removes it atomically after formal save. */
  clientDraftID?: string;
  /**
   * 只在选了城市时带上。后端写入是整份替换：不带 = 没有城市（编辑时即清除）；
   * 旧后端不认识这个字段，带了会整单 400。
   */
  city?: string | null;
}

export interface ListNotesParams {
  status?: NoteStatus;
  groupId?: string;
  search?: string;
}

/** 批量发笔记进聊天时,需要服务端拷贝媒体的两个分区。 */
export type NoteChatMediaSection = 'media' | 'showcase';

/**
 * POST /note/:id/chat-media 返回的单条:对象已由服务端复制进请求者的
 * chat/{userId}/ 命名空间(聊天媒体消息只认发送者自己的 key)。
 */
export interface NoteChatMediaImportItem {
  id: string;
  section: NoteChatMediaSection;
  type: NoteMediaType;
  key: string;
  width?: number | null;
  height?: number | null;
  durationMs?: number | null;
  size?: number | null;
  mimeType?: string | null;
}

export interface NoteChatMediaImportResult {
  items: NoteChatMediaImportItem[];
  /** 旧后端在滚动升级期间可能尚未返回该字段。 */
  failedCount?: number;
}

export type NoteExportFormat = 'IMAGE' | 'PDF' | 'IMAGES' | 'VIDEOS';

export interface CreateNoteExportInput {
  format: NoteExportFormat;
  scope?: 'ALL' | string;
}

export interface NoteExportResult {
  url: string;
  filename: string;
  mimeType: string;
  size: number | null;
  expiresAt: string | null;
}

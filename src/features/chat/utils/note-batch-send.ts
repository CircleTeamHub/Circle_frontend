import type {
  NoteChatMediaImportItem,
  NoteChatMediaSection,
  NoteLocationSection,
  NoteSummary,
} from '../../notes/types';

/**
 * 批量发笔记的「发什么」选项（发送底栏的勾选项；「三连」是派生态 = 三项全开，
 * 不单独落字段）。
 */
export interface NoteSendOptions {
  /** 笔记卡片本体 */
  card: boolean;
  /** 「展示」区的媒体（用户口中的「验证」），逐条转成 image/video 消息 */
  showcase: boolean;
  /** 「地址」区，转成 location 消息 */
  location: boolean;
  /**
   * 「图片 · 视频」区。发送底栏已不提供这一项（也不算进「三连」），
   * 只有聊天里笔记卡片「单独发这一区」会置上。
   */
  media?: boolean;
  /**
   * 聊天里笔记卡片的「视频」按钮:只发视频。服务端只复制视频(mediaTypes),
   * 同一分区的图片不发。
   */
  videosOnly?: boolean;
}

export type { NoteChatMediaSection } from '../../notes/types';

/** 服务端拷贝返回的单条（wire 类型收在 notes/types，这里只是习惯性别名）。 */
export type ImportedNoteChatMedia = NoteChatMediaImportItem;

export interface SendableNoteLocation {
  latitude: number;
  longitude: number;
  title?: string;
  address?: string;
}

export type NoteSendTask =
  | { kind: 'note-card'; note: NoteSummary }
  | {
      kind: 'image';
      noteId: string;
      key: string;
      width?: number;
      height?: number;
    }
  | {
      kind: 'video';
      noteId: string;
      /** 笔记里这条媒体的 id:截封面时按它找笔记原视频的地址。 */
      mediaId: string;
      key: string;
      width?: number;
      height?: number;
      /** 秒（消息契约与拍摄上传路径一致：ms 上取整、至少 1s） */
      duration?: number;
      size?: number;
      /** 发送前现截的封面（自己 chat/ 目录下的 key）；截不到就没有。 */
      thumbKey?: string;
    }
  | {
      kind: 'location';
      noteId: string;
      latitude: number;
      longitude: number;
      title?: string;
      address?: string;
    };

/** 聊天里笔记卡片某一块(视频 / 展示 / 位置)正在发送的标识:发送端去重、卡片画「发送中」共用。 */
export function noteSectionSendKey(noteId: string, section: string): string {
  return `${noteId}:${section}`;
}

/** 一次最多勾选的笔记数（对齐常见 IM 转发上限，也约束批量消息总量）。 */
export const MAX_NOTE_BATCH_SELECTION = 9;

/** 在调用时立刻预留串行位置，避免异步预检逆序完成后打乱批次发送顺序。 */
export function appendNoteBatchRun(
  previous: Promise<void>,
  task: () => Promise<void>,
): Promise<void> {
  return previous.catch(() => undefined).then(task);
}

/**
 * 服务端 send 桶是 20 条/10s（按用户，手动消息与批量共用）。批量最多占 17
 * 个槽位，始终给用户自己发送保留 3 个；时间戳由屏幕级 ref 跨批保存。
 */
export const NOTE_BATCH_SEND_WINDOW_LIMIT = 17;
export const NOTE_BATCH_SEND_WINDOW_MS = 10_000;

export function hasAnyNoteSendOption(options: NoteSendOptions): boolean {
  return options.card || options.showcase || options.location;
}

export function isAllNoteSendOptions(options: NoteSendOptions): boolean {
  return options.card && options.showcase && options.location;
}

export function withAllNoteSendOptions(
  options: NoteSendOptions,
  value: boolean,
): NoteSendOptions {
  return { ...options, card: value, showcase: value, location: value };
}

/** 需要向服务端申请拷贝的分区（只有媒体类分区需要）。 */
export function sectionsToImport(options: NoteSendOptions): NoteChatMediaSection[] {
  const sections: NoteChatMediaSection[] = [];
  if (options.media) sections.push('media');
  if (options.showcase) sections.push('showcase');
  return sections;
}

function trimmedLabel(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * 笔记地址区 → 可发送的位置消息参数。经纬度必须都是范围内的有限数,
 * 缺一个都不发(发出去会渲染成指向 (0,0) 的废卡片)。
 */
export function resolveSendableNoteLocation(
  section: NoteLocationSection | null | undefined,
): SendableNoteLocation | null {
  if (!section) return null;
  const { latitude, longitude } = section;
  if (typeof latitude !== 'number' || !Number.isFinite(latitude)) return null;
  if (typeof longitude !== 'number' || !Number.isFinite(longitude)) return null;
  if (latitude < -90 || latitude > 90) return null;
  if (longitude < -180 || longitude > 180) return null;
  const title = trimmedLabel(section.title);
  const address = trimmedLabel(section.address);
  // (0,0) 又没有名称和地址:是没填位置时留下的空壳(线上真有这样的笔记),发出去就是一条
  // 「未知位置」,不算可发送的位置。
  if (latitude === 0 && longitude === 0 && !title && !address) return null;
  return {
    latitude,
    longitude,
    ...(title ? { title } : {}),
    ...(address ? { address } : {}),
  };
}

function finitePositive(value: number | null | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : undefined;
}

/**
 * 单条笔记按选项展开成有序发送任务:卡片 → 媒体(服务端拷贝返回的顺序,
 * 按 key 去重 —— 同一对象可能同时躺在「图片·视频」和「展示」两个分区) → 地址。
 */
export function buildNoteSendTasks(
  note: NoteSummary,
  options: NoteSendOptions,
  imported: ImportedNoteChatMedia[],
  location: NoteLocationSection | null | undefined,
): NoteSendTask[] {
  const tasks: NoteSendTask[] = [];
  if (options.card) {
    tasks.push({ kind: 'note-card', note });
  }

  const seenKeys = new Set<string>();
  for (const item of imported) {
    if (!item.key || seenKeys.has(item.key)) continue;
    if (options.videosOnly && item.type !== 'VIDEO') continue;
    seenKeys.add(item.key);
    if (item.type === 'VIDEO') {
      const durationMs = finitePositive(item.durationMs);
      tasks.push({
        kind: 'video',
        noteId: note.id,
        mediaId: item.id,
        key: item.key,
        width: finitePositive(item.width),
        height: finitePositive(item.height),
        duration: durationMs ? Math.max(1, Math.ceil(durationMs / 1000)) : undefined,
        size: finitePositive(item.size),
      });
    } else {
      tasks.push({
        kind: 'image',
        noteId: note.id,
        key: item.key,
        width: finitePositive(item.width),
        height: finitePositive(item.height),
      });
    }
  }

  if (options.location) {
    const sendable = resolveSendableNoteLocation(location);
    if (sendable) {
      tasks.push({ kind: 'location', noteId: note.id, ...sendable });
    }
  }

  return tasks;
}

function recentNoteSendAttempts(
  attempts: readonly number[],
  now: number,
): number[] {
  const cutoff = now - NOTE_BATCH_SEND_WINDOW_MS;
  return attempts
    .filter((timestamp) => Number.isFinite(timestamp) && timestamp > cutoff)
    .sort((left, right) => left - right);
}

/** 当前滚动窗口没有批量发送槽位时，还需等待多少毫秒。 */
export function noteSendWindowDelayMs(
  attempts: readonly number[],
  now: number,
): number {
  const recent = recentNoteSendAttempts(attempts, now);
  if (recent.length < NOTE_BATCH_SEND_WINDOW_LIMIT) return 0;
  const blockingAttempt = recent[recent.length - NOTE_BATCH_SEND_WINDOW_LIMIT];
  return Math.max(0, Math.ceil(blockingAttempt + NOTE_BATCH_SEND_WINDOW_MS - now));
}

/** 在拿到槽位后记录本次尝试，同时丢弃窗口外的旧时间戳。 */
export function recordNoteSendAttempt(
  attempts: readonly number[],
  now: number,
): number[] {
  return [...recentNoteSendAttempts(attempts, now), now];
}

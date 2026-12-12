import type { ChatGroupAutoReplyRuleDto } from '@/chat-core/protocol';

// 与后端校验逐值一致:欢迎语/回复 ≤200 字,关键词 ≤20 字,最多 20 条。
export const GROUP_WELCOME_MAX_LENGTH = 200;
export const AUTO_REPLY_KEYWORD_MAX_LENGTH = 20;
export const AUTO_REPLY_TEXT_MAX_LENGTH = 200;
export const AUTO_REPLY_MAX_RULES = 20;

export interface AutoReplyDraft {
  keyword: string;
  replyText: string;
}

export type AutoReplyDraftError = 'keywordRequired' | 'replyRequired' | 'keywordDuplicate';

/** 表单提交前的本地校验;editingId 是正在编辑的那条,自己不算重复。 */
export function findAutoReplyDraftError(
  draft: AutoReplyDraft,
  rules: readonly ChatGroupAutoReplyRuleDto[],
  editingId: string | null,
): AutoReplyDraftError | null {
  const keyword = draft.keyword.trim();
  if (!keyword) return 'keywordRequired';
  if (!draft.replyText.trim()) return 'replyRequired';
  const lowered = keyword.toLowerCase();
  const duplicate = rules.some(
    (rule) => rule.id !== editingId && rule.keyword.trim().toLowerCase() === lowered,
  );
  return duplicate ? 'keywordDuplicate' : null;
}

/** 新增/修改后要整表 PUT 的规则列表(去掉 id,值已 trim)。 */
export function buildAutoReplyPayload(
  rules: readonly ChatGroupAutoReplyRuleDto[],
  draft: AutoReplyDraft,
  editingId: string | null,
): AutoReplyDraft[] {
  const next = { keyword: draft.keyword.trim(), replyText: draft.replyText.trim() };
  const kept = rules.map((rule) =>
    rule.id === editingId ? next : { keyword: rule.keyword, replyText: rule.replyText },
  );
  return editingId ? kept : [...kept, next];
}

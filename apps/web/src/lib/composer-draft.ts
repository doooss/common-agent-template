// 보내지 않은 입력 초안 — 대화를 오가거나 새로고침해도 쓰던 글이 남게 대화별로 localStorage 에 둔다.
// 전송하면 지운다. 저장소를 쓸 수 없으면(사파리 사생활 보호 · 용량 초과) 조용히 포기한다.

const DRAFT_KEY_PREFIX = 'agent-studio.composer-draft.v1:';
// 새 대화(아직 id 없음)의 초안 키
export const NEW_CONVERSATION_DRAFT = 'new';

export const draftStorageKey = (conversationKey: string) =>
  DRAFT_KEY_PREFIX + conversationKey;

export function loadDraft(conversationKey: string): string {
  try {
    return window.localStorage.getItem(draftStorageKey(conversationKey)) ?? '';
  } catch {
    return '';
  }
}

// 빈 초안(공백뿐 포함)은 저장하지 않고 키를 지운다
export function saveDraft(conversationKey: string, text: string): void {
  const key = draftStorageKey(conversationKey);
  try {
    if (!text.trim()) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, text);
  } catch {
    // 용량 초과 등 — 예전 초안이 남아 지금 글 대신 되살아나지 않게 지운다. 입력은 계속된다
    try {
      window.localStorage.removeItem(key);
    } catch {
      // 저장소 자체를 쓸 수 없다
    }
  }
}

export function clearDraft(conversationKey: string): void {
  saveDraft(conversationKey, '');
}

// 입력창을 거치지 않고 새 대화가 만들어졌을 때(추천 프롬프트) 새 대화의 초안을 그 대화로 옮긴다
export function moveDraft(from: string, to: string): void {
  const text = loadDraft(from);
  if (!text) return;
  saveDraft(to, text);
  clearDraft(from);
}

// 삭제가 확정된 대화(삭제 기록)의 초안을 지운다 — 다른 탭에서 지웠거나, 지운 뒤 다른 탭의 입력이 다시 저장한 초안.
// "저장된 목록에 없는 대화"로 고르지 않는다: 목록을 못 읽었거나 다른 탭이 아직 저장하지 않은 대화의 초안까지 지워진다
export function pruneDrafts(deletedIds: Iterable<string>): void {
  for (const id of deletedIds) clearDraft(id);
}

'use client';

import { create } from 'zustand';
import type {
  ChatMessage,
  ChatToolCall,
  Conversation,
  MessagePart,
  ToolCallStatus,
} from '@/types/chat';
import { startAguiTurn, type AguiStreamCallbacks } from '@/lib/agui-client';
import { normalizePlan } from '@/lib/agent-plan';
import { clearDraft, pruneDrafts } from '@/lib/composer-draft';
import { getErrorMessage, randomId } from '@/lib/utils';
import { useWorkspaceViewStore } from './workspace-view-store';

const STORAGE_KEY = 'agent-studio.conversations.v1';
// 삭제 기록(tombstone) — 다른 탭이 "삭제"와 "아직 못 본 대화가 빠진 오래된 목록 저장"을 구분하게 한다
const DELETED_KEY = 'agent-studio.conversations.deleted.v1';
const MAX_TOMBSTONES = 500;
const MAX_STORED_CONVERSATIONS = 40;
// 스트리밍 중인 응답 알림(messageId → 마지막 heartbeat ms) — 다른 탭이 빈 응답을 완료로 보이거나 다시 생성해 덮지 않게
const LIVE_KEY = 'agent-studio.live.v1';
const LIVE_HEARTBEAT_MS = 5_000;
// 숨겨진 탭의 타이머는 분 단위로 늦춰질 수 있다(Chrome intensive throttling) — 스트림 이벤트로도 갱신하고 TTL 은 그보다 길게
const LIVE_TTL_MS = 75_000;
// 저장 시점에 아직 스트리밍 중인 응답 — 탭이 닫히거나 죽은 뒤 다시 열면 이 표시로 잘린 응답임을 알린다
const INTERRUPTED_ERROR = '응답 생성이 중단되었습니다.';

function readTombstones(): string[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(DELETED_KEY) ?? '[]');
    return Array.isArray(raw)
      ? raw.filter((id): id is string => typeof id === 'string')
      : [];
  } catch {
    return [];
  }
}

function readLive(): Record<string, number> {
  try {
    const raw: unknown = JSON.parse(
      window.localStorage.getItem(LIVE_KEY) ?? '{}',
    );
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    return Object.fromEntries(
      Object.entries(raw).filter(
        (entry): entry is [string, number] => typeof entry[1] === 'number',
      ),
    );
  } catch {
    return {};
  }
}

function writeLive(messageId: string, at: number | null): void {
  if (typeof window === 'undefined') return;
  try {
    const now = Date.now();
    const next = Object.fromEntries(
      Object.entries(readLive()).filter(
        ([id, t]) => id !== messageId && now - t < LIVE_TTL_MS,
      ),
    );
    if (at !== null) next[messageId] = at;
    if (Object.keys(next).length === 0)
      window.localStorage.removeItem(LIVE_KEY);
    else window.localStorage.setItem(LIVE_KEY, JSON.stringify(next));
  } catch {
    // 알림 실패 — 다른 탭은 저장된 중단 표시를 보여 줄 뿐이다
  }
}

/** 대화 목록 병합: 같은 대화는 updatedAt 이 늦은 쪽(동률이면 primary), 삭제 기록된 대화는 제외. 최신순(동률이면 primary 순서). */
function mergeByRecency(
  primary: Conversation[],
  secondary: Conversation[],
  tombstones: ReadonlySet<string>,
): Conversation[] {
  const byId = new Map<string, Conversation>();
  for (const conv of [...primary, ...secondary]) {
    if (tombstones.has(conv.id)) continue;
    const kept = byId.get(conv.id);
    if (!kept || conv.updatedAt > kept.updatedAt) byId.set(conv.id, conv);
  }
  const order = new Map<string, number>();
  for (const conv of [...primary, ...secondary])
    if (!order.has(conv.id)) order.set(conv.id, order.size);
  return [...byId.values()].sort((a, b) =>
    a.updatedAt === b.updatedAt
      ? order.get(a.id)! - order.get(b.id)!
      : a.updatedAt < b.updatedAt
        ? 1
        : -1,
  );
}

function recordTombstone(id: string): void {
  if (typeof window === 'undefined') return;
  try {
    const next = [...readTombstones().filter((t) => t !== id), id].slice(
      -MAX_TOMBSTONES,
    );
    window.localStorage.setItem(DELETED_KEY, JSON.stringify(next));
  } catch {
    // 기록 실패 — 다른 탭은 이 삭제를 "못 본 대화"로 보고 유지할 뿐이다
  }
}

interface ActiveRun {
  conversationId: string;
  assistantMessageId: string;
  abort: () => void;
}

let activeRun: ActiveRun | null = null;
// pagehide 이후 — 이때 오는 요청 실패는 페이지가 내려가서 생긴 것이다
let unloading = false;

const EPOCH_ISO = new Date(0).toISOString();

/** 표시용 시각(메시지 · 대화 생성 시각) — 병합 순서와 무관 */
function clockIso(): string {
  return new Date().toISOString();
}

/** 저장된 updatedAt → 정규화된 ISO. 없거나 잘못되면 가장 오래된 시각(다른 사본이 이기게). */
// 9999년 이후는 ISO 가 `+0…` 로 직렬화돼 문자열 비교가 깨지고, 상한 근처면 +1ms 가 범위를 넘어 throw 한다
const MAX_STAMP_MS = Date.UTC(9999, 0, 1);
// 이 탭이 찍는 시각도 상한 아래로 — 받아들인 시각 다음(+1ms)이 다시 읽을 때 가장 오래된 것으로 바뀌지 않게
const MAX_OWN_STAMP_MS = MAX_STAMP_MS - 1;
function normalizeStamp(value: unknown): string {
  const t = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isNaN(t) || t < 0 || t >= MAX_STAMP_MS
    ? EPOCH_ISO
    : new Date(t).toISOString();
}

// updatedAt 용 시각은 단조 증가하고 이전 값(after)보다 늦다 — 같은 ms 안의 갱신, 시계가 저장된 시각보다 뒤에 있는 경우도
// 탭 간 병합(최신 사본 우선)과 최신순 정렬에서 이 갱신이 이긴다
let lastStamp = 0;
/** 불러오거나 받은 대화의 시각을 반영 — 시계가 저장된 시각보다 뒤에 있어도 새 갱신이 그보다 늦게 찍히게 */
function observeStamps(conversations: Conversation[]): void {
  for (const conv of conversations) {
    const t = Date.parse(conv.updatedAt);
    // 상한 바로 아래까지만 — 다음 시각(+1ms)이 상한을 넘어 다시 읽을 때 가장 오래된 것으로 바뀌지 않게
    if (!Number.isNaN(t) && t < MAX_STAMP_MS && t > lastStamp) lastStamp = t;
  }
}
function nowIso(after?: string): string {
  const prev = after ? Date.parse(after) : NaN;
  const t = Math.min(
    MAX_OWN_STAMP_MS,
    Math.max(Date.now(), lastStamp + 1, Number.isNaN(prev) ? 0 : prev + 1),
  );
  lastStamp = t;
  return new Date(t).toISOString();
}

function deriveTitle(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return '새 대화';
  return clean.length > 48 ? `${clean.slice(0, 48)}…` : clean;
}

function finalizeParts(
  parts: MessagePart[],
  abortedOrError: boolean,
): MessagePart[] {
  return parts.map((part) => {
    if (part.type !== 'tool') return part;
    if (
      part.toolCall.status === 'running' ||
      part.toolCall.status === 'pending'
    ) {
      const nextStatus: ToolCallStatus = abortedOrError ? 'error' : 'completed';
      return { ...part, toolCall: { ...part.toolCall, status: nextStatus } };
    }
    return part;
  });
}

function normalizeStoredPart(raw: unknown): MessagePart | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const part = raw as Record<string, unknown>;
  const id = typeof part.id === 'string' && part.id ? part.id : randomId();

  if (part.type === 'text' || part.type === 'thinking') {
    if (typeof part.content !== 'string') return null;
    return { id, type: part.type, content: part.content };
  }

  if (
    part.type === 'tool' &&
    part.toolCall &&
    typeof part.toolCall === 'object'
  ) {
    const tc = part.toolCall as Record<string, unknown>;
    if (typeof tc.id !== 'string' || typeof tc.name !== 'string') return null;
    const rawStatus = tc.status;
    const status: ToolCallStatus =
      rawStatus === 'completed' || rawStatus === 'error' ? rawStatus : 'error';
    return {
      id,
      type: 'tool',
      toolCall: {
        id: tc.id,
        name: tc.name,
        rawArgs: typeof tc.rawArgs === 'string' ? tc.rawArgs : '',
        args:
          tc.args && typeof tc.args === 'object' && !Array.isArray(tc.args)
            ? (tc.args as Record<string, unknown>)
            : undefined,
        result: typeof tc.result === 'string' ? tc.result : undefined,
        status,
      },
    };
  }

  return null;
}

function normalizeStoredMessage(raw: unknown): ChatMessage | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const msg = raw as Record<string, unknown>;
  if (typeof msg.id !== 'string' || !msg.id) return null;
  if (msg.role !== 'user' && msg.role !== 'assistant') return null;

  const content = typeof msg.content === 'string' ? msg.content : '';
  const createdAt =
    typeof msg.createdAt === 'string' ? msg.createdAt : clockIso();
  const rawParts = Array.isArray(msg.parts) ? msg.parts : [];
  const parts = rawParts
    .map(normalizeStoredPart)
    .filter((entry): entry is MessagePart => entry !== null);

  if (parts.length === 0 && content) {
    parts.push({ id: `${msg.id}-text`, type: 'text', content });
  }
  const plan = normalizePlan(msg.plan);

  return {
    id: msg.id,
    role: msg.role,
    content,
    parts: finalizeParts(parts, true),
    createdAt,
    isStreaming: false,
    ...(typeof msg.error === 'string' && msg.error ? { error: msg.error } : {}),
    ...(plan ? { plan } : {}),
  };
}

export function normalizeStoredConversations(raw: unknown): Conversation[] {
  if (!Array.isArray(raw)) return [];
  const result: Conversation[] = [];
  const seenIds = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    if (
      typeof record.id !== 'string' ||
      !record.id ||
      typeof record.title !== 'string'
    )
      continue;
    // 중복 id = React key 충돌 · 동기화 혼선 — 유효한 것 중 앞(최신)의 것만 둔다
    if (seenIds.has(record.id)) continue;
    seenIds.add(record.id);
    const rawMessages = Array.isArray(record.messages) ? record.messages : [];
    const messages = rawMessages
      .map(normalizeStoredMessage)
      .filter((entry): entry is ChatMessage => entry !== null);
    const createdAt =
      typeof record.createdAt === 'string' ? record.createdAt : clockIso();
    const updatedAt = normalizeStamp(record.updatedAt);
    result.push({
      id: record.id,
      title: record.title || '새 대화',
      createdAt,
      updatedAt,
      messages,
    });
  }
  return result.slice(0, MAX_STORED_CONVERSATIONS);
}

function isQuotaError(error: unknown): boolean {
  return (
    error instanceof DOMException &&
    (error.name === 'QuotaExceededError' ||
      error.name === 'NS_ERROR_DOM_QUOTA_REACHED')
  );
}

function persistConversations(
  conversations: Conversation[],
  deletedId?: string,
): void {
  if (typeof window === 'undefined') return;
  try {
    // 목록 전체를 덮어쓰므로 저장 직전 값과 합친다 — 다른 탭이 방금 저장한 더 새 대화를 지우지 않게.
    // 방금 지운 대화는 삭제 기록 저장이 실패했어도(용량 초과) 합치지 않는다
    const tombstones = new Set(readTombstones());
    if (deletedId) tombstones.add(deletedId);
    const merged = mergeByRecency(
      conversations,
      loadStoredConversations(),
      tombstones,
    );
    let trimmed = merged.slice(0, MAX_STORED_CONVERSATIONS).map((conv) => ({
      ...conv,
      messages: conv.messages.map((msg) => ({
        ...msg,
        isStreaming: false,
        parts: finalizeParts(msg.parts, true),
        ...(msg.isStreaming && !msg.error ? { error: INTERRUPTED_ERROR } : {}),
      })),
    }));
    // 용량 초과면 오래된 대화부터 줄여 다시 저장한다 (목록은 최신순) — 조용히 저장을 멈추지 않게
    for (;;) {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
        return;
      } catch (error) {
        if (!isQuotaError(error) || trimmed.length <= 1) throw error;
        trimmed = trimmed.slice(0, Math.ceil(trimmed.length / 2));
      }
    }
  } catch {
    // 저장소를 쓸 수 없는 환경(사파리 비공개 모드 등) — 메모리 상태로 계속 동작
  }
}

function loadStoredConversations(): Conversation[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    return normalizeStoredConversations(JSON.parse(raw));
  } catch {
    return [];
  }
}

function updateAssistantMessage(
  conversations: Conversation[],
  conversationId: string,
  messageId: string,
  updater: (message: ChatMessage) => ChatMessage,
): Conversation[] {
  return conversations.map((conv) => {
    if (conv.id !== conversationId) return conv;
    // 응답이 없으면(다른 탭 내용으로 대체됨) 그대로 — updatedAt 을 올리면 낡은 사본이 더 새 것으로 저장된다
    if (!conv.messages.some((msg) => msg.id === messageId)) return conv;
    return {
      ...conv,
      updatedAt: nowIso(conv.updatedAt),
      messages: conv.messages.map((msg) =>
        msg.id === messageId ? updater(msg) : msg,
      ),
    };
  });
}

function appendTextPart(parts: MessagePart[], delta: string): MessagePart[] {
  const last = parts[parts.length - 1];
  if (last?.type === 'text') {
    return [...parts.slice(0, -1), { ...last, content: last.content + delta }];
  }
  return [...parts, { id: randomId(), type: 'text', content: delta }];
}

function appendThinkingPart(
  parts: MessagePart[],
  delta: string,
): MessagePart[] {
  const last = parts[parts.length - 1];
  if (last?.type === 'thinking') {
    return [...parts.slice(0, -1), { ...last, content: last.content + delta }];
  }
  return [...parts, { id: randomId(), type: 'thinking', content: delta }];
}

function upsertToolPart(
  parts: MessagePart[],
  toolId: string,
  updater: (existing?: ChatToolCall) => ChatToolCall,
): MessagePart[] {
  const index = parts.findIndex(
    (part) => part.type === 'tool' && part.toolCall.id === toolId,
  );
  if (index === -1) {
    return [
      ...parts,
      { id: `tool-${toolId}`, type: 'tool', toolCall: updater(undefined) },
    ];
  }
  const existing = parts[index];
  if (!existing || existing.type !== 'tool') return parts;
  const next = [...parts];
  next[index] = { ...existing, toolCall: updater(existing.toolCall) };
  return next;
}

interface ChatState {
  conversations: Conversation[];
  activeConversationId: string | null;
  hydrated: boolean;
  isStreaming: boolean;
  hydrate: () => void;
  startNewChat: () => void;
  selectConversation: (id: string) => void;
  renameConversation: (id: string, title: string) => void;
  deleteConversation: (id: string) => void;
  /** 다른 탭에서 아직 스트리밍 중인 응답 id — 빈 응답을 완료로 보이거나 다시 생성하지 않게 */
  remoteLiveMessageIds: string[];
  sendMessage: (content: string) => void;
  regenerateLastResponse: () => void;
  stopStreaming: () => void;
}

export const useChatStore = create<ChatState>((set, get) => {
  const runStreamForConversation = (
    conversationId: string,
    historyMessages: ChatMessage[],
    assistantMessageId: string,
  ) => {
    const aguiUrl = useWorkspaceViewStore.getState().aguiUrl;
    const run: ActiveRun = {
      conversationId,
      assistantMessageId,
      abort: () => undefined,
    };
    activeRun = run;
    let settled = false;
    // 다른 탭에 "생성 중" 알림 — 실행이 바뀌거나 끝나면 스스로 멈춘다
    writeLive(assistantMessageId, Date.now());
    const heartbeat = setInterval(() => {
      if (settled || activeRun !== run) {
        clearInterval(heartbeat);
        return;
      }
      writeLive(assistantMessageId, Date.now());
    }, LIVE_HEARTBEAT_MS);
    const withdrawLive = () => {
      clearInterval(heartbeat);
      writeLive(assistantMessageId, null);
    };
    // 스트림 이벤트로도 알림 갱신 — 숨겨진 탭에서 타이머가 늦어져도 받는 동안은 살아 있게
    let lastTouch = Date.now();
    const touchLive = () => {
      const now = Date.now();
      if (settled || activeRun !== run || now - lastTouch < LIVE_HEARTBEAT_MS)
        return;
      lastTouch = now;
      writeLive(assistantMessageId, now);
    };

    const callbacks: AguiStreamCallbacks = {
      onThinkingDelta: (delta) => {
        set((state) => ({
          conversations: updateAssistantMessage(
            state.conversations,
            conversationId,
            assistantMessageId,
            (msg) => ({
              ...msg,
              parts: appendThinkingPart(msg.parts, delta),
            }),
          ),
        }));
      },
      onTextDelta: (delta) => {
        set((state) => ({
          conversations: updateAssistantMessage(
            state.conversations,
            conversationId,
            assistantMessageId,
            (msg) => ({
              ...msg,
              content: msg.content + delta,
              parts: appendTextPart(msg.parts, delta),
            }),
          ),
        }));
      },
      onToolCallStart: (id, name) => {
        set((state) => ({
          conversations: updateAssistantMessage(
            state.conversations,
            conversationId,
            assistantMessageId,
            (msg) => ({
              ...msg,
              parts: upsertToolPart(msg.parts, id, () => ({
                id,
                name,
                rawArgs: '',
                status: 'running',
              })),
            }),
          ),
        }));
      },
      onToolCallArgs: (id, delta, partialArgs) => {
        set((state) => ({
          conversations: updateAssistantMessage(
            state.conversations,
            conversationId,
            assistantMessageId,
            (msg) => ({
              ...msg,
              parts: upsertToolPart(msg.parts, id, (existing) => ({
                id,
                name: existing?.name ?? 'tool',
                rawArgs: (existing?.rawArgs ?? '') + delta,
                args: partialArgs ?? existing?.args,
                result: existing?.result,
                status: 'running',
              })),
            }),
          ),
        }));
      },
      onToolCallEnd: (id, args) => {
        set((state) => ({
          conversations: updateAssistantMessage(
            state.conversations,
            conversationId,
            assistantMessageId,
            (msg) => ({
              ...msg,
              parts: upsertToolPart(msg.parts, id, (existing) => ({
                id,
                name: existing?.name ?? 'tool',
                rawArgs: existing?.rawArgs ?? '',
                args: args ?? existing?.args,
                result: existing?.result,
                status:
                  existing?.result !== undefined ? 'completed' : 'running',
              })),
            }),
          ),
        }));
      },
      onToolCallResult: (id, result) => {
        set((state) => ({
          conversations: updateAssistantMessage(
            state.conversations,
            conversationId,
            assistantMessageId,
            (msg) => ({
              ...msg,
              parts: upsertToolPart(msg.parts, id, (existing) => ({
                id,
                name: existing?.name ?? 'tool',
                rawArgs: existing?.rawArgs ?? '',
                args: existing?.args,
                result,
                status: 'completed',
              })),
            }),
          ),
        }));
      },
      onPlan: (plan) => {
        set((state) => ({
          conversations: updateAssistantMessage(
            state.conversations,
            conversationId,
            assistantMessageId,
            (msg) => ({ ...msg, plan }),
          ),
        }));
      },
      onFinish: (reason) => {
        settled = true;
        const isCurrent = activeRun === run;
        if (isCurrent) {
          activeRun = null;
        }
        set((state) => {
          const conversations = updateAssistantMessage(
            state.conversations,
            conversationId,
            assistantMessageId,
            (msg) => ({
              ...msg,
              isStreaming: false,
              parts: finalizeParts(msg.parts, reason === 'aborted'),
              // 중단 표시 — 잘린 응답(특히 OpenUI)을 완성본처럼 보이지 않게 하고, 빈 응답에도 액션 행을 띄운다
              ...(reason === 'aborted' && !msg.error
                ? { error: '응답 생성을 중단했습니다.' }
                : {}),
            }),
          );
          persistConversations(conversations);
          return {
            conversations,
            ...(isCurrent ? { isStreaming: false } : {}),
          };
        });
        // 최종 내용을 저장한 뒤 알림을 거둔다 — 반대 순서면 다른 탭이 잠깐 저장된 중단 표시를 보여 준다
        withdrawLive();
      },
      onError: (rawErrorMessage, cause) => {
        settled = true;
        // 페이지가 내려가며 끊긴 요청(새로고침 등)의 "network error" 대신 중단 표시를 남긴다.
        // 에이전트가 보낸 RUN_ERROR 는 언로드와 무관하므로 그대로
        const errorMessage =
          unloading && cause !== 'run' ? INTERRUPTED_ERROR : rawErrorMessage;
        const isCurrent = activeRun === run;
        if (isCurrent) {
          activeRun = null;
        }
        set((state) => {
          const conversations = updateAssistantMessage(
            state.conversations,
            conversationId,
            assistantMessageId,
            (msg) => ({
              ...msg,
              isStreaming: false,
              error: errorMessage,
              parts: finalizeParts(msg.parts, true),
            }),
          );
          persistConversations(conversations);
          return {
            conversations,
            ...(isCurrent ? { isStreaming: false } : {}),
          };
        });
        withdrawLive();
      },
    };
    for (const key of [
      'onThinkingDelta',
      'onTextDelta',
      'onToolCallStart',
      'onToolCallArgs',
      'onToolCallEnd',
      'onToolCallResult',
      'onPlan',
    ] as const) {
      const handler = callbacks[key] as (...args: unknown[]) => void;
      (callbacks[key] as (...args: unknown[]) => void) = (...args) => {
        touchLive();
        handler(...args);
      };
    }

    let handle: ReturnType<typeof startAguiTurn>;
    try {
      handle = startAguiTurn({
        url: aguiUrl,
        threadId: conversationId,
        messages: historyMessages,
        callbacks,
      });
    } catch (error) {
      // 시작 자체가 throw 하면 콜백이 오지 않는다 — activeRun 이 남아 스트리밍 상태가 굳지 않게 실패로 마감
      callbacks.onError(
        getErrorMessage(error, '에이전트 실행을 시작하지 못했습니다.'),
      );
      return;
    }

    if (!settled && activeRun === run) {
      run.abort = handle.abort;
    }
  };

  // 저장은 목록 전체를 덮어쓴다 — 다른 탭이 저장한 목록을 받아 두지 않으면 다음 저장에서 지워진다.
  // 이 탭에서 스트리밍 중인 대화는 메시지 단위로 합친다: 다른 탭이 덧붙인 메시지는 받고,
  // 스트리밍 중인 응답만 메모리 쪽(최신)을 쓴다. 다른 탭이 그 대화를 지웠으면 실행을 멈추고 따른다.
  const mergeLive = (
    live: Conversation,
    stored: Conversation,
  ): Conversation => {
    const local = new Map(live.messages.map((m) => [m.id, m]));
    const run = activeRun;
    const messages = stored.messages.map((m) =>
      run && m.id === run.assistantMessageId ? (local.get(m.id) ?? m) : m,
    );
    const seen = new Set(messages.map((m) => m.id));
    // 상대 탭이 아직 못 본 이 탭의 메시지(방금 보낸 질문 · 스트리밍 응답)는 뒤에 유지
    for (const m of live.messages) if (!seen.has(m.id)) messages.push(m);
    return { ...stored, messages };
  };

  let remoteLiveTimer: ReturnType<typeof setTimeout> | undefined;
  const refreshRemoteLive = () => {
    if (typeof window === 'undefined') return;
    const now = Date.now();
    const fresh = Object.entries(readLive()).filter(
      ([id, at]) =>
        now - at < LIVE_TTL_MS && id !== activeRun?.assistantMessageId,
    );
    const ids = fresh.map(([id]) => id).sort();
    const current = get().remoteLiveMessageIds;
    if (ids.join() !== current.join()) set({ remoteLiveMessageIds: ids });
    // heartbeat 가 끊긴(죽은 탭) 알림은 만료 시각에 다시 확인해 걷어 낸다
    clearTimeout(remoteLiveTimer);
    if (fresh.length > 0) {
      const expiresIn = Math.min(
        ...fresh.map(([, at]) => at + LIVE_TTL_MS - now),
      );
      remoteLiveTimer = setTimeout(
        refreshRemoteLive,
        Math.max(expiresIn, 0) + 50,
      );
    }
  };

  let listeningToOtherTabs = false;
  const listenToOtherTabs = () => {
    if (listeningToOtherTabs || typeof window === 'undefined') return;
    listeningToOtherTabs = true;
    window.addEventListener('storage', (event) => {
      if (event.key === LIVE_KEY || event.key === null) refreshRemoteLive();
      // key === null: 다른 탭의 localStorage.clear()
      if (event.key !== STORAGE_KEY && event.key !== null) return;
      let incoming: Conversation[];
      try {
        incoming =
          event.key !== null && event.newValue
            ? normalizeStoredConversations(JSON.parse(event.newValue))
            : [];
      } catch {
        return;
      }
      observeStamps(incoming);
      const tombstones = new Set(readTombstones());
      const run = activeRun;
      const liveId = run?.conversationId;
      // 목록에서 빠졌다고 삭제는 아니다(상대가 이 탭의 저장을 아직 못 봤을 수 있음) — 삭제 기록으로만 판단
      const liveDeleted =
        liveId !== undefined &&
        !incoming.some((c) => c.id === liveId) &&
        tombstones.has(liveId);

      let yieldRun = liveDeleted;
      set((state) => {
        const live =
          liveId !== undefined && !liveDeleted
            ? state.conversations.find((c) => c.id === liveId)
            : undefined;
        // 대화마다 더 새 사본을 고른다 — 늦게 도착한 낡은 저장이 이 탭의 완료 응답을 덮지 않게.
        // clear() 는 목록을 비운 것으로 따른다.
        let conversations =
          event.key === null
            ? []
            : mergeByRecency(
                state.conversations.filter((c) => c.id !== liveId),
                incoming,
                tombstones,
              );
        if (live && run) {
          const stored = conversations.find((c) => c.id === live.id);
          if (!stored) {
            conversations = [live, ...conversations];
          } else {
            // 이 탭의 질문은 있는데 이 탭의 응답이 없다 = 상대 탭이 이 턴을 다시 생성했다 → 상대를 따른다
            const askIndex =
              live.messages.findIndex((m) => m.id === run.assistantMessageId) -
              1;
            const askId = live.messages[askIndex]?.id;
            const replaced =
              askId !== undefined &&
              stored.messages.some((m) => m.id === askId) &&
              !stored.messages.some((m) => m.id === run.assistantMessageId);
            if (replaced) yieldRun = true;
            else
              conversations = conversations.map((c) =>
                c.id === live.id ? mergeLive(live, c) : c,
              );
          }
        }
        const activeConversationId =
          state.activeConversationId === null ||
          conversations.some((c) => c.id === state.activeConversationId)
            ? state.activeConversationId
            : (conversations[0]?.id ?? null);
        return { conversations, activeConversationId };
      });
      // 상태를 먼저 바꾼 뒤 멈춰야 onFinish 저장이 지운 · 대체된 내용을 되살리지 않는다
      if (yieldRun) run?.abort();

      // 저장소 복제는 탭 간 비동기라 거의 동시에 저장하면 낡은 목록이 마지막에 남는다 →
      // 받은 목록보다 더 새 사본(또는 삭제 기록된 대화)을 가졌으면 다시 저장해 수렴시킨다.
      // 스트리밍 중인 대화 · 받은 목록에 없는 대화는 보지 않는다 — 탭끼리 번갈아 쓰는 루프 방지
      if (event.key === null) return;
      const incomingById = new Map(incoming.map((c) => [c.id, c]));
      const writeBack =
        incoming.some((c) => tombstones.has(c.id)) ||
        get().conversations.some((c) => {
          const theirs = incomingById.get(c.id);
          return (
            c.id !== activeRun?.conversationId &&
            theirs !== undefined &&
            theirs.updatedAt < c.updatedAt
          );
        });
      if (writeBack) persistConversations(get().conversations);
    });

    // 스트리밍 중 탭을 닫으면 onFinish 가 오지 않는다 — 받은 만큼 저장한다
    // 스트리밍 중인 응답은 저장 시 중단 표시가 붙는다(persistConversations).
    window.addEventListener('pagehide', () => {
      unloading = true;
      if (!activeRun) return;
      writeLive(activeRun.assistantMessageId, null);
      persistConversations(get().conversations);
    });
    // 새로고침 · 이동 때 브라우저는 pagehide 리스너보다 먼저 요청을 끊을 수 있다 — beforeunload 에서 미리 표시.
    // 이동이 취소돼 페이지가 남으면 곧 되돌린다(내려가는 페이지에선 이 타이머가 돌지 않는다)
    let unloadResetTimer: ReturnType<typeof setTimeout> | undefined;
    window.addEventListener('beforeunload', () => {
      unloading = true;
      clearTimeout(unloadResetTimer);
      unloadResetTimer = setTimeout(() => {
        unloading = false;
      }, 1_000);
    });
    // bfcache 에서 돌아온 페이지는 다시 평소대로 동작
    window.addEventListener('pageshow', () => {
      clearTimeout(unloadResetTimer);
      unloading = false;
    });
  };

  return {
    conversations: [],
    activeConversationId: null,
    hydrated: false,
    isStreaming: false,
    remoteLiveMessageIds: [],

    hydrate() {
      if (get().hydrated) return;
      // 오래 열려 있던 다른 탭이 지운 대화를 다시 저장했어도 불러올 때 거른다
      const deleted = new Set(readTombstones());
      const stored = loadStoredConversations().filter(
        (c) => !deleted.has(c.id),
      );
      observeStamps(stored);
      pruneDrafts(deleted);
      set({
        conversations: stored,
        activeConversationId: stored[0]?.id ?? null,
        hydrated: true,
      });
      listenToOtherTabs();
      refreshRemoteLive();
    },

    startNewChat() {
      if (activeRun) activeRun.abort();
      set({ activeConversationId: null, isStreaming: false });
    },

    selectConversation(id) {
      if (activeRun && activeRun.conversationId === id) {
        set({ activeConversationId: id });
        return;
      }
      if (activeRun) {
        activeRun.abort();
      }
      set({ activeConversationId: id, isStreaming: false });
    },

    renameConversation(id, title) {
      const trimmed = title.trim();
      if (!trimmed) return;
      set((state) => {
        const target = state.conversations.find((conv) => conv.id === id);
        if (!target) return {};
        // 갱신 시각이 바뀌어 다른 탭 · 새로고침에서는 맨 앞에 온다 — 이 탭도 같게
        const conversations = [
          { ...target, title: trimmed, updatedAt: nowIso(target.updatedAt) },
          ...state.conversations.filter((conv) => conv.id !== id),
        ];
        persistConversations(conversations);
        return { conversations };
      });
    },

    deleteConversation(id) {
      const deletingActiveRun = activeRun?.conversationId === id;
      if (deletingActiveRun) {
        activeRun?.abort();
      }
      recordTombstone(id);
      clearDraft(id);
      set((state) => {
        const conversations = state.conversations.filter(
          (conv) => conv.id !== id,
        );
        const activeConversationId =
          state.activeConversationId === id
            ? (conversations[0]?.id ?? null)
            : state.activeConversationId;
        persistConversations(conversations, id);
        return {
          conversations,
          activeConversationId,
          isStreaming: Boolean(activeRun),
        };
      });
    },

    stopStreaming() {
      if (activeRun) {
        activeRun.abort();
      }
    },

    sendMessage(rawContent) {
      const content = rawContent.trim();
      if (!content) return;
      if (activeRun) {
        activeRun.abort();
      }

      const timestamp = clockIso();
      const userMessage: ChatMessage = {
        id: randomId(),
        role: 'user',
        content,
        parts: [{ id: randomId(), type: 'text', content }],
        createdAt: timestamp,
      };
      const assistantMessageId = randomId();
      const assistantMessage: ChatMessage = {
        id: assistantMessageId,
        role: 'assistant',
        content: '',
        parts: [],
        createdAt: timestamp,
        isStreaming: true,
      };

      const state = get();
      const existing = state.activeConversationId
        ? state.conversations.find((c) => c.id === state.activeConversationId)
        : undefined;
      const conversationId: string = existing ? existing.id : randomId();
      let nextConversations: Conversation[];
      let historyForRequest: ChatMessage[];

      if (existing) {
        historyForRequest = [...existing.messages, userMessage];
        const updated: Conversation = {
          ...existing,
          title:
            existing.messages.length === 0
              ? deriveTitle(content)
              : existing.title,
          updatedAt: nowIso(existing.updatedAt),
          messages: [...existing.messages, userMessage, assistantMessage],
        };
        nextConversations = [
          updated,
          ...state.conversations.filter((c) => c.id !== existing.id),
        ];
      } else {
        historyForRequest = [userMessage];
        const created: Conversation = {
          id: conversationId,
          title: deriveTitle(content),
          createdAt: timestamp,
          updatedAt: nowIso(),
          messages: [userMessage, assistantMessage],
        };
        nextConversations = [created, ...state.conversations];
      }

      set({
        conversations: nextConversations,
        activeConversationId: conversationId,
        isStreaming: true,
      });
      persistConversations(nextConversations);

      runStreamForConversation(
        conversationId,
        historyForRequest,
        assistantMessageId,
      );
    },

    regenerateLastResponse() {
      const state = get();
      if (!state.activeConversationId || state.isStreaming || activeRun) return;
      const conv = state.conversations.find(
        (c) => c.id === state.activeConversationId,
      );
      if (!conv || conv.messages.length === 0) return;

      const lastUserIndex = [...conv.messages]
        .reverse()
        .findIndex((msg) => msg.role === 'user');
      if (lastUserIndex === -1) return;

      const cutIndex = conv.messages.length - 1 - lastUserIndex;
      const historyForRequest = conv.messages.slice(0, cutIndex + 1);
      const assistantMessageId = randomId();
      const assistantMessage: ChatMessage = {
        id: assistantMessageId,
        role: 'assistant',
        content: '',
        parts: [],
        createdAt: clockIso(),
        isStreaming: true,
      };

      // sendMessage 처럼 맨 앞으로 — 저장 상한(최신 N개) · 용량 축소에서 잘리지 않게
      const updatedConversations = [
        {
          ...conv,
          updatedAt: nowIso(conv.updatedAt),
          messages: [...historyForRequest, assistantMessage],
        },
        ...state.conversations.filter((item) => item.id !== conv.id),
      ];

      set({ conversations: updatedConversations, isStreaming: true });
      persistConversations(updatedConversations);
      runStreamForConversation(conv.id, historyForRequest, assistantMessageId);
    },
  };
});

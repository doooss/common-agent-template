'use client';

import { create } from 'zustand';
import type { ResumeEntry } from '@ag-ui/core';
import type {
  ChatMessage,
  ChatToolCall,
  Conversation,
  MessagePart,
  PendingApproval,
  ToolCallStatus,
} from '@/types/chat';
import { startAguiTurn, type AguiStreamCallbacks } from '@/lib/agui-client';
import { normalizePlan } from '@/lib/agent-plan';
import { APPROVAL_RESULT, type ApprovalAnswer } from '@/lib/agui-protocol';
import {
  clearDraft,
  moveDraft,
  NEW_CONVERSATION_DRAFT,
  pruneDrafts,
  saveDraft,
} from '@/lib/composer-draft';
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

/**
 * 대화를 어디에 두는가 — 웹 서버 설정(AGENT_BACKEND)이 정한다(connect → GET /api/sessions).
 * server: apps/api 세션(AGENT_BACKEND=fastapi). local: 이 브라우저의 localStorage(그 밖의 백엔드, 기본값).
 */
export type StorageMode = 'local' | 'server';
// 서버 저장 대화는 이 앱의 AG-UI 경로로만 보낸다 — 세션을 만든 서버가 run 도 받아야 한다
export const SERVER_AGUI_URL = '/api/ag-ui';
const SESSIONS_URL = '/api/sessions';
// 서버에 아직 만들지 못한 새 대화의 임시 id
const PENDING_ID_PREFIX = 'pending-';
// 창으로 돌아올 때 목록을 다시 받는 최소 간격
const REFRESH_MIN_INTERVAL_MS = 5_000;

interface SessionSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

interface SessionsResponse {
  ok: boolean;
  status: number;
  body: Record<string, unknown>;
}

async function sessionsRequest(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<SessionsResponse> {
  try {
    const response = await fetch(path, {
      method: init.method ?? 'GET',
      headers: {
        accept: 'application/json',
        ...(init.body === undefined
          ? {}
          : { 'content-type': 'application/json' }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: 'no-store',
    });
    const body: unknown = await response.json().catch(() => ({}));
    return {
      ok: response.ok,
      status: response.status,
      body: isRecord(body) ? body : {},
    };
  } catch {
    return { ok: false, status: 0, body: {} };
  }
}

function responseError(result: SessionsResponse, fallback: string): string {
  if (result.status === 0) return '웹 서버에 연결하지 못했습니다.';
  return typeof result.body.error === 'string' && result.body.error
    ? result.body.error
    : fallback;
}

function parseSummary(raw: unknown): SessionSummary | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !raw.id) return null;
  return {
    id: raw.id,
    title: typeof raw.title === 'string' && raw.title ? raw.title : '새 대화',
    createdAt: normalizeStamp(raw.createdAt),
    updatedAt: normalizeStamp(raw.updatedAt),
  };
}

function parseSummaries(raw: unknown): SessionSummary[] {
  return Array.isArray(raw)
    ? raw
        .map(parseSummary)
        .filter((entry): entry is SessionSummary => entry !== null)
    : [];
}

/** 서버가 보낸 메시지 — 저장된 대화와 같은 규칙으로 다듬고 승인 대기를 살린다 */
function normalizeServerMessages(raw: unknown): ChatMessage[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    const message = normalizeStoredMessage(item);
    if (!message) return [];
    const approvals =
      isRecord(item) && Array.isArray(item.approvals)
        ? item.approvals.filter(
            (entry): entry is PendingApproval =>
              isRecord(entry) &&
              typeof entry.id === 'string' &&
              typeof entry.tool === 'string',
          )
        : [];
    if (approvals.length === 0) return [message];
    const waiting = new Set(approvals.map((approval) => approval.id));
    return [
      {
        ...message,
        approvals,
        parts: markPending(message.parts, waiting),
      },
    ];
  });
}

/** 승인을 기다리는 도구 호출을 pending 으로 */
function markPending(
  parts: MessagePart[],
  ids: ReadonlySet<string>,
): MessagePart[] {
  return parts.map((part) =>
    part.type === 'tool' && ids.has(part.toolCall.id)
      ? { ...part, toolCall: { ...part.toolCall, status: 'pending' } }
      : part,
  );
}

/** 답한 승인 — 기다리던 도구 카드에 답을 적는다(실행 결과는 다음 응답에 온다) */
function settleApprovals(
  message: ChatMessage,
  answers: Record<string, boolean>,
): ChatMessage {
  const ids = new Set((message.approvals ?? []).map((approval) => approval.id));
  return {
    ...message,
    approvals: undefined,
    parts: message.parts.map((part) => {
      if (part.type !== 'tool' || !ids.has(part.toolCall.id)) return part;
      const approved = answers[part.toolCall.id] === true;
      return {
        ...part,
        toolCall: {
          ...part.toolCall,
          status: approved ? 'completed' : 'error',
          result:
            part.toolCall.result ??
            (approved ? APPROVAL_RESULT.approved : APPROVAL_RESULT.denied),
        },
      };
    }),
  };
}

function removeTrailingText(message: ChatMessage, text: string): ChatMessage {
  const last = message.parts.at(-1);
  if (last?.type !== 'text' || !last.content.endsWith(text)) return message;
  const remaining = last.content.slice(0, -text.length);
  return {
    ...message,
    content: message.content.endsWith(text)
      ? message.content.slice(0, -text.length)
      : message.content,
    parts: remaining
      ? [...message.parts.slice(0, -1), { ...last, content: remaining }]
      : message.parts.slice(0, -1),
  };
}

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
  // 코드 포인트로 자른다 — UTF-16 으로 자르면 이모지가 반쪽(외톨이 surrogate)이 되어 서버가 제목을 거부한다
  const chars = Array.from(clean);
  return chars.length > 48 ? `${chars.slice(0, 48).join('')}…` : clean;
}

function finalizeParts(
  parts: MessagePart[],
  abortedOrError: boolean,
  waiting: ReadonlySet<string> = new Set(),
): MessagePart[] {
  return parts.map((part) => {
    if (part.type !== 'tool' || waiting.has(part.toolCall.id)) return part;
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
  storage: StorageMode;
  /** 화면 위에 띄울 알림 — 서버 대화 목록 · 저장 요청 실패 */
  notice: string | null;
  /** 서버에서 메시지를 받는 중인 대화 */
  loadingConversationId: string | null;
  /**
   * 화면이 처음 뜰 때 — 서버가 알려 준 저장 위치(src/app/page.tsx)에 맞게 불러온다.
   * 위치를 모르면 GET /api/sessions 로 묻는다.
   */
  connect: (storage?: StorageMode) => void;
  /** 서버 저장: 대화 목록을 다시 받는다 */
  refreshConversations: () => void;
  /** 서버 저장: 승인 요청에 답하고 이어서 응답을 받는다 */
  answerApprovals: (
    messageId: string,
    answers: Record<string, boolean>,
  ) => void;
  dismissNotice: () => void;
  /** 브라우저 저장 대화를 불러온다 */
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
  // 서버 저장 대화는 apps/api 가 저장한다 — localStorage 에는 쓰지 않는다
  const persist = (conversations: Conversation[], deletedId?: string) => {
    if (get().storage !== 'server')
      persistConversations(conversations, deletedId);
  };

  const runStreamForConversation = (
    conversationId: string,
    historyMessages: ChatMessage[],
    assistantMessageId: string,
    options: { resume?: ResumeEntry[] } = {},
  ) => {
    const server = get().storage === 'server';
    const aguiUrl = server
      ? SERVER_AGUI_URL
      : useWorkspaceViewStore.getState().aguiUrl;
    // 다른 탭 알림(localStorage)은 브라우저 저장 대화만 — 서버 저장 대화는 탭마다 서버에서 다시 받는다
    const announce = (at: number | null) => {
      if (!server) writeLive(assistantMessageId, at);
    };
    const run: ActiveRun = {
      conversationId,
      assistantMessageId,
      abort: () => undefined,
    };
    activeRun = run;
    let settled = false;
    // 다른 탭에 "생성 중" 알림 — 실행이 바뀌거나 끝나면 스스로 멈춘다
    announce(Date.now());
    const heartbeat = setInterval(() => {
      if (settled || activeRun !== run) {
        clearInterval(heartbeat);
        return;
      }
      announce(Date.now());
    }, LIVE_HEARTBEAT_MS);
    const withdrawLive = () => {
      clearInterval(heartbeat);
      announce(null);
    };
    // 스트림 이벤트로도 알림 갱신 — 숨겨진 탭에서 타이머가 늦어져도 받는 동안은 살아 있게
    let lastTouch = Date.now();
    const touchLive = () => {
      const now = Date.now();
      if (settled || activeRun !== run || now - lastTouch < LIVE_HEARTBEAT_MS)
        return;
      lastTouch = now;
      announce(now);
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
      onTextRetract: (text) => {
        set((state) => ({
          conversations: updateAssistantMessage(
            state.conversations,
            conversationId,
            assistantMessageId,
            (msg) => removeTrailingText(msg, text),
          ),
        }));
      },
      onApprovals: (approvals) => {
        const waiting = new Set(approvals.map((approval) => approval.id));
        set((state) => ({
          conversations: updateAssistantMessage(
            state.conversations,
            conversationId,
            assistantMessageId,
            (msg) => ({
              ...msg,
              approvals,
              parts: markPending(msg.parts, waiting),
            }),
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
              parts: finalizeParts(
                msg.parts,
                reason === 'aborted',
                new Set((msg.approvals ?? []).map((approval) => approval.id)),
              ),
              // 중단 표시 — 잘린 응답(특히 OpenUI)을 완성본처럼 보이지 않게 하고, 빈 응답에도 액션 행을 띄운다
              ...(reason === 'aborted' && !msg.error
                ? { error: '응답 생성을 중단했습니다.' }
                : {}),
            }),
          );
          persist(conversations);
          return {
            conversations,
            ...(isCurrent ? { isStreaming: false } : {}),
          };
        });
        // 최종 내용을 저장한 뒤 알림을 거둔다 — 반대 순서면 다른 탭이 잠깐 저장된 중단 표시를 보여 준다
        withdrawLive();
        // 서버가 바꾼 대화 시각 · 순서를 받는다 — 이 탭의 변경이므로 다시 불러오지 않는다
        if (server) refreshList(conversationId);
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
          persist(conversations);
          return {
            conversations,
            ...(isCurrent ? { isStreaming: false } : {}),
          };
        });
        withdrawLive();
        // 실패는 다른 탭의 변경(승인 · 실행 충돌) 탓일 수 있다 — 서버에서 바뀌었으면 다시 불러온다
        if (server) refreshList();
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
      'onTextRetract',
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
        resume: options.resume,
        // 서버 저장 대화는 apps/api 가 이력을 가진다 — 이번 메시지만
        history: server ? 'latest' : 'full',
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

  // ─── 서버 저장(apps/api 세션) ───

  let connecting = false;
  let connected = false;
  // 저장 위치를 묻는 사이 보낸 메시지 — 위치를 알면 보낸다
  let queuedSend: string | null = null;
  let lastRefresh = 0;
  let listeningForFocus = false;
  const loading = new Set<string>();
  // 목록 요청 순번 — 늦게 온 옛 목록이 새 목록을 덮지 않게
  let listRequests = 0;
  let appliedList = 0;
  // 대화별 로컬 변경 순번 — 불러오는 사이 이 탭이 바꾼 대화는 받은 내용으로 덮지 않는다
  const edits = new Map<string, number>();
  const bumpEdit = (id: string) => edits.set(id, (edits.get(id) ?? 0) + 1);
  // 불러오는 중인 대화에 보낸 메시지 — 다 불러온 뒤 보낸다
  const waitingSends = new Map<string, string>();
  // 불러오지 못한 대화 — 이력 없이도 보낼 수 있다(서버가 이력을 가진다)
  const loadFailed = new Set<string>();

  /**
   * 서버 목록을 반영한다. 메시지를 받아 둔 대화 중 서버에서 바뀐 것은 다시 받을 대상으로 돌려준다.
   * adoptId: 이 탭이 방금 바꾼 대화 — 서버 시각만 받고 다시 받지 않는다.
   */
  const mergeSummaries = (
    summaries: SessionSummary[],
    adoptId?: string,
  ): string[] => {
    const stale: string[] = [];
    set((state) => {
      const byId = new Map(state.conversations.map((c) => [c.id, c]));
      const listed = new Set(summaries.map((summary) => summary.id));
      const liveId = activeRun?.conversationId;
      // 아직 서버에 없는 새 대화 · 응답 중인 대화는 목록에 없어도 둔다
      const kept = state.conversations.filter(
        (c) =>
          !listed.has(c.id) &&
          (c.id.startsWith(PENDING_ID_PREFIX) || c.id === liveId),
      );
      const conversations = [
        ...kept,
        ...summaries.map((summary): Conversation => {
          const existing = byId.get(summary.id);
          if (!existing)
            return { ...summary, messages: [], historyLoaded: false };
          const changed =
            existing.historyLoaded === true &&
            existing.updatedAt !== summary.updatedAt &&
            summary.id !== adoptId &&
            summary.id !== liveId;
          if (changed) stale.push(summary.id);
          return {
            ...existing,
            ...summary,
            historyLoaded: changed ? false : existing.historyLoaded,
          };
        }),
      ];
      const activeConversationId =
        state.activeConversationId !== null &&
        conversations.some((c) => c.id === state.activeConversationId)
          ? state.activeConversationId
          : null;
      return { conversations, activeConversationId };
    });
    return stale;
  };

  // 불러오는 동안 보낸 메시지 — 그 대화를 아직 보고 있으면 보내고, 떠났으면 초안으로 남긴다
  const flushWaitingSend = (id: string) => {
    const content = waitingSends.get(id);
    if (content === undefined) return;
    waitingSends.delete(id);
    if (get().activeConversationId === id && !activeRun)
      get().sendMessage(content);
    else saveDraft(id, content);
  };

  const loadConversation = (id: string) => {
    if (loading.has(id) || id.startsWith(PENDING_ID_PREFIX)) return;
    loading.add(id);
    const editAtStart = edits.get(id) ?? 0;
    set({ loadingConversationId: id });
    void sessionsRequest(`${SESSIONS_URL}/${encodeURIComponent(id)}`).then(
      (result) => {
        loading.delete(id);
        set((state) =>
          state.loadingConversationId === id
            ? { loadingConversationId: null }
            : {},
        );
        // 이 탭이 그 대화를 바꿨다(응답을 받는 중이거나 받았다) — 화면 쪽이 더 새롭다
        if (
          activeRun?.conversationId === id ||
          (edits.get(id) ?? 0) !== editAtStart
        )
          return;
        if (result.status === 404) {
          // 사라진 대화에 보내려던 메시지는 새 대화 입력창에 남긴다
          const unsent = waitingSends.get(id);
          waitingSends.delete(id);
          if (unsent !== undefined) saveDraft(NEW_CONVERSATION_DRAFT, unsent);
          set((state) => ({
            conversations: state.conversations.filter((c) => c.id !== id),
            activeConversationId:
              state.activeConversationId === id
                ? null
                : state.activeConversationId,
            notice: responseError(result, '대화를 찾을 수 없습니다.'),
          }));
          return;
        }
        if (!result.ok) {
          loadFailed.add(id);
          set({ notice: responseError(result, '대화를 불러오지 못했습니다.') });
          flushWaitingSend(id);
          return;
        }
        loadFailed.delete(id);
        const summary = parseSummary(result.body.session);
        const messages = normalizeServerMessages(result.body.messages);
        set((state) => ({
          conversations: state.conversations.map((c) =>
            c.id === id
              ? { ...c, ...(summary ?? {}), messages, historyLoaded: true }
              : c,
          ),
        }));
        flushWaitingSend(id);
      },
    );
  };

  const loadIfNeeded = (id: string | null) => {
    if (get().storage !== 'server' || id === null) return;
    const conv = get().conversations.find((c) => c.id === id);
    if (conv && !conv.historyLoaded && !conv.creating) loadConversation(id);
  };

  const refreshList = (adoptId?: string) => {
    if (get().storage !== 'server') return;
    lastRefresh = Date.now();
    const request = ++listRequests;
    void sessionsRequest(SESSIONS_URL).then((result) => {
      if (request < appliedList) return;
      appliedList = request;
      if (!result.ok) {
        set({
          notice: responseError(result, '대화 목록을 불러오지 못했습니다.'),
        });
        return;
      }
      const stale = mergeSummaries(
        parseSummaries(result.body.sessions),
        adoptId,
      );
      const active = get().activeConversationId;
      if (active && stale.includes(active)) loadConversation(active);
    });
  };

  // 다른 탭 · 다른 기기의 변경은 창으로 돌아올 때 받는다
  const listenForFocus = () => {
    if (listeningForFocus || typeof window === 'undefined') return;
    listeningForFocus = true;
    const onReturn = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastRefresh < REFRESH_MIN_INTERVAL_MS) return;
      refreshList();
    };
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('focus', onReturn);
  };

  const sendToServer = (
    content: string,
    userMessage: ChatMessage,
    assistantMessage: ChatMessage,
  ) => {
    const state = get();
    const existing = state.activeConversationId
      ? state.conversations.find((c) => c.id === state.activeConversationId)
      : undefined;
    const others = state.conversations.filter((c) => c.id !== existing?.id);
    // 새 메시지는 기다리던 승인을 거부로 답한다(apps/api: 답하지 않은 호출은 거절)
    const previous = (existing?.messages ?? []).map((m) =>
      m.approvals ? settleApprovals(m, {}) : m,
    );

    if (existing && !existing.id.startsWith(PENDING_ID_PREFIX)) {
      // 이력을 불러오는 중 — 받은 이력이 이 메시지를 덮거나 이 메시지가 이력을 가리지 않게 다 받은 뒤 보낸다
      if (!existing.historyLoaded && !loadFailed.has(existing.id)) {
        waitingSends.set(existing.id, content);
        loadIfNeeded(existing.id);
        return;
      }
      bumpEdit(existing.id);
      set({
        conversations: [
          {
            ...existing,
            messages: [...previous, userMessage, assistantMessage],
          },
          ...others,
        ],
        activeConversationId: existing.id,
        isStreaming: true,
      });
      runStreamForConversation(existing.id, [userMessage], assistantMessage.id);
      return;
    }

    // 새 대화 — 서버에 세션을 만든 뒤 보낸다. 만드는 동안은 임시 id 로 보인다
    const tempId = existing?.id ?? `${PENDING_ID_PREFIX}${randomId()}`;
    const title = existing?.title ?? deriveTitle(content);
    set({
      conversations: [
        {
          id: tempId,
          title,
          createdAt: existing?.createdAt ?? clockIso(),
          updatedAt: nowIso(existing?.updatedAt),
          messages: [...previous, userMessage, assistantMessage],
          historyLoaded: true,
          creating: true,
        },
        ...others,
      ],
      activeConversationId: tempId,
      isStreaming: true,
    });

    let cancelled = false;
    const finishCreating = (error: string) => {
      set((current) => ({
        conversations: updateAssistantMessage(
          current.conversations,
          tempId,
          assistantMessage.id,
          (msg) => ({ ...msg, isStreaming: false, error }),
        ).map((c) => (c.id === tempId ? { ...c, creating: false } : c)),
      }));
    };
    const creating: ActiveRun = {
      conversationId: tempId,
      assistantMessageId: assistantMessage.id,
      abort: () => {
        if (cancelled) return;
        cancelled = true;
        if (activeRun === creating) {
          activeRun = null;
          set({ isStreaming: false });
        }
        finishCreating('응답 생성을 중단했습니다.');
      },
    };
    activeRun = creating;

    void sessionsRequest(SESSIONS_URL, {
      method: 'POST',
      body: { title },
    }).then((result) => {
      const summary = result.ok ? parseSummary(result.body.session) : null;
      if (!summary) {
        if (cancelled) return;
        cancelled = true;
        if (activeRun === creating) {
          activeRun = null;
          set({ isStreaming: false });
        }
        finishCreating(responseError(result, '새 대화를 만들지 못했습니다.'));
        return;
      }
      // 만드는 사이 지운 대화 — 서버에 남기지 않는다
      if (!get().conversations.some((c) => c.id === tempId)) {
        void sessionsRequest(
          `${SESSIONS_URL}/${encodeURIComponent(summary.id)}`,
          { method: 'DELETE' },
        );
        return;
      }
      moveDraft(tempId, summary.id);
      set((current) => ({
        conversations: current.conversations.map((c) =>
          c.id === tempId
            ? {
                ...c,
                id: summary.id,
                createdAt: summary.createdAt,
                updatedAt: summary.updatedAt,
                creating: false,
              }
            : c,
        ),
        activeConversationId:
          current.activeConversationId === tempId
            ? summary.id
            : current.activeConversationId,
      }));
      if (cancelled || activeRun !== creating) return;
      runStreamForConversation(summary.id, [userMessage], assistantMessage.id);
    });
  };

  return {
    conversations: [],
    activeConversationId: null,
    hydrated: false,
    isStreaming: false,
    storage: 'local',
    notice: null,
    loadingConversationId: null,
    remoteLiveMessageIds: [],

    connect(storage) {
      if (connected) {
        refreshList();
        return;
      }
      // 브라우저 저장 — 바로 불러온다
      if (storage === 'local') {
        connected = true;
        get().hydrate();
        return;
      }
      // 서버 저장 — 목록이 오기 전에도 새 대화는 보낼 수 있다
      if (storage === 'server') set({ storage: 'server', hydrated: true });
      if (connecting) return;
      connecting = true;
      void sessionsRequest(SESSIONS_URL).then((result) => {
        connecting = false;
        const queued = queuedSend;
        queuedSend = null;
        if (result.body.storage === 'local') {
          connected = true;
          set({ storage: 'local', notice: null });
          get().hydrate();
        } else if (result.body.storage === 'server') {
          connected = result.ok;
          set({
            storage: 'server',
            hydrated: true,
            notice: result.ok
              ? null
              : responseError(result, '대화 목록을 불러오지 못했습니다.'),
          });
          lastRefresh = Date.now();
          listenForFocus();
          if (result.ok) {
            mergeSummaries(parseSummaries(result.body.sessions));
            const first = get().conversations[0];
            if (!queued && first && get().activeConversationId === null)
              get().selectConversation(first.id);
          }
        } else {
          set({
            notice: responseError(result, '대화 저장소를 확인하지 못했습니다.'),
          });
          return;
        }
        if (queued) get().sendMessage(queued);
      });
    },

    refreshConversations() {
      if (get().storage === 'server' && connected) refreshList();
      else get().connect();
    },

    dismissNotice() {
      set({ notice: null });
    },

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
        storage: 'local',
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
      loadIfNeeded(id);
    },

    renameConversation(id, title) {
      const trimmed = title.trim();
      if (!trimmed) return;
      if (get().storage === 'server') {
        const target = get().conversations.find((conv) => conv.id === id);
        if (!target || target.title === trimmed) return;
        const previous = target.title;
        set((state) => ({
          conversations: state.conversations.map((conv) =>
            conv.id === id ? { ...conv, title: trimmed } : conv,
          ),
        }));
        // 만드는 중인 대화는 서버 id 가 아직 없다 — 화면 제목만
        if (id.startsWith(PENDING_ID_PREFIX)) return;
        void sessionsRequest(`${SESSIONS_URL}/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: { title: trimmed },
        }).then((result) => {
          const summary = result.ok ? parseSummary(result.body.session) : null;
          if (summary) {
            // 서버는 이름을 바꾼 대화를 맨 앞에 둔다(updated_at) — 이 탭도 같게
            set((state) => {
              const conv = state.conversations.find((c) => c.id === id);
              if (!conv) return {};
              return {
                conversations: [
                  {
                    ...conv,
                    title: summary.title,
                    updatedAt: summary.updatedAt,
                  },
                  ...state.conversations.filter((c) => c.id !== id),
                ],
              };
            });
            return;
          }
          set((state) => ({
            conversations: state.conversations.map((conv) =>
              conv.id === id && conv.title === trimmed
                ? { ...conv, title: previous }
                : conv,
            ),
            notice: responseError(result, '대화 이름을 바꾸지 못했습니다.'),
          }));
        });
        return;
      }
      set((state) => {
        const target = state.conversations.find((conv) => conv.id === id);
        if (!target) return {};
        // 갱신 시각이 바뀌어 다른 탭 · 새로고침에서는 맨 앞에 온다 — 이 탭도 같게
        const conversations = [
          { ...target, title: trimmed, updatedAt: nowIso(target.updatedAt) },
          ...state.conversations.filter((conv) => conv.id !== id),
        ];
        persist(conversations);
        return { conversations };
      });
    },

    deleteConversation(id) {
      const deletingActiveRun = activeRun?.conversationId === id;
      if (deletingActiveRun) {
        activeRun?.abort();
      }
      const server = get().storage === 'server';
      const index = get().conversations.findIndex((conv) => conv.id === id);
      const removed = get().conversations[index];
      if (!server) recordTombstone(id);
      clearDraft(id);
      set((state) => {
        const conversations = state.conversations.filter(
          (conv) => conv.id !== id,
        );
        const activeConversationId =
          state.activeConversationId === id
            ? (conversations[0]?.id ?? null)
            : state.activeConversationId;
        persist(conversations, id);
        return {
          conversations,
          activeConversationId,
          isStreaming: Boolean(activeRun),
        };
      });
      if (!server) return;
      loadIfNeeded(get().activeConversationId);
      if (!removed || id.startsWith(PENDING_ID_PREFIX)) return;
      void sessionsRequest(`${SESSIONS_URL}/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }).then((result) => {
        // 이미 없으면 지운 것과 같다
        if (result.ok || result.status === 404) return;
        set((state) => {
          if (state.conversations.some((conv) => conv.id === id))
            return {
              notice: responseError(result, '대화를 지우지 못했습니다.'),
            };
          const conversations = [...state.conversations];
          conversations.splice(
            Math.min(index, conversations.length),
            0,
            removed,
          );
          return {
            conversations,
            notice: responseError(result, '대화를 지우지 못했습니다.'),
          };
        });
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
      // 저장 위치를 묻는 중 — 알면 보낸다(서버가 위치를 알려 준 화면에서는 생기지 않는다)
      if (connecting && get().storage !== 'server') {
        queuedSend = content;
        return;
      }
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

      if (get().storage === 'server') {
        sendToServer(content, userMessage, assistantMessage);
        return;
      }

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
      persist(nextConversations);

      runStreamForConversation(
        conversationId,
        historyForRequest,
        assistantMessageId,
      );
    },

    answerApprovals(messageId, answers) {
      const state = get();
      if (state.storage !== 'server' || state.isStreaming || activeRun) return;
      const conv = state.conversations.find(
        (c) => c.id === state.activeConversationId,
      );
      const target = conv?.messages.find((m) => m.id === messageId);
      if (!conv || !target?.approvals?.length) return;

      const resume: ResumeEntry[] = target.approvals.map((approval) => ({
        interruptId: approval.id,
        status: 'resolved',
        payload: {
          approved: answers[approval.id] === true,
        } satisfies ApprovalAnswer,
      }));
      const assistantMessage: ChatMessage = {
        id: randomId(),
        role: 'assistant',
        content: '',
        parts: [],
        createdAt: clockIso(),
        isStreaming: true,
      };
      bumpEdit(conv.id);
      set({
        conversations: [
          {
            ...conv,
            messages: [
              ...conv.messages.map((m) =>
                m.id === messageId ? settleApprovals(m, answers) : m,
              ),
              assistantMessage,
            ],
          },
          ...state.conversations.filter((c) => c.id !== conv.id),
        ],
        isStreaming: true,
      });
      runStreamForConversation(conv.id, [], assistantMessage.id, { resume });
    },

    regenerateLastResponse() {
      const state = get();
      // 서버 저장 대화는 apps/api 가 이력을 가진다 — 지난 응답을 되돌릴 수 없다
      if (state.storage === 'server') return;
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
      persist(updatedConversations);
      runStreamForConversation(conv.id, historyForRequest, assistantMessageId);
    },
  };
});

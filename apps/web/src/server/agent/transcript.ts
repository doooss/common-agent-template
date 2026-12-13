// 서버 저장 대화 — apps/api 의 세션 · run · 이벤트를 화면 메시지(ChatMessage)로 바꾼다.
// apps/api 는 run 마다 질문(prompt) · 마지막 턴의 답(output) · 이벤트(text.delta 제외)를 저장한다.
// 그래서 다시 연 대화는 run 마다 [질문, 도구 호출들 + 최종 답] 으로 보인다(도구 사이의 중간 문단은 없다).
import { z } from 'zod';
import { APPROVAL_RESULT } from '@/lib/agui-protocol';
import type {
  ChatMessage,
  ChatToolCall,
  MessagePart,
  PendingApproval,
} from '@/types/chat';
import {
  apiData,
  pageSchema,
  runEventSchema,
  runSchema,
  sessionSchema,
  ApiRequestError,
  retryWhileRunSettles,
  type ApiRun,
  type ApiRunEvent,
  type ApiSession,
  type FastapiConfig,
} from './fastapi-client';
import { approvalFromEvent, stopReasonNotice, toolResultText } from './fastapi';
import { MAX_TOOL_RESULT_CHARS, truncate } from './events';

const ROOT_AGENT = 'main';
const PAGE_SIZE = 100;
/** 다시 열 때 불러올 최근 run 수 — 그보다 오래된 run 은 화면에서 빠진다 */
export const MAX_TRANSCRIPT_RUNS = 200;
const EVENT_FETCH_CONCURRENCY = 6;
const RUN_FAILED = '에이전트 실행 중 오류가 발생했습니다.';
const RUN_IN_PROGRESS =
  '아직 응답을 만드는 중입니다. 잠시 뒤 대화를 다시 열어 보세요.';

export interface SessionSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface Transcript {
  session: SessionSummary;
  messages: ChatMessage[];
  /** 오래된 run 을 빼고 최근 MAX_TRANSCRIPT_RUNS 개만 담았다 */
  truncated: boolean;
}

function toSummary(session: ApiSession): SessionSummary {
  return {
    id: session.id,
    title: session.title || '새 대화',
    createdAt: session.created_at,
    updatedAt: session.updated_at,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

const sessionPath = (id: string) => `/v1/sessions/${encodeURIComponent(id)}`;

export async function listSessions(
  config: FastapiConfig,
  signal?: AbortSignal,
): Promise<SessionSummary[]> {
  const page = await apiData(
    config,
    `/v1/sessions?agent=${encodeURIComponent(config.agent)}&limit=${PAGE_SIZE}`,
    pageSchema(sessionSchema),
    { signal },
  );
  return page.items.map(toSummary);
}

/** 이 웹이 쓰는 에이전트의 세션만 — 다른 에이전트 세션은 없는 것으로 본다 */
async function getOwnSession(
  config: FastapiConfig,
  id: string,
  signal?: AbortSignal,
): Promise<ApiSession> {
  const session = await apiData(config, sessionPath(id), sessionSchema, {
    signal,
  });
  if (session.agent !== config.agent)
    throw new ApiRequestError(
      404,
      'SESSION_NOT_FOUND',
      '대화를 찾을 수 없습니다.',
    );
  return session;
}

export async function createSession(
  config: FastapiConfig,
  title: string,
  signal?: AbortSignal,
): Promise<SessionSummary> {
  const session = await apiData(config, '/v1/sessions', sessionSchema, {
    method: 'POST',
    body: { agent: config.agent, title },
    signal,
  });
  return toSummary(session);
}

export async function renameSession(
  config: FastapiConfig,
  id: string,
  title: string,
  signal?: AbortSignal,
): Promise<SessionSummary> {
  await getOwnSession(config, id, signal);
  const session = await apiData(config, sessionPath(id), sessionSchema, {
    method: 'PATCH',
    body: { title },
    signal,
  });
  return toSummary(session);
}

export async function deleteSession(
  config: FastapiConfig,
  id: string,
  signal?: AbortSignal,
): Promise<void> {
  await getOwnSession(config, id, signal);
  await retryWhileRunSettles(
    () =>
      apiData(config, sessionPath(id), z.unknown(), {
        method: 'DELETE',
        signal,
      }),
    signal,
  );
}

async function mapLimited<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]!);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return results;
}

export async function loadTranscript(
  config: FastapiConfig,
  id: string,
  signal?: AbortSignal,
): Promise<Transcript> {
  const session = await getOwnSession(config, id, signal);
  // 최신순으로 온다 — 최근 MAX_TRANSCRIPT_RUNS 개까지
  const newestFirst: ApiRun[] = [];
  let truncated = false;
  for (let page = 1; ; page += 1) {
    const result = await apiData(
      config,
      `${sessionPath(id)}/runs?limit=${PAGE_SIZE}&page=${page}`,
      pageSchema(runSchema),
      { signal },
    );
    newestFirst.push(...result.items);
    if (result.pagination.isLast || result.items.length === 0) break;
    if (newestFirst.length >= MAX_TRANSCRIPT_RUNS) {
      truncated = true;
      break;
    }
  }
  const runs = newestFirst.slice(0, MAX_TRANSCRIPT_RUNS).reverse();
  truncated ||= newestFirst.length > MAX_TRANSCRIPT_RUNS;

  const events = await mapLimited(runs, EVENT_FETCH_CONCURRENCY, (run) =>
    apiData(
      config,
      `/v1/runs/${encodeURIComponent(run.id)}/events`,
      z.array(runEventSchema),
      { signal },
    ),
  );
  const eventsByRun = new Map(runs.map((run, i) => [run.id, events[i]!]));
  return {
    session: toSummary(session),
    messages: buildTranscript(runs, eventsByRun),
    truncated,
  };
}

function assistantError(
  run: ApiRun,
  events: ApiRunEvent[],
): string | undefined {
  if (run.status === 'running') return RUN_IN_PROGRESS;
  if (run.status === 'failed') {
    const failed = events.findLast((event) => event.type === 'run.failed');
    return text(failed?.payload.message).slice(0, 500) || RUN_FAILED;
  }
  if (run.status === 'cancelled') return stopReasonNotice('cancelled');
  return stopReasonNotice(run.stop_reason);
}

/**
 * 승인을 기다리던 호출에 이어 간 run 이 낸 답 — call_id → 승인 여부.
 * 이어 간 run 은 그 호출을 permission approved · deny 로 다시 알리고, 처리 중에 끊긴 호출(승인됨)은 결과만 보낸다.
 */
function approvalAnswers(
  eventsByRun: ReadonlyMap<string, ApiRunEvent[]>,
): Map<string, boolean> {
  const answers = new Map<string, boolean>();
  for (const events of eventsByRun.values()) {
    const called = new Set<string>();
    for (const { type, agent, payload } of events) {
      if (agent !== ROOT_AGENT) continue;
      const callId = text(payload.call_id);
      if (!callId) continue;
      if (type === 'tool.call' || type === 'subagent.started') {
        called.add(callId);
        if (payload.permission === 'approved') answers.set(callId, true);
        else if (payload.permission === 'deny') answers.set(callId, false);
      } else if (
        (type === 'tool.result' || type === 'subagent.completed') &&
        !called.has(callId)
      ) {
        answers.set(callId, true);
      }
    }
  }
  return answers;
}

/** run(오래된 순) + run 별 이벤트 → 메시지. 마지막 run 이 승인 대기면 그 응답에 approvals 를 단다 */
export function buildTranscript(
  runs: ApiRun[],
  eventsByRun: ReadonlyMap<string, ApiRunEvent[]>,
): ChatMessage[] {
  const messages: ChatMessage[] = [];
  const answers = approvalAnswers(eventsByRun);
  runs.forEach((run, index) => {
    const events = [...(eventsByRun.get(run.id) ?? [])].sort(
      (a, b) => a.seq - b.seq,
    );
    if (run.prompt.trim())
      messages.push({
        id: `${run.id}:user`,
        role: 'user',
        content: run.prompt,
        parts: [
          { id: `${run.id}:user:text`, type: 'text', content: run.prompt },
        ],
        createdAt: run.created_at,
      });

    const tools = new Map<string, ChatToolCall>();
    const order: string[] = [];
    const approvals: PendingApproval[] = [];
    for (const { type, agent, payload } of events) {
      if (agent !== ROOT_AGENT) continue;
      const callId = text(payload.call_id);
      if (!callId) continue;
      if (type === 'tool.call' || type === 'subagent.started') {
        const args =
          type === 'tool.call'
            ? isRecord(payload.input)
              ? payload.input
              : {}
            : { task: text(payload.task) };
        if (!tools.has(callId)) order.push(callId);
        tools.set(callId, {
          id: callId,
          name: text(payload.name) || 'tool',
          rawArgs: JSON.stringify(args),
          args,
          status: 'running',
        });
      } else if (type === 'tool.result' || type === 'subagent.completed') {
        const existing = tools.get(callId);
        if (!existing) order.push(callId);
        tools.set(callId, {
          id: callId,
          name: existing?.name ?? (text(payload.name) || 'tool'),
          rawArgs: existing?.rawArgs ?? '',
          args: existing?.args,
          result: truncate(
            toolResultText(text(payload.output), payload.is_error === true),
            MAX_TOOL_RESULT_CHARS,
          ),
          status: 'completed',
        });
      } else if (type === 'approval.requested') {
        const approval = approvalFromEvent(payload);
        if (approval) approvals.push(approval);
      }
    }

    // 승인 대기는 마지막 run 만 — 그 뒤 run 이 이미 답했다
    const waiting =
      index === runs.length - 1 &&
      run.status === 'completed' &&
      run.stop_reason === 'approval_required' &&
      approvals.length > 0;
    const waitingIds = new Set(waiting ? approvals.map((a) => a.id) : []);
    const parts: MessagePart[] = order.map((callId) => {
      const call = tools.get(callId)!;
      const answer = answers.get(callId);
      // 결과 없이 끝난 호출: 승인 대기 · 뒤 run 에서 답한 승인(화면에서 답할 때와 같은 모양) · 그 밖은 실패
      const toolCall: ChatToolCall =
        call.status !== 'running'
          ? call
          : waitingIds.has(callId)
            ? { ...call, status: 'pending' }
            : answer !== undefined
              ? {
                  ...call,
                  status: answer ? 'completed' : 'error',
                  result: answer
                    ? APPROVAL_RESULT.approved
                    : APPROVAL_RESULT.denied,
                }
              : { ...call, status: 'error' };
      return { id: `tool-${callId}`, type: 'tool', toolCall };
    });
    const output = run.output ?? '';
    if (output)
      parts.push({ id: `${run.id}:text`, type: 'text', content: output });
    const error = waiting ? undefined : assistantError(run, events);
    messages.push({
      id: run.id,
      role: 'assistant',
      content: output,
      parts,
      createdAt: run.created_at,
      ...(error ? { error } : {}),
      ...(waiting ? { approvals } : {}),
    });
  });
  return messages;
}

// AGENT_BACKEND=fastapi — apps/api 의 run 스트림(SSE, agent_core/events.py 계약)을 AG-UI 로 바꾼다.
// 대화 이력 · 모델 키 · 도구 정책은 apps/api 가 가진다. 여기서는 이번 메시지(또는 승인 답)만 보낸다.
import type { PendingApproval } from '@/types/chat';
import { approvalInterrupt, isApproved } from '@/lib/agui-protocol';
import {
  AgentRunError,
  type AgentBackend,
  type AguiWriter,
  type InterruptOutcome,
} from './events';
import {
  ApiRequestError,
  apiFetch,
  retryWhileRunSettles,
  type FastapiConfig,
} from './fastapi-client';
import { readServerSentEvents } from './sse-reader';

// apps/api RunRequest.input 의 상한
export const MAX_INPUT_CHARS = 20_000;
// 하위 에이전트 내부 이벤트(agent = main/<이름>)는 보이지 않는다 — 결과는 subagent.completed 로 온다
const ROOT_AGENT = 'main';
const INCOMPLETE = 'API 서버의 응답이 완료되지 않은 채 끊겼습니다.';
const RUN_FAILED = '에이전트 실행 중 오류가 발생했습니다.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** 끝까지 가지 못한 run 의 stop_reason → 화면 문구. 정상 종료면 undefined */
export function stopReasonNotice(stopReason: unknown): string | undefined {
  switch (stopReason) {
    case 'max_turns':
      return '최대 턴 수에 도달해 응답을 멈췄습니다.';
    case 'budget':
      return '실행 예산을 넘어 응답을 멈췄습니다.';
    case 'refusal':
      return '모델이 이 요청에 응답하지 않았습니다.';
    case 'cancelled':
      return '응답 생성이 중단되었습니다.';
    default:
      return undefined;
  }
}

export function toolResultText(output: string, isError: boolean): string {
  return isError ? `오류: ${output}` : output;
}

export function approvalFromEvent(
  event: Record<string, unknown>,
): PendingApproval | null {
  const id = text(event.call_id);
  if (!id) return null;
  return {
    id,
    tool: text(event.name) || 'tool',
    input: isRecord(event.input) ? event.input : {},
    reason: text(event.reason),
    permission: event.permission === 'human_only' ? 'human_only' : 'ask',
  };
}

/** apps/api 이벤트 → AG-UI. run.failed 는 AgentRunError 로 던진다 */
export class FastapiRunMapper {
  private readonly approvals: PendingApproval[] = [];
  private completed: Record<string, unknown> | undefined;

  constructor(private readonly out: AguiWriter) {}

  get done(): boolean {
    return this.completed !== undefined;
  }

  handle(type: string, event: unknown): void {
    if (!isRecord(event)) return;
    if (typeof event.agent === 'string' && event.agent !== ROOT_AGENT) return;
    const out = this.out;
    switch (type) {
      case 'turn.started':
        // 다시 시도한 턴: 앞선 시도의 텍스트는 무효다(events.py TurnStarted)
        if (typeof event.attempt === 'number' && event.attempt > 1)
          out.retractTurn();
        out.beginTurn();
        return;
      case 'text.delta':
        out.textDelta(text(event.text));
        return;
      case 'tool.call':
      case 'subagent.started': {
        const id = text(event.call_id);
        if (!id) return;
        const input =
          type === 'tool.call'
            ? isRecord(event.input)
              ? event.input
              : {}
            : { task: text(event.task) };
        out.toolStart(id, text(event.name) || 'tool');
        out.toolArgs(id, JSON.stringify(input));
        out.toolEnd(id);
        return;
      }
      case 'tool.result':
      case 'subagent.completed': {
        const id = text(event.call_id);
        if (!id) return;
        // 승인 뒤 이어 가는 run 은 앞 run 에서 시작한 호출의 결과부터 보낸다
        out.toolStart(id, text(event.name) || 'tool');
        out.toolResult(
          id,
          toolResultText(text(event.output), event.is_error === true),
        );
        return;
      }
      case 'approval.requested': {
        const approval = approvalFromEvent(event);
        if (approval) this.approvals.push(approval);
        return;
      }
      case 'run.completed':
        this.completed = event;
        return;
      case 'run.failed':
        // apps/api 의 RunFailed.message 는 화면용 문구다
        throw new AgentRunError(
          text(event.message).slice(0, 500) || RUN_FAILED,
        );
    }
  }

  /** 스트림이 끝난 뒤 — 승인 대기면 interrupt, 중간에 멈춘 run 이면 AgentRunError */
  finish(): InterruptOutcome | void {
    if (!this.completed) throw new AgentRunError(INCOMPLETE);
    const stopReason = this.completed.stop_reason;
    if (stopReason === 'approval_required' && this.approvals.length > 0)
      return {
        type: 'interrupt',
        interrupts: this.approvals.map(approvalInterrupt),
      };
    const notice = stopReasonNotice(stopReason);
    if (notice) throw new AgentRunError(notice);
  }
}

export function fastapiBackend(config: FastapiConfig): AgentBackend {
  return async (run, out) => {
    let body: Record<string, unknown>;
    if (run.resume.length > 0) {
      body = {
        session_id: run.threadId,
        approvals: Object.fromEntries(
          run.resume.map((entry) => [
            entry.interruptId,
            isApproved(entry) ? 'approve' : 'deny',
          ]),
        ),
      };
    } else {
      const input = run.messages.at(-1)?.content ?? '';
      if (input.length > MAX_INPUT_CHARS)
        throw new AgentRunError(
          `메시지가 너무 깁니다. ${MAX_INPUT_CHARS.toLocaleString('ko-KR')}자 이하로 줄여 주세요.`,
        );
      body = { session_id: run.threadId, input };
    }

    let response: Response;
    try {
      response = await retryWhileRunSettles(
        () =>
          apiFetch(
            config,
            `/v1/agents/${encodeURIComponent(config.agent)}/runs`,
            {
              method: 'POST',
              body,
              signal: run.signal,
              accept: 'text/event-stream',
            },
          ),
        run.signal,
      );
    } catch (error) {
      if (error instanceof ApiRequestError)
        throw new AgentRunError(error.userMessage);
      throw error;
    }
    if (!response.body) throw new AgentRunError(INCOMPLETE);

    const mapper = new FastapiRunMapper(out);
    for await (const message of readServerSentEvents(response.body)) {
      let event: unknown;
      try {
        event = JSON.parse(message.data);
      } catch {
        console.error(`[agent] skipped malformed API event: ${message.event}`);
        continue;
      }
      mapper.handle(message.event, event);
      if (mapper.done) break;
    }
    return mapper.finish();
  };
}

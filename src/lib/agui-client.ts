import { HttpAgent, type Message as AGUIMessage } from '@ag-ui/client';
import type { ChatMessage, PlanStep } from '@/types/chat';
import { planFromState } from './agent-plan';
import { isValidAguiUrl } from '@/stores/workspace-view-store';
import { getErrorMessage, randomId } from './utils';

export interface AguiStreamCallbacks {
  onThinkingDelta: (delta: string) => void;
  onTextDelta: (delta: string) => void;
  onToolCallStart: (id: string, name: string) => void;
  onToolCallArgs: (
    id: string,
    delta: string,
    partialArgs?: Record<string, unknown>,
  ) => void;
  onToolCallEnd: (id: string, args?: Record<string, unknown>) => void;
  onToolCallResult: (id: string, result: string) => void;
  /** 공유 상태(STATE_SNAPSHOT · STATE_DELTA 적용 뒤)의 plan — 상태에 plan 배열이 있을 때만 */
  onPlan: (plan: PlanStep[]) => void;
  onFinish: (reason: 'completed' | 'aborted') => void;
  /**
   * cause — `run`: 에이전트가 보낸 RUN_ERROR, `transport`: 요청 · 연결 실패(페이지가 내려가며 끊긴 경우 포함).
   */
  onError: (message: string, cause?: 'run' | 'transport') => void;
}

export interface RunAguiTurnParams {
  url: string;
  threadId: string;
  messages: ChatMessage[];
  callbacks: AguiStreamCallbacks;
}

// 매 턴 전체 이력을 보내므로 대화가 길어지면 요청이 커진다 — 최근 구간만 보낸다.
// 내장 데모 route 의 한도(본문 64KB · 메시지 200개) 아래로 잡은 값. 외부 에이전트에 맞게 조정한다.
export const MAX_HISTORY_BYTES = 48 * 1024;
export const MAX_HISTORY_MESSAGES = 100;

const encoder = new TextEncoder();

export function toAguiMessages(messages: ChatMessage[]): AGUIMessage[] {
  const eligible = messages
    .filter(
      (message) => !message.isStreaming && message.content.trim().length > 0,
    )
    .map((message) => ({
      id: message.id,
      role: message.role,
      // 중단 · 실패로 잘린 응답은 그렇다고 알려 준다 — 반쯤 쓴 OpenUI 를 완성본으로 이어 쓰지 않게
      content: message.error
        ? `${message.content}\n\n[이 응답은 생성 도중 중단되었습니다]`
        : message.content,
    }));

  // 최신부터 예산 안에서 연속 구간을 고른다. 마지막 메시지(이번 질문)는 항상 포함.
  const picked: AGUIMessage[] = [];
  let bytes = encoder.encode('{"messages":[]}').length;
  for (let i = eligible.length - 1; i >= 0; i -= 1) {
    const message = eligible[i]!;
    const size = encoder.encode(JSON.stringify(message)).length + 1;
    if (
      picked.length > 0 &&
      (picked.length >= MAX_HISTORY_MESSAGES ||
        bytes + size > MAX_HISTORY_BYTES)
    )
      break;
    picked.unshift(message);
    bytes += size;
  }
  // 잘린 창이 assistant 로 시작하면 일부 백엔드가 거부한다 — 앞쪽 assistant 는 버린다(마지막 메시지는 유지)
  while (picked.length > 1 && picked[0]!.role === 'assistant') picked.shift();
  return picked;
}

/** 에이전트 호출 오류 → 사용자 문구. HTTP 413 은 원문 대신 해결 방법을 알려 준다. */
export function describeAgentError(error: unknown): string {
  const message = getErrorMessage(error, 'AG-UI 서버와 통신하지 못했습니다.');
  if (/^HTTP 413\b/.test(message))
    return '요청이 너무 큽니다. 메시지를 줄이거나 새 대화에서 다시 시도하세요.';
  return message;
}

export function startAguiTurn({
  url,
  threadId,
  messages,
  callbacks,
}: RunAguiTurnParams): {
  abort: () => void;
  done: Promise<void>;
} {
  if (!isValidAguiUrl(url)) {
    callbacks.onError(
      '유효하지 않은 AG-UI 엔드포인트 URL입니다. (/경로 또는 http/https만 허용)',
    );
    return {
      abort: () => undefined,
      done: Promise.resolve(),
    };
  }

  const agent = new HttpAgent({
    url: url.trim(),
    threadId,
    initialMessages: toAguiMessages(messages),
  });

  let aborted = false;
  let settled = false;

  const finishOnce = (reason: 'completed' | 'aborted') => {
    if (settled) return;
    settled = true;
    callbacks.onFinish(reason);
  };

  const errorOnce = (message: string, cause: 'run' | 'transport') => {
    if (settled) return;
    settled = true;
    callbacks.onError(message, cause);
  };

  // 끝난 run(중단 · 완료 · 오류) 뒤에 오는 이벤트는 버린다 — 한 스트림에 run 이 이어 와도 저장된 답을 건드리지 않게
  const live = () => !aborted && !settled;
  let lastPlan: string | undefined; // 마지막으로 넘긴 계획(JSON)
  const INCOMPLETE =
    '응답이 완료되지 않은 채 연결이 끝났습니다. 다시 생성해 보세요.';

  const done = agent
    .runAgent(
      { runId: randomId() },
      {
        onReasoningMessageContentEvent: ({ event }) => {
          if (live() && event.delta) {
            callbacks.onThinkingDelta(event.delta);
          }
        },
        onTextMessageContentEvent: ({ event }) => {
          if (live() && event.delta) {
            callbacks.onTextDelta(event.delta);
          }
        },
        onToolCallStartEvent: ({ event }) => {
          if (live()) {
            callbacks.onToolCallStart(event.toolCallId, event.toolCallName);
          }
        },
        onToolCallArgsEvent: ({ event, partialToolCallArgs }) => {
          if (live()) {
            callbacks.onToolCallArgs(
              event.toolCallId,
              event.delta,
              partialToolCallArgs as Record<string, unknown> | undefined,
            );
          }
        },
        onToolCallEndEvent: ({ event, toolCallArgs }) => {
          if (live()) {
            callbacks.onToolCallEnd(
              event.toolCallId,
              toolCallArgs as Record<string, unknown> | undefined,
            );
          }
        },
        onToolCallResultEvent: ({ event }) => {
          if (live()) {
            const content =
              typeof event.content === 'string'
                ? event.content
                : JSON.stringify(event.content, null, 2);
            callbacks.onToolCallResult(event.toolCallId, content);
          }
        },
        onRunErrorEvent: ({ event }) => {
          if (live()) {
            // code 'abort' = 클라이언트가 본문 읽기를 끊어 만든 RUN_ERROR(페이지 이탈 등) — 에이전트 오류가 아니다
            errorOnce(
              event.message || '에이전트 실행 중 오류가 발생했습니다.',
              event.code === 'abort' ? 'transport' : 'run',
            );
          }
        },
        // 스냅샷 · 델타가 적용된 전체 상태 — 끝난 run 뒤의 상태 변경은 버린다
        onStateChanged: ({ state }) => {
          if (!live()) return;
          // plan 을 지운 상태(remove /plan)는 빈 계획 — 같은 계획이면 store 를 건드리지 않는다
          const plan = planFromState(state) ?? (lastPlan ? [] : undefined);
          if (!plan) return;
          const key = JSON.stringify(plan);
          if (key === lastPlan) return;
          lastPlan = key;
          callbacks.onPlan(plan);
        },
        onRunFinishedEvent: () => {
          finishOnce('completed');
        },
      },
    )
    .then(() => {
      if (aborted) {
        finishOnce('aborted');
        return;
      }
      // RUN_FINISHED 없이 스트림이 닫힘(프록시 · 플랫폼 시간 제한 등) = 잘린 응답 — 완성본으로 저장하지 않는다
      errorOnce(INCOMPLETE, 'transport');
    })
    .catch((error: unknown) => {
      if (aborted) {
        finishOnce('aborted');
        return;
      }
      // 이벤트가 하나도 없는 응답(rxjs EmptyError)도 잘린 응답과 같다
      errorOnce(
        error instanceof Error && error.name === 'EmptyError'
          ? INCOMPLETE
          : describeAgentError(error),
        'transport',
      );
    });

  return {
    abort: () => {
      aborted = true;
      agent.abortRun();
      finishOnce('aborted');
    },
    done,
  };
}

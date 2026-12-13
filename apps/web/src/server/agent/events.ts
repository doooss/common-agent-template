// 에이전트 백엔드 공용 — AG-UI 이벤트를 SSE 로 내보내는 run 틀과, 열린 메시지 · 도구 호출을 추적하는 작성기.
// 백엔드는 텍스트 · 추론 · 도구 조각만 넘기고, START/END 짝과 run 의 시작 · 끝은 여기서 맞춘다.
// @ag-ui/client 는 짝이 어긋난 이벤트(START 없는 CONTENT, 열린 메시지가 남은 RUN_FINISHED)를 오류로 본다.
import {
  EventType,
  PROTOCOL_VERSION,
  type BaseEvent,
  type Interrupt,
} from '@ag-ui/core';
import { TEXT_RETRACT_EVENT } from '@/lib/agui-protocol';

/** 화면에 그대로 보여도 되는 실패. 그 밖의 예외는 서버 로그에만 남기고 일반 문구로 바꾼다 */
export class AgentRunError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AgentRunError';
  }
}

export interface AgentMessage {
  role: 'user' | 'assistant';
  content: string;
}

/** 앞 run 이 멈춘 interrupt 에 대한 답(RunAgentInput.resume) */
export interface ResumeAnswer {
  interruptId: string;
  status: 'resolved' | 'cancelled';
  payload?: unknown;
}

export interface AgentRun {
  threadId: string;
  runId: string;
  /** user 로 시작하고 user 로 끝나는 대화 (데모 · 승인 답만 보내는 run 은 비어 있을 수 있다) */
  messages: AgentMessage[];
  /** 앞 run 의 interrupt 에 대한 답 — 없으면 빈 배열 */
  resume: ResumeAnswer[];
  /** 클라이언트가 끊거나 스트림이 취소되면 abort — 외부 호출 · 하위 프로세스를 멈춘다 */
  signal: AbortSignal;
}

/** run 이 사람의 답을 기다리며 멈췄다 — RUN_FINISHED 의 outcome 으로 보낸다 */
export interface InterruptOutcome {
  type: 'interrupt';
  interrupts: Interrupt[];
}

export type AgentBackend = (
  run: AgentRun,
  out: AguiWriter,
) => Promise<InterruptOutcome | void>;

const GENERIC_ERROR = '에이전트 응답 중 오류가 발생했습니다.';
// 도구 결과는 카드에 펼쳐 보이는 용도 — 명령 출력 · 파일 내용이 스트림과 저장소를 채우지 않게 자른다
export const MAX_TOOL_RESULT_CHARS = 20_000;

export function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}\n…(잘림)` : text;
}

export class AguiWriter {
  private textId: string | undefined;
  private reasoningId: string | undefined;
  private wroteText = false;
  // beginTurn() 이후 보낸 텍스트 — retractTurn() 이 무른다
  private turnText = '';
  private wroteTextBeforeTurn = false;
  private readonly openTools = new Set<string>();
  private readonly seenTools = new Set<string>();

  constructor(private readonly send: (event: BaseEvent) => boolean) {}

  /** 가공 없이 보낸다 — 짝이 없는 이벤트(STATE_DELTA 등)용 */
  event(event: BaseEvent): boolean {
    return this.send(event);
  }

  textDelta(delta: string): void {
    if (!delta) return;
    this.endReasoning();
    if (!this.textId) {
      this.textId = crypto.randomUUID();
      this.send({
        type: EventType.TEXT_MESSAGE_START,
        messageId: this.textId,
        role: 'assistant',
      } as BaseEvent);
      // 클라이언트는 한 run 의 텍스트를 한 답변으로 잇는다 — 도구 호출을 사이에 둔 문단이 붙지 않게
      if (this.wroteText) this.content('\n\n');
    }
    this.content(delta);
    this.wroteText = true;
  }

  endText(): void {
    if (!this.textId) return;
    this.send({
      type: EventType.TEXT_MESSAGE_END,
      messageId: this.textId,
    } as BaseEvent);
    this.textId = undefined;
  }

  reasoningDelta(delta: string): void {
    if (!delta) return;
    this.endText();
    if (!this.reasoningId) {
      this.reasoningId = crypto.randomUUID();
      this.send({
        type: EventType.REASONING_START,
        messageId: this.reasoningId,
      } as BaseEvent);
      this.send({
        type: EventType.REASONING_MESSAGE_START,
        messageId: this.reasoningId,
        role: 'reasoning',
      } as BaseEvent);
    }
    this.send({
      type: EventType.REASONING_MESSAGE_CONTENT,
      messageId: this.reasoningId,
      delta,
    } as BaseEvent);
  }

  endReasoning(): void {
    if (!this.reasoningId) return;
    const messageId = this.reasoningId;
    this.reasoningId = undefined;
    this.send({
      type: EventType.REASONING_MESSAGE_END,
      messageId,
    } as BaseEvent);
    this.send({ type: EventType.REASONING_END, messageId } as BaseEvent);
  }

  /** 같은 id 를 다시 시작하면 무시한다 — 시작 · 완료 알림이 모두 오는 백엔드가 있다 */
  toolStart(id: string, name: string): void {
    if (this.seenTools.has(id)) return;
    this.endText();
    this.endReasoning();
    this.seenTools.add(id);
    this.openTools.add(id);
    this.send({
      type: EventType.TOOL_CALL_START,
      toolCallId: id,
      toolCallName: name,
    } as BaseEvent);
  }

  toolArgs(id: string, delta: string): void {
    if (!delta || !this.openTools.has(id)) return;
    this.send({
      type: EventType.TOOL_CALL_ARGS,
      toolCallId: id,
      delta,
    } as BaseEvent);
  }

  toolEnd(id: string): void {
    if (!this.openTools.delete(id)) return;
    this.send({ type: EventType.TOOL_CALL_END, toolCallId: id } as BaseEvent);
  }

  toolResult(id: string, content: string): void {
    if (!this.seenTools.has(id)) return;
    this.toolEnd(id);
    this.send({
      type: EventType.TOOL_CALL_RESULT,
      messageId: crypto.randomUUID(),
      toolCallId: id,
      content: truncate(content, MAX_TOOL_RESULT_CHARS),
      role: 'tool',
    } as BaseEvent);
  }

  /** 모델 턴의 시작 — 이후 텍스트를 retractTurn() 으로 무를 수 있다 */
  beginTurn(): void {
    this.turnText = '';
    this.wroteTextBeforeTurn = this.wroteText;
  }

  /** beginTurn() 이후 보낸 텍스트를 무른다(CUSTOM text.retract) — 다시 시도한 턴의 앞선 시도 */
  retractTurn(): void {
    if (!this.turnText) return;
    this.endText();
    this.send({
      type: EventType.CUSTOM,
      name: TEXT_RETRACT_EVENT,
      value: { text: this.turnText },
    } as BaseEvent);
    this.turnText = '';
    this.wroteText = this.wroteTextBeforeTurn;
  }

  /** 공유 상태 전체 — 계획(plan)은 src/lib/agent-plan.ts 형식 */
  state(snapshot: Record<string, unknown>): void {
    this.send({ type: EventType.STATE_SNAPSHOT, snapshot } as BaseEvent);
  }

  /** 열린 텍스트 · 추론 · 도구 호출을 닫는다 — RUN_FINISHED 전에 */
  closeAll(): void {
    this.endText();
    this.endReasoning();
    for (const id of [...this.openTools]) this.toolEnd(id);
  }

  private content(delta: string): void {
    this.turnText += delta;
    this.send({
      type: EventType.TEXT_MESSAGE_CONTENT,
      messageId: this.textId,
      delta,
    } as BaseEvent);
  }
}

/**
 * RUN_STARTED → 백엔드 → RUN_FINISHED(또는 RUN_ERROR)를 SSE 응답으로 낸다.
 * 요청이 끊기거나 응답 스트림이 취소되면 백엔드에 넘긴 signal 을 abort 하고, 더는 보내지 않는다.
 */
export function streamAgentRun(
  request: Request,
  input: Omit<AgentRun, 'signal' | 'resume'> & { resume?: ResumeAnswer[] },
  backend: AgentBackend,
): Response {
  const abort = new AbortController();
  const onRequestAbort = () => abort.abort();
  if (request.signal.aborted) abort.abort();
  else request.signal.addEventListener('abort', onRequestAbort, { once: true });

  const encoder = new TextEncoder();
  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: BaseEvent): boolean => {
        if (closed || abort.signal.aborted) return false;
        try {
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify(event)}\n\n`),
          );
          return true;
        } catch {
          closed = true;
          return false;
        }
      };
      const out = new AguiWriter(send);
      const { threadId, runId } = input;

      try {
        send({
          type: EventType.RUN_STARTED,
          threadId,
          runId,
          protocolVersion: PROTOCOL_VERSION,
        } as BaseEvent);
        const outcome = await backend(
          { ...input, resume: input.resume ?? [], signal: abort.signal },
          out,
        );
        if (abort.signal.aborted) return;
        out.closeAll();
        send({
          type: EventType.RUN_FINISHED,
          threadId,
          runId,
          ...(outcome ? { outcome } : {}),
        } as BaseEvent);
      } catch (error) {
        if (abort.signal.aborted) return;
        if (!(error instanceof AgentRunError))
          console.error('[agent] run failed', error);
        send({
          type: EventType.RUN_ERROR,
          message:
            error instanceof AgentRunError ? error.message : GENERIC_ERROR,
        } as BaseEvent);
      } finally {
        request.signal.removeEventListener('abort', onRequestAbort);
        if (!closed) {
          closed = true;
          try {
            controller.close();
          } catch {
            // 클라이언트가 먼저 취소했다
          }
        }
      }
    },
    cancel() {
      closed = true;
      abort.abort();
    },
  });

  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
    },
  });
}

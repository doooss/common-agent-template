// text/event-stream 응답 본문 → 메시지. apps/api(sse-starlette)의 run 스트림을 읽는다.
// 주석 줄(`: ping`)은 건너뛰고, data 여러 줄은 \n 으로 잇는다(SSE 명세).

export interface ServerSentEvent {
  /** event 필드 — 없으면 'message' */
  event: string;
  data: string;
  id?: string;
}

/** 줄바꿈 없이 이보다 길게 쌓이면 끊는다 — 잘못된 상대가 메모리를 채우지 않게 */
export const MAX_SSE_LINE_CHARS = 4 * 1024 * 1024;

export class SseFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SseFormatError';
  }
}

export async function* readServerSentEvents(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<ServerSentEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let event = '';
  let data: string[] = [];
  let id: string | undefined;

  function* takeLines(final: boolean): Generator<string> {
    for (;;) {
      const index = buffer.search(/[\r\n]/);
      if (index === -1) break;
      // \r 이 끝에 있으면 다음 조각의 \n 과 짝일 수 있다 — 더 받는다
      if (buffer[index] === '\r' && index === buffer.length - 1 && !final)
        break;
      const line = buffer.slice(0, index);
      const width =
        buffer[index] === '\r' && buffer[index + 1] === '\n' ? 2 : 1;
      buffer = buffer.slice(index + width);
      yield line;
    }
    if (buffer.length > MAX_SSE_LINE_CHARS)
      throw new SseFormatError('SSE line exceeds size limit.');
  }

  function dispatch(): ServerSentEvent | undefined {
    const message =
      data.length > 0
        ? { event: event || 'message', data: data.join('\n'), id }
        : undefined;
    event = '';
    data = [];
    return message;
  }

  function* consume(final: boolean): Generator<ServerSentEvent> {
    for (const line of takeLines(final)) {
      if (line === '') {
        const message = dispatch();
        if (message) yield message;
        continue;
      }
      if (line.startsWith(':')) continue;
      const colon = line.indexOf(':');
      const field = colon === -1 ? line : line.slice(0, colon);
      let value = colon === -1 ? '' : line.slice(colon + 1);
      if (value.startsWith(' ')) value = value.slice(1);
      if (field === 'event') event = value;
      else if (field === 'data') data.push(value);
      else if (field === 'id' && !value.includes('\0')) id = value;
    }
  }

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      yield* consume(false);
    }
    buffer += decoder.decode();
    yield* consume(true);
    // 빈 줄 없이 끝난 마지막 메시지는 명세상 버린다
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

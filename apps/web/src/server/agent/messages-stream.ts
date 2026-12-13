// Claude Messages API 스트림 이벤트(message_start · content_block_* …) → AG-UI.
// Claude API(SDK 스트림)와 Claude Code(stream-json 의 stream_event)가 같은 모양을 쓴다.
// 이벤트는 외부 입력이므로 필드마다 형을 확인하고, 모르는 블록 · 델타는 버린다.
import type { AguiWriter } from './events';

type Json = Record<string, unknown>;

export const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const str = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

/** 도구 결과 content(문자열 · 블록 배열 · 그 밖) → 카드에 보일 글자 */
export function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    const texts = content
      .map((block) => (isRecord(block) ? str(block.text) : undefined))
      .filter((text): text is string => text !== undefined);
    if (texts.length) return texts.join('\n');
  }
  return content === undefined ? '' : JSON.stringify(content, null, 2);
}

type Block =
  { kind: 'text' } | { kind: 'thinking' } | { kind: 'tool'; id: string };

export class MessagesStreamMapper {
  // 블록 index 는 메시지마다 0 부터 — message_start 에서 비운다
  private readonly blocks = new Map<number, Block>();

  constructor(private readonly out: AguiWriter) {}

  handle(event: unknown): void {
    if (!isRecord(event)) return;
    switch (event.type) {
      case 'message_start':
        this.blocks.clear();
        return;
      case 'content_block_start':
        this.start(event);
        return;
      case 'content_block_delta':
        this.delta(event);
        return;
      case 'content_block_stop':
        this.stop(event);
        return;
    }
  }

  private start(event: Json): void {
    const index = event.index;
    const block = event.content_block;
    if (typeof index !== 'number' || !isRecord(block)) return;
    const type = str(block.type) ?? '';
    if (type === 'text') {
      this.blocks.set(index, { kind: 'text' });
      this.out.textDelta(str(block.text) ?? '');
    } else if (type === 'thinking') {
      this.blocks.set(index, { kind: 'thinking' });
      this.out.reasoningDelta(str(block.thinking) ?? '');
    } else if (type === 'tool_use' || type === 'server_tool_use') {
      const id = str(block.id);
      const name = str(block.name);
      if (!id || !name) return;
      this.blocks.set(index, { kind: 'tool', id });
      this.out.toolStart(id, name);
    } else if (type.endsWith('_tool_result')) {
      // 서버 도구(web_search 등)의 결과 — 짝인 server_tool_use 카드에 붙인다
      const id = str(block.tool_use_id);
      if (id) this.out.toolResult(id, resultText(block.content));
    }
    // fallback(안전 정책으로 다른 모델이 이어 받음) · redacted_thinking 등은 화면에 보일 것이 없다
  }

  private delta(event: Json): void {
    const index = event.index;
    const delta = event.delta;
    if (typeof index !== 'number' || !isRecord(delta)) return;
    const block = this.blocks.get(index);
    if (!block) return;
    if (block.kind === 'text' && delta.type === 'text_delta')
      this.out.textDelta(str(delta.text) ?? '');
    else if (block.kind === 'thinking' && delta.type === 'thinking_delta')
      this.out.reasoningDelta(str(delta.thinking) ?? '');
    else if (block.kind === 'tool' && delta.type === 'input_json_delta')
      this.out.toolArgs(block.id, str(delta.partial_json) ?? '');
  }

  private stop(event: Json): void {
    const index = event.index;
    if (typeof index !== 'number') return;
    const block = this.blocks.get(index);
    this.blocks.delete(index);
    if (block?.kind === 'text') this.out.endText();
    else if (block?.kind === 'thinking') this.out.endReasoning();
    else if (block?.kind === 'tool') this.out.toolEnd(block.id);
  }
}

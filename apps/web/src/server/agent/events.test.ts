// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { EventType, type BaseEvent } from '@ag-ui/core';
import {
  AgentRunError,
  AguiWriter,
  MAX_TOOL_RESULT_CHARS,
  streamAgentRun,
} from './events';
import { readSse } from './test-sse';

function recorder() {
  const events: Array<Record<string, unknown>> = [];
  const out = new AguiWriter((event: BaseEvent) => {
    events.push(event as unknown as Record<string, unknown>);
    return true;
  });
  return { events, out, types: () => events.map((e) => e.type) };
}

describe('AguiWriter', () => {
  it('pairs every START with an END and closes open parts before a tool call', () => {
    const { out, types } = recorder();
    out.reasoningDelta('think');
    out.textDelta('Let me look.');
    out.toolStart('t1', 'Read');
    out.toolArgs('t1', '{"file_path":"a"}');
    out.toolResult('t1', 'content');
    out.textDelta('Done.');
    out.closeAll();

    expect(types()).toEqual([
      EventType.REASONING_START,
      EventType.REASONING_MESSAGE_START,
      EventType.REASONING_MESSAGE_CONTENT,
      EventType.REASONING_MESSAGE_END,
      EventType.REASONING_END,
      EventType.TEXT_MESSAGE_START,
      EventType.TEXT_MESSAGE_CONTENT,
      EventType.TEXT_MESSAGE_END,
      EventType.TOOL_CALL_START,
      EventType.TOOL_CALL_ARGS,
      EventType.TOOL_CALL_END,
      EventType.TOOL_CALL_RESULT,
      EventType.TEXT_MESSAGE_START,
      EventType.TEXT_MESSAGE_CONTENT,
      EventType.TEXT_MESSAGE_CONTENT,
      EventType.TEXT_MESSAGE_END,
    ]);
  });

  it('separates paragraphs of a later text message, since the client joins them into one answer', () => {
    const { events, out } = recorder();
    out.textDelta('first');
    out.endText();
    out.textDelta('second');
    const deltas = events
      .filter((e) => e.type === EventType.TEXT_MESSAGE_CONTENT)
      .map((e) => e.delta)
      .join('');
    expect(deltas).toBe('first\n\nsecond');
  });

  it('ignores args and results for unknown or finished tool calls, and repeated starts', () => {
    const { out, types } = recorder();
    out.toolArgs('ghost', '{}');
    out.toolResult('ghost', 'x');
    out.toolStart('t1', 'shell');
    out.toolStart('t1', 'shell');
    out.toolEnd('t1');
    out.toolArgs('t1', '{}');
    expect(types()).toEqual([
      EventType.TOOL_CALL_START,
      EventType.TOOL_CALL_END,
    ]);
  });

  it('truncates long tool results', () => {
    const { events, out } = recorder();
    out.toolStart('t1', 'shell');
    out.toolResult('t1', 'x'.repeat(MAX_TOOL_RESULT_CHARS + 10));
    const result = events.find((e) => e.type === EventType.TOOL_CALL_RESULT);
    expect(String(result?.content).length).toBeLessThan(
      MAX_TOOL_RESULT_CHARS + 20,
    );
    expect(String(result?.content)).toMatch(/잘림/);
  });
});

describe('streamAgentRun', () => {
  const request = () => new Request('http://127.0.0.1:3000/api/ag-ui');
  const input = { threadId: 't', runId: 'r', messages: [] };

  it('closes open parts before RUN_FINISHED', async () => {
    const res = streamAgentRun(request(), input, async (_run, out) => {
      out.textDelta('hi');
      out.toolStart('t1', 'x');
    });
    const types = (await readSse(res)).map((e) => e.type);
    expect(types).toEqual([
      EventType.RUN_STARTED,
      EventType.TEXT_MESSAGE_START,
      EventType.TEXT_MESSAGE_CONTENT,
      EventType.TEXT_MESSAGE_END,
      EventType.TOOL_CALL_START,
      EventType.TOOL_CALL_END,
      EventType.RUN_FINISHED,
    ]);
  });

  it('shows AgentRunError messages but hides other errors behind a generic message', async () => {
    const shown = await readSse(
      streamAgentRun(request(), input, async () => {
        throw new AgentRunError('API 키를 확인하세요.');
      }),
    );
    expect(shown.at(-1)).toMatchObject({
      type: EventType.RUN_ERROR,
      message: 'API 키를 확인하세요.',
    });

    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const hidden = await readSse(
      streamAgentRun(request(), input, async () => {
        throw new Error('secret internal path /srv/keys');
      }),
    );
    expect(hidden.at(-1)?.type).toBe(EventType.RUN_ERROR);
    expect(JSON.stringify(hidden)).not.toContain('/srv/keys');
    expect(log).toHaveBeenCalled();
  });

  it('aborts the backend signal when the response stream is cancelled', async () => {
    let signal: AbortSignal | undefined;
    const res = streamAgentRun(request(), input, async (run) => {
      signal = run.signal;
      await new Promise((resolve) =>
        run.signal.addEventListener('abort', resolve),
      );
    });
    const reader = res.body!.getReader();
    await reader.read(); // RUN_STARTED
    await reader.cancel();
    expect(signal?.aborted).toBe(true);
  });
});

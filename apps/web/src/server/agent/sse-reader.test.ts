// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { MAX_SSE_LINE_CHARS, readServerSentEvents } from './sse-reader';

function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

async function collect(chunks: string[]) {
  const out = [];
  for await (const message of readServerSentEvents(streamOf(chunks)))
    out.push(message);
  return out;
}

describe('readServerSentEvents', () => {
  it('reads named events across chunk boundaries, including a split CRLF', async () => {
    expect(
      await collect([
        'event: text.delta\r',
        '\nid: 1\r\ndata: {"text":',
        '"안녕"}\r\n\r',
        '\n: ping\r\n\r\ndata: plain\n\n',
      ]),
    ).toEqual([
      { event: 'text.delta', data: '{"text":"안녕"}', id: '1' },
      { event: 'message', data: 'plain', id: '1' },
    ]);
  });

  it('joins multi-line data and drops a final message without a blank line', async () => {
    expect(await collect(['data: a\ndata:b\n\ndata: cut off'])).toEqual([
      { event: 'message', data: 'a\nb', id: undefined },
    ]);
  });

  it('decodes multi-byte characters split between chunks', async () => {
    const bytes = new TextEncoder().encode('data: 한글\n\n');
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, 8));
        controller.enqueue(bytes.slice(8));
        controller.close();
      },
    });
    const out = [];
    for await (const message of readServerSentEvents(stream)) out.push(message);
    expect(out).toEqual([{ event: 'message', data: '한글', id: undefined }]);
  });

  it('stops on a line that never ends instead of buffering it forever', async () => {
    await expect(
      collect(['data: ', 'x'.repeat(MAX_SSE_LINE_CHARS + 1)]),
    ).rejects.toThrow(/size limit/);
  });
});

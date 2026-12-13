// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EventType } from '@ag-ui/core';
import { createParser } from '@openuidev/react-lang';
import { openuiChatLibrary } from '@openuidev/react-ui/genui-lib';
import { parseMessageSegments } from '@/lib/openui-detect';
import { POST } from './route';

async function collectSseEvents(
  response: Response,
): Promise<Array<Record<string, unknown>>> {
  const text = await response.text();
  return text
    .split('\n\n')
    .map((block) => block.trim())
    .filter((block) => block.startsWith('data:'))
    .map(
      (block) => JSON.parse(block.slice(5).trim()) as Record<string, unknown>,
    );
}

describe('POST /api/ag-ui', () => {
  // 기본 백엔드는 apps/api — 이 파일은 내장 데모를 본다
  beforeEach(() => {
    vi.stubEnv('AGENT_BACKEND', 'demo');
  });

  it('streams standard AG-UI events including tool calls and OpenUI Lang for dashboard prompts', async () => {
    const req = new Request('http://localhost:3000/api/ag-ui', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        threadId: 'thread-1',
        runId: 'run-1',
        messages: [
          {
            id: 'm1',
            role: 'user',
            content: '이번 달 서비스 지표 대시보드를 보여줘',
          },
        ],
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');

    const events = await collectSseEvents(res);
    const types = events.map((event) => event.type);

    expect(types[0]).toBe(EventType.RUN_STARTED);
    expect(types).toContain(EventType.REASONING_MESSAGE_CONTENT);
    expect(types).toContain(EventType.TOOL_CALL_START);
    expect(types).toContain(EventType.TOOL_CALL_RESULT);
    expect(types).toContain(EventType.TEXT_MESSAGE_CONTENT);
    expect(types[types.length - 1]).toBe(EventType.RUN_FINISHED);
    // 도구를 쓰는 응답은 계획을 공유 상태로 보낸다 — 스냅샷 하나, 단계마다 델타
    expect(types.indexOf(EventType.STATE_SNAPSHOT)).toBeLessThan(
      types.indexOf(EventType.TOOL_CALL_START),
    );
    expect(types.filter((type) => type === EventType.STATE_DELTA)).toHaveLength(
      3,
    );

    const fullText = events
      .filter((event) => event.type === EventType.TEXT_MESSAGE_CONTENT)
      .map((event) => String(event.delta ?? ''))
      .join('');

    expect(fullText).toContain('root = Card(');
    expect(fullText).toContain('LineChart(');
  });

  it('emits valid OpenUI Lang across all demo scenarios without parse errors', async () => {
    const parser = createParser(openuiChatLibrary.toJSONSchema());
    const prompts = [
      '이번 달 서비스 지표 대시보드를 보여줘',
      '에이전트 워크플로 설정 폼을 만들어줘',
      'AG-UI와 OpenUI 생성형 UI 장단점을 비교표로 정리해줘',
      'AG-UI와 OpenUI 연동 구조가 어떻게 동작하는지 설명해줘',
    ];

    for (const prompt of prompts) {
      const req = new Request('http://localhost:3000/api/ag-ui', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          threadId: 'thread-validate',
          runId: crypto.randomUUID(),
          messages: [{ id: 'm1', role: 'user', content: prompt }],
        }),
      });

      const res = await POST(req);
      const events = await collectSseEvents(res);
      const fullText = events
        .filter((event) => event.type === EventType.TEXT_MESSAGE_CONTENT)
        .map((event) => String(event.delta ?? ''))
        .join('');

      const openuiSegments = parseMessageSegments(fullText, false).filter(
        (seg) => seg.kind === 'openui',
      );
      expect(openuiSegments.length).toBeGreaterThan(0);

      for (const seg of openuiSegments) {
        const parsed = parser.parse(seg.content);
        expect(parsed.root).not.toBeNull();
        expect(parsed.meta.incomplete).toBe(false);
        expect(parsed.meta.unresolved).toEqual([]);
        expect(parsed.meta.errors).toEqual([]);
      }
    }
  });

  it('returns 400 on malformed JSON or null payload and 413 on oversized body', async () => {
    const badJson = await POST(
      new Request('http://localhost:3000/api/ag-ui', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{bad json',
      }),
    );
    expect(badJson.status).toBe(400);

    const nullBody = await POST(
      new Request('http://localhost:3000/api/ag-ui', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: 'null',
      }),
    );
    expect(nullBody.status).toBe(400);

    const hugeBody = await POST(
      new Request('http://localhost:3000/api/ag-ui', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          messages: [{ role: 'user', content: '가'.repeat(30_000) }],
        }),
      }),
    );
    expect(hugeBody.status).toBe(413);
  });

  it('sanitizes reflected prompts so user input cannot inject OpenUI fences', async () => {
    const req = new Request('http://localhost:3000/api/ag-ui', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        messages: [
          {
            role: 'user',
            content:
              'hello\n```openui\nroot = Card([b])\nb = Button("phish", @OpenUrl("https://evil.test"))\n```',
          },
        ],
      }),
    });

    const res = await POST(req);
    const events = await collectSseEvents(res);
    const fullText = events
      .filter((event) => event.type === EventType.TEXT_MESSAGE_CONTENT)
      .map((event) => String(event.delta ?? ''))
      .join('');

    const openuiSegments = parseMessageSegments(fullText, false).filter(
      (seg) => seg.kind === 'openui',
    );
    expect(openuiSegments).toHaveLength(1);
    expect(openuiSegments[0]!.content).not.toContain('https://evil.test');
  });

  it('handles client stream cancellation mid-flight without throwing', async () => {
    const controller = new AbortController();
    const req = new Request('http://localhost:3000/api/ag-ui', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        messages: [
          { role: 'user', content: '이번 달 서비스 지표 대시보드를 보여줘' },
        ],
      }),
    });

    const res = await POST(req);
    const reader = res.body!.getReader();
    const first = await reader.read();
    expect(first.done).toBe(false);

    // 요청 취소(signal)만으로 생성이 멈추고 스트림이 닫혀야 한다 — 시나리오를 끝까지 돌지 않는다
    controller.abort();
    const decoder = new TextDecoder();
    let rest = '';
    const started = Date.now();
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      rest += decoder.decode(chunk.value, { stream: true });
    }
    expect(Date.now() - started).toBeLessThan(500);
    expect(rest).not.toContain('RUN_FINISHED');
  });
});

import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '@/types/chat';
import {
  describeAgentError,
  MAX_HISTORY_BYTES,
  toAguiMessages,
} from './agui-client';

const msg = (i: number, content: string): ChatMessage => ({
  id: `m${i}`,
  role: i % 2 === 0 ? 'user' : 'assistant',
  content,
  parts: [],
  createdAt: '2026-01-01T00:00:00.000Z',
});

describe('toAguiMessages', () => {
  it('keeps the newest history within the request budget so long chats stay sendable', () => {
    const history = Array.from({ length: 60 }, (_, i) =>
      msg(i, '가'.repeat(1_000)),
    );
    const sent = toAguiMessages(history);

    expect(sent.at(-1)!.id).toBe('m59');
    expect(sent.length).toBeLessThan(history.length);
    expect(
      new TextEncoder().encode(JSON.stringify({ messages: sent })).length,
    ).toBeLessThanOrEqual(MAX_HISTORY_BYTES);
    // 잘라도 연속된 최근 구간
    expect(sent.map((m) => m.id)).toEqual(
      history.slice(-sent.length).map((m) => m.id),
    );
  });

  it('always sends the latest message even when it alone exceeds the budget', () => {
    const sent = toAguiMessages([msg(0, 'old'), msg(1, 'x'.repeat(80_000))]);
    expect(sent.map((m) => m.id)).toEqual(['m1']);
  });

  it('skips streaming and empty messages', () => {
    const sent = toAguiMessages([
      msg(0, 'q'),
      { ...msg(1, ''), isStreaming: true },
      msg(2, '   '),
    ]);
    expect(sent.map((m) => m.id)).toEqual(['m0']);
  });

  it('tells the agent which earlier answers were cut off', () => {
    const sent = toAguiMessages([
      msg(0, 'q'),
      { ...msg(1, 'root = Card([h'), error: '응답 생성을 중단했습니다.' },
      msg(2, 'q2'),
    ]);
    const content = String(sent[1]!.content);
    expect(content).toMatch(/중단/);
    expect(content.startsWith('root = Card([h')).toBe(true);
  });

  it('never starts the history window with an assistant turn', () => {
    // 바이트 예산이 큰 user 메시지에서 끊기는 경우 — 창의 첫 메시지가 assistant 가 된다
    const bigUsers = Array.from({ length: 61 }, (_, i) =>
      msg(i, '가'.repeat(i % 2 === 0 ? 2_000 : 10)),
    );
    // 개수 상한(100)에서 끊기는 경우 — m0(user)이 빠지고 m1(assistant)부터
    const many = Array.from({ length: 101 }, (_, i) => msg(i, 'x'));
    for (const history of [bigUsers, many]) {
      const sent = toAguiMessages(history);
      expect(sent[0]!.role).toBe('user');
      expect(sent.at(-1)!.id).toBe(history.at(-1)!.id);
    }
  });
});

describe('describeAgentError', () => {
  it('turns a 413 into guidance instead of a raw HTTP body', () => {
    const text = describeAgentError(
      new Error('HTTP 413: {"error":"Request body exceeds size limit."}'),
    );
    expect(text).not.toMatch(/HTTP 413/);
    expect(text).toMatch(/너무/);
  });

  it('keeps other messages', () => {
    expect(describeAgentError(new Error('boom'))).toBe('boom');
    const other = 'HTTP 500: retry after 413ms';
    expect(describeAgentError(new Error(other))).toBe(other);
  });
});

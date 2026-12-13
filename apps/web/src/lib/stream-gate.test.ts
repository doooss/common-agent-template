import { describe, expect, it } from 'vitest';
import type { MessagePart } from '@/types/chat';
import {
  isNarration,
  plainNarration,
  STREAM_PROMOTE_CHARS,
  textPartMode,
} from './stream-gate';

const text = (content: string, id = 't'): MessagePart => ({
  id,
  type: 'text',
  content,
});
const tool: MessagePart = {
  id: 'tool',
  type: 'tool',
  toolCall: { id: 'c', name: 'search_docs', rawArgs: '', status: 'running' },
};

describe('textPartMode', () => {
  it('holds a short streaming text until it is clearly an answer', () => {
    expect(textPartMode([text('문서를 확인해 볼게요.')], 0, true)).toBe('hold');
  });

  it('turns held narration into a quiet line once a tool call follows', () => {
    expect(textPartMode([text('확인해 볼게요.'), tool], 0, true)).toBe('quiet');
    // 끝난 뒤에도 도구 뒤에 답이 있으면 같은 모양 — 완료 순간에 다시 그려지지 않게
    expect(
      textPartMode([text('확인해 볼게요.'), tool, text('답', 'b')], 0, false),
    ).toBe('quiet');
  });

  it('keeps holding while only thinking follows the narration', () => {
    const thinking: MessagePart = { id: 'th', type: 'thinking', content: '…' };
    expect(textPartMode([text('확인해 볼게요.'), thinking], 0, true)).toBe(
      'hold',
    );
    expect(textPartMode([text('확인해 볼게요.'), thinking], 0, false)).toBe(
      'answer',
    );
  });

  it('promotes the narration when a finished answer has no text after its last tool', () => {
    expect(
      textPartMode([text('회의를 내일 3시로 잡았습니다.'), tool], 0, false),
    ).toBe('answer');
    expect(
      textPartMode([text('확인해 볼게요.'), tool, text('  ', 'b')], 0, false),
    ).toBe('answer');
  });

  it('promotes long or structured text, and short text once the run ends', () => {
    const long = 'x'.repeat(STREAM_PROMOTE_CHARS);
    expect(textPartMode([text(long)], 0, true)).toBe('answer');
    expect(textPartMode([text(long), tool], 0, true)).toBe('answer');
    expect(textPartMode([text('## 요약\n- a')], 0, true)).toBe('answer');
    expect(textPartMode([text('root = Card([a])\na = ')], 0, true)).toBe(
      'answer',
    );
    expect(textPartMode([text('안녕하세요.')], 0, false)).toBe('answer');
  });

  it('holds only the last text part while streaming', () => {
    const parts = [text('앞 서술', 'a'), tool, text('뒤 서술', 'b')];
    expect(textPartMode(parts, 0, true)).toBe('quiet');
    expect(textPartMode(parts, 2, true)).toBe('hold');
    expect(textPartMode(parts, 2, false)).toBe('answer');
  });

  it('treats non-text parts as answers', () => {
    expect(textPartMode([tool], 0, true)).toBe('answer');
  });
});

describe('plainNarration', () => {
  it('strips inline Markdown and keeps link text', () => {
    expect(
      plainNarration('**`search_docs`**로 [문서](https://x.y)를 _볼게요_.'),
    ).toBe('search_docs로 문서를 볼게요.');
    expect(plainNarration('2 * 3 = 6, snake_case')).toBe(
      '2 * 3 = 6, snake_case',
    );
  });
});

describe('isNarration', () => {
  it('ignores surrounding whitespace', () => {
    expect(isNarration('  짧은 글  \n')).toBe(true);
  });
});

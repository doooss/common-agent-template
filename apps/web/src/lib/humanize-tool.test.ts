import { describe, expect, it } from 'vitest';
import {
  clean,
  formatToolName,
  humanizeTool,
  shortArgs,
} from './humanize-tool';

describe('humanizeTool', () => {
  it('uses a registered template, emphasising the object', () => {
    expect(
      humanizeTool('compare_architecture_options', { topic: 'AG-UI vs REST' }),
    ).toEqual({ pre: '아키텍처 비교 — ', obj: '“AG-UI vs REST”' });
    expect(
      humanizeTool('fetch_workspace_metrics', { period: 'last_6_months' }),
    ).toEqual({ pre: '워크스페이스 지표 조회', post: ' (최근 6개월)' });
    expect(humanizeTool('fetch_workspace_metrics', { period: 'Q3' }).post).toBe(
      ' (Q3)',
    );
  });

  it('degrades to the bare phrase while args are still streaming', () => {
    expect(humanizeTool('compare_architecture_options', {})).toEqual({
      pre: '아키텍처 비교',
    });
    expect(humanizeTool('fetch_workspace_metrics', undefined)).toEqual({
      pre: '워크스페이스 지표 조회',
    });
  });

  it('falls back to the formatted name and short args for unknown tools', () => {
    expect(humanizeTool('search_docs', { query: 'AG-UI' })).toEqual({
      pre: 'Search Docs',
      post: ' — AG-UI',
    });
    expect(
      humanizeTool('book-room', { room: 'A', size: 4, nested: { x: 1 } }),
    ).toEqual({ pre: 'Book Room', post: ' — room: A, size: 4' });
    expect(humanizeTool('noop', [])).toEqual({ pre: 'Noop' });
  });

  it('truncates long values', () => {
    const line = humanizeTool('search_docs', { query: 'x'.repeat(200) });
    expect(line.post!.length).toBeLessThanOrEqual(83);
    expect(line.post!.endsWith('…')).toBe(true);
    expect(
      humanizeTool('compare_architecture_options', { topic: 'y'.repeat(200) })
        .obj,
    ).toHaveLength(62);
  });
});

describe('agent-controlled input', () => {
  it('does not treat inherited object methods as templates', () => {
    for (const name of [
      'constructor',
      'hasOwnProperty',
      'toString',
      'valueOf',
      '__proto__',
    ])
      expect(humanizeTool(name, { pre: { x: 1 } }).pre).toEqual(
        expect.any(String),
      );
    expect(humanizeTool('constructor', {})).toEqual({ pre: 'Constructor' });
  });

  it('does not split emoji when truncating', () => {
    const obj = humanizeTool('compare_architecture_options', {
      topic: '😀'.repeat(100),
    }).obj!;
    expect(obj).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    expect(Array.from(obj)).toHaveLength(62);
  });

  it('ignores blank, invisible and oversized template args', () => {
    for (const period of ['', '   ', '\u200B', 7])
      expect(humanizeTool('fetch_workspace_metrics', { period })).toEqual({
        pre: '워크스페이스 지표 조회',
      });
    expect(
      humanizeTool('fetch_workspace_metrics', { period: 'p'.repeat(500) }).post!
        .length,
    ).toBeLessThan(50);
  });

  it('strips control and direction characters', () => {
    expect(clean('a\u202Eb\nc\u200Bd')).toBe('a b c d');
    expect(humanizeTool('search_docs', { query: 'x\u202Ey' }).post).toBe(
      ' — x y',
    );
  });

  it('keeps a name for blank tool names and skips non-finite numbers', () => {
    expect(humanizeTool('', {}).pre).toBe('도구');
    expect(humanizeTool('__', {}).pre).toBe('__');
    expect(shortArgs({ a: NaN, b: Infinity, c: 1 })).toBe('1');
  });
});

describe('helpers', () => {
  it('formats tool names', () => {
    expect(formatToolName('fetch_workspace_metrics')).toBe(
      'Fetch Workspace Metrics',
    );
    expect(formatToolName('__')).toBe('');
    expect(formatToolName('café_über')).toBe('Café Über');
    expect(formatToolName('문서_검색')).toBe('문서 검색');
  });

  it('keeps only primitive, non-blank args', () => {
    expect(shortArgs({ a: ' ', b: null, c: false })).toBe('false');
  });
});

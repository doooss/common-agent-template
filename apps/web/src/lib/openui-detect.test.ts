import { describe, expect, it } from 'vitest';
import { detectOpenUILibraryKind, parseMessageSegments } from './openui-detect';

describe('openui-detect', () => {
  it('parses standalone OpenUI Card programs with chat library', () => {
    const code = 'root = Card([header])\nheader = CardHeader("Title", "Sub")';
    const segments = parseMessageSegments(code, false);

    expect(segments).toHaveLength(1);
    expect(segments[0]).toEqual({
      kind: 'openui',
      content: code,
      libraryKind: 'chat',
      complete: true,
    });
  });

  it('detects standard library when root is Stack', () => {
    const code = 'root = Stack([title])\ntitle = TextContent("Hello")';
    expect(detectOpenUILibraryKind(code)).toBe('standard');
  });

  it('splits mixed markdown and fenced openui blocks', () => {
    const text = [
      '먼저 텍스트 설명입니다.',
      '',
      '```openui',
      'root = Card([header])',
      'header = CardHeader("요약", "설명")',
      '```',
      '',
      '추가 코멘트입니다.',
    ].join('\n');

    const segments = parseMessageSegments(text, false);
    expect(segments).toHaveLength(3);
    expect(segments[0]).toEqual({
      kind: 'markdown',
      content: '먼저 텍스트 설명입니다.',
    });
    expect(segments[1]).toEqual({
      kind: 'openui',
      content: 'root = Card([header])\nheader = CardHeader("요약", "설명")',
      libraryKind: 'chat',
      complete: true,
    });
    expect(segments[2]).toEqual({
      kind: 'markdown',
      content: '추가 코멘트입니다.',
    });
  });

  it('marks an unclosed openui block as incomplete while streaming', () => {
    const streaming =
      '설명\n```openui\nroot = Card([h])\nh = CardHeader("A", "B")';
    const segments = parseMessageSegments(streaming, true);

    expect(segments).toHaveLength(2);
    expect(segments[1]).toMatchObject({
      kind: 'openui',
      complete: false,
    });
  });

  it('keeps an openui example inside another fenced block as markdown', () => {
    const text = [
      '예시:',
      '````md',
      '```openui',
      'root = Card([h])',
      '```',
      '````',
    ].join('\n');
    expect(parseMessageSegments(text, false)).toEqual([
      { kind: 'markdown', content: text },
    ]);
  });

  it('ignores an openui fence inside an indented code block', () => {
    const text = '코드:\n\n    ```openui\n    root = Card([h])\n    ```';
    const segments = parseMessageSegments(text, false);
    expect(segments.every((s) => s.kind === 'markdown')).toBe(true);
  });

  it('accepts tilde and longer backtick fences', () => {
    for (const [open, close] of [
      ['~~~openui', '~~~'],
      ['````openui-lang', '````'],
    ]) {
      const text = `a\n${open}\nroot = Card([h])\n${close}\nb`;
      expect(parseMessageSegments(text, false).map((s) => s.kind)).toEqual([
        'markdown',
        'openui',
        'markdown',
      ]);
    }
  });

  it('does not close a long fence with a shorter one', () => {
    const text = '````openui\nroot = Card([h])\n```\nh = CardHeader("A")\n````';
    const segments = parseMessageSegments(text, false);
    expect(segments).toHaveLength(1);
    expect(segments[0]).toMatchObject({ kind: 'openui', complete: true });
    expect(segments[0]!.content).toContain('h = CardHeader');
  });

  it('matches only the first word of the info string', () => {
    const text = 'a\n```openui title="x"\nroot = Card([h])\n```';
    expect(parseMessageSegments(text, false).map((s) => s.kind)).toEqual([
      'markdown',
      'openui',
    ]);
  });

  it('keeps leading indentation of markdown after a block (indented code stays code)', () => {
    const text = '```openui\nroot = Card([h])\n```\n    const x = 1;';
    const last = parseMessageSegments(text, false).at(-1)!;
    expect(last).toEqual({ kind: 'markdown', content: '    const x = 1;' });
  });

  it('does not treat prose that starts with a root assignment as a program', () => {
    const text = 'root = Foo(bar) 는 예시입니다.\n\n설명을 이어갑니다.';
    expect(parseMessageSegments(text, false)).toEqual([
      { kind: 'markdown', content: text },
    ]);
  });

  it('keeps a standalone program as OpenUI on every partial first line while streaming', () => {
    for (const partial of [
      'root = Ca',
      'root = Card([heade',
      'root = Card([header, bod',
      'root = Stack(',
    ]) {
      expect(parseMessageSegments(partial, true).map((s) => s.kind)).toEqual([
        'openui',
      ]);
    }
  });

  it('does not take unfenced code with a root variable for OpenUI', () => {
    for (const text of ['root = Tk()', 'root = TreeNode(1)\nprint(root)']) {
      expect(parseMessageSegments(text, false)[0]!.kind).toBe('markdown');
    }
  });

  it('accepts the first-line shapes the OpenUI parser accepts', () => {
    for (const text of [
      'root = Card(\n  [h]\n)\nh = CardHeader("t")',
      'root = Stack(\n  [a]\n)',
      'root = Card([h]) // main\nh = CardHeader("t")',
      'root = Card([h]);\nh = CardHeader("t")',
      'root = Stack([a]) # comment\na = TextContent("x")',
    ]) {
      expect(parseMessageSegments(text, false)[0]!.kind, text).toBe('openui');
    }
  });

  it('does not flip a program back to markdown on its first tokens', () => {
    for (const partial of ['root =', 'root = C', 'root = Stack']) {
      expect(parseMessageSegments(partial, true)[0]!.kind, partial).toBe(
        'openui',
      );
    }
    // `root` 로 시작하는 문장은 OpenUI 틀을 잠깐도 띄우지 않는다
    for (const prose of ['root', 'root 권한', 'roots of trees']) {
      expect(parseMessageSegments(prose, true)[0]!.kind, prose).toBe(
        'markdown',
      );
    }
  });

  it('treats a first line as a program only when the root call closes at its end or continues', () => {
    for (const prose of [
      'root = Card(header) 는 루트입니다 (예: Card)',
      'root = Card(x) and Stack(y)',
      'root = Card("a)") 설명',
    ]) {
      expect(parseMessageSegments(prose, false)[0]!.kind, prose).toBe(
        'markdown',
      );
    }
    for (const program of [
      'root = Card([a], {\n  required: true\n})',
      'root = Card([h, "x)"])\nh = CardHeader("t")',
      'root = Card([h]) # main\nh = CardHeader("t")',
    ]) {
      expect(parseMessageSegments(program, false)[0]!.kind, program).toBe(
        'openui',
      );
    }
  });

  it('follows strings, escapes and comments on the first line', () => {
    for (const program of [
      'root = Card(["say \\"hi)\\"", x])\nx = TextContent("t")',
      "root = Card(['a)', x])\nx = TextContent('t')",
      'root = Card([a]) \r\na = TextContent("t")',
    ]) {
      expect(parseMessageSegments(program, false)[0]!.kind, program).toBe(
        'openui',
      );
    }
    // 주석 뒤의 괄호는 세지 않는다
    expect(
      parseMessageSegments('root = Card([a], # 설명 ) 끝\n  b)', false)[0]!
        .kind,
    ).toBe('openui');
  });

  it('does not show a prose first line as OpenUI while it streams', () => {
    expect(parseMessageSegments('root = Card(x) 는 루트', true)[0]!.kind).toBe(
      'markdown',
    );
    expect(parseMessageSegments('root = Card([a, b', true)[0]!.kind).toBe(
      'openui',
    );
  });
});

export type ContentSegment =
  | { kind: 'markdown'; content: string }
  | {
      kind: 'openui';
      content: string;
      libraryKind: 'chat' | 'standard';
      complete: boolean;
    };

// CommonMark 펜스 — 들여쓰기 0~3칸, ``` 또는 ~~~ 3개 이상. 닫는 펜스는 같은 문자 · 같거나 긴 길이.
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const OPENUI_INFO_RE = /^(?:openui-lang|openui)$/i;

interface Fence {
  char: string;
  length: number;
}

function parseFence(line: string): (Fence & { info: string }) | null {
  const match = FENCE_RE.exec(line);
  if (!match) return null;
  const marker = match[1]!;
  const info = match[2]!.trim();
  // 백틱 펜스의 info 에는 백틱이 올 수 없다
  if (marker[0] === '`' && info.includes('`')) return null;
  return { char: marker[0]!, length: marker.length, info };
}

function closes(line: string, open: Fence): boolean {
  const fence = parseFence(line);
  return (
    fence !== null &&
    fence.char === open.char &&
    fence.length >= open.length &&
    fence.info === ''
  );
}
const STANDALONE_ROOT_RE = /^\s*root\s*=\s*([A-Z][A-Za-z0-9_]*)\s*\(/;
// 단독 프로그램의 root 는 라이브러리 루트(chat = Card, standard = Stack)뿐 — `root = Tk()` 같은 코드와 구분.
const STANDALONE_ROOT_CALL_RE = /^\s*root\s*=\s*(?:Card|Stack)\s*\(/;
// 스트리밍 중 첫 줄이 아직 끝나지 않음 — `root = Ca` · `root = Card([heade` 도 프로그램으로 유지(깜빡임 방지).
// `=` 전(`root`, `root 권한…`)은 문장일 수 있어 Markdown 으로 둔다.
const STANDALONE_PARTIAL_RE =
  /^\s*root\s*=\s*(?:C(?:a(?:r(?:d)?)?)?|S(?:t(?:a(?:c(?:k)?)?)?)?)?$/;
const LINE_TAIL_RE = /^\s*;?\s*(?:(?:\/\/|#).*)?$/;

/**
 * 첫 줄이 프로그램 모양인지: root 호출이 줄 끝에서 닫히거나(뒤에 `;` · 주석만), 열린 채 다음 줄로 이어진다.
 * 괄호 · 문자열을 따라가므로 `root = Card(x) 는 루트입니다 (예: Card)` 같은 문장은 거른다.
 */
function isProgramFirstLine(line: string): boolean {
  const head = STANDALONE_ROOT_CALL_RE.exec(line);
  if (!head) return false;
  let depth = 1;
  let quote: string | null = null;
  for (let i = head[0].length; i < line.length; i += 1) {
    const ch = line[i]!;
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    else if (ch === ')' || ch === ']' || ch === '}') {
      depth -= 1;
      if (depth === 0) return LINE_TAIL_RE.test(line.slice(i + 1));
    } else if (ch === '#' || (ch === '/' && line[i + 1] === '/')) return true;
  }
  // 줄 끝에서 아직 열려 있음 = 다음 줄로 이어지는 프로그램
  return true;
}

export function detectOpenUILibraryKind(code: string): 'chat' | 'standard' {
  const match = STANDALONE_ROOT_RE.exec(code);
  if (match?.[1] === 'Stack') return 'standard';
  return 'chat';
}

export function isStandaloneOpenUI(text: string, isStreaming = false): boolean {
  const trimmed = text.trimStart();
  if (!trimmed.startsWith('root')) return false;
  const firstLine = trimmed.split('\n', 1)[0]!.replace(/\r$/, '');
  if (isStreaming && !trimmed.includes('\n'))
    // 아직 열린 호출은 프로그램, 닫힌 뒤 문장이 이어지면 Markdown — 완성 후 판정과 같은 규칙
    return (
      STANDALONE_PARTIAL_RE.test(firstLine) || isProgramFirstLine(firstLine)
    );
  return isProgramFirstLine(firstLine);
}

/**
 * Splits an assistant message into ordered Markdown and OpenUI Lang segments.
 * Supports:
 * 1. Standalone OpenUI Lang responses (starting with `root = Card(...)` or `root = Stack(...)`)
 * 2. Mixed Markdown + fenced ```openui / ```openui-lang blocks (including incomplete streaming blocks)
 * 3. Plain Markdown
 */
export function parseMessageSegments(
  content: string,
  isStreaming = false,
): ContentSegment[] {
  if (!content) return [];

  if (isStandaloneOpenUI(content, isStreaming)) {
    return [
      {
        kind: 'openui',
        content: content.trim(),
        libraryKind: detectOpenUILibraryKind(content),
        complete: !isStreaming,
      },
    ];
  }

  const lines = content.split('\n');
  const segments: ContentSegment[] = [];
  let mode: 'markdown' | 'openui' = 'markdown';
  let buffer: string[] = [];

  const flushMarkdown = () => {
    // 앞쪽 빈 줄만 걷는다 — 첫 줄 들여쓰기(들여쓴 코드 블록)는 Markdown 의미라 유지
    const joined = buffer
      .join('\n')
      .replace(/^(?:[ \t]*\r?\n)+/, '')
      .trimEnd();
    if (joined.trim()) segments.push({ kind: 'markdown', content: joined });
    buffer = [];
  };

  const flushOpenUI = (complete: boolean) => {
    const joined = buffer.join('\n').trim();
    if (joined) {
      segments.push({
        kind: 'openui',
        content: joined,
        libraryKind: detectOpenUILibraryKind(joined),
        complete,
      });
    }
    buffer = [];
  };

  // markdown 모드에서 열린 다른 코드 펜스 — 그 안의 ```openui 는 예시 텍스트다
  let otherFence: Fence | null = null;
  let openuiFence: Fence | null = null;

  for (const rawLine of lines) {
    const line = rawLine.replace(/\r$/, '');
    if (mode === 'openui') {
      if (closes(line, openuiFence!)) {
        flushOpenUI(true);
        mode = 'markdown';
        openuiFence = null;
        continue;
      }
    } else if (otherFence) {
      if (closes(line, otherFence)) otherFence = null;
    } else {
      const fence = parseFence(line);
      if (fence && OPENUI_INFO_RE.test(fence.info.split(/\s+/, 1)[0]!)) {
        flushMarkdown();
        mode = 'openui';
        openuiFence = fence;
        continue;
      }
      if (fence) otherFence = fence;
    }
    buffer.push(rawLine);
  }

  if (mode === 'openui') {
    flushOpenUI(!isStreaming);
  } else {
    flushMarkdown();
  }

  return segments;
}

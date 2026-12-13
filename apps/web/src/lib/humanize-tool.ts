// 도구 호출을 사람이 읽는 한 줄로 — 스트림에는 도구 이름과 인자만 오므로 문장은 여기서 만든다.
// 시제가 없는 명사구로 쓴다: 실행 중 · 완료 · 오류는 카드의 상태 표시가 알린다.
// 에이전트의 도구를 TOOL_LINES 에 추가한다. 없는 도구는 "이름 — 짧은 인자"로 보인다.
// 이름과 인자는 에이전트 · 모델이 정한 값이다: 문자열로만 다루고, 보이지 않는 제어 문자는 지운다.

/** "아키텍처 비교 — " + <강조>“topic”</강조> + 뒤 문구 — UI 가 대상만 강조할 수 있게 세 조각으로 */
export interface HumanLine {
  pre: string;
  obj?: string;
  post?: string;
}

type Args = Record<string, unknown>;

// 제어 · 서식 문자(줄바꿈, 방향 바꾸기, 너비 없는 공백 등) — 한 줄 머리글을 흐트러뜨린다
const INVISIBLE_RE = /[\p{Cc}\p{Cf}]+/gu;

/** 보일 글자만 남기고 n 자(코드 포인트)로 자른다. 비면 undefined */
export function clean(value: unknown, n = 80): string | undefined {
  if (typeof value !== 'string') return undefined;
  const chars = Array.from(value.replace(INVISIBLE_RE, ' ').trim());
  if (!chars.length) return undefined;
  return chars.length > n
    ? `${chars.slice(0, n - 1).join('')}…`
    : chars.join('');
}

const quoted = (value: unknown, n = 60) => {
  const text = clean(value, n);
  return text && `“${text}”`;
};

/** search_docs → Search Docs */
export function formatToolName(name: string): string {
  return (clean(name, 80) ?? '')
    .replace(/[_-]+/g, ' ')
    .trim()
    .replace(
      /(^|\s)(\p{L})/gu,
      (_, space: string, letter: string) => space + letter.toUpperCase(),
    );
}

/** 짧은 인자 요약 — 문자 · 유한한 숫자 · 불리언 값만, 하나면 값만, 여럿이면 `키: 값` */
export function shortArgs(args: Args, n = 80): string {
  const parts: [key: string, text: string][] = [];
  let length = 0;
  for (const [key, value] of Object.entries(args)) {
    const text =
      typeof value === 'string'
        ? clean(value, n)
        : (typeof value === 'number' && Number.isFinite(value)) ||
            typeof value === 'boolean'
          ? String(value)
          : undefined;
    if (!text) continue;
    parts.push([clean(key, 40) ?? '', text]);
    length += text.length;
    if (length > n) break; // 넘치는 인자는 어차피 잘린다
  }
  const joined =
    parts.length === 1
      ? parts[0]![1]
      : parts.map(([key, text]) => `${key}: ${text}`).join(', ');
  return clean(joined, n) ?? '';
}

const withPost = (line: HumanLine, post: string | undefined): HumanLine =>
  post ? { ...line, post } : line;

const PERIODS: Record<string, string> = {
  last_7_days: '최근 7일',
  last_30_days: '최근 30일',
  last_6_months: '최근 6개월',
  last_12_months: '최근 12개월',
};

// 도구 이름 → 한 줄. 인자는 스트리밍 중 비어 있거나 일부일 수 있다.
// Map 으로 둔다 — 일반 객체는 `constructor` · `toString` 같은 이름이 상속된 메서드와 맞아 버린다
export const TOOL_LINES = new Map<string, (args: Args) => HumanLine>([
  [
    'fetch_workspace_metrics',
    (a) => {
      const period = clean(a.period, 40);
      return withPost(
        { pre: '워크스페이스 지표 조회' },
        period && ` (${PERIODS[period] ?? period})`,
      );
    },
  ],
  [
    'compare_architecture_options',
    (a) => {
      const topic = quoted(a.topic);
      return topic
        ? { pre: '아키텍처 비교 — ', obj: topic }
        : { pre: '아키텍처 비교' };
    },
  ],
]);

export function humanizeTool(name: string, args: unknown): HumanLine {
  const a: Args =
    args && typeof args === 'object' && !Array.isArray(args)
      ? (args as Args)
      : {};
  const line = TOOL_LINES.get(name);
  if (line) return line(a);
  const rest = shortArgs(a);
  return withPost(
    { pre: formatToolName(name) || clean(name, 80) || '도구' },
    rest ? ` — ${rest}` : undefined,
  );
}

/** 한 줄 전체 — 잘린 머리글의 title 등 */
export const lineText = (line: HumanLine) =>
  `${line.pre}${line.obj ?? ''}${line.post ?? ''}`;

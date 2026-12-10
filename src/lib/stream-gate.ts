// 응답 초반 · 도구 사이의 짧은 서술("문서를 확인해 볼게요")이 답변 문단처럼 떴다가 도구 묶음 위에 남지 않게,
// 텍스트 부분마다 그리는 방식을 정한다.
//
//   hold   스트리밍 중인 짧은 텍스트 뒤에 아직 생각(thinking)만 있다 — 글 대신 그 자리에 생성 중 표시.
//          도구 호출이 이어지면 quiet, 길어지거나 응답이 끝나면 answer 가 된다.
//   quiet  짧은 텍스트 뒤에 도구 호출이 이어졌다 — 답변이 아니라 서술이므로 작은 한 줄로 보인다.
//   answer 그 밖 — 답변으로 그린다(Markdown · OpenUI).
//
// 끝난 응답에서 마지막 도구 뒤에 텍스트가 없으면 그 서술이 유일한 답이므로 answer 로 올린다
// ("회의를 내일 3시로 잡았습니다" → 저장 도구). 완료 순간에 한 번 다시 그려지는 것은 받아들인다.
import type { MessagePart } from '@/types/chat';

// 서술로 볼 최대 길이 — 한 문장, 스트림으로 1~2초 분량(한글 기준)
export const STREAM_PROMOTE_CHARS = 60;

export type TextMode = 'hold' | 'quiet' | 'answer';

/** 한 줄짜리 짧은 글 — 줄바꿈이 있으면 목록 · 코드 · OpenUI 같은 구조가 시작된 답변이다 */
export function isNarration(text: string): boolean {
  const trimmed = text.trim();
  return (
    Array.from(trimmed).length < STREAM_PROMOTE_CHARS && !trimmed.includes('\n')
  );
}

export function textPartMode(
  parts: MessagePart[],
  index: number,
  isStreaming: boolean,
): TextMode {
  const part = parts[index];
  if (part?.type !== 'text' || !isNarration(part.content)) return 'answer';
  const rest = parts.slice(index + 1);
  const toolAt = rest.findIndex((p) => p.type === 'tool');
  if (toolAt >= 0) {
    // 끝난 응답에서 도구 뒤에 답변 텍스트가 없으면 이 서술이 답이다
    if (isStreaming) return 'quiet';
    const answered = rest
      .slice(toolAt)
      .some((p) => p.type === 'text' && p.content.trim());
    return answered ? 'quiet' : 'answer';
  }
  if (isStreaming && rest.every((p) => p.type === 'thinking')) return 'hold';
  return 'answer';
}

/** 서술 한 줄에서 Markdown 기호를 걷어 낸다 — 링크는 글자만, 강조 · 코드 기호는 지운다 */
export function plainNarration(text: string): string {
  let plain = text.trim().replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1');
  // 강조 안의 코드처럼 겹친 기호는 바깥부터 한 겹씩 벗긴다
  for (let i = 0; i < 3; i++) {
    const next = plain.replace(/(\*\*|__|\*|_|~~|`+)(\S(?:.*?\S)?)\1/g, '$2');
    if (next === plain) break;
    plain = next;
  }
  return plain;
}

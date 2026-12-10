// ToolCallCard 상태 — 스트림의 TOOL_CALL_* 이벤트가 만드는 ChatToolCall
import type { ChatToolCall } from '@/types/chat';
import type { CardState } from '../types';

export const toolCallStates: CardState<ChatToolCall>[] = [
  {
    id: 'started',
    title: '시작만 받음',
    note: 'TOOL_CALL_START 직후 — 인자가 아직 없다',
    payload: {
      id: 'tc-started',
      name: 'search_docs',
      rawArgs: '',
      status: 'running',
    },
  },
  {
    id: 'running-partial-args',
    title: '인자 스트리밍 중',
    note: '인자 조각이 쌓이는 중 — 펼친 카드는 지금까지 해석된 인자를 보인다',
    payload: {
      id: 'tc-running',
      name: 'search_docs',
      rawArgs: '{"query":"AG-U',
      args: {},
      status: 'running',
    },
  },
  {
    id: 'completed',
    title: '완료와 결과',
    payload: {
      id: 'tc-1',
      name: 'search_docs',
      rawArgs: '{"query":"AG-UI"}',
      args: { query: 'AG-UI' },
      result: '{"hits":3}',
      status: 'completed',
    },
  },
  {
    id: 'error',
    title: '오류로 끝남',
    note: '중단 · 실패한 실행에서 끝나지 않은 도구 호출',
    payload: {
      id: 'tc-error',
      name: 'fetch_workspace_metrics',
      rawArgs: '{"period":"last_30_days"}',
      args: { period: 'last_30_days' },
      status: 'error',
    },
  },
  {
    id: 'long-result',
    title: '긴 인자와 결과',
    note: '긴 한 줄과 여러 줄 결과가 카드 폭을 넘지 않아야 한다',
    payload: {
      id: 'tc-long',
      name: 'compare_architecture_options',
      rawArgs: JSON.stringify({ topic: 'x'.repeat(300) }),
      args: { topic: 'x'.repeat(300) },
      result: JSON.stringify(
        { items: Array.from({ length: 20 }, (_, i) => `item-${i}`) },
        null,
        2,
      ),
      status: 'completed',
    },
  },
];

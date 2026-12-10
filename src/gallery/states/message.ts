// MessageItem 상태 — 저장 · 스트리밍 중인 ChatMessage
import type { ChatMessage } from '@/types/chat';
import type { CardState } from '../types';
import { toolCallStates } from './tool-call';

const CREATED_AT = '2026-01-01T09:00:00.000Z';

const OPENUI_CARD = [
  'root = Card([header, intro])',
  'header = CardHeader("갤러리 카드", "OpenUI Lang 렌더 확인")',
  'intro = TextContent("짧은 본문이 카드 안에 그려진다.")',
].join('\n');
// 마지막 줄이 아직 오지 않은 OpenUI
const OPENUI_PARTIAL = OPENUI_CARD.split('\n').slice(0, 2).join('\n');

const assistant = (id: string, over: Partial<ChatMessage>): ChatMessage => ({
  id,
  role: 'assistant',
  content: '',
  parts: [],
  createdAt: CREATED_AT,
  ...over,
});

const tool = (id: string) => toolCallStates.find((s) => s.id === id)!.payload;
const completedTool = tool('completed');

// OpenUI 로 그려져야 하는 상태 — 단위 테스트와 e2e 가 Markdown 으로 떨어지지 않았는지 본다
export const OPENUI_MESSAGE_STATES = [
  'openui',
  'openui-streaming',
  'openui-interrupted',
];

export const messageStates: CardState<ChatMessage>[] = [
  {
    id: 'user',
    title: '사용자 메시지',
    payload: {
      id: 'u-1',
      role: 'user',
      content: '이번 달 지표를 요약해줘',
      parts: [],
      createdAt: CREATED_AT,
    },
  },
  {
    id: 'streaming-empty',
    title: '응답 대기',
    note: '첫 이벤트 전 — 생성 중 표시만 보인다',
    payload: assistant('a-wait', { isStreaming: true }),
  },
  {
    id: 'thinking-streaming',
    title: '생각 스트리밍 중',
    note: '생각 블록만 열려 있다',
    payload: assistant('a-think', {
      isStreaming: true,
      parts: [
        { id: 'p-think', type: 'thinking', content: '요청을 나눠 보는 중…' },
      ],
    }),
  },
  {
    id: 'text-streaming',
    title: '답변 스트리밍 중',
    payload: assistant('a-stream', {
      isStreaming: true,
      content: '지표를 정리하고',
      parts: [{ id: 'p-stream', type: 'text', content: '지표를 정리하고' }],
    }),
  },
  {
    id: 'markdown',
    title: 'Markdown 답변',
    payload: assistant('a-md', {
      content:
        '## 요약\n\n- 방문 **12%** 증가\n- `p95` 지연 180ms\n\n```ts\nconst ok = true;\n```',
      parts: [
        {
          id: 'p-md',
          type: 'text',
          content:
            '## 요약\n\n- 방문 **12%** 증가\n- `p95` 지연 180ms\n\n```ts\nconst ok = true;\n```',
        },
      ],
    }),
  },
  {
    id: 'thinking-tool-text',
    title: '생각 · 도구 · 답변',
    note: '스트림 순서대로 부분이 쌓인다',
    payload: assistant('a-mixed', {
      content: '문서 3건을 찾았습니다.',
      parts: [
        { id: 'p-think', type: 'thinking', content: '문서를 먼저 찾아본다.' },
        { id: 'p-tool', type: 'tool', toolCall: completedTool },
        { id: 'p-text', type: 'text', content: '문서 3건을 찾았습니다.' },
      ],
    }),
  },
  {
    id: 'tool-group',
    title: '연속 도구 호출',
    note: '이어진 도구 호출은 한 묶음으로 접힌다 — 실행 중 · 오류 표시',
    payload: assistant('a-group', {
      isStreaming: true,
      parts: [
        { id: 'p-t1', type: 'tool', toolCall: completedTool },
        { id: 'p-t2', type: 'tool', toolCall: tool('error') },
        { id: 'p-t3', type: 'tool', toolCall: tool('running-partial-args') },
      ],
    }),
  },
  {
    id: 'openui',
    title: 'OpenUI 카드',
    payload: assistant('a-openui', {
      content: OPENUI_CARD,
      parts: [{ id: 'p-openui', type: 'text', content: OPENUI_CARD }],
    }),
  },
  {
    id: 'openui-streaming',
    title: 'OpenUI 생성 중',
    note: '닫히지 않은 OpenUI — 받은 데까지 그린다',
    payload: assistant('a-openui-stream', {
      isStreaming: true,
      content: OPENUI_PARTIAL,
      parts: [{ id: 'p-openui-stream', type: 'text', content: OPENUI_PARTIAL }],
    }),
  },
  {
    id: 'openui-interrupted',
    title: '중단된 OpenUI',
    note: '끝나지 않은 OpenUI 를 관대하게 그리고 중단을 표시한다',
    payload: assistant('a-openui-cut', {
      content: OPENUI_PARTIAL,
      parts: [{ id: 'p-openui-cut', type: 'text', content: OPENUI_PARTIAL }],
      error: '응답 생성이 중단되었습니다.',
    }),
  },
  {
    id: 'interrupted',
    title: '중단된 답변',
    note: '부분 결과와 오류 표시가 함께 남는다',
    payload: assistant('a-cut', {
      content: '중간까지만',
      parts: [{ id: 'p-cut', type: 'text', content: '중간까지만' }],
      error: '응답 생성이 중단되었습니다.',
    }),
  },
];

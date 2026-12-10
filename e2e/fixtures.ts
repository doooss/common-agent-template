import { test as base, expect, type Page, type Route } from '@playwright/test';
import { EventType, type BaseEvent } from '@ag-ui/core';
import { statePayload } from '../src/gallery/states';

// 결정론적 AG-UI 흉내 — 앱이 보내는 /api/ag-ui 요청을 가로채 마지막 사용자 메시지의 키워드로 시나리오를 고르고
// 정해진 SSE 이벤트를 돌려준다. 모델 · 네트워크 없이 도구 호출, 중간 오류, 끊긴 스트림, 중지를 재현한다.

type Scenario = (ids: { threadId: string; runId: string }) => BaseEvent[];

const text = (messageId: string, ...deltas: string[]): BaseEvent[] =>
  [
    { type: EventType.TEXT_MESSAGE_START, messageId, role: 'assistant' },
    ...deltas.map((delta) => ({
      type: EventType.TEXT_MESSAGE_CONTENT,
      messageId,
      delta,
    })),
    { type: EventType.TEXT_MESSAGE_END, messageId },
  ] as BaseEvent[];

const started = ({ threadId, runId }: { threadId: string; runId: string }) =>
  ({ type: EventType.RUN_STARTED, threadId, runId }) as BaseEvent;
const finished = ({ threadId, runId }: { threadId: string; runId: string }) =>
  ({ type: EventType.RUN_FINISHED, threadId, runId }) as BaseEvent;

// 키워드 → 시나리오. 위에서부터 처음 맞는 것을 쓴다
export const SCENARIOS: [keyword: string, Scenario][] = [
  [
    '도구',
    // 도구 카드는 갤러리의 'completed' 상태와 같은 데이터로 흘려보낸다
    (ids) => {
      const tool = statePayload('tool-call', 'completed');
      return [
        started(ids),
        {
          type: EventType.TOOL_CALL_START,
          toolCallId: tool.id,
          toolCallName: tool.name,
        } as BaseEvent,
        {
          type: EventType.TOOL_CALL_ARGS,
          toolCallId: tool.id,
          delta: tool.rawArgs,
        } as BaseEvent,
        { type: EventType.TOOL_CALL_END, toolCallId: tool.id } as BaseEvent,
        {
          type: EventType.TOOL_CALL_RESULT,
          messageId: 'tool-msg-1',
          toolCallId: tool.id,
          content: tool.result,
        } as BaseEvent,
        ...text('m-1', '문서 3건을 ', '찾았습니다.'),
        finished(ids),
      ];
    },
  ],
  [
    '계획',
    // 공유 상태의 plan — 스냅샷 뒤 JSON Patch 델타가 실제 클라이언트에서 적용되는지
    (ids) => [
      started(ids),
      {
        type: EventType.STATE_SNAPSHOT,
        snapshot: {
          plan: [
            { content: '요청 분석', status: 'in_progress' },
            { content: '데이터 조회', status: 'pending' },
          ],
        },
      } as BaseEvent,
      {
        type: EventType.STATE_DELTA,
        delta: [
          { op: 'replace', path: '/plan/0/status', value: 'done' },
          { op: 'replace', path: '/plan/1/status', value: 'in_progress' },
        ],
      } as BaseEvent,
      ...text('m-1', '조회를 시작했습니다.'),
      finished(ids),
    ],
  ],
  [
    '서술',
    // 도구 앞의 짧은 서술 — 답변 문단이 아니라 작은 한 줄로 남는다
    (ids) => [
      started(ids),
      ...text('m-0', '문서를 ', '확인해 볼게요.'),
      {
        type: EventType.TOOL_CALL_START,
        toolCallId: 'tc-n',
        toolCallName: 'search_docs',
      } as BaseEvent,
      { type: EventType.TOOL_CALL_END, toolCallId: 'tc-n' } as BaseEvent,
      ...text('m-1', '정리했습니다.'),
      finished(ids),
    ],
  ],
  [
    '오류',
    (ids) => [
      started(ids),
      ...text('m-1', '일부 답변'),
      {
        type: EventType.RUN_ERROR,
        message: '에이전트 내부 오류',
      } as BaseEvent,
    ],
  ],
  [
    '끊김',
    // RUN_FINISHED 없이 스트림이 닫힌다
    (ids) => [started(ids), ...text('m-1', '중간까지만')],
  ],
  [
    '내장 이름',
    // 도구 이름은 에이전트가 정한다 — 객체의 상속 메서드 이름도 화면을 깨지 않아야 한다
    (ids) => [
      started(ids),
      ...['constructor', 'hasOwnProperty'].flatMap(
        (name) =>
          [
            {
              type: EventType.TOOL_CALL_START,
              toolCallId: name,
              toolCallName: name,
            },
            {
              type: EventType.TOOL_CALL_ARGS,
              toolCallId: name,
              delta: '{"pre":{"x":1}}',
            },
            { type: EventType.TOOL_CALL_END, toolCallId: name },
          ] as BaseEvent[],
      ),
      ...text('m-1', '끝'),
      finished(ids),
    ],
  ],
  [
    '긴 답변',
    // 화면보다 긴 답변 — 스크롤 · 최신으로 버튼을 본다
    (ids) => [
      started(ids),
      ...text(
        'm-1',
        ...Array.from({ length: 80 }, (_, i) => `${i + 1}번째 줄\n\n`),
        '마지막 줄',
      ),
      finished(ids),
    ],
  ],
  ['', (ids) => [started(ids), ...text('m-1', '안녕하세요.'), finished(ids)]],
];

// 이 키워드가 든 메시지는 응답을 보내지 않고 붙잡아 둔다 — 중지 · 스트리밍 중 상태를 본다
export const HOLD_KEYWORD = '대기';

function lastUserText(body: unknown): string {
  const messages = (
    body as { messages?: { role: string; content?: unknown }[] }
  )?.messages;
  const last = [...(messages ?? [])].reverse().find((m) => m.role === 'user');
  return typeof last?.content === 'string' ? last.content : '';
}

const sse = (events: BaseEvent[]) =>
  events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('');

async function mockAgui(page: Page, held: Route[]) {
  await page.route('**/api/ag-ui', async (route) => {
    const body = route.request().postDataJSON() as {
      threadId?: string;
      runId?: string;
    };
    const prompt = lastUserText(body);
    if (prompt.includes(HOLD_KEYWORD)) {
      held.push(route);
      return;
    }
    const scenario = SCENARIOS.find(([keyword]) => prompt.includes(keyword))!;
    await route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream; charset=utf-8' },
      body: sse(
        scenario[1]({
          threadId: body.threadId ?? 'thread-1',
          runId: body.runId ?? 'run-1',
        }),
      ),
    });
  });
}

export const test = base.extend<{ consoleErrors: string[] }>({
  // 모든 테스트가 콘솔 오류 없이 끝나야 한다
  consoleErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text());
      });
      page.on('pageerror', (error) => errors.push(error.message));
      const held: Route[] = [];
      await mockAgui(page, held);
      await use(errors);
      for (const route of held) await route.abort().catch(() => {});
      expect(errors).toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

export const composer = (page: Page) =>
  page.getByRole('combobox', { name: '메시지 입력' });

export async function send(page: Page, message: string) {
  await composer(page).fill(message);
  await composer(page).press('Enter');
}

// 메시지 아래 오류 · 중단 알림. Next.js 의 빈 route announcer(role=alert)는 뺀다
export const messageAlert = (page: Page) =>
  page.getByRole('alert').filter({ hasText: /\S/ });

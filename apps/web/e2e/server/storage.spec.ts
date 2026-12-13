import { EventType, type BaseEvent } from '@ag-ui/core';
import type { Page } from '@playwright/test';
import { composer, expect, send, test } from '../fixtures';

// 서버 저장(AGENT_BACKEND=fastapi) — 웹 서버의 /api/sessions · /api/ag-ui 응답을 흉내 낸다(apps/api 없이).
// 대화 목록 · 다시 열기 · 승인 답 · 새 대화 만들기를 화면에서 본다.

const sse = (events: BaseEvent[]) =>
  events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('');

const session = (id: string, title: string) => ({
  id,
  title,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
});

const waiting = {
  session: session('s1', '파일 정리'),
  truncated: false,
  messages: [
    {
      id: 'r1:user',
      role: 'user',
      content: 'a.txt 를 지워 줘',
      parts: [
        { id: 'r1:user:text', type: 'text', content: 'a.txt 를 지워 줘' },
      ],
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'r1',
      role: 'assistant',
      content: '',
      parts: [
        {
          id: 'tool-c9',
          type: 'tool',
          toolCall: {
            id: 'c9',
            name: 'delete_file',
            rawArgs: '{"path":"a.txt"}',
            args: { path: 'a.txt' },
            status: 'pending',
          },
        },
      ],
      createdAt: '2026-01-01T00:00:00.000Z',
      approvals: [
        {
          id: 'c9',
          tool: 'delete_file',
          input: { path: 'a.txt' },
          reason: '파일을 지우는 도구는 승인이 필요합니다.',
          permission: 'ask',
        },
      ],
    },
  ],
};

interface AguiBody {
  threadId: string;
  runId: string;
  messages: { role: string; content: string }[];
  resume?: { interruptId: string; payload?: { approved?: boolean } }[];
}

async function mockServer(page: Page) {
  const agui: AguiBody[] = [];
  const created: unknown[] = [];
  let sessions = [session('s1', '파일 정리')];
  await page.route('**/api/sessions', async (route) => {
    if (route.request().method() === 'POST') {
      created.push(route.request().postDataJSON());
      const made = session('new1', '새 질문');
      sessions = [made, ...sessions];
      await route.fulfill({ status: 201, json: { session: made } });
      return;
    }
    await route.fulfill({ json: { storage: 'server', sessions } });
  });
  await page.route('**/api/sessions/s1', (route) =>
    route.fulfill({ json: waiting }),
  );
  // fixtures 의 흉내보다 나중에 건 route 가 먼저 받는다
  await page.route('**/api/ag-ui', async (route) => {
    const body = route.request().postDataJSON() as AguiBody;
    agui.push(body);
    const ids = { threadId: body.threadId, runId: body.runId };
    const answer = body.resume ? '지웠습니다.' : '서버에 저장된 대화입니다.';
    await route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream; charset=utf-8' },
      body: sse([
        { type: EventType.RUN_STARTED, ...ids },
        ...(body.resume
          ? ([
              {
                type: EventType.TOOL_CALL_START,
                toolCallId: 'c9',
                toolCallName: 'delete_file',
              },
              { type: EventType.TOOL_CALL_END, toolCallId: 'c9' },
              {
                type: EventType.TOOL_CALL_RESULT,
                messageId: 'tr-1',
                toolCallId: 'c9',
                content: '삭제 완료',
                role: 'tool',
              },
            ] as BaseEvent[])
          : []),
        {
          type: EventType.TEXT_MESSAGE_START,
          messageId: 'm-1',
          role: 'assistant',
        },
        {
          type: EventType.TEXT_MESSAGE_CONTENT,
          messageId: 'm-1',
          delta: answer,
        },
        { type: EventType.TEXT_MESSAGE_END, messageId: 'm-1' },
        { type: EventType.RUN_FINISHED, ...ids },
      ] as BaseEvent[]),
    });
  });
  return { agui, created };
}

test('reopens a server conversation and answers its approval request', async ({
  page,
}) => {
  const server = await mockServer(page);
  await page.goto('/');
  await expect(page.getByText('a.txt 를 지워 줘')).toBeVisible();

  const approval = page.getByRole('region', { name: '도구 실행 승인 요청' });
  await expect(approval).toContainText('delete_file');
  await expect(approval).toContainText(
    '파일을 지우는 도구는 승인이 필요합니다.',
  );
  // 서버가 이력을 가진 대화 — 다시 생성할 수 없다
  await expect(
    page.getByRole('button', { name: '응답 다시 생성' }),
  ).toHaveCount(0);

  await approval.getByRole('button', { name: '승인' }).click();
  await expect(page.getByText('지웠습니다.')).toBeVisible();
  await expect(approval).toHaveCount(0);
  expect(server.agui).toHaveLength(1);
  expect(server.agui[0]).toMatchObject({
    threadId: 's1',
    messages: [],
    resume: [{ interruptId: 'c9', payload: { approved: true } }],
  });
});

test('creates the server session before the first message of a new chat', async ({
  page,
}) => {
  const server = await mockServer(page);
  await page.goto('/');
  await expect(page.getByText('a.txt 를 지워 줘')).toBeVisible();
  await page.getByRole('button', { name: '새 대화' }).first().click();
  await expect(composer(page)).toBeVisible();

  await send(page, '새 질문');
  await expect(page.getByText('서버에 저장된 대화입니다.')).toBeVisible();
  expect(server.created).toEqual([{ title: '새 질문' }]);
  expect(server.agui.at(-1)).toMatchObject({
    threadId: 'new1',
    messages: [{ role: 'user', content: '새 질문' }],
  });
});

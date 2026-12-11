import { test as base, expect, type Page, type Route } from '@playwright/test';
import { EventType, type BaseEvent } from '@ag-ui/core';
import { deflateSync } from 'node:zlib';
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

// 같은 출처 경로의 견본 이미지 — 화면보다 커야 맞춤 · 원본 크기 차이가 보인다
export const SAMPLE_IMAGE = {
  path: '/__e2e__/sample.png',
  width: 1600,
  height: 1000,
};
const SAMPLE_IMAGE_PATH = SAMPLE_IMAGE.path;

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function pngChunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  let crc = 0xffffffff;
  for (const byte of body) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([length, body, checksum]);
}

/** 단색 RGB PNG */
function solidPng(width: number, height: number): Buffer {
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x++) row.set([203, 114, 41], 1 + x * 3);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // truecolor
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(Buffer.concat(Array(height).fill(row)))),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const samplePng = solidPng(SAMPLE_IMAGE.width, SAMPLE_IMAGE.height);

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
  [
    '이미지',
    // 답변 속 마크다운 이미지와 OpenUI ImageBlock — 둘 다 눌러 크게 본다
    (ids) => [
      started(ids),
      ...text(
        'm-1',
        `미리보기입니다.\n\n![주황 견본](${SAMPLE_IMAGE_PATH})\n\n`,
        '```openui\n',
        `root = Card([img])\nimg = ImageBlock("${SAMPLE_IMAGE_PATH}", "견본 사진")\n`,
        '```',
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
  await page.route(`**${SAMPLE_IMAGE.path}`, (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: samplePng }),
  );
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
      // next dev 가 띄우는 OpenUI devtools 는 첫 방문에 도움말을 열고, 열린 동안 모든 Escape 를
      // document 캡처 단계에서 막는다. 개발자가 한 번 닫은 상태로 시작한다(production 에는 없다)
      await page.addInitScript(() => {
        localStorage.setItem(
          'openui.devtools.config',
          JSON.stringify({ helpSeen: true }),
        );
      });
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

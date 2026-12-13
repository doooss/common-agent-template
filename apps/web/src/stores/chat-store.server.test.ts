// 서버 저장 대화(AGENT_BACKEND=fastapi) — 목록 · 불러오기 · 새 대화 만들기 · 승인 답 · 이름 바꾸기 · 지우기.
// /api/sessions 는 fetch 를 바꿔 끼워 흉내 내고, AG-UI 턴은 mock 으로 받는다.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AguiStreamCallbacks, RunAguiTurnParams } from '@/lib/agui-client';

const turns: Array<RunAguiTurnParams & { abort: ReturnType<typeof vi.fn> }> =
  [];

vi.mock('@/lib/agui-client', () => ({
  startAguiTurn: vi.fn((params: RunAguiTurnParams) => {
    const abort = vi.fn(() => params.callbacks.onFinish('aborted'));
    turns.push({ ...params, abort });
    return { abort, done: Promise.resolve() };
  }),
}));

type Store = typeof import('./chat-store').useChatStore;
let useChatStore: Store;

interface Call {
  method: string;
  path: string;
  body: unknown;
}
type Reply = { status?: number; body: unknown } | undefined;
let reply: (call: Call) => Reply | Promise<Reply>;
let calls: Call[];

const summary = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  title: `대화 ${id}`,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
  ...extra,
});

const message = (
  id: string,
  role: 'user' | 'assistant',
  content: string,
  extra: Record<string, unknown> = {},
) => ({
  id,
  role,
  content,
  parts: [{ id: `${id}:text`, type: 'text', content }],
  createdAt: '2026-01-01T00:00:00.000Z',
  ...extra,
});

const approval = {
  id: 'c9',
  tool: 'rm',
  input: { path: 'a' },
  reason: '지우기',
  permission: 'ask',
};

const waitingTranscript = {
  session: summary('s1'),
  messages: [
    message('r1:user', 'user', '지워 줘'),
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
            name: 'rm',
            rawArgs: '{"path":"a"}',
            args: { path: 'a' },
            status: 'pending',
          },
        },
      ],
      createdAt: '2026-01-01T00:00:00.000Z',
      approvals: [approval],
    },
  ],
  truncated: false,
};

function routes(table: Record<string, Reply | ((call: Call) => Reply)>) {
  reply = (call) => {
    const entry = table[`${call.method} ${call.path}`];
    return typeof entry === 'function' ? entry(call) : entry;
  };
}

const emptyTranscript = (id: string) => ({
  session: summary(id),
  messages: [],
  truncated: false,
});

const state = () => useChatStore.getState();
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

async function connectWith(sessions: unknown[], transcript?: unknown) {
  routes({
    'GET /api/sessions': { body: { storage: 'server', sessions } },
    ...(transcript ? { 'GET /api/sessions/s1': { body: transcript } } : {}),
  });
  state().connect();
  await vi.waitFor(() => expect(state().storage).toBe('server'));
  await flush();
}

describe('chat-store with server storage', () => {
  beforeEach(async () => {
    vi.resetModules();
    ({ useChatStore } = await import('./chat-store'));
    turns.length = 0;
    calls = [];
    reply = () => undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        const call: Call = {
          method: init?.method ?? 'GET',
          path: String(input),
          body:
            typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
        };
        calls.push(call);
        const result = (await reply(call)) ?? {
          status: 404,
          body: { error: '없음' },
        };
        return Response.json(result.body, { status: result.status ?? 200 });
      }),
    );
  });

  it('keeps conversations in the browser when the server says so', async () => {
    window.localStorage.setItem(
      'agent-studio.conversations.v1',
      JSON.stringify([
        {
          id: 'local1',
          title: '로컬',
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
          messages: [],
        },
      ]),
    );
    routes({ 'GET /api/sessions': { body: { storage: 'local' } } });
    state().connect();
    await vi.waitFor(() => expect(state().hydrated).toBe(true));
    expect(state().storage).toBe('local');
    expect(state().conversations.map((c) => c.id)).toEqual(['local1']);
  });

  it('lists server conversations, opens the newest and shows a waiting approval', async () => {
    await connectWith([summary('s1'), summary('s2')], waitingTranscript);
    expect(state().conversations.map((c) => c.id)).toEqual(['s1', 's2']);
    await vi.waitFor(() =>
      expect(state().conversations[0]!.historyLoaded).toBe(true),
    );
    const [, answer] = state().conversations[0]!.messages;
    expect(answer!.approvals).toEqual([approval]);
    expect(answer!.parts[0]).toMatchObject({
      toolCall: { status: 'pending' },
    });
    // 다른 대화는 열 때 받는다
    expect(state().conversations[1]!.historyLoaded).toBe(false);
    routes({
      'GET /api/sessions/s2': {
        body: { session: summary('s2'), messages: [], truncated: false },
      },
    });
    state().selectConversation('s2');
    await vi.waitFor(() =>
      expect(state().conversations[1]!.historyLoaded).toBe(true),
    );
  });

  it('creates the session first, then sends only the new message to it', async () => {
    await connectWith([]);
    routes({
      'POST /api/sessions': {
        status: 201,
        body: { session: summary('new1', { title: '첫 질문' }) },
      },
      'GET /api/sessions': {
        body: { storage: 'server', sessions: [summary('new1')] },
      },
    });
    state().sendMessage('첫 질문');
    // 만드는 동안은 임시 id
    expect(state().activeConversationId).toMatch(/^pending-/);
    expect(state().isStreaming).toBe(true);
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({
      title: '첫 질문',
    });
    expect(state().activeConversationId).toBe('new1');
    const [turn] = turns;
    expect(turn).toMatchObject({
      url: '/api/ag-ui',
      threadId: 'new1',
      history: 'latest',
    });
    expect(turn!.messages.map((m) => m.content)).toEqual(['첫 질문']);

    turn!.callbacks.onTextDelta('답');
    turn!.callbacks.onFinish('completed');
    expect(state().isStreaming).toBe(false);
    // 서버 시각을 받아 온다 — 이 탭이 바꾼 대화라 다시 불러오지 않는다
    await vi.waitFor(() =>
      expect(state().conversations[0]!.updatedAt).toBe(
        '2026-01-02T00:00:00.000Z',
      ),
    );
    expect(state().conversations[0]!.messages.at(-1)!.content).toBe('답');
    expect(calls.some((c) => c.path === '/api/sessions/new1')).toBe(false);
    // 서버 저장 대화는 localStorage 에 쓰지 않는다
    expect(
      window.localStorage.getItem('agent-studio.conversations.v1'),
    ).toBeNull();
  });

  it('shows why a new conversation could not be created', async () => {
    await connectWith([]);
    routes({
      'POST /api/sessions': {
        status: 502,
        body: { error: 'API 서버에 연결하지 못했습니다.' },
      },
    });
    state().sendMessage('질문');
    await vi.waitFor(() => expect(state().isStreaming).toBe(false));
    expect(turns).toHaveLength(0);
    expect(state().conversations[0]!.messages.at(-1)!.error).toBe(
      'API 서버에 연결하지 못했습니다.',
    );
  });

  it('does not start a run that was stopped while the session was being created', async () => {
    await connectWith([]);
    let create!: (reply: Reply) => void;
    routes({
      'POST /api/sessions': () => undefined,
    });
    reply = (call) =>
      call.method === 'POST'
        ? new Promise<Reply>((resolve) => (create = resolve))
        : undefined;
    state().sendMessage('질문');
    await vi.waitFor(() => expect(create).toBeDefined());
    state().stopStreaming();
    expect(state().isStreaming).toBe(false);
    create({ status: 201, body: { session: summary('new1') } });
    await vi.waitFor(() => expect(state().activeConversationId).toBe('new1'));
    expect(turns).toHaveLength(0);
    expect(state().conversations[0]!.messages.at(-1)!.error).toMatch(/중단/);
  });

  it('removes a session created for a conversation deleted in the meantime', async () => {
    await connectWith([]);
    let create!: (reply: Reply) => void;
    reply = (call) =>
      call.method === 'POST'
        ? new Promise<Reply>((resolve) => (create = resolve))
        : { body: {} };
    state().sendMessage('질문');
    await vi.waitFor(() => expect(create).toBeDefined());
    state().deleteConversation(state().activeConversationId!);
    create({ status: 201, body: { session: summary('new1') } });
    await vi.waitFor(() =>
      expect(calls.some((c) => c.method === 'DELETE')).toBe(true),
    );
    expect(calls.find((c) => c.method === 'DELETE')!.path).toBe(
      '/api/sessions/new1',
    );
    expect(turns).toHaveLength(0);
  });

  it('sends a message typed while the storage was still being checked', async () => {
    let answer!: (reply: Reply) => void;
    reply = () => new Promise<Reply>((resolve) => (answer = resolve));
    state().connect();
    state().sendMessage('일찍 보낸 질문');
    expect(turns).toHaveLength(0);
    routes({
      'POST /api/sessions': {
        status: 201,
        body: { session: summary('new1') },
      },
    });
    answer({ body: { storage: 'server', sessions: [] } });
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    expect(turns[0]!.messages.map((m) => m.content)).toEqual([
      '일찍 보낸 질문',
    ]);
  });

  it('answers approvals with resume entries and continues in a new answer', async () => {
    await connectWith([summary('s1')], waitingTranscript);
    await vi.waitFor(() =>
      expect(state().conversations[0]!.historyLoaded).toBe(true),
    );
    state().answerApprovals('r1', { c9: true });
    expect(turns).toHaveLength(1);
    expect(turns[0]).toMatchObject({
      threadId: 's1',
      messages: [],
      resume: [
        { interruptId: 'c9', status: 'resolved', payload: { approved: true } },
      ],
    });
    const messages = state().conversations[0]!.messages;
    const answered = messages.find((m) => m.id === 'r1')!;
    expect(answered.approvals).toBeUndefined();
    expect(answered.parts[0]).toMatchObject({
      toolCall: { status: 'completed', result: expect.stringMatching(/승인/) },
    });
    expect(messages.at(-1)!.isStreaming).toBe(true);
    // 이미 답했다 — 다시 보내지 않는다
    state().answerApprovals('r1', { c9: false });
    expect(turns).toHaveLength(1);
  });

  it('declines waiting approvals when a new message is sent instead', async () => {
    await connectWith([summary('s1')], waitingTranscript);
    await vi.waitFor(() =>
      expect(state().conversations[0]!.historyLoaded).toBe(true),
    );
    state().sendMessage('그만두고 다른 질문');
    const answered = state().conversations[0]!.messages.find(
      (m) => m.id === 'r1',
    )!;
    expect(answered.approvals).toBeUndefined();
    expect(answered.parts[0]).toMatchObject({ toolCall: { status: 'error' } });
    expect(turns[0]!.resume).toBeUndefined();
  });

  it('keeps tools waiting for approval pending after the run stops for them', async () => {
    await connectWith([summary('s1')], {
      session: summary('s1'),
      messages: [],
      truncated: false,
    });
    await vi.waitFor(() =>
      expect(state().conversations[0]!.historyLoaded).toBe(true),
    );
    state().sendMessage('지워 줘');
    const cb: AguiStreamCallbacks = turns[0]!.callbacks;
    cb.onToolCallStart('c9', 'rm');
    cb.onToolCallEnd('c9', { path: 'a' });
    cb.onApprovals([approval as never]);
    cb.onFinish('completed');
    const last = state().conversations[0]!.messages.at(-1)!;
    expect(last.approvals).toHaveLength(1);
    expect(last.parts[0]).toMatchObject({ toolCall: { status: 'pending' } });
  });

  it('takes back retracted text from the streaming answer', async () => {
    await connectWith([summary('s1')], {
      session: summary('s1'),
      messages: [],
      truncated: false,
    });
    await vi.waitFor(() =>
      expect(state().conversations[0]!.historyLoaded).toBe(true),
    );
    state().sendMessage('질문');
    const cb = turns[0]!.callbacks;
    cb.onTextDelta('첫 문단');
    cb.onTextDelta('\n\n끊긴 시');
    cb.onTextRetract('\n\n끊긴 시');
    cb.onTextDelta('\n\n다시');
    const last = state().conversations[0]!.messages.at(-1)!;
    expect(last.content).toBe('첫 문단\n\n다시');
    expect(last.parts).toEqual([
      expect.objectContaining({ type: 'text', content: '첫 문단\n\n다시' }),
    ]);
  });

  it('cannot regenerate a server-stored answer', async () => {
    await connectWith([summary('s1')], {
      session: summary('s1'),
      messages: [
        message('r1:user', 'user', 'q'),
        message('r1', 'assistant', 'a'),
      ],
      truncated: false,
    });
    await vi.waitFor(() =>
      expect(state().conversations[0]!.historyLoaded).toBe(true),
    );
    state().regenerateLastResponse();
    expect(turns).toHaveLength(0);
  });

  it('renames and deletes on the server, and undoes the change when it fails', async () => {
    await connectWith([summary('s1'), summary('s2')], emptyTranscript('s1'));
    routes({
      'PATCH /api/sessions/s2': {
        body: {
          session: summary('s2', {
            title: '새 이름',
            updatedAt: '2026-02-01T00:00:00.000Z',
          }),
        },
      },
      'DELETE /api/sessions/s1': {
        status: 502,
        body: { error: '지우지 못함' },
      },
      'GET /api/sessions/s2': { body: emptyTranscript('s2') },
    });
    state().renameConversation('s2', '새 이름');
    await vi.waitFor(() =>
      expect(state().conversations.map((c) => c.id)).toEqual(['s2', 's1']),
    );
    expect(state().conversations[0]!.title).toBe('새 이름');

    state().deleteConversation('s1');
    expect(state().conversations.map((c) => c.id)).toEqual(['s2']);
    await vi.waitFor(() => expect(state().notice).toBe('지우지 못함'));
    expect(state().conversations.map((c) => c.id)).toEqual(['s2', 's1']);

    routes({
      'PATCH /api/sessions/s1': { status: 400, body: { error: '안 됨' } },
    });
    state().renameConversation('s1', '다른 이름');
    expect(state().conversations[1]!.title).toBe('다른 이름');
    await vi.waitFor(() => expect(state().notice).toBe('안 됨'));
    expect(state().conversations[1]!.title).toBe('대화 s1');
  });

  it('reloads the open conversation when it changed elsewhere', async () => {
    await connectWith([summary('s1')], {
      session: summary('s1'),
      messages: [],
      truncated: false,
    });
    await vi.waitFor(() =>
      expect(state().conversations[0]!.historyLoaded).toBe(true),
    );
    routes({
      'GET /api/sessions': {
        body: {
          storage: 'server',
          sessions: [summary('s1', { updatedAt: '2026-03-01T00:00:00.000Z' })],
        },
      },
      'GET /api/sessions/s1': {
        body: {
          session: summary('s1', { updatedAt: '2026-03-01T00:00:00.000Z' }),
          messages: [message('x:user', 'user', '다른 탭의 질문')],
          truncated: false,
        },
      },
    });
    state().refreshConversations();
    await vi.waitFor(() =>
      expect(state().conversations[0]!.messages[0]?.content).toBe(
        '다른 탭의 질문',
      ),
    );
  });

  it('sends a message typed while the history loads only after it arrived', async () => {
    let arrive: (reply: Reply) => void = () => {};
    reply = (call) => {
      if (call.path === '/api/sessions')
        return { body: { storage: 'server', sessions: [summary('s1')] } };
      if (call.path === '/api/sessions/s1')
        return new Promise<Reply>((resolve) => (arrive = resolve));
      return undefined;
    };
    state().connect();
    await vi.waitFor(() => expect(state().loadingConversationId).toBe('s1'));

    state().sendMessage('새 질문');
    await flush();
    expect(turns).toHaveLength(0);

    arrive({
      body: {
        session: summary('s1'),
        messages: [
          message('r1:user', 'user', '옛 질문'),
          message('r1', 'assistant', '옛 답'),
        ],
        truncated: false,
      },
    });
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    expect(turns[0]!.messages.map((m) => m.content)).toEqual(['새 질문']);
    const conv = state().conversations[0]!;
    expect(conv.historyLoaded).toBe(true);
    expect(conv.messages.map((m) => m.content)).toEqual([
      '옛 질문',
      '옛 답',
      '새 질문',
      '',
    ]);
  });

  it('cuts a long first message into a title without splitting an emoji', async () => {
    await connectWith([]);
    routes({
      'POST /api/sessions': {
        status: 201,
        body: { session: summary('new1') },
      },
    });
    state().sendMessage(`${'가'.repeat(47)}😀 뒤`);
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    const { title } = calls.find((c) => c.method === 'POST')!.body as {
      title: string;
    };
    expect(title).toBe(`${'가'.repeat(47)}😀…`);
    expect(title.isWellFormed()).toBe(true);
  });

  it('reloads the conversation after a failed run, which another tab may have caused', async () => {
    await connectWith([summary('s1')], emptyTranscript('s1'));
    await vi.waitFor(() =>
      expect(state().conversations[0]!.historyLoaded).toBe(true),
    );
    state().sendMessage('승인할게');
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    const changed = summary('s1', { updatedAt: '2026-03-01T00:00:00.000Z' });
    routes({
      'GET /api/sessions': { body: { storage: 'server', sessions: [changed] } },
      'GET /api/sessions/s1': {
        body: {
          session: changed,
          messages: [message('x:user', 'user', '다른 탭의 질문')],
          truncated: false,
        },
      },
    });
    turns[0]!.callbacks.onError('이미 실행 중입니다.', 'run');
    await vi.waitFor(() =>
      expect(state().conversations[0]!.messages[0]?.content).toBe(
        '다른 탭의 질문',
      ),
    );
  });

  it('shows a retryable notice when the list cannot be loaded', async () => {
    routes({
      'GET /api/sessions': {
        status: 502,
        body: { storage: 'server', error: 'API 서버에 연결하지 못했습니다.' },
      },
    });
    state().connect();
    await vi.waitFor(() =>
      expect(state().notice).toBe('API 서버에 연결하지 못했습니다.'),
    );
    expect(state().storage).toBe('server');
    routes({
      'GET /api/sessions': {
        body: { storage: 'server', sessions: [summary('s1')] },
      },
      'GET /api/sessions/s1': { body: emptyTranscript('s1') },
    });
    state().refreshConversations();
    await vi.waitFor(() =>
      expect(state().conversations[0]?.historyLoaded).toBe(true),
    );
    expect(state().notice).toBeNull();
  });
});

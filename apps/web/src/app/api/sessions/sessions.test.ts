// @vitest-environment node
// /api/sessions — 서버 저장 대화(apps/api 세션)를 브라우저에 보이는 모양으로. apps/api 는 test-fake-api 로 흉내 낸다.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  API_URL,
  apiError,
  installFakeApi,
  ok,
  type ApiHandler,
} from '@/server/agent/test-fake-api';
import { APPROVAL_RESULT } from '@/lib/agui-protocol';
import { MAX_TRANSCRIPT_RUNS } from '@/server/agent/transcript';
import * as collection from './route';
import * as item from './[id]/route';

const ORIGIN = 'http://127.0.0.1:5173';

const request = (
  path: string,
  init: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
) =>
  new Request(`${ORIGIN}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      ...(init.body === undefined
        ? {}
        : { 'content-type': 'application/json' }),
      ...init.headers,
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });

const params = (id: string) => ({ params: Promise.resolve({ id }) });

const session = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  agent: 'assistant',
  backend: 'messages',
  title: `대화 ${id}`,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-02T00:00:00Z',
  ...extra,
});

const run = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  session_id: 's1',
  status: 'completed',
  prompt: `질문 ${id}`,
  output: `답 ${id}`,
  stop_reason: 'end_turn',
  error_code: null,
  turns: 1,
  input_tokens: null,
  output_tokens: null,
  cache_read_tokens: null,
  cache_write_tokens: null,
  usage_partial: false,
  duration_ms: 1,
  created_at: `2026-01-01T00:00:0${id.slice(-1)}Z`,
  completed_at: null,
  ...extra,
});

const event = (
  seq: number,
  type: string,
  payload: Record<string, unknown>,
  agent = 'main',
) => ({ seq, type, agent, ts: 0, payload });

const page = (items: unknown[], isLast = true) => ({
  items,
  pagination: {
    total: items.length,
    page: 1,
    limit: 100,
    totalPages: 1,
    isLast,
  },
});

function serve(handler: ApiHandler) {
  vi.stubEnv('AGENT_BACKEND', 'fastapi');
  vi.stubEnv('AGENT_API_URL', API_URL);
  vi.stubEnv('AGENT_API_TOKEN', 'service-token');
  return installFakeApi(handler);
}

describe('/api/sessions', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('tells the browser to keep conversations locally for other backends', async () => {
    vi.stubEnv('AGENT_BACKEND', 'demo');
    const res = await collection.GET(request('/api/sessions'));
    expect(await res.json()).toEqual({ storage: 'local' });
    expect(
      (
        await collection.POST(
          request('/api/sessions', { method: 'POST', body: { title: 'x' } }),
        )
      ).status,
    ).toBe(404);
  });

  it("lists this agent's sessions from the API with the service token", async () => {
    const calls = serve(({ path }) =>
      path.startsWith('/v1/sessions?') ? ok(page([session('s1')])) : undefined,
    );
    const res = await collection.GET(request('/api/sessions'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      storage: 'server',
      sessions: [
        {
          id: 's1',
          title: '대화 s1',
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-02T00:00:00Z',
        },
      ],
    });
    expect(calls[0]!.path).toBe('/v1/sessions?agent=assistant&limit=100');
    expect(calls[0]!.headers.authorization).toBe('Bearer service-token');
  });

  it('keeps the storage mode in a failed list response and hides server details', async () => {
    serve(() => apiError(500, 'INTERNAL_SERVER_ERROR', 'secret detail'));
    const res = await collection.GET(request('/api/sessions'));
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.storage).toBe('server');
    expect(JSON.stringify(body)).not.toContain('secret');
  });

  it('refuses cross-site and rebound requests', async () => {
    const calls = serve(() => ok(page([])));
    const crossSite = await collection.GET(
      request('/api/sessions', {
        headers: {
          'sec-fetch-site': 'cross-site',
          origin: 'https://evil.example',
        },
      }),
    );
    expect(crossSite.status).toBe(403);
    const rebound = await item.DELETE(
      request('/api/sessions/s1', {
        method: 'DELETE',
        headers: { host: 'evil.example:5173' },
      }),
      params('s1'),
    );
    expect(rebound.status).toBe(403);
    const form = await collection.POST(
      new Request(`${ORIGIN}/api/sessions`, {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: '{"title":"x"}',
      }),
    );
    expect(form.status).toBe(415);
    expect(calls).toHaveLength(0);
  });

  it('creates a session with a normalized title for this agent', async () => {
    const calls = serve(({ method, path }) =>
      method === 'POST' && path === '/v1/sessions'
        ? ok(session('new1', { title: '첫 질문' }), 201)
        : undefined,
    );
    const res = await collection.POST(
      request('/api/sessions', {
        method: 'POST',
        body: { title: '  첫\n 질문 ' },
      }),
    );
    expect(res.status).toBe(201);
    expect((await res.json()).session).toMatchObject({ id: 'new1' });
    expect(calls[0]!.body).toEqual({ agent: 'assistant', title: '첫 질문' });

    // 반쪽 이모지(외톨이 surrogate)는 apps/api 가 거부한다 — 대체 문자로 바꿔 보낸다
    const halfEmoji = await collection.POST(
      request('/api/sessions', {
        method: 'POST',
        body: { title: `제목 ${'\ud83d'}` },
      }),
    );
    expect(halfEmoji.status).toBe(201);
    expect(calls[1]!.body).toEqual({
      agent: 'assistant',
      title: '제목 \ufffd',
    });

    for (const body of [{ title: '   ' }, { title: 'x'.repeat(101) }, {}]) {
      const bad = await collection.POST(
        request('/api/sessions', { method: 'POST', body }),
      );
      expect(bad.status).toBe(400);
    }
    expect(calls).toHaveLength(2);
  });

  it('deletes a conversation whose stopped run the API is still closing', async () => {
    let deletes = 0;
    const calls = serve(({ method, path }) => {
      if (path !== '/v1/sessions/s1') return undefined;
      if (method === 'GET') return ok(session('s1'));
      if (method === 'DELETE')
        return ++deletes === 1
          ? apiError(409, 'RUN_IN_PROGRESS', '실행 중인 요청이 있습니다.')
          : ok({ id: 's1', deleted: true });
      return undefined;
    });
    const res = await item.DELETE(
      request('/api/sessions/s1', { method: 'DELETE' }),
      params('s1'),
    );
    expect(res.status).toBe(200);
    expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(2);
  });

  it("renames and deletes only this agent's sessions", async () => {
    const calls = serve(({ method, path }) => {
      if (path === '/v1/sessions/s1') {
        if (method === 'GET') return ok(session('s1'));
        if (method === 'PATCH') return ok(session('s1', { title: '새 이름' }));
        if (method === 'DELETE') return ok({ id: 's1', deleted: true });
      }
      if (path === '/v1/sessions/other' && method === 'GET')
        return ok(session('other', { agent: 'researcher' }));
      return undefined;
    });
    const renamed = await item.PATCH(
      request('/api/sessions/s1', {
        method: 'PATCH',
        body: { title: '새 이름' },
      }),
      params('s1'),
    );
    expect((await renamed.json()).session.title).toBe('새 이름');
    const deleted = await item.DELETE(
      request('/api/sessions/s1', { method: 'DELETE' }),
      params('s1'),
    );
    expect(deleted.status).toBe(200);

    const foreign = await item.DELETE(
      request('/api/sessions/other', { method: 'DELETE' }),
      params('other'),
    );
    expect(foreign.status).toBe(404);
    expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(1);

    const invalid = await item.GET(
      request('/api/sessions/..%2Fx'),
      params('../x'),
    );
    expect(invalid.status).toBe(400);
  });

  it('rebuilds a conversation from runs and events, oldest first', async () => {
    serve(({ path }) => {
      if (path === '/v1/sessions/s1') return ok(session('s1'));
      if (path.startsWith('/v1/sessions/s1/runs'))
        // apps/api 는 최신순으로 준다
        return ok(
          page([
            run('r3', {
              prompt: '',
              output: null,
              stop_reason: 'approval_required',
            }),
            run('r2', { status: 'failed', output: null, stop_reason: null }),
            run('r1'),
          ]),
        );
      if (path === '/v1/runs/r1/events')
        return ok([
          event(1, 'run.started', {}),
          event(2, 'tool.call', {
            call_id: 'c1',
            name: 'search',
            input: { q: 1 },
          }),
          event(
            3,
            'tool.call',
            { call_id: 'x', name: 'inner', input: {} },
            'main/researcher',
          ),
          event(4, 'tool.result', {
            call_id: 'c1',
            name: 'search',
            output: '결과',
            is_error: false,
          }),
          event(5, 'run.completed', {}),
        ]);
      if (path === '/v1/runs/r2/events')
        return ok([
          event(1, 'run.failed', { code: 'X', message: '모델 오류' }),
        ]);
      if (path === '/v1/runs/r3/events')
        return ok([
          event(1, 'tool.call', {
            call_id: 'c9',
            name: 'rm',
            input: { path: 'a' },
            permission: 'ask',
          }),
          event(2, 'approval.requested', {
            call_id: 'c9',
            name: 'rm',
            input: { path: 'a' },
            permission: 'human_only',
            reason: '지우기',
          }),
        ]);
      return undefined;
    });
    const res = await item.GET(request('/api/sessions/s1'), params('s1'));
    expect(res.status).toBe(200);
    const { messages, truncated } = await res.json();
    expect(truncated).toBe(false);
    expect(
      messages.map((m: { id: string; role: string }) => `${m.role}:${m.id}`),
    ).toEqual([
      'user:r1:user',
      'assistant:r1',
      'user:r2:user',
      'assistant:r2',
      'assistant:r3',
    ]);
    const [, first, , failed, waiting] = messages;
    expect(first.content).toBe('답 r1');
    expect(first.parts).toEqual([
      {
        id: 'tool-c1',
        type: 'tool',
        toolCall: {
          id: 'c1',
          name: 'search',
          rawArgs: '{"q":1}',
          args: { q: 1 },
          result: '결과',
          status: 'completed',
        },
      },
      { id: 'r1:text', type: 'text', content: '답 r1' },
    ]);
    expect(failed.error).toBe('모델 오류');
    expect(waiting.error).toBeUndefined();
    expect(waiting.approvals).toEqual([
      {
        id: 'c9',
        tool: 'rm',
        input: { path: 'a' },
        reason: '지우기',
        permission: 'human_only',
      },
    ]);
    expect(waiting.parts[0].toolCall.status).toBe('pending');
  });

  it('shows answered approvals the way the live view did', async () => {
    serve(({ path }) => {
      if (path === '/v1/sessions/s1') return ok(session('s1'));
      if (path.startsWith('/v1/sessions/s1/runs'))
        return ok(
          page([
            run('r2', { prompt: '' }),
            run('r1', { output: null, stop_reason: 'approval_required' }),
          ]),
        );
      const asked = (callId: string) =>
        event(1, 'tool.call', {
          call_id: callId,
          name: 'rm',
          input: {},
          permission: 'ask',
        });
      if (path === '/v1/runs/r1/events')
        return ok([asked('yes'), asked('no'), asked('cut')]);
      if (path === '/v1/runs/r2/events')
        return ok([
          event(1, 'tool.call', {
            call_id: 'yes',
            name: 'rm',
            input: {},
            permission: 'approved',
          }),
          event(2, 'tool.result', {
            call_id: 'yes',
            name: 'rm',
            output: '지움',
            is_error: false,
          }),
          event(3, 'tool.call', {
            call_id: 'no',
            name: 'rm',
            input: {},
            permission: 'deny',
          }),
          // 처리 중에 끊겼던 승인 호출 — 결과만 온다
          event(4, 'tool.result', {
            call_id: 'cut',
            name: 'rm',
            output: '중단됨',
            is_error: true,
          }),
        ]);
      return undefined;
    });
    const res = await item.GET(request('/api/sessions/s1'), params('s1'));
    const { messages } = await res.json();
    const asked = messages[1].parts.map(
      (p: { toolCall: { id: string; status: string; result?: string } }) => [
        p.toolCall.id,
        p.toolCall.status,
        p.toolCall.result,
      ],
    );
    expect(asked).toEqual([
      ['yes', 'completed', APPROVAL_RESULT.approved],
      ['no', 'error', APPROVAL_RESULT.denied],
      ['cut', 'completed', APPROVAL_RESULT.approved],
    ]);
    expect(messages[1].approvals).toBeUndefined();
  });

  it('keeps only the most recent runs of a long conversation', async () => {
    const all = Array.from({ length: MAX_TRANSCRIPT_RUNS + 50 }, (_, i) =>
      run(`r${String(MAX_TRANSCRIPT_RUNS + 50 - i).padStart(4, '0')}`),
    );
    const calls = serve(({ path }) => {
      if (path === '/v1/sessions/s1') return ok(session('s1'));
      const runs = /\/runs\?limit=100&page=(\d+)$/.exec(path);
      if (runs) {
        const n = Number(runs[1]);
        return ok(
          page(all.slice((n - 1) * 100, n * 100), n * 100 >= all.length),
        );
      }
      if (/^\/v1\/runs\/[^/]+\/events$/.test(path)) return ok([]);
      return undefined;
    });
    const res = await item.GET(request('/api/sessions/s1'), params('s1'));
    const body = await res.json();
    expect(body.truncated).toBe(true);
    expect(
      body.messages.filter((m: { role: string }) => m.role === 'assistant'),
    ).toHaveLength(MAX_TRANSCRIPT_RUNS);
    // 마지막 페이지는 받지 않는다
    expect(calls.some((c) => c.path.endsWith('page=3'))).toBe(false);
  });

  it('hides sessions of other agents', async () => {
    serve(({ path }) =>
      path === '/v1/sessions/s2'
        ? ok(session('s2', { agent: 'other' }))
        : undefined,
    );
    const res = await item.GET(request('/api/sessions/s2'), params('s2'));
    expect(res.status).toBe(404);
  });
});

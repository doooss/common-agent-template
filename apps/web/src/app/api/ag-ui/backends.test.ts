// @vitest-environment node
// AGENT_BACKEND 로 고른 백엔드 — 앱의 실제 AG-UI 클라이언트(startAguiTurn → HttpAgent, 이벤트 순서 검증 포함)가
// 이 route 의 응답을 그대로 읽게 해 끝에서 끝까지 확인한다. CLI 는 가짜 실행 파일로 대신한다.
import { describe, expect, it, vi } from 'vitest';
import { startAguiTurn, type AguiStreamCallbacks } from '@/lib/agui-client';
import { createFakeCli } from '@/server/agent/test-fake-cli';
import type { ChatMessage } from '@/types/chat';
import { POST } from './route';

const ORIGIN = 'http://127.0.0.1:3000';

const post = (body: unknown, headers: Record<string, string> = {}) =>
  POST(
    new Request(`${ORIGIN}/api/ag-ui`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    }),
  );

const userMessage = (content: string): ChatMessage => ({
  id: crypto.randomUUID(),
  role: 'user',
  content,
  parts: [{ id: crypto.randomUUID(), type: 'text', content }],
  createdAt: new Date().toISOString(),
});

/** 앱 클라이언트로 한 턴을 돌린다 — HttpAgent 의 fetch 를 이 route 로 돌린다 */
async function runTurn(content: string) {
  vi.stubGlobal('fetch', (_input: unknown, init?: RequestInit) =>
    POST(new Request(`${ORIGIN}/api/ag-ui`, init)),
  );
  let text = '';
  const callbacks = {
    onThinkingDelta: vi.fn(),
    onTextDelta: vi.fn((delta: string) => {
      text += delta;
    }),
    onToolCallStart: vi.fn(),
    onToolCallArgs: vi.fn(),
    onToolCallEnd: vi.fn(),
    onToolCallResult: vi.fn(),
    onPlan: vi.fn(),
    onTextRetract: vi.fn(),
    onApprovals: vi.fn(),
    onFinish: vi.fn(),
    onError: vi.fn(),
  } satisfies AguiStreamCallbacks;
  await startAguiTurn({
    url: '/api/ag-ui',
    threadId: 'thread-1',
    messages: [userMessage(content)],
    callbacks,
  }).done;
  return { callbacks, text: () => text };
}

describe('POST /api/ag-ui with AGENT_BACKEND', () => {
  it('runs a CLI agent end to end through the real AG-UI client', async () => {
    const fake = createFakeCli();
    vi.stubEnv('AGENT_BACKEND', 'codex');
    vi.stubEnv('AGENT_CLI_COMMAND', fake.command);
    vi.stubEnv('AGENT_CLI_CWD', fake.dir);
    vi.stubEnv('FAKE_CLI_LOG', fake.logPath);
    vi.stubEnv(
      'FAKE_CLI_LINES',
      JSON.stringify([
        {
          type: 'item.started',
          item: {
            id: 'item_0',
            type: 'todo_list',
            items: [{ text: '확인', completed: false }],
          },
        },
        {
          type: 'item.completed',
          item: {
            id: 'item_1',
            type: 'command_execution',
            command: 'ls',
            aggregated_output: 'a.txt\n',
            exit_code: 0,
          },
        },
        {
          type: 'item.completed',
          item: { id: 'item_2', type: 'agent_message', text: '파일은 a.txt' },
        },
        { type: 'turn.completed', usage: {} },
      ]),
    );

    const { callbacks, text } = await runTurn('파일 목록');
    expect(callbacks.onError).not.toHaveBeenCalled();
    expect(callbacks.onFinish).toHaveBeenCalledWith('completed');
    expect(text()).toBe('파일은 a.txt');
    expect(callbacks.onToolCallStart).toHaveBeenCalledWith(
      expect.stringContaining('item_1'),
      'shell',
    );
    expect(callbacks.onToolCallResult).toHaveBeenCalledWith(
      expect.stringContaining('item_1'),
      'a.txt',
    );
    expect(callbacks.onPlan).toHaveBeenCalledWith([
      { content: '확인', status: 'in_progress' },
    ]);
    expect(fake.log()).toMatchObject({ stdin: '파일 목록' });
  });

  it('shows a CLI failure as a run error in the client', async () => {
    const fake = createFakeCli();
    vi.stubEnv('AGENT_BACKEND', 'claude-code');
    vi.stubEnv('AGENT_CLI_COMMAND', fake.command);
    vi.stubEnv('AGENT_CLI_CWD', fake.dir);
    vi.stubEnv(
      'FAKE_CLI_LINES',
      JSON.stringify([
        { type: 'result', subtype: 'error_max_turns', is_error: true },
      ]),
    );
    const { callbacks } = await runTurn('안녕');
    expect(callbacks.onFinish).not.toHaveBeenCalled();
    expect(callbacks.onError).toHaveBeenCalledWith(
      expect.stringContaining('error_max_turns'),
      'run',
    );
  });

  it('hides configuration details from the browser', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubEnv('AGENT_BACKEND', 'proxy');
    const res = await post({ messages: [{ role: 'user', content: 'hi' }] });
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain('AGUI_UPSTREAM_URL');
    expect(log).toHaveBeenCalled();
  });

  it('refuses cross-site calls to backends that spend credentials, but not to the demo', async () => {
    const crossSite = {
      origin: 'https://evil.example',
      'sec-fetch-site': 'cross-site',
    };
    const body = { messages: [{ role: 'user', content: 'hi' }] };

    vi.stubEnv('AGENT_BACKEND', 'fastapi');
    expect((await post(body, crossSite)).status).toBe(403);

    vi.stubEnv('AGENT_BACKEND', 'demo');
    const demo = await post(body, crossSite);
    expect(demo.status).toBe(200);
    await demo.body?.cancel();
  });

  it('refuses a rebound domain for key-spending backends unless the host is allowed', async () => {
    const rebound = {
      host: 'evil.example:3000',
      origin: 'http://evil.example:3000',
      'sec-fetch-site': 'same-origin',
    };
    const body = { messages: [{ role: 'user', content: 'hi' }] };
    vi.stubEnv('AGENT_BACKEND', 'fastapi');
    expect((await post(body, rebound)).status).toBe(403);

    vi.stubEnv('AGENT_ALLOWED_HOSTS', 'app.example.com');
    expect((await post(body, rebound)).status).toBe(403);
    const deployed = await post(
      { threadId: 'session-1', messages: [] },
      { host: 'app.example.com', origin: 'https://app.example.com' },
    );
    expect(deployed.status).toBe(400); // 가드는 통과, 메시지가 없어 400

    // CLI 백엔드는 배포 호스트를 허용해도 localhost 만
    vi.stubEnv('AGENT_BACKEND', 'codex');
    const cli = await post(body, {
      host: 'app.example.com',
      origin: 'https://app.example.com',
    });
    expect(cli.status).toBe(403);
  });

  it('keeps local CLI backends to requests addressed to localhost', async () => {
    vi.stubEnv('AGENT_BACKEND', 'codex');
    const res = await post(
      { messages: [{ role: 'user', content: 'hi' }] },
      { host: 'agent.example.com' },
    );
    expect(res.status).toBe(403);
  });

  it('needs a user message before starting a model backend', async () => {
    vi.stubEnv('AGENT_BACKEND', 'codex');
    const res = await post({
      messages: [{ role: 'assistant', content: 'hello' }],
    });
    expect(res.status).toBe(400);
  });

  it('needs a session thread and a message or approval answers for the API server', async () => {
    vi.stubEnv('AGENT_BACKEND', 'fastapi');
    const upstream = vi.fn();
    vi.stubGlobal('fetch', upstream);
    expect(
      (await post({ messages: [{ role: 'user', content: 'hi' }] })).status,
    ).toBe(400);
    expect(
      (
        await post({
          threadId: 's1',
          messages: [{ role: 'assistant', content: 'hello' }],
        })
      ).status,
    ).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('forwards to the configured upstream with the server-side token', async () => {
    vi.stubEnv('AGENT_BACKEND', 'proxy');
    vi.stubEnv('AGUI_UPSTREAM_URL', 'https://agent.example.com/agui');
    vi.stubEnv('AGUI_UPSTREAM_TOKEN', 'server-secret');
    const upstream = vi.fn(
      async (_url: string | URL | Request, _init?: RequestInit) =>
        new Response('data: {}\n\n', {
          headers: { 'content-type': 'text/event-stream' },
        }),
    );
    vi.stubGlobal('fetch', upstream);
    const res = await post({ messages: [{ role: 'user', content: 'hi' }] });
    expect(res.status).toBe(200);
    const [url, init] = upstream.mock.calls[0]!;
    expect(url).toBe('https://agent.example.com/agui');
    expect((init?.headers as Record<string, string>).authorization).toBe(
      'Bearer server-secret',
    );
  });
});

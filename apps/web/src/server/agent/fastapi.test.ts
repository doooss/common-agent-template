// @vitest-environment node
// AGENT_BACKEND=fastapi — apps/api run 스트림 → AG-UI. 앱의 실제 클라이언트(startAguiTurn → HttpAgent, 이벤트 순서 검증)가
// /api/ag-ui 응답을 읽게 해 끝에서 끝까지 본다. apps/api 는 test-fake-api 로 흉내 낸다.
import { describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/ag-ui/route';
import { startAguiTurn, type AguiStreamCallbacks } from '@/lib/agui-client';
import type { ChatMessage } from '@/types/chat';
import {
  apiError,
  installFakeApi,
  runStream,
  type ApiHandler,
} from './test-fake-api';

const userMessage = (content: string): ChatMessage => ({
  id: crypto.randomUUID(),
  role: 'user',
  content,
  parts: [{ id: crypto.randomUUID(), type: 'text', content }],
  createdAt: new Date().toISOString(),
});

function callbacks() {
  let text = '';
  const cb = {
    onThinkingDelta: vi.fn(),
    onTextDelta: vi.fn((delta: string) => {
      text += delta;
    }),
    onToolCallStart: vi.fn(),
    onToolCallArgs: vi.fn(),
    onToolCallEnd: vi.fn(),
    onToolCallResult: vi.fn(),
    onPlan: vi.fn(),
    onTextRetract: vi.fn((retracted: string) => {
      expect(text.endsWith(retracted)).toBe(true);
      text = text.slice(0, -retracted.length);
    }),
    onApprovals: vi.fn(),
    onFinish: vi.fn(),
    onError: vi.fn(),
  } satisfies AguiStreamCallbacks;
  return { cb, text: () => text };
}

async function turn(
  handler: ApiHandler,
  options: {
    messages?: ChatMessage[];
    resume?: Parameters<typeof startAguiTurn>[0]['resume'];
  } = {},
) {
  vi.stubEnv('AGENT_BACKEND', 'fastapi');
  vi.stubEnv('AGENT_API_TOKEN', 'service-token');
  const calls = installFakeApi(handler, (request) => POST(request));
  const { cb, text } = callbacks();
  await startAguiTurn({
    url: '/api/ag-ui',
    threadId: 'session1',
    messages: options.messages ?? [userMessage('안녕')],
    callbacks: cb,
    resume: options.resume,
    history: 'latest',
  }).done;
  return { calls, cb, text };
}

const started = { type: 'run.started', backend: 'messages', model: 'm' };
const completed = (stop_reason = 'end_turn') => ({
  type: 'run.completed',
  stop_reason,
  output: '',
  turns: 1,
});

describe('AGENT_BACKEND=fastapi', () => {
  it('sends only the new message to the session with the service token and streams the answer', async () => {
    const { calls, cb, text } = await turn(
      () =>
        runStream([
          started,
          { type: 'turn.started', turn: 1, model: 'm' },
          { type: 'text.delta', text: '반가' },
          { type: 'text.delta', text: '워요' },
          completed(),
        ]),
      { messages: [userMessage('이전'), userMessage('안녕')] },
    );
    expect(cb.onError).not.toHaveBeenCalled();
    expect(cb.onFinish).toHaveBeenCalledWith('completed');
    expect(text()).toBe('반가워요');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      method: 'POST',
      path: '/v1/agents/assistant/runs',
      body: { session_id: 'session1', input: '안녕' },
    });
    expect(calls[0]!.headers.authorization).toBe('Bearer service-token');
    expect(calls[0]!.headers.accept).toBe('text/event-stream');
  });

  it('shows tool calls and subagent work, and hides subagent internals', async () => {
    const { cb, text } = await turn(() =>
      runStream([
        started,
        { type: 'turn.started', turn: 1, model: 'm' },
        { type: 'text.delta', text: '찾아볼게요' },
        {
          type: 'tool.call',
          call_id: 'c1',
          name: 'search',
          input: { q: 'x' },
        },
        {
          type: 'tool.result',
          call_id: 'c1',
          name: 'search',
          output: 'boom',
          is_error: true,
          duration_ms: 1,
        },
        {
          type: 'subagent.started',
          call_id: 'c2',
          name: 'researcher',
          task: '조사',
        },
        // 하위 에이전트 내부 — 화면에 보이지 않는다
        { type: 'text.delta', text: '내부 메모', agent: 'main/researcher' },
        {
          type: 'subagent.completed',
          call_id: 'c2',
          name: 'researcher',
          output: '결과',
          is_error: false,
          duration_ms: 1,
        },
        { type: 'turn.started', turn: 2, model: 'm' },
        { type: 'text.delta', text: '끝' },
        completed(),
      ]),
    );
    expect(cb.onError).not.toHaveBeenCalled();
    expect(text()).toBe('찾아볼게요\n\n끝');
    expect(cb.onToolCallStart).toHaveBeenCalledWith('c1', 'search');
    expect(cb.onToolCallEnd).toHaveBeenCalledWith('c1', { q: 'x' });
    expect(cb.onToolCallResult).toHaveBeenCalledWith('c1', '오류: boom');
    expect(cb.onToolCallStart).toHaveBeenCalledWith('c2', 'researcher');
    expect(cb.onToolCallEnd).toHaveBeenCalledWith('c2', { task: '조사' });
    expect(cb.onToolCallResult).toHaveBeenCalledWith('c2', '결과');
  });

  it('takes back the text of a retried turn', async () => {
    const { cb, text } = await turn(() =>
      runStream([
        started,
        { type: 'turn.started', turn: 1, model: 'm' },
        { type: 'text.delta', text: '첫 문단' },
        { type: 'tool.call', call_id: 'c1', name: 't', input: {} },
        {
          type: 'tool.result',
          call_id: 'c1',
          name: 't',
          output: 'ok',
          is_error: false,
          duration_ms: 1,
        },
        { type: 'turn.started', turn: 2, model: 'm' },
        { type: 'text.delta', text: '끊긴 시' },
        { type: 'turn.started', turn: 2, model: 'm', attempt: 2 },
        { type: 'text.delta', text: '다시 쓴 답' },
        completed(),
      ]),
    );
    expect(cb.onError).not.toHaveBeenCalled();
    expect(cb.onTextRetract).toHaveBeenCalledWith('\n\n끊긴 시');
    expect(text()).toBe('첫 문단\n\n다시 쓴 답');
  });

  it('pauses for approval with an interrupt and answers it on the next run', async () => {
    const approval = {
      call_id: 'c9',
      name: 'delete_file',
      input: { path: 'a.txt' },
      permission: 'ask',
    };
    const first = await turn(() =>
      runStream([
        started,
        { type: 'tool.call', ...approval },
        {
          type: 'approval.requested',
          ...approval,
          reason: '파일을 지우는 도구',
        },
        completed('approval_required'),
      ]),
    );
    expect(first.cb.onError).not.toHaveBeenCalled();
    expect(first.cb.onApprovals).toHaveBeenCalledWith([
      {
        id: 'c9',
        tool: 'delete_file',
        input: { path: 'a.txt' },
        reason: '파일을 지우는 도구',
        permission: 'ask',
      },
    ]);
    expect(first.cb.onFinish).toHaveBeenCalledWith('completed');

    const second = await turn(
      () =>
        runStream([
          started,
          {
            type: 'tool.result',
            call_id: 'c9',
            name: 'delete_file',
            output: '지웠습니다',
            is_error: false,
            duration_ms: 1,
          },
          { type: 'turn.started', turn: 1, model: 'm' },
          { type: 'text.delta', text: '완료' },
          completed(),
        ]),
      {
        messages: [],
        resume: [
          {
            interruptId: 'c9',
            status: 'resolved',
            payload: { approved: true },
          },
        ],
      },
    );
    expect(second.cb.onError).not.toHaveBeenCalled();
    expect(second.calls[0]!.body).toEqual({
      session_id: 'session1',
      approvals: { c9: 'approve' },
    });
    // 앞 run 에서 시작한 호출의 결과 — 이 응답에 카드로 보인다
    expect(second.cb.onToolCallStart).toHaveBeenCalledWith('c9', 'delete_file');
    expect(second.cb.onToolCallResult).toHaveBeenCalledWith('c9', '지웠습니다');
    expect(second.text()).toBe('완료');
  });

  it('declines anything but an explicit approval', async () => {
    const { calls } = await turn(() => runStream([started, completed()]), {
      messages: [],
      resume: [
        { interruptId: 'a', status: 'cancelled' },
        { interruptId: 'b', status: 'resolved', payload: { approved: 'yes' } },
      ],
    });
    expect(calls[0]!.body).toMatchObject({
      approvals: { a: 'deny', b: 'deny' },
    });
  });

  it('reports failed and cut-short runs as run errors', async () => {
    const failed = await turn(() =>
      runStream([
        started,
        { type: 'text.delta', text: '부분' },
        { type: 'run.failed', code: 'X', message: '모델 호출이 실패했습니다.' },
      ]),
    );
    expect(failed.cb.onError).toHaveBeenCalledWith(
      '모델 호출이 실패했습니다.',
      'run',
    );

    const maxTurns = await turn(() =>
      runStream([started, completed('max_turns')]),
    );
    expect(maxTurns.cb.onError).toHaveBeenCalledWith(
      expect.stringContaining('최대 턴'),
      'run',
    );

    const cut = await turn(() =>
      runStream([started, { type: 'text.delta', text: '중간' }]),
    );
    expect(cut.cb.onError).toHaveBeenCalledWith(
      expect.stringContaining('완료되지 않은'),
      'run',
    );
  });

  it('shows the API client message for request errors but hides auth and server failures', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const stale = await turn(() =>
      apiError(
        409,
        'APPROVAL_MISMATCH',
        '승인을 기다리는 도구 호출과 맞지 않습니다. 다시 불러온 뒤 시도하세요.',
      ),
    );
    expect(stale.cb.onError).toHaveBeenCalledWith(
      '승인을 기다리는 도구 호출과 맞지 않습니다. 다시 불러온 뒤 시도하세요.',
      'run',
    );

    const denied = await turn(() =>
      apiError(401, 'UNAUTHORIZED', '인증이 필요합니다.'),
    );
    const deniedMessage = denied.cb.onError.mock.calls[0]![0] as string;
    expect(deniedMessage).toContain('인증');
    expect(deniedMessage).not.toContain('service-token');

    const crashed = await turn(() =>
      apiError(500, 'INTERNAL_SERVER_ERROR', 'Traceback: secret detail'),
    );
    expect(crashed.cb.onError.mock.calls[0]![0]).not.toContain('secret');
    expect(log).toHaveBeenCalled();
  });

  it('waits for a just-stopped run to settle instead of failing the next message', async () => {
    let attempts = 0;
    const { calls, cb, text } = await turn(() =>
      ++attempts === 1
        ? apiError(
            409,
            'RUN_IN_PROGRESS',
            '이 세션에서 이미 실행 중인 요청이 있습니다.',
          )
        : runStream([
            started,
            { type: 'turn.started', turn: 1, model: 'm' },
            { type: 'text.delta', text: '이어서' },
            completed(),
          ]),
    );
    expect(cb.onError).not.toHaveBeenCalled();
    expect(text()).toBe('이어서');
    expect(calls.map((call) => call.path)).toEqual([
      '/v1/agents/assistant/runs',
      '/v1/agents/assistant/runs',
    ]);
  });

  it('says the API server is unreachable when the connection fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { cb } = await turn(() => {
      throw new TypeError('fetch failed');
    });
    expect(cb.onError).toHaveBeenCalledWith(
      expect.stringContaining('연결하지 못했습니다'),
      'run',
    );
  });

  it('refuses a message longer than the API accepts without calling it', async () => {
    const handler = vi.fn();
    const { cb } = await turn(handler, {
      messages: [userMessage('가'.repeat(20_001))],
    });
    expect(handler).not.toHaveBeenCalled();
    expect(cb.onError).toHaveBeenCalledWith(
      expect.stringContaining('너무 깁니다'),
      'run',
    );
  });
});

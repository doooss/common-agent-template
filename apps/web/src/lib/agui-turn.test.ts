import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AguiStreamCallbacks } from './agui-client';

type Subscriber = {
  onTextMessageContentEvent?: (p: { event: { delta: string } }) => void;
  onRunFinishedEvent?: (
    p: { outcome: 'success' } | { outcome: 'interrupt'; interrupts: unknown[] },
  ) => void;
  onCustomEvent?: (p: { event: { name: string; value: unknown } }) => void;
  onRunErrorEvent?: (p: { event: { message: string; code?: string } }) => void;
  onStateChanged?: (p: { state: unknown }) => void;
};
let script: (s: Subscriber) => Promise<void>;
let lastParams: unknown;
let lastConfig: { initialMessages?: unknown[] } | undefined;

vi.mock('@ag-ui/client', () => ({
  HttpAgent: class {
    constructor(config: { initialMessages?: unknown[] }) {
      lastConfig = config;
    }
    runAgent(params: unknown, subscriber: Subscriber) {
      lastParams = params;
      return script(subscriber);
    }
    abortRun() {}
  },
}));

import { startAguiTurn } from './agui-client';

const callbacks = () =>
  ({
    onThinkingDelta: vi.fn(),
    onTextDelta: vi.fn(),
    onToolCallStart: vi.fn(),
    onToolCallArgs: vi.fn(),
    onToolCallEnd: vi.fn(),
    onToolCallResult: vi.fn(),
    onPlan: vi.fn(),
    onTextRetract: vi.fn(),
    onApprovals: vi.fn(),
    onFinish: vi.fn(),
    onError: vi.fn(),
  }) satisfies AguiStreamCallbacks;

const run = async (cb: AguiStreamCallbacks) =>
  startAguiTurn({
    url: '/api/ag-ui',
    threadId: 't',
    messages: [],
    callbacks: cb,
  }).done;

describe('startAguiTurn', () => {
  beforeEach(() => {
    script = async () => undefined;
  });

  it('completes only after RUN_FINISHED', async () => {
    script = async (s) => {
      s.onTextMessageContentEvent?.({ event: { delta: 'hi' } });
      s.onRunFinishedEvent?.({ outcome: 'success' });
    };
    const cb = callbacks();
    await run(cb);
    expect(cb.onFinish).toHaveBeenCalledWith('completed');
    expect(cb.onError).not.toHaveBeenCalled();
  });

  it('treats a stream that closes without RUN_FINISHED as a cut-off transport failure', async () => {
    script = async (s) => {
      s.onTextMessageContentEvent?.({ event: { delta: 'root = Card([h' } });
    };
    const cb = callbacks();
    await run(cb);
    expect(cb.onFinish).not.toHaveBeenCalled();
    expect(cb.onError).toHaveBeenCalledWith(
      expect.stringMatching(/완료/),
      'transport',
    );
  });

  it('labels a RUN_ERROR from the agent as a run error, and fetch failures as transport', async () => {
    script = async (s) => {
      s.onRunErrorEvent?.({ event: { message: 'backend exploded' } });
    };
    const runErr = callbacks();
    await run(runErr);
    expect(runErr.onError).toHaveBeenCalledWith('backend exploded', 'run');

    script = async () => {
      throw new Error('network error');
    };
    const netErr = callbacks();
    await run(netErr);
    expect(netErr.onError).toHaveBeenCalledWith('network error', 'transport');
  });

  it('treats a client-side abort RUN_ERROR as a transport failure', async () => {
    script = async (s) => {
      s.onRunErrorEvent?.({ event: { message: 'aborted', code: 'abort' } });
    };
    const cb = callbacks();
    await run(cb);
    expect(cb.onError).toHaveBeenCalledWith(expect.any(String), 'transport');
  });

  it('ignores events after the run settled (a second run in the same stream)', async () => {
    script = async (s) => {
      s.onTextMessageContentEvent?.({ event: { delta: 'a' } });
      s.onRunFinishedEvent?.({ outcome: 'success' });
      s.onTextMessageContentEvent?.({ event: { delta: 'b' } });
    };
    const cb = callbacks();
    await run(cb);
    expect(cb.onTextDelta).toHaveBeenCalledTimes(1);
    expect(cb.onFinish).toHaveBeenCalledTimes(1);
  });

  it('reports an empty event stream as an incomplete answer', async () => {
    script = async () => {
      const error = new Error('no elements in sequence');
      error.name = 'EmptyError';
      throw error;
    };
    const cb = callbacks();
    await run(cb);
    expect(cb.onError).toHaveBeenCalledWith(
      expect.stringMatching(/완료/),
      'transport',
    );
  });

  it('reports aborted once and no error when the run settles after abort()', async () => {
    let fail!: (e: Error) => void;
    script = () => new Promise((_, reject) => (fail = reject));
    const cb = callbacks();
    const turn = startAguiTurn({
      url: '/api/ag-ui',
      threadId: 't',
      messages: [],
      callbacks: cb,
    });
    turn.abort();
    fail(new Error('AbortError'));
    await turn.done;
    expect(cb.onFinish).toHaveBeenCalledTimes(1);
    expect(cb.onFinish).toHaveBeenCalledWith('aborted');
    expect(cb.onError).not.toHaveBeenCalled();
  });

  it('ignores the abort RUN_ERROR that follows our own abort()', async () => {
    let emit!: () => void;
    script = (s) =>
      new Promise<void>((resolve) => {
        emit = () => {
          s.onRunErrorEvent?.({ event: { message: 'aborted', code: 'abort' } });
          resolve();
        };
      });
    const cb = callbacks();
    const turn = startAguiTurn({
      url: '/api/ag-ui',
      threadId: 't',
      messages: [],
      callbacks: cb,
    });
    turn.abort();
    emit();
    await turn.done;
    expect(cb.onFinish).toHaveBeenCalledWith('aborted');
    expect(cb.onError).not.toHaveBeenCalled();
  });

  it('passes the plan from shared state and drops state after the run settles', async () => {
    const cb = callbacks();
    script = async (s) => {
      s.onStateChanged?.({ state: { other: 1 } });
      s.onStateChanged?.({
        state: { plan: [{ content: '지표 조회', status: 'running' }] },
      });
      s.onRunFinishedEvent?.({ outcome: 'success' });
      s.onStateChanged?.({ state: { plan: [] } });
    };
    await run(cb);
    expect(cb.onPlan).toHaveBeenCalledTimes(1);
    expect(cb.onPlan).toHaveBeenCalledWith([
      { content: '지표 조회', status: 'in_progress' },
    ]);
  });

  it('passes each new plan once and treats a removed plan as cleared', async () => {
    const cb = callbacks();
    const plan = { plan: [{ content: 'a', status: 'done' }] };
    script = async (s) => {
      s.onStateChanged?.({ state: plan });
      s.onStateChanged?.({ state: { ...plan, other: 2 } });
      s.onStateChanged?.({ state: { other: 3 } });
      s.onStateChanged?.({ state: {} });
      s.onRunFinishedEvent?.({ outcome: 'success' });
    };
    await run(cb);
    expect(cb.onPlan.mock.calls).toEqual([
      [[{ content: 'a', status: 'done' }]],
      [[]],
    ]);
  });

  it('hands tool-approval interrupts to onApprovals, then finishes', async () => {
    script = async (s) => {
      s.onRunFinishedEvent?.({
        outcome: 'interrupt',
        interrupts: [
          {
            id: 'call-1',
            reason: 'tool_approval',
            message: '파일을 지웁니다',
            toolCallId: 'call-1',
            metadata: {
              tool: 'delete_file',
              input: { path: 'a.txt' },
              permission: 'human_only',
            },
          },
        ],
      });
    };
    const cb = callbacks();
    await run(cb);
    expect(cb.onApprovals).toHaveBeenCalledWith([
      {
        id: 'call-1',
        tool: 'delete_file',
        input: { path: 'a.txt' },
        reason: '파일을 지웁니다',
        permission: 'human_only',
      },
    ]);
    expect(cb.onFinish).toHaveBeenCalledWith('completed');
  });

  it('fails a run that waits for an interrupt this app cannot answer', async () => {
    script = async (s) => {
      s.onRunFinishedEvent?.({
        outcome: 'interrupt',
        interrupts: [{ id: 'x', reason: 'form_input' }],
      });
    };
    const cb = callbacks();
    await run(cb);
    expect(cb.onApprovals).not.toHaveBeenCalled();
    expect(cb.onFinish).not.toHaveBeenCalled();
    expect(cb.onError).toHaveBeenCalledWith(expect.any(String), 'run');
  });

  it('passes text.retract custom events through and ignores other custom events', async () => {
    script = async (s) => {
      s.onCustomEvent?.({ event: { name: 'other', value: { text: 'x' } } });
      s.onCustomEvent?.({
        event: { name: 'text.retract', value: { text: '앞선 시도' } },
      });
      s.onRunFinishedEvent?.({ outcome: 'success' });
    };
    const cb = callbacks();
    await run(cb);
    expect(cb.onTextRetract).toHaveBeenCalledTimes(1);
    expect(cb.onTextRetract).toHaveBeenCalledWith('앞선 시도');
  });

  it('sends resume answers and, for server-stored chats, only the latest message', async () => {
    script = async (s) => s.onRunFinishedEvent?.({ outcome: 'success' });
    const resume = [
      {
        interruptId: 'call-1',
        status: 'resolved' as const,
        payload: { approved: true },
      },
    ];
    await startAguiTurn({
      url: '/api/ag-ui',
      threadId: 't',
      messages: [
        {
          id: 'u1',
          role: 'user',
          content: '이전 질문',
          parts: [],
          createdAt: '',
        },
        {
          id: 'a1',
          role: 'assistant',
          content: '이전 답',
          parts: [],
          createdAt: '',
        },
        {
          id: 'u2',
          role: 'user',
          content: '새 질문',
          parts: [],
          createdAt: '',
        },
      ],
      callbacks: callbacks(),
      resume,
      history: 'latest',
    }).done;
    expect(lastParams).toMatchObject({ resume });
    expect(lastConfig?.initialMessages).toEqual([
      { id: 'u2', role: 'user', content: '새 질문' },
    ]);
  });
});

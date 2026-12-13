// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { EventType } from '@ag-ui/core';
import { codexArgs, codexBackend } from './codex';
import { streamAgentRun } from './events';
import { createFakeCli } from './test-fake-cli';
import { readSse } from './test-sse';

// `codex exec --json` 출력 모양 — 계획, 명령 실행, 답
const CODEX_LINES = [
  { type: 'thread.started', thread_id: 'th_1' },
  { type: 'turn.started' },
  {
    type: 'item.started',
    item: {
      id: 'item_0',
      type: 'todo_list',
      items: [
        { text: '파일 읽기', completed: false },
        { text: '답하기', completed: false },
      ],
    },
  },
  {
    type: 'item.completed',
    item: { id: 'item_1', type: 'reasoning', text: 'cat 으로 읽는다' },
  },
  {
    type: 'item.started',
    item: {
      id: 'item_2',
      type: 'command_execution',
      command: "/bin/zsh -lc 'cat hello.txt'",
      aggregated_output: '',
      exit_code: null,
      status: 'in_progress',
    },
  },
  {
    type: 'item.completed',
    item: {
      id: 'item_2',
      type: 'command_execution',
      command: "/bin/zsh -lc 'cat hello.txt'",
      aggregated_output: 'probe-content-42\n',
      exit_code: 0,
      status: 'completed',
    },
  },
  {
    type: 'item.updated',
    item: {
      id: 'item_0',
      type: 'todo_list',
      items: [
        { text: '파일 읽기', completed: true },
        { text: '답하기', completed: false },
      ],
    },
  },
  {
    type: 'item.completed',
    item: {
      id: 'item_3',
      type: 'agent_message',
      text: 'hello.txt 에는 “probe-content-42” 가 있습니다.',
    },
  },
  {
    type: 'turn.completed',
    usage: { input_tokens: 10, output_tokens: 5 },
  },
];

const config = (command: string, cwd: string) => ({
  backend: 'codex' as const,
  cli: { command, cwd, createCwd: false, timeoutMs: 10_000 },
  sandbox: 'read-only' as const,
});

const run = (command: string, cwd: string) =>
  readSse(
    streamAgentRun(
      new Request('http://127.0.0.1:3000/api/ag-ui'),
      {
        threadId: 't',
        runId: 'run-1',
        messages: [{ role: 'user', content: 'hello.txt 읽어줘' }],
      },
      codexBackend(config(command, cwd)),
    ),
  );

describe('codexArgs', () => {
  it('runs sandboxed, without user config or saved sessions, reading the prompt from stdin', () => {
    const args = codexArgs({ ...config('codex', '/work'), model: 'gpt-x' });
    expect(args.slice(0, 2)).toEqual(['exec', '--json']);
    for (const flag of [
      '--ephemeral',
      '--ignore-user-config',
      '--ignore-rules',
      '--skip-git-repo-check',
    ])
      expect(args).toContain(flag);
    expect(args.join(' ')).toContain('--sandbox read-only');
    expect(args.join(' ')).toContain('-C /work');
    expect(args.join(' ')).toContain('-m gpt-x');
    expect(args.at(-1)).toBe('-');
    expect(args.join(' ')).not.toContain('dangerously');
  });
});

describe('codexBackend', () => {
  it('maps plan, reasoning, commands and the answer to AG-UI events', async () => {
    const fake = createFakeCli();
    vi.stubEnv('FAKE_CLI_LOG', fake.logPath);
    vi.stubEnv('FAKE_CLI_LINES', JSON.stringify(CODEX_LINES));
    const events = await run(fake.command, fake.dir);

    expect(events.map((e) => e.type)).toEqual([
      EventType.RUN_STARTED,
      EventType.STATE_SNAPSHOT,
      EventType.REASONING_START,
      EventType.REASONING_MESSAGE_START,
      EventType.REASONING_MESSAGE_CONTENT,
      EventType.REASONING_MESSAGE_END,
      EventType.REASONING_END,
      EventType.TOOL_CALL_START,
      EventType.TOOL_CALL_ARGS,
      EventType.TOOL_CALL_END,
      EventType.TOOL_CALL_RESULT,
      EventType.STATE_SNAPSHOT,
      EventType.TEXT_MESSAGE_START,
      EventType.TEXT_MESSAGE_CONTENT,
      EventType.TEXT_MESSAGE_END,
      EventType.RUN_FINISHED,
    ]);
    expect(events[1]).toMatchObject({
      snapshot: {
        plan: [
          { content: '파일 읽기', status: 'in_progress' },
          { content: '답하기', status: 'pending' },
        ],
      },
    });
    expect(events[11]).toMatchObject({
      snapshot: {
        plan: [
          { content: '파일 읽기', status: 'done' },
          { content: '답하기', status: 'in_progress' },
        ],
      },
    });
    expect(events[7]).toMatchObject({
      toolCallId: 'run-1:item_2',
      toolCallName: 'shell',
    });
    expect(JSON.parse(String(events[8]?.delta))).toEqual({
      command: "/bin/zsh -lc 'cat hello.txt'",
    });
    expect(events[10]).toMatchObject({ content: 'probe-content-42' });
    expect(fake.log().stdin).toBe('hello.txt 읽어줘');
  });

  it('fails the run on turn.failed and when the turn never completes', async () => {
    const fake = createFakeCli();
    vi.stubEnv(
      'FAKE_CLI_LINES',
      JSON.stringify([
        { type: 'turn.started' },
        { type: 'turn.failed', error: { message: 'stream disconnected' } },
      ]),
    );
    const failed = await run(fake.command, fake.dir);
    expect(failed.at(-1)).toMatchObject({ type: EventType.RUN_ERROR });
    expect(String(failed.at(-1)?.message)).toContain('stream disconnected');

    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubEnv('FAKE_CLI_LINES', JSON.stringify([{ type: 'turn.started' }]));
    const cut = await run(fake.command, fake.dir);
    expect(cut.at(-1)).toMatchObject({ type: EventType.RUN_ERROR });
  });

  it('treats an error line as a warning while the turn recovers, and as the cause when it does not', async () => {
    const fake = createFakeCli();
    const answer = {
      type: 'item.completed',
      item: { id: 'item_0', type: 'agent_message', text: '됐다' },
    };
    vi.stubEnv(
      'FAKE_CLI_LINES',
      JSON.stringify([
        { type: 'turn.started' },
        { type: 'error', message: 'Reconnecting... 1/5' },
        answer,
        { type: 'turn.completed', usage: {} },
      ]),
    );
    const recovered = await run(fake.command, fake.dir);
    expect(recovered.at(-1)?.type).toBe(EventType.RUN_FINISHED);

    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubEnv(
      'FAKE_CLI_LINES',
      JSON.stringify([
        { type: 'turn.started' },
        { type: 'error', message: 'Reconnecting... 5/5' },
      ]),
    );
    vi.stubEnv('FAKE_CLI_EXIT', '1');
    const failed = await run(fake.command, fake.dir);
    expect(failed.at(-1)).toMatchObject({ type: EventType.RUN_ERROR });
    expect(String(failed.at(-1)?.message)).toContain('Reconnecting... 5/5');
  });
});

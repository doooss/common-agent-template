// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { EventType } from '@ag-ui/core';
import { claudeCodeArgs, claudeCodeBackend } from './claude-code';
import { streamAgentRun } from './events';
import { createFakeCli } from './test-fake-cli';
import { readSse } from './test-sse';

// `claude -p --output-format stream-json --verbose --include-partial-messages` 출력 모양 — 도구 한 번 뒤 답
const se = (event: Record<string, unknown>, parent: string | null = null) => ({
  type: 'stream_event',
  event,
  parent_tool_use_id: parent,
  session_id: 's',
});
const CLAUDE_CODE_LINES = [
  { type: 'system', subtype: 'init', tools: ['Read'], session_id: 's' },
  se({ type: 'message_start', message: { id: 'msg_1' } }),
  se({
    type: 'content_block_start',
    index: 0,
    content_block: { type: 'tool_use', id: 'toolu_1', name: 'Read', input: {} },
  }),
  se({
    type: 'content_block_delta',
    index: 0,
    delta: { type: 'input_json_delta', partial_json: '{"file_path": "' },
  }),
  se({
    type: 'content_block_delta',
    index: 0,
    delta: { type: 'input_json_delta', partial_json: 'hello.txt"}' },
  }),
  {
    type: 'assistant',
    message: {
      content: [{ type: 'tool_use', id: 'toolu_1', name: 'Read', input: {} }],
    },
    parent_tool_use_id: null,
  },
  se({ type: 'content_block_stop', index: 0 }),
  se({ type: 'message_stop' }),
  {
    type: 'user',
    message: {
      role: 'user',
      content: [
        {
          tool_use_id: 'toolu_1',
          type: 'tool_result',
          content: '1\tprobe-content-42',
        },
      ],
    },
    parent_tool_use_id: null,
  },
  // 서브에이전트 출력은 보이지 않는다
  se(
    {
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'text', text: 'subagent noise' },
    },
    'toolu_parent',
  ),
  se({ type: 'message_start', message: { id: 'msg_2' } }),
  se({
    type: 'content_block_start',
    index: 0,
    content_block: { type: 'text', text: '' },
  }),
  se({
    type: 'content_block_delta',
    index: 0,
    delta: { type: 'text_delta', text: 'hello.txt says ' },
  }),
  se({
    type: 'content_block_delta',
    index: 0,
    delta: { type: 'text_delta', text: '"probe-content-42".' },
  }),
  se({ type: 'content_block_stop', index: 0 }),
  se({ type: 'message_stop' }),
  { type: 'rate_limit_event', rate_limit_info: { status: 'allowed' } },
  {
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: 'hello.txt says "probe-content-42".',
  },
];

const config = (command: string, cwd: string) => ({
  backend: 'claude-code' as const,
  cli: { command, cwd, createCwd: false, timeoutMs: 10_000 },
  tools: '',
});

const run = (command: string, cwd: string) =>
  readSse(
    streamAgentRun(
      new Request('http://127.0.0.1:3000/api/ag-ui'),
      {
        threadId: 't',
        runId: 'r',
        messages: [{ role: 'user', content: 'hello.txt 읽어줘' }],
      },
      claudeCodeBackend(config(command, cwd)),
    ),
  );

describe('claudeCodeArgs', () => {
  it('isolates the CLI from user settings, MCP servers, slash commands and permission prompts', () => {
    const args = claudeCodeArgs({
      ...config('claude', '/tmp'),
      model: 'sonnet',
      effort: 'low',
      systemPrompt: 'Be brief.',
    });
    for (const flag of [
      '--restricted',
      '--strict-mcp-config',
      '--disable-slash-commands',
      '--no-session-persistence',
    ])
      expect(args).toContain(flag);
    expect(args.join(' ')).toContain('--permission-mode dontAsk');
    expect(args[args.indexOf('--tools') + 1]).toBe('');
    expect(args).not.toContain('--dangerously-skip-permissions');
    expect(args.join(' ')).toContain('--model sonnet');
    expect(args.join(' ')).toContain('--effort low');
    expect(args.join(' ')).toContain('--append-system-prompt Be brief.');
  });
});

describe('claudeCodeBackend', () => {
  it('streams tool calls and the answer from stream-json and sends the prompt on stdin', async () => {
    const fake = createFakeCli();
    vi.stubEnv('FAKE_CLI_LOG', fake.logPath);
    vi.stubEnv('FAKE_CLI_LINES', JSON.stringify(CLAUDE_CODE_LINES));
    const events = await run(fake.command, fake.dir);

    expect(events.map((e) => e.type)).toEqual([
      EventType.RUN_STARTED,
      EventType.TOOL_CALL_START,
      EventType.TOOL_CALL_ARGS,
      EventType.TOOL_CALL_ARGS,
      EventType.TOOL_CALL_END,
      EventType.TOOL_CALL_RESULT,
      EventType.TEXT_MESSAGE_START,
      EventType.TEXT_MESSAGE_CONTENT,
      EventType.TEXT_MESSAGE_CONTENT,
      EventType.TEXT_MESSAGE_END,
      EventType.RUN_FINISHED,
    ]);
    expect(JSON.stringify(events)).not.toContain('subagent noise');
    expect(events[1]).toMatchObject({
      toolCallId: 'toolu_1',
      toolCallName: 'Read',
    });
    expect(events[5]).toMatchObject({ content: '1\tprobe-content-42' });
    expect(fake.log()).toMatchObject({ stdin: 'hello.txt 읽어줘' });
  });

  it('shows the CLI result text when the run fails (e.g. not logged in)', async () => {
    const fake = createFakeCli();
    vi.stubEnv(
      'FAKE_CLI_LINES',
      JSON.stringify([
        {
          type: 'result',
          subtype: 'success',
          is_error: true,
          result: 'Not logged in · Please run /login',
        },
      ]),
    );
    const events = await run(fake.command, fake.dir);
    expect(events.at(-1)).toMatchObject({ type: EventType.RUN_ERROR });
    expect(String(events.at(-1)?.message)).toContain('Please run /login');
  });

  it('fails the run when the CLI exits without a result', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fake = createFakeCli();
    vi.stubEnv('FAKE_CLI_EXIT', '1');
    const events = await run(fake.command, fake.dir);
    expect(events.at(-1)).toMatchObject({ type: EventType.RUN_ERROR });
    expect(String(events.at(-1)?.message)).toContain('exit 1');
    expect(String(events.at(-1)?.message)).not.toContain('fake stderr');
  });
});

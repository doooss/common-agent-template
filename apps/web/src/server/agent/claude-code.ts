// Claude Code CLI 백엔드 — `claude -p --output-format stream-json` 을 띄워 로그인한 계정(구독 · API 키)으로 답한다.
// 웹 요청이 띄우는 프로세스라 격리한다: 사용자 · 프로젝트 설정(hook · 권한)과 MCP 서버를 읽지 않고(--restricted,
// --strict-mcp-config), 파일 도구는 작업 폴더 안으로 한정하며, 묻는 권한은 모두 거절한다(dontAsk).
// 기본은 도구 없이 대화만 — AGENT_CLAUDE_TOOLS 로 Read · Grep 같은 도구를 연다.
import type { AgentConfig } from './config';
import { runJsonLinesCli, toCliPrompt } from './cli-process';
import { AgentRunError, type AgentBackend, type AguiWriter } from './events';
import { clean } from '@/lib/humanize-tool';
import { MessagesStreamMapper, isRecord, resultText } from './messages-stream';

type ClaudeCodeConfig = Extract<AgentConfig, { backend: 'claude-code' }>;

export function claudeCodeArgs(config: ClaudeCodeConfig): string[] {
  const args = [
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--no-session-persistence',
    '--restricted',
    '--strict-mcp-config',
    '--disable-slash-commands',
    '--permission-mode',
    'dontAsk',
    '--tools',
    config.tools,
  ];
  if (config.model) args.push('--model', config.model);
  if (config.effort) args.push('--effort', config.effort);
  if (config.systemPrompt)
    args.push('--append-system-prompt', config.systemPrompt);
  return args;
}

/** stream-json 한 줄 → AG-UI. 서브에이전트(parent_tool_use_id 가 있는 줄)의 출력은 보이지 않는다 */
export class ClaudeCodeMapper {
  private readonly messages: MessagesStreamMapper;
  finished = false;

  constructor(private readonly out: AguiWriter) {
    this.messages = new MessagesStreamMapper(out);
  }

  handle(line: unknown): void {
    if (!isRecord(line) || line.parent_tool_use_id) return;
    switch (line.type) {
      case 'stream_event':
        this.messages.handle(line.event);
        return;
      case 'user':
        this.toolResults(line.message);
        return;
      case 'result':
        this.finished = true;
        if (line.is_error === true || line.subtype !== 'success') {
          const detail =
            clean(line.result, 200) ?? clean(line.subtype, 60) ?? 'unknown';
          throw new AgentRunError(`Claude Code 실행이 실패했습니다: ${detail}`);
        }
        return;
    }
    // assistant(완성된 메시지)는 stream_event 로 이미 보냈다. system 은 상태 알림
  }

  private toolResults(message: unknown): void {
    if (!isRecord(message) || !Array.isArray(message.content)) return;
    for (const block of message.content) {
      if (!isRecord(block) || block.type !== 'tool_result') continue;
      if (typeof block.tool_use_id !== 'string') continue;
      this.out.toolResult(block.tool_use_id, resultText(block.content));
    }
  }
}

export function claudeCodeBackend(config: ClaudeCodeConfig): AgentBackend {
  return async (run, out) => {
    const mapper = new ClaudeCodeMapper(out);
    const { exitCode, stderr } = await runJsonLinesCli({
      cli: config.cli,
      args: claudeCodeArgs(config),
      stdin: toCliPrompt(run.messages),
      signal: run.signal,
      onLine: (line) => mapper.handle(line),
    });
    if (run.signal.aborted || mapper.finished) return;
    console.error('[agent] Claude Code exited without a result', {
      exitCode,
      stderr,
    });
    throw new AgentRunError(
      `Claude Code 가 응답을 마치지 못하고 종료되었습니다 (exit ${exitCode ?? '?'}). 서버 로그를 확인하세요.`,
    );
  };
}

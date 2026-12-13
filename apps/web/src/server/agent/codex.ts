// Codex CLI 백엔드 — `codex exec --json` 을 띄워 로그인한 계정으로 답한다.
// 사용자 설정(config.toml 의 MCP 서버 등) · execpolicy 규칙을 읽지 않고 세션을 저장하지 않는다.
// 셸 명령은 샌드박스 안에서만 돈다: 기본 read-only, AGENT_CODEX_SANDBOX=workspace-write 면 작업 폴더에 쓰기 허용.
import type { AgentConfig } from './config';
import { runJsonLinesCli, toCliPrompt } from './cli-process';
import { AgentRunError, type AgentBackend, type AguiWriter } from './events';
import { clean } from '@/lib/humanize-tool';
import { isRecord } from './messages-stream';

type CodexConfig = Extract<AgentConfig, { backend: 'codex' }>;

export function codexArgs(config: CodexConfig): string[] {
  const args = [
    'exec',
    '--json',
    '--ephemeral',
    '--skip-git-repo-check',
    '--ignore-user-config',
    '--ignore-rules',
    '--sandbox',
    config.sandbox,
    '-C',
    config.cli.cwd,
  ];
  if (config.model) args.push('-m', config.model);
  args.push('-'); // 프롬프트는 stdin
  return args;
}

type Item = Record<string, unknown>;
type Phase = 'item.started' | 'item.updated' | 'item.completed';

const text = (value: unknown): string =>
  typeof value === 'string' ? value : '';

/** codex exec --json 한 줄 → AG-UI. 항목(item)은 완성된 채로 오므로 텍스트를 한 번에 보낸다 */
export class CodexMapper {
  finished = false;
  /** 마지막 `error` 줄 — 재연결 알림일 수 있어 바로 실패로 보지 않는다. 턴이 끝나지 않았을 때 원인으로 보인다 */
  lastError: string | undefined;
  private readonly startedTools = new Set<string>();

  /** toolPrefix — Codex 항목 id(item_0 …)는 실행마다 되풀이되므로 run 마다 다른 접두를 붙인다 */
  constructor(
    private readonly out: AguiWriter,
    private readonly toolPrefix: string,
  ) {}

  handle(line: unknown): void {
    if (!isRecord(line)) return;
    switch (line.type) {
      case 'item.started':
      case 'item.updated':
      case 'item.completed':
        if (isRecord(line.item)) this.item(line.item, line.type);
        return;
      case 'turn.completed':
        this.finished = true;
        return;
      case 'turn.failed': {
        const error = isRecord(line.error) ? line.error.message : undefined;
        throw new AgentRunError(
          `Codex 실행이 실패했습니다: ${clean(error, 200) ?? 'unknown'}`,
        );
      }
      case 'error':
        this.lastError = clean(line.message, 200) ?? this.lastError;
        return;
    }
  }

  private item(item: Item, phase: Phase): void {
    const done = phase === 'item.completed';
    switch (item.type) {
      case 'agent_message':
        if (done) {
          this.out.textDelta(text(item.text));
          this.out.endText();
        }
        return;
      case 'reasoning':
        if (done) {
          this.out.reasoningDelta(text(item.text));
          this.out.endReasoning();
        }
        return;
      case 'command_execution': {
        const exit =
          typeof item.exit_code === 'number' && item.exit_code !== 0
            ? `\n[exit ${item.exit_code}]`
            : '';
        this.tool(item, phase, 'shell', { command: item.command }, () =>
          `${text(item.aggregated_output)}${exit}`.trim(),
        );
        return;
      }
      case 'file_change':
        this.tool(item, phase, 'file_change', { changes: item.changes }, () =>
          text(item.status),
        );
        return;
      case 'mcp_tool_call':
        this.tool(
          item,
          phase,
          `${text(item.server)}.${text(item.tool)}`,
          { arguments: item.arguments },
          () => JSON.stringify(item.error ?? item.result ?? null, null, 2),
        );
        return;
      case 'web_search':
        this.tool(item, phase, 'web_search', { query: item.query }, () => '');
        return;
      case 'todo_list':
        this.plan(item.items);
        return;
    }
    // error 항목은 진행을 멈추지 않는 경고 — 실패는 turn.failed 로 온다
  }

  private tool(
    item: Item,
    phase: Phase,
    name: string,
    args: Record<string, unknown>,
    result: () => string,
  ): void {
    if (typeof item.id !== 'string') return;
    const id = `${this.toolPrefix}:${item.id}`;
    // 시작 알림 없이 완료만 오기도 한다 — 그때는 시작 · 인자 · 끝 · 결과를 한꺼번에.
    // 인자는 한 번만: 시작 · 완료 알림이 모두 오면 클라이언트가 인자 조각을 이어 붙여 JSON 이 깨진다
    if (!this.startedTools.has(id)) {
      this.startedTools.add(id);
      this.out.toolStart(id, name);
      this.out.toolArgs(id, JSON.stringify(args));
    }
    if (phase === 'item.completed') this.out.toolResult(id, result());
  }

  /** todo_list → 화면의 계획(src/lib/agent-plan.ts). 끝나지 않은 첫 단계를 진행 중으로 본다 */
  private plan(items: unknown): void {
    if (!Array.isArray(items)) return;
    let current = false;
    const plan = items.filter(isRecord).map((entry) => {
      const completed = entry.completed === true;
      const status = completed ? 'done' : current ? 'pending' : 'in_progress';
      if (!completed) current = true;
      return { content: text(entry.text), status };
    });
    this.out.state({ plan });
  }
}

export function codexBackend(config: CodexConfig): AgentBackend {
  return async (run, out) => {
    const mapper = new CodexMapper(out, run.runId);
    const { exitCode, stderr } = await runJsonLinesCli({
      cli: config.cli,
      args: codexArgs(config),
      stdin: toCliPrompt(run.messages),
      signal: run.signal,
      onLine: (line) => mapper.handle(line),
    });
    if (run.signal.aborted || mapper.finished) return;
    console.error('[agent] Codex exited without completing the turn', {
      exitCode,
      stderr,
    });
    throw new AgentRunError(
      mapper.lastError
        ? `Codex 오류: ${mapper.lastError}`
        : `Codex 가 응답을 마치지 못하고 종료되었습니다 (exit ${exitCode ?? '?'}). 서버 로그를 확인하세요.`,
    );
  };
}

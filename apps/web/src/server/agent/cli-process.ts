// 로컬 CLI 에이전트(Claude Code · Codex)를 하위 프로세스로 띄우고 stdout 의 JSON Lines 를 넘긴다.
// 셸을 거치지 않고(인자 배열), 프롬프트는 stdin 으로 보낸다 — 사용자 입력이 명령줄 · 셸 해석에 닿지 않게.
// 요청이 끊기거나 시간이 넘으면 SIGTERM, 그래도 남으면 SIGKILL.
import { spawn } from 'node:child_process';
import { lstat, mkdir, stat } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import type { CliSettings } from './config';
import { AgentRunError, type AgentMessage } from './events';

const KILL_GRACE_MS = 3_000;
const STDERR_TAIL_BYTES = 8 * 1024;

export interface CliRunResult {
  exitCode: number | null;
  /** 마지막 몇 KB — 서버 로그용. 화면으로 보내지 않는다 */
  stderr: string;
}

/**
 * 대화 → CLI 프롬프트 한 덩어리. CLI 는 매 요청 새 세션이라(세션을 저장하지 않는다) 이전 턴을 앞에 붙인다.
 */
export function toCliPrompt(messages: AgentMessage[]): string {
  const last = messages.at(-1);
  if (!last) return '';
  if (messages.length === 1) return last.content;
  const history = messages
    .slice(0, -1)
    .map(({ role, content }) => `<${role}>\n${content}\n</${role}>`)
    .join('\n\n');
  return [
    'Earlier turns of this conversation, oldest first:',
    `<conversation>\n${history}\n</conversation>`,
    "Reply to the user's latest message:",
    last.content,
  ].join('\n\n');
}

async function ensureWorkingDirectory({ cwd, createCwd }: CliSettings) {
  if (createCwd) {
    await mkdir(cwd, { recursive: true, mode: 0o700 });
    // 임시 폴더의 기본 폴더는 다른 사용자가 미리 만들거나 링크로 바꿔 둘 수 있다 — 지시 파일(AGENTS.md 등)을 심지 못하게
    const info = await lstat(cwd);
    const uid = typeof process.getuid === 'function' ? process.getuid() : null;
    if (
      !info.isDirectory() ||
      info.isSymbolicLink() ||
      (uid !== null && info.uid !== uid)
    )
      throw new AgentRunError(
        '기본 CLI 작업 폴더를 쓸 수 없습니다. 서버에 AGENT_CLI_CWD 를 지정하세요.',
      );
    return;
  }
  const info = await stat(cwd).catch(() => undefined);
  if (!info?.isDirectory())
    throw new AgentRunError(
      'CLI 작업 폴더가 없습니다. 서버의 AGENT_CLI_CWD 설정을 확인하세요.',
    );
}

export async function runJsonLinesCli({
  cli,
  args,
  stdin,
  signal,
  onLine,
}: {
  cli: CliSettings;
  args: string[];
  stdin: string;
  signal: AbortSignal;
  /** 한 줄(JSON)마다. throw 하면 프로세스를 멈추고 그 오류로 끝낸다 */
  onLine: (value: unknown) => void;
}): Promise<CliRunResult> {
  await ensureWorkingDirectory(cli);
  if (signal.aborted) return { exitCode: null, stderr: '' };

  const child = spawn(cli.command, args, {
    cwd: cli.cwd,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });

  const exited = new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => resolve(code));
  });
  // 아래에서 await 하기 전에 거절돼도 처리되지 않은 거절로 보고되지 않게
  exited.catch(() => undefined);

  let killTimer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill('SIGTERM');
    killTimer ??= setTimeout(() => child.kill('SIGKILL'), KILL_GRACE_MS);
  };
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    stop();
  }, cli.timeoutMs);
  signal.addEventListener('abort', stop, { once: true });

  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk: string) => {
    stderr = (stderr + chunk).slice(-STDERR_TAIL_BYTES);
  });
  // CLI 가 stdin 을 읽기 전에 끝나면 EPIPE — 종료 코드로 판단한다
  child.stdin.on('error', () => undefined);
  child.stdin.end(stdin);

  try {
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    for await (const line of lines) {
      if (signal.aborted) break;
      const trimmed = line.trim();
      if (!trimmed) continue;
      let value: unknown;
      try {
        value = JSON.parse(trimmed);
      } catch {
        continue; // 진행 표시 등 JSON 이 아닌 줄
      }
      onLine(value);
    }
    const exitCode = await exited;
    if (timedOut)
      throw new AgentRunError(
        `CLI 에이전트가 ${Math.round(cli.timeoutMs / 1000)}초 안에 끝나지 않아 중단했습니다.`,
      );
    return { exitCode, stderr };
  } catch (error) {
    stop();
    if (isMissingCommand(error))
      throw new AgentRunError(
        `${cli.command} 명령을 찾지 못했습니다. CLI 설치와 PATH(또는 AGENT_CLI_COMMAND)를 확인하세요.`,
      );
    throw error;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', stop);
    // 정상 종료면 타이머를 지운다. 멈추게 한 경우는 close 까지 기다렸다 지운다
    const clearKill = () => clearTimeout(killTimer);
    void exited.then(clearKill, clearKill);
  }
}

function isMissingCommand(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error as NodeJS.ErrnoException).code === 'ENOENT' &&
    (error as NodeJS.ErrnoException).syscall?.startsWith('spawn') === true
  );
}

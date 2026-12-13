// 에이전트 백엔드 설정 — 서버 환경 변수에서만 읽는다(브라우저 번들에 들어가는 NEXT_PUBLIC_* 를 쓰지 않는다).
// 키 이름과 설명은 .env.example 에 있다.
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const AGENT_BACKENDS = [
  'fastapi',
  'demo',
  'proxy',
  'claude-code',
  'codex',
] as const;
export type AgentBackendName = (typeof AGENT_BACKENDS)[number];

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = (typeof EFFORTS)[number];

// 전체 권한 샌드박스(danger-full-access)는 받지 않는다 — 웹 요청이 띄우는 프로세스다
const CODEX_SANDBOXES = ['read-only', 'workspace-write'] as const;
export type CodexSandbox = (typeof CODEX_SANDBOXES)[number];

const DEFAULT_CLI_TIMEOUT_MS = 10 * 60_000;
// apps/api 의 개발 서버(uv run poe dev:api)
export const DEFAULT_AGENT_API_URL = 'http://127.0.0.1:3000';
export const DEFAULT_AGENT_NAME = 'assistant';
const AGENT_NAME_PATTERN = /^[A-Za-z0-9_-]{1,48}$/;

export interface CliSettings {
  /** 실행 파일 — 기본은 PATH 의 claude · codex */
  command: string;
  /** 작업 폴더 — 기본은 임시 폴더 아래 전용 폴더 */
  cwd: string;
  /** 기본 폴더라 없으면 만든다. 직접 정한 폴더는 없으면 오류 */
  createCwd: boolean;
  timeoutMs: number;
}

export type AgentConfig =
  | {
      backend: 'fastapi';
      /** apps/api 의 origin(경로 접두사 포함 가능) — 끝의 / 는 뗀다 */
      url: string;
      /** apps/api 의 API_TOKEN 과 같은 값 */
      token?: string;
      /** apps/api 에 등록된 에이전트 이름 */
      agent: string;
      allowedHosts: string[];
    }
  | { backend: 'demo' }
  | {
      backend: 'proxy';
      url: string;
      token?: string;
      /** loopback 외에 받을 호스트 이름(배포 도메인) */
      allowedHosts: string[];
    }
  | {
      backend: 'claude-code';
      cli: CliSettings;
      /** --tools 값. 빈 문자열이면 도구 없이 대화만 */
      tools: string;
      model?: string;
      effort?: Effort;
      systemPrompt?: string;
    }
  | {
      backend: 'codex';
      cli: CliSettings;
      sandbox: CodexSandbox;
      model?: string;
    };

/** 설정이 잘못됨 — 메시지는 서버 로그용(환경 변수 이름이 들어 있다) */
export class AgentConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AgentConfigError';
  }
}

type Env = Record<string, string | undefined>;

function optional(env: Env, key: string): string | undefined {
  const value = env[key]?.trim();
  return value ? value : undefined;
}

function oneOf<T extends string>(
  env: Env,
  key: string,
  values: readonly T[],
): T | undefined {
  const value = optional(env, key);
  if (value === undefined) return undefined;
  if (!(values as readonly string[]).includes(value))
    throw new AgentConfigError(
      `${key}="${value}" 은(는) 지원하지 않습니다. 가능한 값: ${values.join(', ')}`,
    );
  return value as T;
}

function httpUrl(env: Env, key: string, fallback?: string): string {
  const value = optional(env, key) ?? fallback;
  if (!value) throw new AgentConfigError(`${key} 가 필요합니다.`);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new AgentConfigError(`${key} 는 http(s) 절대 URL 이어야 합니다.`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new AgentConfigError(`${key} 는 http(s) 절대 URL 이어야 합니다.`);
  return url.toString();
}

/** AGENT_ALLOWED_HOSTS — 쉼표로 구분한 호스트 이름. `https://app.example.com` · `app.example.com:443` 도 이름만 남긴다 */
function allowedHosts(env: Env): string[] {
  const raw = optional(env, 'AGENT_ALLOWED_HOSTS');
  if (!raw) return [];
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      let hostname: string | undefined;
      try {
        hostname = new URL(entry.includes('://') ? entry : `http://${entry}`)
          .hostname;
      } catch {
        hostname = undefined;
      }
      if (!hostname)
        throw new AgentConfigError(
          `AGENT_ALLOWED_HOSTS 의 "${entry}" 는 호스트 이름이 아닙니다.`,
        );
      return hostname;
    });
}

// 여러 사용자가 쓰는 /tmp(Linux)에서 다른 사용자가 먼저 만든 폴더를 쓰지 않게 사용자마다 따로 둔다
function defaultCliCwd(): string {
  const user = typeof process.getuid === 'function' ? process.getuid() : 'user';
  return join(tmpdir(), `agent-cli-workspace-${user}`);
}

function cliSettings(env: Env, defaultCommand: string): CliSettings {
  const rawTimeout = optional(env, 'AGENT_CLI_TIMEOUT_MS');
  const timeoutMs =
    rawTimeout === undefined ? DEFAULT_CLI_TIMEOUT_MS : Number(rawTimeout);
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0)
    throw new AgentConfigError(
      'AGENT_CLI_TIMEOUT_MS 는 양의 정수(ms)여야 합니다.',
    );
  const cwd = optional(env, 'AGENT_CLI_CWD');
  return {
    command: optional(env, 'AGENT_CLI_COMMAND') ?? defaultCommand,
    cwd: cwd ?? defaultCliCwd(),
    createCwd: cwd === undefined,
    timeoutMs,
  };
}

/**
 * 대화를 어디에 두는가 — apps/api 백엔드(fastapi)는 서버 세션, 그 밖의 백엔드는 브라우저(localStorage).
 * 설정 오류는 여기서 따지지 않는다(에이전트 요청이 알린다).
 */
export function conversationStorage(env: Env): 'server' | 'local' {
  return (optional(env, 'AGENT_BACKEND') ?? 'fastapi') === 'fastapi'
    ? 'server'
    : 'local';
}

export function readAgentConfig(env: Env): AgentConfig {
  const backend = oneOf(env, 'AGENT_BACKEND', AGENT_BACKENDS) ?? 'fastapi';
  const model = optional(env, 'AGENT_MODEL');
  const systemPrompt = optional(env, 'AGENT_SYSTEM_PROMPT');
  // 쓰는 백엔드에서만 검사한다 — 데모 · 프록시가 상관없는 값 때문에 멈추지 않게
  const effort = () => oneOf(env, 'AGENT_EFFORT', EFFORTS);

  switch (backend) {
    case 'fastapi': {
      const agent = optional(env, 'AGENT_NAME') ?? DEFAULT_AGENT_NAME;
      if (!AGENT_NAME_PATTERN.test(agent))
        throw new AgentConfigError(
          'AGENT_NAME 은 영문 · 숫자 · _ · - 로 된 48자 이하 이름이어야 합니다.',
        );
      const token = optional(env, 'AGENT_API_TOKEN');
      // 운영 API 서버는 API_TOKEN 없이 뜨지 않는다 — 웹 서버도 빠뜨린 채 배포되지 않게
      if (!token && env.NODE_ENV === 'production')
        throw new AgentConfigError(
          'AGENT_API_TOKEN 이 필요합니다(운영 빌드). apps/api 의 API_TOKEN 과 같은 값을 넣으세요.',
        );
      return {
        backend,
        url: httpUrl(env, 'AGENT_API_URL', DEFAULT_AGENT_API_URL).replace(
          /\/+$/,
          '',
        ),
        token,
        agent,
        allowedHosts: allowedHosts(env),
      };
    }
    case 'demo':
      return { backend };
    case 'proxy':
      return {
        backend,
        url: httpUrl(env, 'AGUI_UPSTREAM_URL'),
        token: optional(env, 'AGUI_UPSTREAM_TOKEN'),
        allowedHosts: allowedHosts(env),
      };
    case 'claude-code':
      return {
        backend,
        cli: cliSettings(env, 'claude'),
        tools: env.AGENT_CLAUDE_TOOLS?.trim() ?? '',
        model,
        effort: effort(),
        systemPrompt,
      };
    case 'codex':
      return {
        backend,
        cli: cliSettings(env, 'codex'),
        sandbox:
          oneOf(env, 'AGENT_CODEX_SANDBOX', CODEX_SANDBOXES) ?? 'read-only',
        model,
      };
  }
}

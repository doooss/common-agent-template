// apps/api(FastAPI) 호출 — 웹 서버에서만 부른다. 브라우저는 apps/api 를 직접 부르지 않는다.
// 서비스 토큰(AGENT_API_TOKEN)을 Bearer 로 붙이고, 오류는 화면에 보여도 되는 문구로 바꾼다.
import { z } from 'zod';
import type { AgentConfig } from './config';

export type FastapiConfig = Extract<AgentConfig, { backend: 'fastapi' }>;

const UNREACHABLE =
  'API 서버에 연결하지 못했습니다. API 서버가 실행 중인지 확인하세요.';
const AUTH_REJECTED =
  'API 서버가 웹 서버의 인증을 거절했습니다. 서버 로그를 확인하세요.';
const API_FAILED = 'API 서버에서 오류가 발생했습니다.';
const MAX_MESSAGE_CHARS = 300;

/** apps/api 호출 실패 — userMessage 는 화면에 보여도 되는 문구, status 는 이 서버가 돌려줄 상태 */
export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    readonly userMessage: string,
  ) {
    super(userMessage);
    this.name = 'ApiRequestError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function toApiError(
  response: Response,
  path: string,
): Promise<ApiRequestError> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }
  const code =
    isRecord(body) && typeof body.code === 'string' ? body.code : undefined;
  const message =
    isRecord(body) && typeof body.message === 'string'
      ? body.message.slice(0, MAX_MESSAGE_CHARS)
      : '';
  // 토큰 불일치 · 서버 오류는 운영자가 볼 일 — 사용자에게는 원인 대신 로그를 가리킨다
  if (response.status === 401 || response.status === 403) {
    console.error(
      `[agent] API rejected the service token: ${response.status} ${path}`,
    );
    return new ApiRequestError(502, code, AUTH_REJECTED);
  }
  if (response.status >= 500) {
    console.error(
      `[agent] API failed: ${response.status} ${code ?? ''} ${path}`,
    );
    return new ApiRequestError(502, code, API_FAILED);
  }
  // 4xx 본문의 message 는 apps/api 가 화면용으로 쓴 문구(AppError client_message)
  return new ApiRequestError(
    response.status,
    code,
    message || '요청을 처리하지 못했습니다.',
  );
}

// 끊긴 run 을 apps/api 가 정리하는 동안(백엔드 정리까지 수 초) 같은 세션의 새 run · 삭제는 409 RUN_IN_PROGRESS 다.
// 409 는 아무것도 시작하지 않았으므로 다시 보내도 안전하다 — 방금 멈춘 응답 뒤의 요청이 실패하지 않게 잠시 기다린다.
const RUN_SETTLE_DELAYS_MS = [250, 500, 1_000, 2_000, 4_000, 8_000];

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}

/** 같은 세션의 run 이 끝나기를 기다리며 다시 보낸다. 그 밖의 오류 · abort 는 그대로 던진다 */
export async function retryWhileRunSettles<T>(
  send: () => Promise<T>,
  signal?: AbortSignal,
  delays: readonly number[] = RUN_SETTLE_DELAYS_MS,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await send();
    } catch (error) {
      const settling =
        error instanceof ApiRequestError &&
        error.status === 409 &&
        error.code === 'RUN_IN_PROGRESS';
      const delay = delays[attempt];
      if (!settling || delay === undefined || signal?.aborted) throw error;
      await wait(delay, signal);
      if (signal?.aborted) throw error;
    }
  }
}

export interface ApiRequest {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
  accept?: string;
}

/** 응답이 2xx 가 아니면 ApiRequestError. 요청이 abort 되면 원래 오류를 그대로 던진다 */
export async function apiFetch(
  config: FastapiConfig,
  path: string,
  {
    method = 'GET',
    body,
    signal,
    accept = 'application/json',
  }: ApiRequest = {},
): Promise<Response> {
  const headers: Record<string, string> = { accept };
  if (config.token) headers.authorization = `Bearer ${config.token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  let response: Response;
  try {
    response = await fetch(`${config.url}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
      // 리다이렉트를 따라가면 토큰이 다른 곳으로 갈 수 있다
      redirect: 'error',
      cache: 'no-store',
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    console.error(`[agent] API unreachable: ${method} ${path}`, error);
    throw new ApiRequestError(502, 'API_UNREACHABLE', UNREACHABLE);
  }
  if (!response.ok) throw await toApiError(response, path);
  return response;
}

/** 성공 envelope(`{ data, statusCode, … }`)의 data 를 스키마로 검사해 돌려준다 */
export async function apiData<T>(
  config: FastapiConfig,
  path: string,
  schema: z.ZodType<T>,
  request: ApiRequest = {},
): Promise<T> {
  const response = await apiFetch(config, path, request);
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }
  const parsed =
    isRecord(body) && 'data' in body ? schema.safeParse(body.data) : undefined;
  if (!parsed?.success) {
    console.error(`[agent] unexpected API response: ${path}`, parsed?.error);
    throw new ApiRequestError(502, 'BAD_RESPONSE', API_FAILED);
  }
  return parsed.data;
}

// ─── apps/api 응답 모양 (apps/api/src/api/modules/agents/schemas.py) ───

export const sessionSchema = z.object({
  id: z.string(),
  agent: z.string(),
  backend: z.string(),
  title: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
});
export type ApiSession = z.infer<typeof sessionSchema>;

export const runSchema = z.object({
  id: z.string(),
  session_id: z.string(),
  status: z.string(),
  prompt: z.string(),
  output: z.string().nullable(),
  stop_reason: z.string().nullable(),
  error_code: z.string().nullable(),
  created_at: z.string(),
});
export type ApiRun = z.infer<typeof runSchema>;

export const runEventSchema = z.object({
  seq: z.number(),
  type: z.string(),
  agent: z.string(),
  payload: z.record(z.string(), z.unknown()),
});
export type ApiRunEvent = z.infer<typeof runEventSchema>;

export function pageSchema<T>(item: z.ZodType<T>) {
  return z.object({
    items: z.array(item),
    pagination: z.object({ isLast: z.boolean() }),
  });
}

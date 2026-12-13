// /api/sessions 라우트 공용 — 설정 읽기 · 요청 검사 · apps/api 오류 변환.
// 서버 저장(AGENT_BACKEND=fastapi)일 때만 동작한다. 다른 백엔드의 대화는 브라우저에 저장된다.
import { z } from 'zod';
import { readAgentConfig } from './config';
import { ApiRequestError, type FastapiConfig } from './fastapi-client';
import { checkAgentRequest } from './request-guard';
import { readBoundedUtf8Body } from './run-input';

const MAX_SESSION_BODY_BYTES = 4 * 1024;
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store',
    },
  });
}

export type ConfigResult =
  | { ok: true; config: FastapiConfig | null }
  | { ok: false; response: Response };

/** config: fastapi 설정, 다른 백엔드면 null. 설정이 잘못되면 500 */
export function readSessionConfig(): ConfigResult {
  try {
    const config = readAgentConfig(process.env);
    return { ok: true, config: config.backend === 'fastapi' ? config : null };
  } catch (error) {
    console.error('[agent] invalid agent configuration', error);
    return {
      ok: false,
      response: json(500, {
        error:
          '에이전트 서버 설정이 올바르지 않습니다. 서버 로그를 확인하세요.',
      }),
    };
  }
}

/**
 * 서버 저장 라우트 진입 — fastapi 설정이 아니면 404, 허용하지 않은 요청이면 403 · 415.
 * 통과하면 handler 를 부르고, apps/api 오류를 상태 · 문구로 바꾼다.
 */
export async function withServerSessions(
  request: Request,
  { jsonBody }: { jsonBody: boolean },
  handler: (config: FastapiConfig) => Promise<Response>,
): Promise<Response> {
  const result = readSessionConfig();
  if (!result.ok) return result.response;
  const { config } = result;
  if (!config)
    return json(404, {
      error: '이 설정에서는 대화를 서버에 저장하지 않습니다.',
    });
  const rejected = checkAgentRequest(request, config.allowedHosts, {
    jsonBody,
  });
  if (rejected) return json(rejected.status, { error: rejected.error });
  try {
    return await handler(config);
  } catch (error) {
    if (error instanceof ApiRequestError)
      return json(error.status, { error: error.userMessage });
    if (request.signal.aborted) return json(499, { error: 'Client closed.' });
    console.error('[agent] session request failed', error);
    return json(500, { error: '대화 저장소 요청을 처리하지 못했습니다.' });
  }
}

export function parseSessionId(raw: string): string | null {
  return SESSION_ID_PATTERN.test(raw) ? raw : null;
}

/** 제목 — apps/api 와 같은 규칙(앞뒤 공백 제거, 1~100자). 외톨이 surrogate 는 apps/api 가 거부하므로 U+FFFD 로 바꾼다 */
export const titleBodySchema = z.object({
  title: z
    .string()
    .transform((value) => value.toWellFormed().replace(/\s+/g, ' ').trim())
    .pipe(z.string().min(1).max(100)),
});

export async function readJsonBody<T>(
  request: Request,
  schema: z.ZodType<T>,
): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  const body = await readBoundedUtf8Body(request, MAX_SESSION_BODY_BYTES);
  if (!body.ok)
    return { ok: false, response: json(body.status, { error: body.error }) };
  let raw: unknown;
  try {
    raw = JSON.parse(body.text);
  } catch {
    return {
      ok: false,
      response: json(400, { error: 'Invalid JSON request body.' }),
    };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success)
    return {
      ok: false,
      response: json(400, { error: '요청 형식이 올바르지 않습니다.' }),
    };
  return { ok: true, data: parsed.data };
}

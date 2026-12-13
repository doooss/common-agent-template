// 테스트 공용 — apps/api(FastAPI) 흉내. fetch 를 바꿔 끼워 웹 서버가 보낸 요청을 기록하고 정한 응답을 준다.
import { vi } from 'vitest';

export const API_URL = 'http://127.0.0.1:3000';

export interface ApiCall {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: unknown;
}

export type ApiHandler = (
  call: ApiCall,
) => Response | undefined | Promise<Response | undefined>;

/** 성공 envelope(fastapi_common.ok) */
export function ok(data: unknown, status = 200): Response {
  return Response.json(
    { data, statusCode: status, statusMessage: 'OK', spendTime: '1ms' },
    { status },
  );
}

/** 오류 envelope(fastapi_common.errors) */
export function apiError(
  status: number,
  code: string,
  message: string,
): Response {
  return Response.json(
    {
      statusCode: status,
      statusMessage: 'Error',
      message,
      systemMessage: 'internal detail',
      code,
      data: null,
      path: '/v1/x',
      timestamp: '2026-01-01T00:00:00.000Z',
    },
    { status },
  );
}

/** apps/api 의 run 스트림 — event: <type>, id: <seq>, data: <JSON>. 중간에 ping 주석을 섞는다 */
export function runStream(
  events: Array<{ type: string } & Record<string, unknown>>,
): Response {
  const text = events
    .map(
      (event, seq) =>
        `${seq === 1 ? ': ping\r\n\r\n' : ''}event: ${event.type}\r\nid: ${seq}\r\ndata: ${JSON.stringify({ agent: 'main', seq, ...event })}\r\n\r\n`,
    )
    .join('');
  return new Response(text, {
    headers: { 'content-type': 'text/event-stream' },
  });
}

/**
 * fetch 를 바꿔 끼운다. API_URL/v1/ 로 가는 요청은 handler 가, 그 밖의 요청은 app 이 받는다(앱 route 를 부를 때).
 * handler 가 undefined 를 돌려주면 404.
 */
export function installFakeApi(
  handler: ApiHandler,
  app?: (request: Request) => Promise<Response>,
): ApiCall[] {
  const calls: ApiCall[] = [];
  vi.stubGlobal(
    'fetch',
    async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (!url.startsWith(`${API_URL}/v1/`)) {
        if (!app) throw new Error(`unexpected fetch: ${url}`);
        return app(new Request(new URL(url, API_URL), init));
      }
      const headers = Object.fromEntries(new Headers(init?.headers).entries());
      const call: ApiCall = {
        method: init?.method ?? 'GET',
        path: url.slice(API_URL.length),
        headers,
        body:
          typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      };
      calls.push(call);
      return (await handler(call)) ?? apiError(404, 'NOT_FOUND', '없음');
    },
  );
  return calls;
}

// 외부 AG-UI 서버 프록시 — 브라우저 요청을 서버가 받아 토큰을 붙여 넘기고, 응답 스트림을 그대로 돌려준다.
// 토큰은 서버 환경 변수(AGUI_UPSTREAM_TOKEN)에만 있고 브라우저로 가지 않는다. 같은 출처 호출이라 CORS 도 필요 없다.
import type { AgentConfig } from './config';

type ProxyConfig = Extract<AgentConfig, { backend: 'proxy' }>;

function jsonError(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export async function proxyAgentRun(
  config: ProxyConfig,
  body: string,
  request: Request,
): Promise<Response> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    // 클라이언트가 받을 수 있는 형식(SSE · protobuf)을 그대로 알린다
    accept: request.headers.get('accept') || 'text/event-stream',
  };
  if (config.token) headers.authorization = `Bearer ${config.token}`;

  let upstream: Response;
  try {
    upstream = await fetch(config.url, {
      method: 'POST',
      headers,
      body,
      signal: request.signal,
      // 리다이렉트를 따라가면 토큰이 다른 곳으로 갈 수 있다 — 설정한 URL 로만 보낸다
      redirect: 'error',
      cache: 'no-store',
    });
  } catch (error) {
    if (request.signal.aborted) return jsonError(499, 'Client closed request.');
    console.error('[agent] upstream AG-UI request failed', error);
    return jsonError(502, '에이전트 서버에 연결하지 못했습니다.');
  }

  if (!upstream.ok || !upstream.body) {
    // 상위 응답 본문은 내부 정보일 수 있다 — 상태 코드만 알린다
    await upstream.body?.cancel().catch(() => undefined);
    console.error('[agent] upstream AG-UI responded', upstream.status);
    return jsonError(
      502,
      `에이전트 서버가 요청을 처리하지 못했습니다 (HTTP ${upstream.status}).`,
    );
  }

  return new Response(upstream.body, {
    status: 200,
    headers: {
      'content-type':
        upstream.headers.get('content-type') ??
        'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
    },
  });
}

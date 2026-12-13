// API 키로 비용을 쓰거나 로컬 CLI 를 띄우는 백엔드 앞에 둔다. 다른 사이트가 사용자 브라우저로 이 엔드포인트를
// 부르는 것(CSRF)과, 공격 도메인이 127.0.0.1 로 다시 풀려 같은 출처가 되는 것(DNS rebinding)을 막는다.
//
// - 본문이 있는 요청은 Content-Type 이 JSON 이 아니면 거절: 교차 출처 JSON 요청은 preflight 를 거치고, 이 서버는 허용하지 않는다
// - Sec-Fetch-Site 가 same-origin 이 아니면 거절
// - Host 와 Origin 의 호스트 이름이 허용 목록에 없으면 거절. 목록은 localhost · 127.0.0.1 · [::1] 과,
//   CLI 가 아닌 백엔드에 한해 AGENT_ALLOWED_HOSTS(배포 도메인)
//
// 한계: 라우트 핸들러는 접속한 소켓 주소를 알 수 없어 Host 헤더로 판단한다. 브라우저가 아닌 클라이언트는 Host 를
// 마음대로 보낼 수 있으므로, CLI 백엔드는 127.0.0.1 에만 열린 서버(pnpm dev · start 기본값)에서만 쓴다.

export const LOOPBACK_HOSTNAMES = ['localhost', '127.0.0.1', '[::1]'];

export interface GuardRejection {
  status: 403 | 415;
  error: string;
}

function hostnameOf(urlLike: string): string | undefined {
  try {
    return new URL(urlLike).hostname;
  } catch {
    return undefined;
  }
}

/**
 * @param allowedHosts 허용할 호스트 이름(포트 없이) — loopback 은 언제나 포함
 * @param options.jsonBody 본문을 받는 요청인가(기본 true). GET · DELETE 는 false — Sec-Fetch-Site · Host · Origin 만 본다
 */
export function checkAgentRequest(
  request: Request,
  allowedHosts: readonly string[] = [],
  { jsonBody = true }: { jsonBody?: boolean } = {},
): GuardRejection | null {
  const contentType = request.headers.get('content-type') ?? '';
  if (jsonBody && !/^application\/json\s*(?:;|$)/i.test(contentType))
    return { status: 415, error: 'Content-Type must be application/json.' };

  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite !== null && fetchSite !== 'same-origin')
    return { status: 403, error: 'Cross-site requests are not allowed.' };

  const allowed = new Set(
    [...LOOPBACK_HOSTNAMES, ...allowedHosts].map((h) => h.toLowerCase()),
  );
  const host = request.headers.get('host');
  const hostname = host
    ? hostnameOf(`http://${host}`)
    : hostnameOf(request.url);
  if (!hostname || !allowed.has(hostname))
    return {
      status: 403,
      error: 'This host is not allowed to use the agent backend.',
    };

  // 리버스 프록시가 Host 를 바꿔도 통하게 Origin 은 Host 와 견주지 않고 허용 목록과 견준다
  const origin = request.headers.get('origin');
  if (origin !== null) {
    const originHostname = hostnameOf(origin);
    if (!originHostname || !allowed.has(originHostname))
      return { status: 403, error: 'Cross-origin requests are not allowed.' };
  }

  return null;
}

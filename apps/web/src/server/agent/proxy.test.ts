// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { proxyAgentRun } from './proxy';

const config = {
  backend: 'proxy' as const,
  url: 'https://agent.example.com/run',
  token: 'secret-token',
  allowedHosts: [],
};
const body = JSON.stringify({ threadId: 't', messages: [] });
const request = () =>
  new Request('http://127.0.0.1:3000/api/ag-ui', {
    method: 'POST',
    headers: { accept: 'text/event-stream' },
  });

describe('proxyAgentRun', () => {
  it('forwards the raw body with the server-side token and streams the upstream body back', async () => {
    const upstream = vi.fn(
      async (_url: string | URL | Request, _init?: RequestInit) =>
        new Response('data: {"type":"RUN_STARTED"}\n\n', {
          headers: { 'content-type': 'text/event-stream' },
        }),
    );
    vi.stubGlobal('fetch', upstream);

    const res = await proxyAgentRun(config, body, request());
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/event-stream');
    expect(await res.text()).toContain('RUN_STARTED');

    const [url, init] = upstream.mock.calls[0]!;
    expect(url).toBe(config.url);
    expect(init?.body).toBe(body);
    expect(init?.redirect).toBe('error');
    expect((init?.headers as Record<string, string>).authorization).toBe(
      'Bearer secret-token',
    );
  });

  it('sends no Authorization header when no token is configured', async () => {
    const upstream = vi.fn(
      async (_url: string | URL | Request, _init?: RequestInit) =>
        new Response('', { headers: { 'content-type': 'text/event-stream' } }),
    );
    vi.stubGlobal('fetch', upstream);
    await proxyAgentRun({ ...config, token: undefined }, body, request());
    const headers = upstream.mock.calls[0]![1]?.headers as Record<
      string,
      string
    >;
    expect(headers.authorization).toBeUndefined();
  });

  it('reports upstream failures by status only, without the upstream body', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () => new Response('stack trace at /srv/app', { status: 401 }),
      ),
    );
    const res = await proxyAgentRun(config, body, request());
    expect(res.status).toBe(502);
    const text = await res.text();
    expect(text).toContain('401');
    expect(text).not.toContain('/srv/app');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
    );
    const down = await proxyAgentRun(config, body, request());
    expect(down.status).toBe(502);
  });
});

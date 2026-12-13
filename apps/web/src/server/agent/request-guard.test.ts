// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { checkAgentRequest } from './request-guard';

const req = (headers: Record<string, string>) =>
  new Request('http://127.0.0.1:3000/api/ag-ui', { method: 'POST', headers });

const sameOrigin = {
  'content-type': 'application/json',
  host: '127.0.0.1:3000',
  origin: 'http://127.0.0.1:3000',
  'sec-fetch-site': 'same-origin',
};

describe('checkAgentRequest', () => {
  it('accepts same-origin browser requests and non-browser clients on localhost', () => {
    expect(checkAgentRequest(req(sameOrigin))).toBe(null);
    expect(
      checkAgentRequest(
        req({ 'content-type': 'application/json', host: 'localhost:3000' }),
      ),
    ).toBe(null);
    expect(
      checkAgentRequest(
        req({ ...sameOrigin, host: '[::1]:3000', origin: 'http://[::1]:3000' }),
      ),
    ).toBe(null);
  });

  it('rejects bodies that skip the CORS preflight (form posts, text/plain)', () => {
    expect(
      checkAgentRequest(req({ ...sameOrigin, 'content-type': 'text/plain' })),
    ).toMatchObject({ status: 415 });
  });

  it('rejects requests sent from another site', () => {
    expect(
      checkAgentRequest(req({ ...sameOrigin, 'sec-fetch-site': 'cross-site' })),
    ).toMatchObject({ status: 403 });
    expect(
      checkAgentRequest(req({ ...sameOrigin, origin: 'https://evil.example' })),
    ).toMatchObject({ status: 403 });
  });

  it('rejects a rebound domain even though it looks same-origin to the browser', () => {
    const rebound = req({
      ...sameOrigin,
      host: 'evil.example:3000',
      origin: 'http://evil.example:3000',
    });
    expect(checkAgentRequest(rebound)).toMatchObject({ status: 403 });
    expect(checkAgentRequest(rebound, ['app.example.com'])).toMatchObject({
      status: 403,
    });
  });

  it('accepts a deployment host from the allow list, also behind a proxy that rewrites Host', () => {
    const deployed = {
      ...sameOrigin,
      host: 'app.example.com',
      origin: 'https://app.example.com',
    };
    expect(checkAgentRequest(req(deployed))).toMatchObject({ status: 403 });
    expect(checkAgentRequest(req(deployed), ['app.example.com'])).toBe(null);
    expect(
      checkAgentRequest(req({ ...deployed, host: '127.0.0.1:3000' }), [
        'app.example.com',
      ]),
    ).toBe(null);
  });
});

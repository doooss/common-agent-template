// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  AgentConfigError,
  conversationStorage,
  readAgentConfig,
} from './config';

describe('readAgentConfig', () => {
  it('defaults to the API server (apps/api) on loopback', () => {
    const expected = {
      backend: 'fastapi',
      url: 'http://127.0.0.1:3000',
      token: undefined,
      agent: 'assistant',
      allowedHosts: [],
    };
    expect(readAgentConfig({})).toEqual(expected);
    expect(readAgentConfig({ AGENT_BACKEND: '  ' })).toEqual(expected);
    expect(readAgentConfig({ AGENT_BACKEND: 'demo' })).toEqual({
      backend: 'demo',
    });
  });

  it('reads the API server address, service token and agent name', () => {
    expect(
      readAgentConfig({
        AGENT_API_URL: 'http://api:3000/',
        AGENT_API_TOKEN: ' secret ',
        AGENT_NAME: 'researcher',
      }),
    ).toMatchObject({
      url: 'http://api:3000',
      token: 'secret',
      agent: 'researcher',
    });
    expect(() => readAgentConfig({ AGENT_API_URL: 'api:3000' })).toThrow(
      /AGENT_API_URL/,
    );
    // 이름은 URL 경로에 들어간다
    expect(() => readAgentConfig({ AGENT_NAME: '../admin' })).toThrow(
      /AGENT_NAME/,
    );
  });

  it('requires the service token in production builds', () => {
    expect(() => readAgentConfig({ NODE_ENV: 'production' })).toThrow(
      /AGENT_API_TOKEN/,
    );
    expect(
      readAgentConfig({ NODE_ENV: 'production', AGENT_API_TOKEN: 't' }),
    ).toMatchObject({ token: 't' });
    // 다른 백엔드는 토큰을 쓰지 않는다
    expect(
      readAgentConfig({ NODE_ENV: 'production', AGENT_BACKEND: 'demo' }),
    ).toEqual({ backend: 'demo' });
  });

  it('rejects unknown backends and options instead of silently falling back', () => {
    expect(() => readAgentConfig({ AGENT_BACKEND: 'gpt' })).toThrow(
      AgentConfigError,
    );
    // 모델 키를 쓰는 호출은 apps/api 로 옮겼다
    expect(() => readAgentConfig({ AGENT_BACKEND: 'claude-api' })).toThrow(
      AgentConfigError,
    );
    expect(() =>
      readAgentConfig({ AGENT_BACKEND: 'claude-code', AGENT_EFFORT: 'huge' }),
    ).toThrow(/AGENT_EFFORT/);
  });

  it('requires an absolute http(s) upstream URL for the proxy and keeps the token server-side', () => {
    expect(() => readAgentConfig({ AGENT_BACKEND: 'proxy' })).toThrow(
      /AGUI_UPSTREAM_URL/,
    );
    expect(() =>
      readAgentConfig({
        AGENT_BACKEND: 'proxy',
        AGUI_UPSTREAM_URL: 'file:///etc/passwd',
      }),
    ).toThrow(/http/);
    expect(
      readAgentConfig({
        AGENT_BACKEND: 'proxy',
        AGUI_UPSTREAM_URL: 'https://agent.example.com/run',
        AGUI_UPSTREAM_TOKEN: 'tok',
      }),
    ).toEqual({
      backend: 'proxy',
      url: 'https://agent.example.com/run',
      token: 'tok',
      allowedHosts: [],
    });
  });

  it('reads deployment hosts as bare host names', () => {
    expect(
      readAgentConfig({
        AGENT_ALLOWED_HOSTS:
          'app.example.com, https://Admin.Example.com:8443 ,',
      }),
    ).toMatchObject({ allowedHosts: ['app.example.com', 'admin.example.com'] });
    expect(() =>
      readAgentConfig({
        AGENT_BACKEND: 'proxy',
        AGUI_UPSTREAM_URL: 'https://agent.example.com',
        AGENT_ALLOWED_HOSTS: 'http://',
      }),
    ).toThrow(/AGENT_ALLOWED_HOSTS/);
  });

  it('checks model options only for the backends that use them', () => {
    expect(
      readAgentConfig({ AGENT_BACKEND: 'demo', AGENT_EFFORT: 'huge' }),
    ).toEqual({ backend: 'demo' });
    expect(() =>
      readAgentConfig({ AGENT_BACKEND: 'claude-code', AGENT_EFFORT: 'huge' }),
    ).toThrow(/AGENT_EFFORT/);
  });

  it('gives CLI backends a dedicated working folder and no tools by default', () => {
    const config = readAgentConfig({ AGENT_BACKEND: 'claude-code' });
    expect(config).toMatchObject({
      backend: 'claude-code',
      tools: '',
      cli: { command: 'claude', createCwd: true, timeoutMs: 600_000 },
    });
    // 사용자마다 다른 기본 폴더 — 여러 사용자가 쓰는 /tmp 에서 남의 폴더를 쓰지 않게
    expect(config.backend === 'claude-code' && config.cli.cwd).toMatch(
      /agent-cli-workspace-/,
    );

    const custom = readAgentConfig({
      AGENT_BACKEND: 'codex',
      AGENT_CLI_CWD: '/work/repo',
      AGENT_CLI_COMMAND: '/opt/bin/codex',
      AGENT_CLI_TIMEOUT_MS: '5000',
    });
    expect(custom).toMatchObject({
      backend: 'codex',
      sandbox: 'read-only',
      cli: {
        command: '/opt/bin/codex',
        cwd: '/work/repo',
        createCwd: false,
        timeoutMs: 5000,
      },
    });
  });

  it('never accepts an unsandboxed Codex or a bad timeout', () => {
    expect(() =>
      readAgentConfig({
        AGENT_BACKEND: 'codex',
        AGENT_CODEX_SANDBOX: 'danger-full-access',
      }),
    ).toThrow(/AGENT_CODEX_SANDBOX/);
    expect(() =>
      readAgentConfig({ AGENT_BACKEND: 'codex', AGENT_CLI_TIMEOUT_MS: '0' }),
    ).toThrow(/AGENT_CLI_TIMEOUT_MS/);
  });

  it('keeps conversations on the server only for the API server backend', () => {
    expect(conversationStorage({})).toBe('server');
    expect(conversationStorage({ AGENT_BACKEND: 'fastapi' })).toBe('server');
    expect(conversationStorage({ AGENT_BACKEND: 'demo' })).toBe('local');
    expect(conversationStorage({ AGENT_BACKEND: 'claude-code' })).toBe('local');
  });
});

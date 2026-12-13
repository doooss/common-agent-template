// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { mkdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { runJsonLinesCli, toCliPrompt } from './cli-process';
import { AgentRunError } from './events';
import { createFakeCli } from './test-fake-cli';

const settings = (command: string, cwd: string, timeoutMs = 10_000) => ({
  command,
  cwd,
  createCwd: false,
  timeoutMs,
});

describe('toCliPrompt', () => {
  it('sends a lone message as is and earlier turns as a transcript before the latest one', () => {
    expect(toCliPrompt([{ role: 'user', content: '안녕' }])).toBe('안녕');
    const prompt = toCliPrompt([
      { role: 'user', content: '내 이름은 도영' },
      { role: 'assistant', content: '반가워요' },
      { role: 'user', content: '내 이름은?' },
    ]);
    expect(prompt).toContain('<user>\n내 이름은 도영\n</user>');
    expect(prompt).toContain('<assistant>\n반가워요\n</assistant>');
    expect(prompt.trimEnd().endsWith('내 이름은?')).toBe(true);
  });
});

describe('runJsonLinesCli', () => {
  it('passes args and stdin without a shell and hands over each JSON line', async () => {
    const fake = createFakeCli();
    vi.stubEnv('FAKE_CLI_LOG', fake.logPath);
    vi.stubEnv(
      'FAKE_CLI_LINES',
      JSON.stringify([{ n: 1 }, 'not json', { n: 2 }]),
    );
    const lines: unknown[] = [];
    const result = await runJsonLinesCli({
      cli: settings(fake.command, fake.dir),
      args: ['--flag', '$(touch pwned)', ''],
      stdin: 'hello; rm -rf ~',
      signal: new AbortController().signal,
      onLine: (line) => lines.push(line),
    });
    expect(lines).toEqual([{ n: 1 }, { n: 2 }]);
    expect(result).toMatchObject({ exitCode: 0, stderr: 'fake stderr\n' });
    const log = fake.log();
    expect(log.args).toEqual(['--flag', '$(touch pwned)', '']);
    expect(log.stdin).toBe('hello; rm -rf ~');
  });

  it('stops the process when the request is aborted', async () => {
    const fake = createFakeCli();
    vi.stubEnv('FAKE_CLI_HANG', '1');
    const abort = new AbortController();
    const started = Date.now();
    const done = runJsonLinesCli({
      cli: settings(fake.command, fake.dir),
      args: [],
      stdin: '',
      signal: abort.signal,
      onLine: () => {},
    });
    setTimeout(() => abort.abort(), 200);
    const result = await done;
    expect(result.exitCode).toBe(null); // 신호로 끝남
    expect(Date.now() - started).toBeLessThan(3_000);
  });

  it('stops a process that runs past the timeout', async () => {
    const fake = createFakeCli();
    vi.stubEnv('FAKE_CLI_HANG', '1');
    await expect(
      runJsonLinesCli({
        cli: settings(fake.command, fake.dir, 300),
        args: [],
        stdin: '',
        signal: new AbortController().signal,
        onLine: () => {},
      }),
    ).rejects.toThrow(/중단/);
  });

  it('stops the process and keeps the error when a line handler throws', async () => {
    const fake = createFakeCli();
    vi.stubEnv('FAKE_CLI_HANG', '1');
    vi.stubEnv('FAKE_CLI_LINES', JSON.stringify([{ type: 'result' }]));
    await expect(
      runJsonLinesCli({
        cli: settings(fake.command, fake.dir),
        args: [],
        stdin: '',
        signal: new AbortController().signal,
        onLine: () => {
          throw new AgentRunError('failed run');
        },
      }),
    ).rejects.toThrow('failed run');
  });

  it('explains a missing command or working folder', async () => {
    const fake = createFakeCli();
    await expect(
      runJsonLinesCli({
        cli: settings(join(fake.dir, 'nope'), fake.dir),
        args: [],
        stdin: '',
        signal: new AbortController().signal,
        onLine: () => {},
      }),
    ).rejects.toThrow(/명령을 찾지 못했습니다/);
    await expect(
      runJsonLinesCli({
        cli: settings(fake.command, join(fake.dir, 'missing')),
        args: [],
        stdin: '',
        signal: new AbortController().signal,
        onLine: () => {},
      }),
    ).rejects.toThrow(/AGENT_CLI_CWD/);
  });

  it('creates the default working folder when it does not exist yet', async () => {
    const fake = createFakeCli();
    vi.stubEnv('FAKE_CLI_LOG', fake.logPath);
    const cwd = join(fake.dir, 'workspace');
    await runJsonLinesCli({
      cli: { ...settings(fake.command, cwd), createCwd: true },
      args: [],
      stdin: '',
      signal: new AbortController().signal,
      onLine: () => {},
    });
    expect(fake.log().cwd).toMatch(/workspace$/);
  });

  it('refuses a default folder that was swapped for a link to somewhere else', async () => {
    const fake = createFakeCli();
    const target = join(fake.dir, 'elsewhere');
    mkdirSync(target);
    const cwd = join(fake.dir, 'workspace');
    symlinkSync(target, cwd);
    await expect(
      runJsonLinesCli({
        cli: { ...settings(fake.command, cwd), createCwd: true },
        args: [],
        stdin: '',
        signal: new AbortController().signal,
        onLine: () => {},
      }),
    ).rejects.toThrow(/AGENT_CLI_CWD/);
  });
});

// 테스트 공용 — 실제 CLI 대신 띄울 실행 파일. 받은 인자 · 작업 폴더 · stdin 을 FAKE_CLI_LOG 에 적고,
// FAKE_CLI_LINES(JSON 배열)를 한 줄씩 stdout 에 쓴다. FAKE_CLI_HANG=1 이면 끝나지 않고, FAKE_CLI_EXIT 로 종료 코드를 정한다.
// 환경 변수는 vi.stubEnv 로 넘긴다 — 하위 프로세스는 process.env 를 물려받는다.
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SCRIPT = `#!/usr/bin/env node
const fs = require('node:fs');
const stdin = fs.readFileSync(0, 'utf8');
if (process.env.FAKE_CLI_LOG)
  fs.writeFileSync(process.env.FAKE_CLI_LOG, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), stdin }));
for (const line of JSON.parse(process.env.FAKE_CLI_LINES || '[]'))
  process.stdout.write((typeof line === 'string' ? line : JSON.stringify(line)) + '\\n');
process.stderr.write('fake stderr\\n');
if (process.env.FAKE_CLI_HANG) setInterval(() => {}, 1000);
else process.exitCode = Number(process.env.FAKE_CLI_EXIT || 0);
`;

export interface FakeCli {
  command: string;
  dir: string;
  logPath: string;
  log: () => { args: string[]; cwd: string; stdin: string };
}

export function createFakeCli(): FakeCli {
  const dir = mkdtempSync(join(tmpdir(), 'fake-cli-'));
  const command = join(dir, 'fake-cli');
  writeFileSync(command, SCRIPT);
  chmodSync(command, 0o755);
  const logPath = join(dir, 'log.json');
  return {
    command,
    dir,
    logPath,
    log: () => JSON.parse(readFileSync(logPath, 'utf8')),
  };
}

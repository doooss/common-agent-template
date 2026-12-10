// node --test .github/scripts/
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { isolateGit } from './test-env.mjs';

describe('isolateGit', () => {
  it('commits in a temp repo despite a hostile global config and inherited GIT_DIR', () => {
    const root = mkdtempSync(join(tmpdir(), 'test-env-'));
    try {
      const hooks = join(root, 'hooks');
      mkdirSync(hooks);
      for (const hook of ['pre-commit', 'commit-msg']) {
        writeFileSync(join(hooks, hook), '#!/bin/sh\nexit 1\n');
        chmodSync(join(hooks, hook), 0o755);
      }
      writeFileSync(join(root, 'ignore'), '*.md\n');
      const template = join(root, 'template');
      mkdirSync(join(template, 'info'), { recursive: true });
      writeFileSync(join(template, 'info', 'exclude'), '*.ts\n');
      const globalConfig = join(root, 'gitconfig');
      writeFileSync(
        globalConfig,
        [
          '[commit]',
          '\tgpgsign = true',
          '[gpg]',
          '\tprogram = /nonexistent-gpg',
          '[core]',
          `\thooksPath = ${hooks}`,
          `\texcludesFile = ${join(root, 'ignore')}`,
          '\tautocrlf = true',
          '\tsafecrlf = true',
          '[init]',
          '\tdefaultBranch = trunk',
          `\ttemplateDir = ${template}`,
          '[user]',
          '\tuseConfigOnly = true',
          '',
        ].join('\n'),
      );
      const repo = join(root, 'repo');
      mkdirSync(repo);
      const env = isolateGit({
        PATH: process.env.PATH,
        HOME: root,
        GIT_CONFIG_GLOBAL: globalConfig,
        GIT_DIR: join(root, 'elsewhere'),
        GIT_INDEX_FILE: join(root, 'index'),
      });
      const git = (...args) =>
        execFileSync('git', ['-C', repo, ...args], { env, encoding: 'utf8' });
      git('init', '-q');
      writeFileSync(join(repo, 'README.md'), '# r\n');
      writeFileSync(join(repo, 'a.ts'), 'export {};\n');
      git('add', '.');
      git('commit', '-q', '-m', 'chore: root');
      assert.equal(git('ls-files').trim(), 'README.md\na.ts');
      assert.equal(git('branch', '--show-current').trim(), 'main');
      assert.equal(git('log', '-1', '--format=%an %G?').trim(), 'kit-test N');
      assert.equal(env.GIT_DIR, undefined);
      assert.equal(env.GIT_CONFIG_GLOBAL, globalConfig);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

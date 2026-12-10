// node --test .github/scripts/
import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  extractPins,
  findMismatches,
  formatMismatch,
  formatPin,
  satisfies,
  scanRepo,
} from './pins.mjs';
import { isolateGit } from './test-env.mjs';

isolateGit();

const brief = (pins) =>
  pins.map(
    ({ tool, raw, line, range }) => `${tool}${range ? '~' : '='}${raw}@${line}`,
  );

describe('extractPins: workflows', () => {
  it('reads node, python, pnpm and step-scoped uv / pnpm versions', () => {
    const yml = [
      'jobs:',
      '  a:',
      '    steps:',
      '      - uses: actions/setup-node@abc # v7',
      '        with:',
      "          node-version: '24'",
      '      - uses: astral-sh/setup-uv@def',
      '        with:',
      "          version: '0.13.13' # bump with Dockerfile",
      '      - uses: pnpm/action-setup@ghi',
      '        with: { version: 11.5.2 }',
      '      - uses: some/other@jkl',
      '        with:',
      '          version: 9.9.9',
      '      - run: corepack prepare pnpm@11.5.2&& echo ok',
      '      - uses: actions/setup-python@x',
      '        with:',
      '          python-version: "3.14"',
    ].join('\n');
    assert.deepEqual(brief(extractPins('.github/workflows/ci.yml', yml)), [
      'node=24@6',
      'pnpm=11.5.2@15',
      'python=3.14@18',
      'uv=0.13.13@9',
      'pnpm=11.5.2@11',
    ]);
  });

  it('skips matrix values, expressions, comments and ignored lines', () => {
    const yml = [
      'jobs:',
      '  a:',
      '    strategy:',
      '      matrix:',
      '        node-version: [22, 24]',
      '        include:',
      '          - node-version: 22',
      '    env:',
      '      version: 1.0.0',
      '    steps:',
      '      # pnpm@10.0.0 broke the lockfile',
      '      - uses: actions/setup-node@a',
      '        with:',
      '          node-version: ${{ matrix.node-version }}',
      '      - uses: actions/setup-node@b',
      '        with:',
      '          node-version: 22 # pins: ignore — engines floor',
      '      - uses: astral-sh/setup-uv@c',
      '        with:',
      '          args: |',
      '            - not a step',
      '          version: 0.13.13',
    ].join('\n');
    assert.deepEqual(brief(extractPins('.github/workflows/ci.yml', yml)), [
      'uv=0.13.13@22',
    ]);
  });
});

describe('extractPins: workflow edge cases', () => {
  it('keeps step versions across comment lines and reads a commented flow map', () => {
    const yml = [
      '    steps:',
      '      - uses: astral-sh/setup-uv@x',
      '# top-level comment',
      '        with:',
      '        # keep in sync with the Dockerfile',
      '          version: 0.13.13',
      '      - uses: pnpm/action-setup@y',
      '        with: { version: 11.5.2 } # v',
    ].join('\n');
    assert.deepEqual(brief(extractPins('.github/workflows/ci.yml', yml)), [
      'uv=0.13.13@6',
      'pnpm=11.5.2@8',
    ]);
  });

  it('skips block scalars and trailing comments, reads floating pnpm tags', () => {
    const yml = [
      '      - uses: foo/pnpm@v1',
      '      - uses: actions/setup-python@x',
      '        with:',
      '          python-version: |',
      '            3.13',
      '      - run: pnpm i # was pnpm@10.0.0',
      '      - run: corepack prepare pnpm@latest --activate',
    ].join('\n');
    assert.deepEqual(brief(extractPins('.github/workflows/ci.yml', yml)), [
      'pnpm=latest@7',
    ]);
  });
});

describe('extractPins: Dockerfiles', () => {
  it('expands ARG defaults and reads node / python / uv / pnpm', () => {
    const docker = [
      'ARG NODE_VERSION="24"',
      'ARG PY=3.14',
      'FROM node:${NODE_VERSION}-alpine AS base',
      'FROM --platform=$BUILDPLATFORM docker.io/library/node:24-slim@sha256:abc AS build',
      'FROM python:${PY}-slim',
      'FROM node:${UNSET} AS skipped',
      'COPY --from=ghcr.io/astral-sh/uv:0.13.13 /uv /bin/uv',
      'COPY --from=ghcr.io/astral-sh/uv:python3.14-bookworm-slim /uv /bin/uv',
      '# RUN corepack prepare pnpm@10.0.0',
      'RUN corepack prepare pnpm@11.5.2 --activate',
    ].join('\n');
    assert.deepEqual(brief(extractPins('docker/web.Dockerfile', docker)), [
      'node=24-alpine@3',
      'node=24-slim@4',
      'python=3.14-slim@5',
      'uv=0.13.13@7',
      'python=3.14@8',
      'pnpm=11.5.2@10',
    ]);
  });

  it('scopes ARG values to their stage like Docker does', () => {
    const docker = [
      'ARG NODE_VERSION=24',
      'ARG PNPM_VERSION=9.0.0',
      'FROM node:${NODE_VERSION} AS a',
      'ARG PNPM_VERSION=11.5.2',
      'RUN npm i -g pnpm@${PNPM_VERSION}',
      'FROM node:${NODE_VERSION} AS b',
      'ARG PNPM_VERSION=11.4.0',
      'RUN npm i -g pnpm@${PNPM_VERSION}',
      'FROM node:24 AS c',
      'RUN npm i -g pnpm@${PNPM_VERSION}',
      'FROM node:24 AS d',
      'ARG PNPM_VERSION',
      'RUN npm i -g pnpm@${PNPM_VERSION}',
      'FROM node AS e',
      'FROM node@sha256:abc AS f',
    ].join('\n');
    assert.deepEqual(brief(extractPins('Dockerfile', docker)), [
      'node=24@3',
      'pnpm=11.5.2@5',
      'node=24@6',
      'pnpm=11.4.0@8',
      'node=24@9',
      'node=24@11',
      'pnpm=9.0.0@13',
      'node=latest@14',
    ]);
  });

  it('recognises Containerfile and lowercase names but not dockerignore files', () => {
    assert.equal(extractPins('Containerfile', 'FROM node:24').length, 1);
    assert.equal(extractPins('build/dockerfile', 'FROM node:24').length, 1);
    assert.equal(extractPins('Dockerfile.prod', 'FROM node:24').length, 1);
    assert.equal(
      extractPins('docker/Dockerfile-web', 'FROM node:24').length,
      1,
    );
    assert.equal(extractPins('Dockerfile_api', 'FROM node:24').length, 1);
    for (const name of [
      'Dockerfile.md',
      'foo.dockerfile.bak',
      'dockerfile.ts',
      'Dockerfile.j2',
    ])
      assert.deepEqual(extractPins(`docs/${name}`, 'FROM node:20'), [], name);
    assert.deepEqual(
      extractPins('docker/web.Dockerfile.dockerignore', 'FROM node:1'),
      [],
    );
  });
});

describe('extractPins: manifests and version files', () => {
  it('reads packageManager (BOM tolerated) and eas build node / pnpm', () => {
    assert.deepEqual(
      brief(
        extractPins(
          'apps/web/package.json',
          '\uFEFF{\n  "packageManager": "pnpm@12.26.0+sha512.ab"\n}',
        ),
      ),
      ['pnpm=12.26.0+sha512.ab@2'],
    );
    assert.deepEqual(
      extractPins('package.json', '{"packageManager":"npm@10.0.0"}'),
      [],
    );
    assert.deepEqual(
      extractPins(
        'eas.json',
        '{"build":{"base":{"node":"24.23.0","pnpm":"12.26.0"}}}',
      ).map(formatPin),
      [
        'eas.json (build.base.node) = 24.23.0',
        'eas.json (build.base.pnpm) = 12.26.0',
      ],
    );
  });

  it('names the file when JSON does not parse', () => {
    assert.throws(
      () => extractPins('fixtures/package.json', '{"name":"{{name}}",}'),
      /^Error: fixtures\/package\.json: /,
    );
  });

  it('reads version files and pyproject uv / uv_build / ruff / mypy pins', () => {
    assert.deepEqual(brief(extractPins('.nvmrc', 'v24.3.0\n')), [
      'node=v24.3.0@1',
    ]);
    assert.deepEqual(brief(extractPins('.python-version', '3.14\n')), [
      'python=3.14@1',
    ]);
    const toml = [
      '[build-system]',
      'requires = ["uv_build>=0.13.13,<0.14"]',
      '[tool.uv]',
      'required-version = "==0.13.13"',
      '[tool.ruff]',
      'target-version = "py314"',
      '[tool.mypy]',
      'python_version = "3.14"',
      'requires-python = ">=3.14"',
    ].join('\n');
    assert.deepEqual(brief(extractPins('pyproject.toml', toml)), [
      'uv~>=0.13.13,<0.14@2',
      'uv=0.13.13@4',
      'python=3.14@6',
      'python=3.14@8',
    ]);
  });
});

describe('satisfies', () => {
  it('evaluates PEP 440 comparison clauses', () => {
    assert.ok(satisfies('0.13.13', '>=0.13.13,<0.14'));
    assert.ok(!satisfies('0.14.0', '>=0.13.13,<0.14'));
    assert.ok(satisfies('0.13.20', '~=0.13.13'));
    assert.ok(!satisfies('0.14.0', '~=0.13.13'));
    assert.ok(!satisfies('0.13.13', '!=0.13.13'));
    assert.ok(satisfies('0.13.20', '==0.13.*'));
    assert.ok(!satisfies('0.14.0', '==0.13.*'));
  });
});

describe('findMismatches', () => {
  const pin = (tool, raw, extra = {}) => ({
    tool,
    raw,
    line: 1,
    file: 'f',
    ...extra,
  });
  const kinds = (pins) =>
    findMismatches(pins).map((m) => `${m.tool}:${m.kind}`);

  it('compares node by major, python by major.minor, pnpm / uv exactly', () => {
    const pins = [
      pin('node', '24'),
      pin('node', '24-alpine'),
      pin('node', 'v24.23.0'),
      pin('python', '3.14'),
      pin('python', '3.14.2-slim'),
      pin('python', '3.14t'),
      pin('pnpm', '12.26.0'),
      pin('pnpm', '12.26.0+sha512.ab'),
      pin('uv', '0.13.13'),
      pin('uv', '>=0.13.13,<0.14', { range: true }),
    ];
    assert.deepEqual(findMismatches(pins), []);
  });

  it('reports disagreeing tools with all of their pins', () => {
    const bad = findMismatches([
      pin('node', '24'),
      pin('node', '22'),
      pin('uv', '0.13.13'),
      pin('uv', '0.14.0'),
    ]);
    assert.deepEqual(
      bad.map((m) => [m.tool, m.kind, m.pins.map((p) => p.norm)]),
      [
        ['node', 'disagree', ['24', '22']],
        ['uv', 'disagree', ['0.13.13', '0.14.0']],
      ],
    );
  });

  it('reports floating values as unpinned, not as a disagreement', () => {
    assert.deepEqual(
      kinds([pin('node', '24'), pin('node', 'lts/*'), pin('python', '3.x')]),
      ['node:unpinned', 'python:unpinned'],
    );
    assert.match(
      formatMismatch(findMismatches([pin('node', 'lts/*')])[0]),
      /not a pinned version/,
    );
  });

  it('reports a pinned version outside a declared range', () => {
    assert.deepEqual(
      kinds([
        pin('uv', '0.14.0'),
        pin('uv', '>=0.13.13,<0.14', { range: true }),
      ]),
      ['uv:range'],
    );
  });
});

describe('repository', () => {
  it('pins each tool to one version everywhere', () => {
    const bad = findMismatches(
      scanRepo(dirname(fileURLToPath(import.meta.url))),
    );
    assert.deepEqual(bad.map(formatMismatch), []);
  });
});

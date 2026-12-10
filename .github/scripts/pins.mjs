#!/usr/bin/env node
// 도구 버전 고정값 일치 검사 (ci.yml "CI scripts test" job 이 pins.test.mjs 로 실행) — 의존성 없음.
//
// 같은 도구 버전이 워크플로 · Dockerfile · package.json · 버전 파일에 따로 적혀 있어 하나만 올리면
// CI 와 이미지가 다른 버전으로 빌드된다. 저장소에서 고정값을 찾아 도구별로 모두 같은지 본다.
//
//   node   : 워크플로 node-version · Dockerfile FROM node:X · eas.json build.*.node · .nvmrc / .node-version
//            → 메이저 비교
//   pnpm   : package.json packageManager · eas.json build.*.pnpm · 워크플로 / Dockerfile 의 pnpm@X ·
//            pnpm/action-setup with.version → 전체 비교
//   uv     : astral-sh/setup-uv with.version · Dockerfile ghcr.io/astral-sh/uv:X ·
//            pyproject [tool.uv] required-version `==X` → 전체 비교.
//            pyproject build-system `uv_build` 범위는 그 uv 버전을 포함해야 한다
//   python : .python-version · Dockerfile FROM python:X · setup-python python-version ·
//            pyproject ruff target-version / mypy python_version → major.minor 비교
//
// Dockerfile 은 ARG 기본값을 `${VAR}` 에 넣어 읽는다. 워크플로의 `${{ … }}` · matrix 값, 범위
// (engines.node `>=22`, requires-python `>=3.14`), `#` 주석 줄은 고정값이 아니라 제외.
// `lts/*` · `3.x` 처럼 버전으로 읽히지 않는 고정값은 따로 실패시킨다 (재현 불가한 빌드).
// 의도한 차이(엔진 하한 검증 job 등)는 그 줄 주석에 `pins: ignore` 를 단다 (JSON 파일 제외).
//
// usage: node pins.mjs [repo-dir]    도구별 고정값을 출력하고 어긋나면 exit 1

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

import { isMainModule } from './release.mjs';

const TOOLS = {
  node: (v) => v.match(/^v?(\d+)(?:[.-]|$)/)?.[1],
  pnpm: (v) => v.match(/^(\d+\.\d+\.\d+(?:-[\w.]+)?)(?:\+|$)/)?.[1],
  uv: (v) => v.match(/^(\d+\.\d+\.\d+)(?:-|$)/)?.[1],
  python: (v) => v.match(/^(\d+\.\d+)t?(?:[.-]|$)/)?.[1],
};

const IGNORE_RE = /#.*\bpins:\s*ignore\b/;
// pnpm@<tag> — `pnpm@latest` · `pnpm@10` 도 읽어 미고정으로 보고한다. 끝의 `.` 은 문장 부호
const PNPM_AT_RE =
  /(?<![\w/@.-])pnpm@([A-Za-z0-9][\w.+-]*?)(?=\.?(?:[^\w.+-]|$))/g;
// 줄 끝 주석(YAML · 셸) 제거 — 주석 속 옛 버전을 고정값으로 읽지 않게
const stripComment = (l) => l.replace(/(^|\s)#.*$/, '');

const unquote = (s) =>
  s
    .trim()
    .replace(/\s+#.*$/, '')
    .replace(/^(['"])(.*)\1$/, '$2');

const indentOf = (line) => line.search(/\S/);

// 워크플로 step(목록 항목) 단위로 `uses:` 와 `with:` 값을 묶는다 (들여쓰기 기준, YAML 파서 없이).
// step 보다 깊은 `- ` 줄(여러 줄 값 · 하위 목록)은 그 step 에 속한다.
function workflowSteps(lines) {
  const steps = [];
  let cur = null;
  lines.forEach((line, i) => {
    const indent = indentOf(line);
    if (indent === -1 || /^\s*#/.test(line)) return;
    const item = /^(\s*)-\s+(.*)$/.exec(line);
    if (item && (!cur || item[1].length <= cur.indent)) {
      cur = {
        indent: item[1].length,
        rows: [{ text: item[2], indent: item[1].length + 2, line: i + 1 }],
      };
      steps.push(cur);
    } else if (cur && indent > cur.indent) {
      cur.rows.push({ text: line.trim(), indent, line: i + 1 });
    } else cur = null;
  });
  return steps.map(({ rows }) => {
    const uses = rows.find((r) => r.text.startsWith('uses:'));
    const withAt = rows.findIndex((r) => /^with:/.test(r.text));
    const withRows = [];
    if (withAt !== -1) {
      const head = rows[withAt];
      const flow = /^with:\s*\{(.*)\}\s*(?:#.*)?$/.exec(head.text);
      if (flow) {
        for (const pair of flow[1].split(','))
          withRows.push({ text: pair.trim(), line: head.line });
      } else {
        for (const r of rows.slice(withAt + 1)) {
          if (r.indent <= head.indent) break;
          withRows.push(r);
        }
      }
    }
    const get = (key) => {
      const hit = withRows.find(
        (r) => r.text.startsWith(`${key}:`) && !IGNORE_RE.test(r.text),
      );
      return (
        hit && {
          value: unquote(hit.text.slice(key.length + 1)),
          line: hit.line,
        }
      );
    };
    return { uses: uses ? unquote(uses.text.slice(5)) : '', get };
  });
}

// 표현식 · 목록 · 맵 · 여러 줄 값(`|` · `>`)은 고정값으로 읽지 않는다
const dynamic = (v) => v.includes('${{') || /^[[{|>]/.test(v);

function workflowPins(lines, push) {
  let matrixIndent = -1;
  lines.forEach((l, i) => {
    const indent = indentOf(l);
    if (indent === -1 || /^\s*#/.test(l)) return;
    if (matrixIndent !== -1 && indent <= matrixIndent) matrixIndent = -1;
    if (/^\s*matrix:\s*(#.*)?$/.test(l)) {
      matrixIndent = indent;
      return;
    }
    if (matrixIndent !== -1 || IGNORE_RE.test(l)) return;
    for (const [key, tool] of [
      ['node-version', 'node'],
      ['python-version', 'python'],
    ]) {
      const m = new RegExp(`^\\s*${key}:\\s*(.+)$`).exec(l);
      if (m && !dynamic(unquote(m[1]))) push(tool, unquote(m[1]), i + 1);
    }
    for (const m of stripComment(l).matchAll(PNPM_AT_RE))
      push('pnpm', m[1], i + 1);
  });
  for (const step of workflowSteps(lines)) {
    const tool = step.uses.startsWith('astral-sh/setup-uv@')
      ? 'uv'
      : step.uses.startsWith('pnpm/action-setup@')
        ? 'pnpm'
        : null;
    const version = tool && step.get('version');
    if (version && !dynamic(version.value))
      push(tool, version.value, version.line);
  }
}

// ARG 값을 Docker 범위대로 `${VAR}` · `${VAR:-x}` · `$VAR` 에 채운다: 첫 FROM 앞 ARG(전역)는 FROM 줄에만,
// stage 안에서는 그 stage 의 ARG 만 (값 없는 `ARG X` 는 전역 값을 가져온다). 값 없는 변수는 그대로 → 고정값 아님
function dockerPins(lines, push) {
  const globals = {};
  let stage = null;
  const expand = (s, vars) =>
    s.replace(
      /\$\{(\w+)(?::?-([^}]*))?\}|\$(\w+)/g,
      (m, a, def, b) => vars[a ?? b] ?? def ?? m,
    );
  const IMAGE = (name) =>
    new RegExp(
      `^\\s*FROM\\s+(?:--\\S+\\s+)*(?:[^\\s:/]+(?::\\d+)?/)*${name}(?::([^\\s@]+))?(@\\S+)?(?:\\s|$)`,
      'i',
    );
  lines.forEach((raw, i) => {
    if (/^\s*#/.test(raw) || IGNORE_RE.test(raw)) return;
    const arg = /^\s*ARG\s+(\w+)(?:=(.*))?$/i.exec(raw);
    if (arg) {
      const scope = stage ?? globals;
      const value =
        arg[2] !== undefined ? unquote(expand(arg[2], scope)) : globals[arg[1]];
      if (value !== undefined) scope[arg[1]] = value;
      return;
    }
    const isFrom = /^\s*FROM\s/i.test(raw);
    const l = stripComment(expand(raw, isFrom ? globals : (stage ?? globals)));
    if (isFrom) {
      stage = {};
      // 태그 없는 FROM node = latest → 미고정으로 보고
      for (const [tool, name] of [
        ['node', 'node'],
        ['python', 'python'],
      ]) {
        const m = IMAGE(name).exec(l);
        // 태그 없이 digest 만 있으면 고정됐지만 버전을 모른다 → 건너뜀
        if (m && !(m[1] ?? '').includes('$') && (m[1] || !m[2]))
          push(tool, m[1] ?? 'latest', i + 1);
      }
    }
    for (const m of l.matchAll(/\bghcr\.io\/astral-sh\/uv:([^\s@$]+)/g)) {
      // uv:0.13.13 · uv:0.13.13-python3.14-… · uv:python3.14-… (uv 미고정)
      if (!/^python/.test(m[1])) push('uv', m[1], i + 1);
      const pyTag = /python(\d+\.\d+)/.exec(m[1]);
      if (pyTag) push('python', pyTag[1], i + 1);
    }
    for (const m of l.matchAll(PNPM_AT_RE)) push('pnpm', m[1], i + 1);
  });
}

function parseJson(path, text) {
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (e) {
    throw new Error(`${path}: ${e.message}`);
  }
}

// 파일 하나에서 { tool, raw, line, file, range? } 고정값을 뽑는다
export function extractPins(path, text) {
  const pins = [];
  const lines = text.split(/\r?\n/).map((l) => l.replace(/\r$/, ''));
  const push = (tool, raw, line, extra = {}) =>
    pins.push({ tool, raw, line, file: path, ...extra });
  const lineOf = (needle) => lines.findIndex((l) => l.includes(needle)) + 1;
  const name = basename(path);

  if (/^\.github\/workflows\/[^/]+\.ya?ml$/.test(path))
    workflowPins(lines, push);
  else if (DOCKERFILE_RE.test(name)) dockerPins(lines, push);
  else if (name === 'package.json') {
    const pm = parseJson(path, text).packageManager;
    if (typeof pm === 'string' && pm.startsWith('pnpm@'))
      push('pnpm', pm.slice(5), lineOf('"packageManager"'));
  } else if (name === 'eas.json') {
    for (const [profile, cfg] of Object.entries(
      parseJson(path, text).build ?? {},
    )) {
      for (const tool of ['node', 'pnpm'])
        if (typeof cfg?.[tool] === 'string')
          push(tool, cfg[tool], 0, { where: `build.${profile}.${tool}` });
    }
  } else if (['.nvmrc', '.node-version', '.python-version'].includes(name)) {
    // 첫 값 줄 (주석 · 빈 줄 건너뜀. pyenv 의 여러 버전 중 첫째가 기본)
    const at = lines.findIndex((l) => stripComment(l).trim());
    if (at !== -1)
      push(
        name === '.python-version' ? 'python' : 'node',
        stripComment(lines[at]).trim(),
        at + 1,
      );
  } else if (name === 'pyproject.toml') {
    lines.forEach((l, i) => {
      if (/^\s*#/.test(l) || IGNORE_RE.test(l)) return;
      const req = /^\s*required-version\s*=\s*["']==\s*([^"']+)["']/.exec(l);
      if (req) push('uv', req[1].trim(), i + 1);
      for (const m of l.matchAll(/["']uv[_-]build\s*([<>=!~][^"';]*)["']/g))
        push('uv', m[1].trim(), i + 1, { range: true });
      const ruff = /^\s*target-version\s*=\s*["']py(\d)(\d+)["']/.exec(l);
      if (ruff) push('python', `${ruff[1]}.${ruff[2]}`, i + 1);
      const mypy = /^\s*python_version\s*=\s*["'](\d+\.\d+)["']/.exec(l);
      if (mypy) push('python', mypy[1], i + 1);
    });
  }
  return pins;
}

const toParts = (v) =>
  v.split(/[.-]/).map((n) => (/^\d+$/.test(n) ? Number(n) : 0));
function compare(a, b) {
  const x = toParts(a);
  const y = toParts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

// PEP 440 비교식 일부(>= > <= < == != ~=, ==X.Y.*)를 쉼표 AND 로
export function satisfies(version, spec) {
  return spec.split(',').every((clause) => {
    const m = /^\s*(~=|==|!=|>=|<=|>|<)\s*(\d+(?:\.\d+)*)(\.\*)?\s*$/.exec(
      clause,
    );
    if (!m || (m[3] && m[1] !== '==' && m[1] !== '!=')) return false;
    if (m[3]) {
      const prefix = m[2].split('.');
      const same = prefix.every(
        (n, i) => Number(version.split('.')[i]) === Number(n),
      );
      return m[1] === '==' ? same : !same;
    }
    const c = compare(version, m[2]);
    switch (m[1]) {
      case '>=':
        return c >= 0;
      case '>':
        return c > 0;
      case '<=':
        return c <= 0;
      case '<':
        return c < 0;
      case '==':
        return c === 0;
      case '!=':
        return c !== 0;
      default: {
        const parts = m[2].split('.');
        const upper = [...parts.slice(0, -2), Number(parts.at(-2)) + 1].join(
          '.',
        );
        return c >= 0 && compare(version, upper) < 0;
      }
    }
  });
}

// → [{ tool, kind: 'unpinned' | 'disagree' | 'range', pins }]
export function findMismatches(pins) {
  const out = [];
  for (const tool of Object.keys(TOOLS)) {
    const exact = pins
      .filter((p) => p.tool === tool && !p.range)
      .map((p) => ({ ...p, norm: TOOLS[tool](p.raw) }));
    const unpinned = exact.filter((p) => !p.norm);
    if (unpinned.length) out.push({ tool, kind: 'unpinned', pins: unpinned });
    const pinned = exact.filter((p) => p.norm);
    const values = [...new Set(pinned.map((p) => p.norm))];
    if (values.length > 1) out.push({ tool, kind: 'disagree', pins: pinned });
    const outside = pins.filter(
      (p) =>
        p.tool === tool &&
        p.range &&
        values.length === 1 &&
        !satisfies(values[0], p.raw),
    );
    if (outside.length)
      out.push({ tool, kind: 'range', pins: [...pinned, ...outside] });
  }
  return out;
}

// Dockerfile · Dockerfile.<이름> · <이름>.Dockerfile (Containerfile 동일). 문서 · 백업 · 소스 확장자 제외
const DOCKERFILE_RE =
  /^(?:(?:dockerfile|containerfile)(?:[.\-_](?!(?:md|txt|bak|orig|dockerignore|[jt]sx?|json|ya?ml|j2|tmpl|tpl|template)$)[\w-]+)?|[\w.-]+\.(?:dockerfile|containerfile))$/i;

const PIN_FILE_RE =
  /(^\.github\/workflows\/[^/]+\.ya?ml$|(^|\/)[^/]*(dockerfile|containerfile)[^/]*$|(^|\/)(package\.json|eas\.json|\.nvmrc|\.node-version|\.python-version|pyproject\.toml)$)/i;

const git = (root, args) =>
  execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    maxBuffer: 64 << 20,
  });
const nulList = (s) => s.split('\0').filter(Boolean);

export function scanRepo(dir) {
  const root = git(dir, ['rev-parse', '--show-toplevel']).trim();
  // 작업 트리에서 지운(git rm 전) 파일은 읽지 않는다
  const deleted = new Set(nulList(git(root, ['ls-files', '-z', '--deleted'])));
  return nulList(git(root, ['ls-files', '-z']))
    .filter((f) => PIN_FILE_RE.test(f) && !deleted.has(f))
    .flatMap((f) => extractPins(f, readFileSync(join(root, f), 'utf8')));
}

export const formatPin = (p) =>
  `${p.file}${p.line ? `:${p.line}` : ''}${p.where ? ` (${p.where})` : ''} = ${p.raw}`;

const HEADINGS = {
  unpinned: 'not a pinned version',
  disagree: 'pins disagree',
  range: 'pinned version outside a declared range',
};

export const formatMismatch = ({ tool, kind, pins }) =>
  [`${tool}: ${HEADINGS[kind]}`, ...pins.map((p) => `  ${formatPin(p)}`)].join(
    '\n',
  );

function main(dir) {
  const pins = scanRepo(dir);
  for (const tool of Object.keys(TOOLS)) {
    const list = pins.filter((p) => p.tool === tool);
    if (list.length)
      console.log(
        `${tool}: ${[...new Set(list.map((p) => p.raw))].join(', ')} (${list.length})`,
      );
  }
  const bad = findMismatches(pins);
  for (const m of bad) console.log(`\n${formatMismatch(m)}`);
  if (bad.length) process.exit(1);
}

if (isMainModule(import.meta.url)) {
  main(process.argv[2] ?? process.cwd());
}

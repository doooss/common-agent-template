#!/usr/bin/env node
// 저장소 코딩 에이전트 skill 의 frontmatter 검사 (ci.yml "CI scripts test" job 이 skills.test.mjs 로 실행) — 의존성 없음.
//
// skill 은 frontmatter 의 name · description 으로 찾고 고른다. Agent Skills 사양(agentskills.io)은 name 이 폴더명과 같기를
// 요구하고, description 이 비거나 길면 언제 쓸지 고를 수 없다. Claude Code 는 name 을 생략할 수 있지만 여러 에이전트가
// 같은 skill 을 읽으므로 사양 기준으로 검사한다.
//
// 대상 : git 이 추적하는 `.claude|.cursor|.agents/skills/<폴더>/SKILL.md` (하위 프로젝트 포함)
// 규칙 : 파일 첫 줄부터 `---` frontmatter · name = 폴더명 · name 은 소문자 · 숫자 · 하이픈(`a-b`) 64자 이하 ·
//        description 은 1–1024자. 값은 YAML 의 주석 · 따옴표 · 여러 줄(plain · `>` · `|`)을 풀어서 센다
// SKILL.md 안 상대 링크는 md-links.mjs 가 검사한다.
//
// usage: node skills.mjs [repo-dir]    위반을 출력하고 있으면 exit 1

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { isMainModule } from './release.mjs';

export const SKILL_PATH_RE =
  /(?:^|\/)\.(?:claude|cursor|agents)\/skills\/([^/]+)\/SKILL\.md$/;
const NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const BLOCK_HEADER_RE = /^([>|])(?:[1-9][-+]?|[-+][1-9]?)?(?:[ \t]+#.*)?$/;
const NULL_RE = /^(?:~|null|Null|NULL)?$/;

// 한 줄로 이은 YAML 스칼라 → 문자열. 따옴표를 풀고 끝 주석을 지운다. null 이면 undefined
function scalar(raw) {
  const v = raw.trim();
  let m = /^'((?:[^']|'')*)'(?:[ \t]+#.*)?$/.exec(v);
  if (m) return m[1].replace(/''/g, "'");
  m = /^"((?:[^"\\]|\\.)*)"(?:[ \t]+#.*)?$/.exec(v);
  if (m) {
    // YAML 큰따옴표 escape 는 JSON 의 상위 집합. JSON 이 못 읽는 것(\x · \e 등)만 한 글자로 본다
    try {
      return JSON.parse(`"${m[1]}"`);
    } catch {
      return m[1].replace(/\\(.)/g, '$1');
    }
  }
  const plain = v.replace(/(?:^|[ \t])#.*$/, '');
  return NULL_RE.test(plain) ? undefined : plain;
}

// YAML 접기: 이어진 줄은 공백 하나, 빈 줄은 줄바꿈 하나
const fold = (lines) =>
  lines.reduce(
    (acc, line) =>
      !line
        ? `${acc}\n`
        : acc && !acc.endsWith('\n')
          ? `${acc} ${line}`
          : acc + line,
    '',
  );

// frontmatter 의 최상위 key → 문자열 값(없거나 null 이면 undefined). frontmatter 가 없으면 null
export function parseFrontmatter(text) {
  const block =
    /^\uFEFF?---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!block) return null;
  const fields = {};
  const lines = (block[1] ?? '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = /^(["']?)([A-Za-z][\w-]*)\1[ \t]*:(?:[ \t]+(.*))?$/.exec(
      lines[i],
    );
    if (!m) continue;
    const [, , key, raw = ''] = m;
    const value = raw.trim();
    // 들여쓴 줄과 빈 줄은 이 key 의 값이 이어지는 줄이다
    const more = [];
    while (
      i + 1 < lines.length &&
      (/^[ \t]/.test(lines[i + 1]) || !lines[i + 1].trim())
    )
      more.push(lines[++i].trim());
    while (more.length && !more.at(-1)) more.pop();
    const header = BLOCK_HEADER_RE.exec(value);
    if (header) fields[key] = header[1] === '>' ? fold(more) : more.join('\n');
    else fields[key] = scalar(fold([value, ...more].filter((l, j) => j || l)));
  }
  return fields;
}

const chars = (s) => [...s].length;

// 파일 하나의 위반 목록
export function checkSkill(path, text) {
  const folder = SKILL_PATH_RE.exec(path)?.[1];
  const fm = parseFrontmatter(text);
  if (!fm) return ['frontmatter (`---` … `---`) must start the file'];
  const problems = [];
  const name = fm.name?.trim();
  const description = fm.description?.trim();
  if (!name) problems.push('missing name');
  else {
    if (name !== folder)
      problems.push(`name "${name}" must equal the folder name "${folder}"`);
    if (!NAME_RE.test(name))
      problems.push(
        `name "${name}" must be lowercase letters, digits and single hyphens`,
      );
    if (chars(name) > 64)
      problems.push(`name is ${chars(name)} characters (max 64)`);
  }
  if (!description) problems.push('missing description');
  else if (chars(description) > 1024)
    problems.push(`description is ${chars(description)} characters (max 1024)`);
  return problems;
}

const git = (root, args) =>
  execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    maxBuffer: 64 << 20,
  });
const nulList = (s) => s.split('\0').filter(Boolean);

export function scanRepo(dir) {
  const root = git(dir, ['rev-parse', '--show-toplevel']).trim();
  const deleted = new Set(nulList(git(root, ['ls-files', '-z', '--deleted'])));
  return nulList(git(root, ['ls-files', '-z']))
    .filter((f) => SKILL_PATH_RE.test(f) && !deleted.has(f))
    .flatMap((f) =>
      checkSkill(f, readFileSync(join(root, f), 'utf8')).map((problem) => ({
        file: f,
        problem,
      })),
    );
}

function main(dir) {
  const problems = scanRepo(dir);
  for (const p of problems) console.log(`${p.file}: ${p.problem}`);
  if (problems.length) process.exit(1);
  console.log('skills: ok');
}

if (isMainModule(import.meta.url)) {
  main(process.argv[2] ?? process.cwd());
}

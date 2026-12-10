#!/usr/bin/env node
// 저장소 Markdown 의 상대 링크 검사 (ci.yml "CI scripts test" job 이 md-links.test.mjs 로 실행) — 의존성 없음.
//
// AGENTS.md · .claude/rules · docs · PR 템플릿이 서로 경로를 참조하고 sync-kit 이 템플릿 사이로 복사하므로
// 파일을 옮기거나 지우면 링크가 조용히 깨진다. 그 링크를 CI 에서 실패로 만든다.
//
// 대상 : git 이 추적하는 *.md 의 인라인 링크 · 이미지 `[t](dest)` 와 참조 정의 `[id]: dest`
// 판정 : dest 가 git 추적 파일(작업 트리에서 지운 파일 제외) 또는 그 상위 디렉터리여야 한다.
//        대소문자 구분 — Linux CI 와 같게. .gitignore 된 로컬 파일로는 통과하지 않는다.
//        `/` 로 시작하는 dest 는 저장소 루트 기준 (GitHub 렌더링과 같다). `#` · `?` 뒤는 무시.
// 제외 : scheme 이 있는 링크(https: · mailto: …) · `#anchor` 만 있는 링크 · 각주 `[^n]:` ·
//        코드 펜스(목록 · 인용 안 포함) · 한 줄 안 인라인 코드 · HTML 주석 · `<!-- md-links: ignore -->` 가 있는 줄
// 검사하지 않음 : HTML `<a href>` · `<img src>` · *.mdx · submodule 안 경로 · 여러 줄 코드 span · 들여쓰기 코드 블록
//        (후자 둘에서 링크 모양이 오탐되면 그 줄에 ignore 표식을 단다)
//
// usage: node md-links.mjs [repo-dir]    깨진 링크를 출력하고 있으면 exit 1

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';

import { isMainModule } from './release.mjs';

export const IGNORE_MARK = '<!-- md-links: ignore -->';

// 목록 · 인용 안 펜스도 펜스로 연다 (들여쓰기 제한 없음 — 잘못 봐도 검사가 줄어드는 쪽).
// 닫을 때는 인용 깊이와 들여쓰기를 여는 펜스와 맞춘다 (parseFence)
const FENCE_LINE_RE = /^((?:[ \t]*>)*)([ \t]*)(`{3,}|~{3,})([^\r]*)\r?$/;
const QUOTE_PREFIX_RE = /^(?:[ \t]*>)*/;
const SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;
// 한 줄 전체가 정의여야 한다 (뒤에 제목만 허용). `[^n]:` 각주는 정의가 아니다
const REF_DEF_RE =
  /^(?:[ \t]*>)* {0,3}\[(?!\^)(?:[^\]\\]|\\.)+\]:[ \t]*(<[^>\n]*>|\S+)(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^)]*\)))?[ \t]*\r?$/;
// 정의가 끼어들 수 없는 문단 줄과 구분할 블록 경계 (빈 줄 · 제목 · 구분선 · setext 밑줄)
const BLOCK_BREAK_RE =
  /^(?:[ \t]*>)*[ \t]*(?:\r?$|#{1,6}(?:[ \t]|\r?$)|([-*_])(?:[ \t]*\1){2,}[ \t]*\r?$|(?:=+|-+)[ \t]*\r?$)/;

// HTML 주석을 같은 길이의 공백으로 지운다. state.open = 줄 끝까지 닫히지 않은 주석
function blankComments(line, state) {
  let out = '';
  let i = 0;
  while (i < line.length) {
    if (state.open) {
      const end = line.indexOf('-->', i);
      const stop = end === -1 ? line.length : end + 3;
      out += ' '.repeat(stop - i);
      i = stop;
      if (end !== -1) state.open = false;
    } else {
      const start = line.indexOf('<!--', i);
      if (start === -1) {
        out += line.slice(i);
        break;
      }
      out += line.slice(i, start);
      i = start;
      state.open = true;
    }
  }
  return out;
}

// 인라인 코드 span 을 같은 길이의 공백으로 바꾼다 (열 위치 유지, 여는 · 닫는 backtick 개수가 같아야 span)
function blankCodeSpans(line) {
  return line.replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (m) =>
    ' '.repeat(m.length),
  );
}

// `](` 뒤 링크 목적지 하나를 읽는다. <dest> 또는 공백 · 짝 없는 `)` 전까지 (괄호 균형 허용)
function readDestination(s, start) {
  while (s[start] === ' ' || s[start] === '\t') start++;
  if (s[start] === '<') {
    const end = s.indexOf('>', start + 1);
    return end === -1 ? null : s.slice(start + 1, end);
  }
  let depth = 0;
  let i = start;
  for (; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') {
      i++;
      continue;
    }
    if (c === '(') depth++;
    else if (c === ')') {
      if (depth === 0) break;
      depth--;
    } else if (c === ' ' || c === '\t' || c === '\r') break;
  }
  return i > start ? s.slice(start, i) : null;
}

const quoteDepth = (line) =>
  (QUOTE_PREFIX_RE.exec(line)[0].match(/>/g) ?? []).length;

// 펜스 줄 → { char, len, info, quotes, indent }. 인용 표식 뒤 공백 하나는 들여쓰기로 세지 않는다
function parseFence(line) {
  const m = FENCE_LINE_RE.exec(line);
  if (!m) return null;
  const quotes = (m[1].match(/>/g) ?? []).length;
  const indent =
    m[2].replace(/\t/g, '    ').length -
    (quotes && m[2].startsWith(' ') ? 1 : 0);
  return { char: m[3][0], len: m[3].length, info: m[4], quotes, indent };
}

// Markdown 본문에서 링크 목적지를 { line, dest } 로 뽑는다
export function extractLinks(markdown) {
  const out = [];
  const comment = { open: false };
  let fence = null;
  let inParagraph = false;
  markdown.split('\n').forEach((raw, idx) => {
    const f = parseFence(raw);
    if (fence) {
      // 닫는 펜스: 같은 문자 · 길이 이상 · info 없음 · 같은 인용 깊이 · 여는 펜스보다 3칸 넘게 들여쓰지 않음.
      // 인용 안 펜스는 인용이 끝나면 함께 끝난다
      if (
        f &&
        f.char === fence.char &&
        f.len >= fence.len &&
        !f.info.trim() &&
        f.quotes === fence.quotes &&
        f.indent <= fence.indent + 3
      ) {
        fence = null;
        return;
      }
      if (!(fence.quotes > 0 && quoteDepth(raw) < fence.quotes)) return;
      fence = null;
    }
    const wasComment = comment.open;
    // 코드 span 을 먼저 지워 span 안 `<!--` 가 주석을 열지 않게 한다
    const spanless = blankCodeSpans(raw);
    const line = blankComments(spanless, comment);
    // 주석 밖에서 시작하는 펜스만. backtick 펜스의 info 에 backtick 이 있으면 펜스가 아니다 (CommonMark)
    if (!wasComment && f && !(f.char === '`' && f.info.includes('`'))) {
      fence = f;
      inParagraph = false;
      return;
    }
    // 주석만 있는 줄은 HTML 블록이라 문단을 끊는다
    const isBreak =
      BLOCK_BREAK_RE.test(raw) ||
      ((wasComment || /^\s*<!--/.test(raw)) && !line.trim());
    if (spanless.includes(IGNORE_MARK)) {
      inParagraph = !isBreak;
      return;
    }
    // 정의 뒤에 주석이 붙으면 GitHub 은 정의로 보지 않는다
    const ref = !raw.includes('<!--') && !wasComment && REF_DEF_RE.exec(line);
    if (ref && !inParagraph) {
      out.push({ line: idx + 1, dest: ref[1].replace(/^<|>$/g, '') });
      return;
    }
    inParagraph = !isBreak;
    for (
      let at = line.indexOf('](');
      at !== -1;
      at = line.indexOf('](', at + 2)
    ) {
      if (line[at - 1] === '\\') continue;
      const dest = readDestination(line, at + 2);
      if (dest) out.push({ line: idx + 1, dest });
    }
  });
  return out;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

// 링크 목적지의 CommonMark 표기(백슬래시 이스케이프 · 문자 참조)를 URL 문자로 푼다
function unescapeMarkdown(dest) {
  return dest
    .replace(/\\([!-/:-@[-`{-~])/g, '$1')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, ref) => {
      if (ref[0] !== '#') return ENTITIES[ref.toLowerCase()] ?? m;
      const code =
        ref[1] === 'x' || ref[1] === 'X'
          ? parseInt(ref.slice(2), 16)
          : Number(ref.slice(1));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    });
}

function decodePercent(path) {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

// 저장소 파일 경로로 해석. 검사 대상이 아니면 null. 저장소 밖이면 `../` 로 시작한다
export function resolveLink(fromFile, dest) {
  const url = unescapeMarkdown(dest);
  if (SCHEME_RE.test(url) || url.startsWith('#') || url.startsWith('//'))
    return null;
  const path = decodePercent(url.replace(/[?#].*$/, ''));
  if (!path) return null;
  const joined = path.startsWith('/')
    ? posix.normalize(path.slice(1))
    : posix.normalize(posix.join(posix.dirname(fromFile), path));
  return joined.replace(/\/$/, '') || '.';
}

// tracked: 저장소 루트 기준 추적 파일 경로 목록. 파일 · 상위 디렉터리로 해석되는 링크만 통과
export function findBrokenLinks(files, tracked) {
  const known = new Set(['.']);
  for (const f of tracked) {
    known.add(f);
    for (
      let d = posix.dirname(f);
      d !== '.' && !known.has(d);
      d = posix.dirname(d)
    )
      known.add(d);
  }
  const broken = [];
  for (const { path, content } of files) {
    for (const { line, dest } of extractLinks(content)) {
      const target = resolveLink(path, dest);
      if (target !== null && !known.has(target))
        broken.push({ file: path, line, dest });
    }
  }
  return broken;
}

const git = (root, args) =>
  execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    maxBuffer: 64 << 20,
  });
const nulList = (s) => s.split('\0').filter(Boolean);

export function scanRepo(dir) {
  const root = git(dir, ['rev-parse', '--show-toplevel']).trim();
  // 작업 트리에서 지운(git rm 전) 파일은 읽을 수 없고, 링크 대상으로도 없는 것으로 본다
  const deleted = new Set(nulList(git(root, ['ls-files', '-z', '--deleted'])));
  const tracked = nulList(git(root, ['ls-files', '-z'])).filter(
    (f) => !deleted.has(f),
  );
  const files = tracked
    .filter((f) => /\.md$/i.test(f))
    .map((path) => ({
      path,
      content: readFileSync(posix.join(root, path), 'utf8'),
    }));
  return findBrokenLinks(files, tracked);
}

function main(dir) {
  const broken = scanRepo(dir);
  for (const b of broken)
    console.log(`${b.file}:${b.line}: broken link → ${b.dest}`);
  if (broken.length) process.exit(1);
  console.log('md-links: ok');
}

if (isMainModule(import.meta.url)) {
  main(process.argv[2] ?? process.cwd());
}

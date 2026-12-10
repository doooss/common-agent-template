// kit 테스트 공용 — 테스트가 만드는 임시 git 저장소를 개발자 · CI 의 git 환경과 분리한다. 의존성 없음.
//
// 전역 설정의 서명 강제(commit.gpgsign), hook(core.hooksPath · init.templateDir 의 hooks), 전역 ignore
// (core.excludesFile · templateDir 의 info/exclude), 줄바꿈 변환(core.autocrlf + core.safecrlf), 기본 브랜치,
// identity 가 없거나 다르면 임시 저장소의 `git add` · `git commit` 이 실패하거나 결과가 달라진다. 저장소 hook 안에서 테스트를 돌리면 상속된
// GIT_DIR · GIT_INDEX_FILE 이 임시 저장소 대신 바깥 저장소를 가리킨다.
// 전역 설정 파일은 그대로 둔다 (CI 컨테이너의 safe.directory 등). 대신 명령 수준 설정(GIT_CONFIG_COUNT)으로
// 위 항목만 덮어쓴다 — 명령 수준 설정이 모든 설정 파일보다 우선한다.
//
// usage: 테스트 파일 맨 위에서 `isolateGit();` — node --test 는 기본으로 파일마다 프로세스를 따로 띄우므로 그 파일에만
//        적용된다 (--test-isolation=none 이면 같은 실행의 모든 파일에 적용)

import { devNull } from 'node:os';

// 저장소 위치 · 인덱스 · 명령 수준 설정을 바꾸는 상속 변수
const INHERITED_RE =
  /^GIT_(?:DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|COMMON_DIR|NAMESPACE|PREFIX|CONFIG_PARAMETERS|CONFIG_COUNT|CONFIG_KEY_\d+|CONFIG_VALUE_\d+)$/;

export const GIT_TEST_CONFIG = {
  'commit.gpgsign': 'false',
  'tag.gpgsign': 'false',
  'core.hooksPath': devNull,
  'init.templateDir': '',
  'core.excludesFile': devNull,
  'core.autocrlf': 'false',
  'init.defaultBranch': 'main',
};

export function isolateGit(env = process.env) {
  for (const key of Object.keys(env))
    if (INHERITED_RE.test(key)) delete env[key];
  const entries = Object.entries(GIT_TEST_CONFIG);
  entries.forEach(([key, value], i) => {
    env[`GIT_CONFIG_KEY_${i}`] = key;
    env[`GIT_CONFIG_VALUE_${i}`] = value;
  });
  Object.assign(env, {
    GIT_CONFIG_COUNT: String(entries.length),
    GIT_AUTHOR_NAME: 'kit-test',
    GIT_AUTHOR_EMAIL: 'kit-test@example.com',
    GIT_COMMITTER_NAME: 'kit-test',
    GIT_COMMITTER_EMAIL: 'kit-test@example.com',
    GIT_TERMINAL_PROMPT: '0',
  });
  return env;
}

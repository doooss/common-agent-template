# Common Agent Template

Pooka 디자인 시스템(웜 크림 라이트 · 7종 다크 프리셋 · 외관/타이포그래피 조절)을 기반으로 **AG-UI 프로토콜**(`@ag-ui/client`)과 **OpenUI**([thesysdev/openui](https://github.com/thesysdev/openui)) 생성형 UI 렌더러를 통합한 기본 챗봇 에이전트 템플릿입니다. 기존 공용 규칙(`.claude/rules/`)과 GitHub PR·CI 구성(`.github/`)을 함께 유지합니다.

## 시작하기 (Agent UI)

요구 환경: Node.js ≥ 22, pnpm (버전은 `package.json`의 `packageManager`)

```sh
pnpm install
cp .env.example .env.local   # 선택: 외부 AG-UI 엔드포인트 URL 지정
pnpm dev                     # http://127.0.0.1:3000
```

별도 백엔드 없이도 내장 데모 엔드포인트([`src/app/api/ag-ui/route.ts`](src/app/api/ag-ui/route.ts))가 표준 AG-UI SSE 이벤트(`RUN_*`, `REASONING_*`, `TOOL_CALL_*`, `TEXT_MESSAGE_*`, `STATE_*`)로 Markdown과 OpenUI Lang(대시보드, 폼, 비교표, 혼합 카드)을 실시간 스트리밍합니다. 에이전트가 공유 상태에 `plan: [{ content, status: 'pending' | 'in_progress' | 'done' }]`을 보내면 입력창 위에 계획 dock이 뜹니다([`src/lib/agent-plan.ts`](src/lib/agent-plan.ts)). 클라이언트는 상태를 에이전트로 돌려보내지 않으므로, 계획을 쓰는 run은 `STATE_SNAPSHOT`으로 시작한 뒤 `STATE_DELTA`를 보냅니다. 외부 AG-UI 서버로 전환하려면 `.env.local`의 `NEXT_PUBLIC_AGUI_URL`을 지정하거나 화면 우측 상단 **외관 및 AG-UI 설정** 패널에서 URL을 변경하세요.

응답 헤더의 CSP(`next.config.ts`)는 이미지 출처를 같은 출처·`data:`·`blob:`로 제한합니다. 모델 출력의 외부 이미지가 클릭 없이 데이터를 내보내는 경로가 되기 때문입니다. 외부 이미지 URL을 쓰는 에이전트(예: OpenUI 기본 프롬프트의 `picsum.photos`)는 이미지가 비어 보이므로, 필요하면 신뢰하는 출처만 `img-src`에 추가합니다.

### 검증 명령

```sh
pnpm format:check  # Prettier
pnpm check-types   # TypeScript 타입 검사
pnpm lint          # ESLint
pnpm test          # Vitest 단위 테스트 (AG-UI SSE & OpenUI Lang 파서 검증 포함)
pnpm build         # Next.js 프로덕션 빌드
pnpm e2e           # Playwright e2e (처음 한 번 pnpm exec playwright install chromium)
```

e2e는 [`e2e/fixtures.ts`](e2e/fixtures.ts)가 AG-UI 엔드포인트를 네트워크 계층에서 흉내 내므로 모델이나 외부 서버 없이 돕니다. 마지막 사용자 메시지의 키워드로 시나리오(도구 호출, 실행 오류, 끊긴 스트림, 응답 대기)를 고르고, 모든 테스트는 브라우저 콘솔 오류 없이 끝나야 합니다. 내장 데모 엔드포인트의 실제 스트림으로 확인할 때는 `pnpm e2e:live`를 씁니다. dev 서버는 3100 포트에서 따로 띄웁니다.

카드 갤러리(`pnpm dev` 후 `/gallery`, 개발 전용)는 도구 호출 카드와 메시지의 상태를 [`src/gallery/states/`](src/gallery/states/)의 데이터로 한 화면에 그립니다. 같은 데이터를 단위 테스트(상태마다 콘솔 오류 없이 렌더)와 e2e가 함께 쓰므로, 카드에 새 상태가 생기면 이 디렉터리의 상태 파일에 추가합니다.

작업 중에는 바꾼 영역의 빠른 검사를 돌립니다. git이 추적하는 파일만 보는 검사가 있으므로 새 파일은 `git add` 한 뒤 돌립니다.

| 바꾼 영역 | 빠른 검사 |
| --- | --- |
| 앱 코드 `src/` | `pnpm test src/<파일·디렉터리>`, `pnpm exec eslint src/<파일·디렉터리>`, `pnpm check-types` |
| 채팅 화면 흐름 (입력, 스트리밍, 오류, 중지) | `pnpm e2e e2e/<이름>.spec.ts` |
| 설정·의존성 (`next.config.ts`, `tsconfig.json`, `package.json` 등) | `pnpm install`, 위 검증 명령 전체, `node .github/scripts/pins.mjs` |
| `.github/` (kit 스크립트·워크플로·설정) | `node --test .github/scripts/<이름>.test.mjs`, `node .github/scripts/pins.mjs`, `pnpm format:check` |
| Markdown 문서 | `node .github/scripts/md-links.mjs` (README·AGENTS·`.claude/`는 Prettier 검사 대상이 아닙니다) |

PR 전에는 영역과 상관없이 CI의 `verify`·`e2e`·`scripts` job과 같은 전체 검사를 돌립니다. 커밋 형식은 CI의 Commit audit이 검사합니다(로컬: `node .github/scripts/commit-audit.mjs --range origin/main..HEAD`).

```sh
pnpm format:check && pnpm check-types && pnpm lint && pnpm test && pnpm build
pnpm e2e
node --test ".github/scripts/*.test.mjs"
```

## 새 프로젝트에 적용

1. 이 폴더의 내용을 새 프로젝트 루트에 복사합니다. `.claude/`, `.github/` 등 숨김 폴더도 포함합니다. 기존 프로젝트에 적용할 때는 동명의 지침과 워크플로를 비교하고 필요한 항목을 병합합니다.
2. 프로젝트 README에 지원 환경과 설치, 실행, 검증 명령을 기록합니다. 바꾼 영역별 빠른 검사 표도 함께 둡니다. 검증 명령은 [`ci.yml`](.github/workflows/ci.yml)의 `verify` job에 넣습니다(kit 스크립트 검사는 공용 `scripts` job이 실행합니다). 모노레포라면 하위 프로젝트의 `AGENTS.md`에 해당 범위의 명령과 제약을 둡니다. Claude Code에서도 하위 `AGENTS.md`를 적용하려면 같은 디렉터리의 `CLAUDE.md`에서 가져옵니다. [Claude Code 지침 문서](https://code.claude.com/docs/en/memory)
3. pstack을 설치합니다. Claude Code는 저장소를 열면 [`.claude/settings.json`](.claude/settings.json)이 `pstack@cursor-plugins` 설치를 제안합니다. Cursor에서는 `/add-plugin pstack`을 실행합니다. 처음 한 번 `/pstack:setup-pstack`(Cursor `/setup-pstack`)으로 모델을 고릅니다.
4. 엄밀함이 필요한 작업은 `/pstack:poteto-mode`(Cursor `/poteto-mode`)로 시작합니다. 자세한 기준은 [pstack 규칙](.claude/rules/pstack.md)에 있습니다.

## 구성

| 경로 | 내용 |
| --- | --- |
| [AGENTS.md](AGENTS.md), [CLAUDE.md](CLAUDE.md) | 공용 지침 시작점. `CLAUDE.md`에서 `AGENTS.md`를 가져옵니다. |
| [`.claude/rules/`](.claude/rules/) | pstack 사용, 코드, 테스트, 보안, 커밋·PR 규칙 원본 |
| [`.claude/settings.json`](.claude/settings.json) | pstack 플러그인 마켓플레이스(`cursor/plugins`)와 활성화 설정 |
| [`.claude/skills/`](.claude/skills/) | 코딩 에이전트 skill. [`agui-event-support`](.claude/skills/agui-event-support/SKILL.md)는 AG-UI 이벤트나 메시지 part를 스트림 콜백부터 저장·렌더링·데모·테스트까지 추가하는 순서를 안내합니다. |
| [`.claude/launch.json`](.claude/launch.json) | Claude 데스크톱 앱 미리보기의 dev 서버 설정(`pnpm dev`). 포트가 겹치면 Claude가 `runtimeArgs`의 `-p`를 빈 포트로 바꿉니다. 이 앱 전용이므로 다른 프로젝트에 복사하면 dev 명령과 포트에 맞게 고치거나 지웁니다. 비밀 값은 넣지 않습니다. |
| [`.github/`](.github/) | 전 템플릿 공용 GitHub kit 원본. PR 템플릿, CI 커밋 감사, PR 본문·제목·라벨 자동화, Dependabot, 생성 릴리스 노트 분류 설정 |

## 검증과 릴리스

- [`ci.yml`](.github/workflows/ci.yml)은 push·PR 범위의 커밋마다 Conventional Commits 형식과, 배포 산출물을 바꾸는 커밋이 `docs`·`ci` type으로 들어오지 않았는지 감사합니다. PR diff의 공백 오류도 검사합니다. 새 브랜치의 첫 push는 다른 원격 브랜치에 없는 커밋을 감사하고, 비교할 브랜치가 없으면(기본 브랜치의 첫 push 등) HEAD 커밋만 감사합니다. 감사 규칙은 [`commit-audit.mjs`](.github/scripts/commit-audit.mjs)에 있습니다. `scripts` job은 kit 스크립트 테스트와 함께, git이 추적하는 Markdown의 상대 링크가 추적 파일이나 디렉터리를 가리키는지 검사합니다([`md-links.mjs`](.github/scripts/md-links.mjs), 로컬에서는 `node .github/scripts/md-links.mjs`). 오탐이 나는 줄에는 `<!-- md-links: ignore -->`를 붙입니다. 같은 job이 Node·pnpm·uv·Python 버전 고정값이 워크플로, Dockerfile, `package.json`, 버전 파일에서 모두 같은지도 검사합니다([`pins.mjs`](.github/scripts/pins.mjs), `node .github/scripts/pins.mjs`). skill의 frontmatter(`name` = 폴더명, 형식·길이, `description`)도 검사합니다(`node .github/scripts/skills.mjs`, [`skills.mjs`](.github/scripts/skills.mjs)). kit 테스트가 만드는 임시 git 저장소는 [`test-env.mjs`](.github/scripts/test-env.mjs)로 개발자·CI의 git 설정(서명 강제, hook, 전역 ignore, 줄바꿈 변환, 기본 브랜치, identity)과 분리합니다. 앱 테스트는 [`vitest.config.ts`](vitest.config.ts)가 매 테스트 앞에 mock·전역 stub을, [`src/test/setup.ts`](src/test/setup.ts)가 매 테스트 뒤에 저장소·타이머를 되돌립니다. mock 구현은 `beforeEach`나 테스트 안에서 겁니다. `verify` job은 위 검증 명령을 실행합니다.
- [`pr-automation.yml`](.github/workflows/pr-automation.yml)은 PR 본문의 `## Changes`에 커밋 목록을 채우고, 커밋 type에 맞춰 `Why PR?` 항목을 체크하고, 변경 경로([`labeler.yml`](.github/labeler.yml))와 제목의 type으로 라벨을 붙입니다. 제목이나 커밋 제목의 `!`, 커밋 본문의 `BREAKING CHANGE:`가 있으면 `breaking-change` 라벨을 붙입니다.
- PR 제목은 `<대표 커밋 제목> +N`으로 자동 관리합니다. 대표 커밋은 Conventional Commits 형식(git 되돌리기 `Revert "…"` 포함)의 커밋 중 `docs`·`ci`가 아니면서 호환성을 깨는(`!` 또는 `BREAKING CHANGE:`) 첫 커밋입니다. 없으면 차례로 `docs`·`ci`가 아닌 첫 커밋, 형식에 맞는 첫 커밋, 첫 커밋을 씁니다. `BREAKING CHANGE:`로만 표시된 변경은 squash 하면 footer가 사라지므로 제목에 `!`를 붙입니다. 자동화가 설정한 제목은 본문 맨 끝 줄 `<!-- pr-title: auto=… -->`에 기록되고, 현재 제목이 그 기록과 같을 때만 갱신합니다. 사람이 제목을 고치면 기록과 달라지므로 그대로 둡니다. 자동 관리를 끄려면 본문 맨 끝 줄에 `<!-- pr-title: manual -->`를 넣습니다(본문 중간의 표시는 글로 취급). 다시 켜려면 두 표시를 지우고 제목을 `<대표 커밋 제목> +N` 형태로 되돌립니다.
- 머지 전 `+N`이 남아 있으면 기본 브랜치 이력에 그대로 들어가므로 제목을 다듬습니다. 저장소의 squash 커밋 메시지 설정이 PR 제목이면(커밋이 하나인 PR도 PR 제목을 쓰려면 이 설정이 필요합니다) 제목에 ` (#N)`이 붙어 기본 브랜치의 커밋이 됩니다. 그 결과를 커밋과 같은 규칙으로 PR 전체 변경에 대해 감사하고 위반하면 실패합니다. 길이 검사에서는 `+N`을 빼고 셉니다. 남아 있는 `+N` 자체는 경고만 내고, 형식·type 위반은 그대로 실패합니다. `COMMIT_AUDIT_STRICT`를 켜면 ` (#N)`까지 72자를 넘는 자동 제목도 실패하므로 제목을 줄입니다. fork PR도 감사합니다.
- 워크플로의 action은 커밋 SHA로 고정합니다. [`dependabot.yml`](.github/dependabot.yml)이 매주 갱신 PR을 만듭니다.
- GitHub에서 릴리스 노트를 생성하면 `.github/release.yml`이 PR의 `type:` 라벨로 항목을 분류합니다. [GitHub 릴리스 노트 문서](https://docs.github.com/en/repositories/releasing-projects-on-github/automatically-generated-release-notes)
- [`SECURITY.md`](.github/SECURITY.md)는 취약점 제보 경로를 GitHub 비공개 취약점 제보로 안내합니다. 이 기능은 공개 저장소에서만 쓸 수 있습니다. 공개 저장소는 **Settings → Advanced Security → Private vulnerability reporting**을 켭니다. 꺼져 있으면 제보 버튼이 보이지 않습니다. 비공개 저장소는 제보 경로를 팀 연락처로 바꾸거나 파일을 지웁니다. 접수 목표(영업일 3일)와 지원 버전 문구도 저장소 운영에 맞게 고칩니다.

## 공용 GitHub kit

이 저장소의 `.github/`는 Next.js, React, React Native, NestJS, FastAPI 템플릿이 함께 쓰는 PR·CI 구성의 원본입니다. 공용 부분을 고친 뒤 다른 템플릿에 반영합니다.

```sh
sh .github/sync-kit.sh --check ../nestjs-template ../nextjs-template   # 차이만 확인
sh .github/sync-kit.sh ../nestjs-template ../nextjs-template           # 공용 파일과 섹션 복사
```

대상의 `.github`에 커밋 안 된 변경이 있으면 그 대상은 건너뜁니다(`--force`로 덮어쓰기). 마커가 없거나 여러 줄이면, 또는 PR 템플릿 구조가 다르면 수동 반영 항목으로 알리고 실패 코드로 끝납니다.

| 범위 | 파일 |
| --- | --- |
| 전체 공용 | `pr-automation.yml`, `dependabot.yml`, `release.yml`, `SECURITY.md`, `.github/scripts/`의 `commit-audit`·`pr-body`·`release`·`md-links`·`pins`·`skills`·`test-env` 스크립트와 테스트 |
| 공용 섹션 | `ci.yml`의 `commits`·`scripts` job, `labeler.yml`의 `# ─── 공용` 아래 |
| 구조 공용 | `pull_request_template.md`의 헤딩과 체크박스. `Local checks` 명령 줄과 UI 확인 줄은 프로젝트마다 다릅니다. `--check`가 구조 차이를 알려 주면 직접 반영합니다. |

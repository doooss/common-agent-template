# Common Agent Template

AG-UI 프로토콜(`@ag-ui/client`)과 [OpenUI](https://github.com/thesysdev/openui) 생성형 UI 렌더러를 쓰는 챗봇 에이전트 템플릿입니다. 다른 템플릿이 함께 쓰는 공용 규칙(`.claude/rules/`)과 GitHub kit(`.github/`)의 원본이기도 합니다.

## 시작하기

요구 환경: Node.js ≥ 22, pnpm (`package.json`의 `packageManager` 버전)

```sh
pnpm install
cp .env.example .env.local   # 선택: 외부 AG-UI 엔드포인트 URL
pnpm dev                     # http://127.0.0.1:3000
```

- 백엔드가 없어도 내장 데모 엔드포인트([`src/app/api/ag-ui/route.ts`](src/app/api/ag-ui/route.ts))가 AG-UI 이벤트를 스트리밍합니다. 외부 서버를 쓰려면 `NEXT_PUBLIC_AGUI_URL`을 지정하거나, 화면 우측 상단 설정 패널에서 URL을 바꿉니다.
- 에이전트가 공유 상태에 `plan`을 보내면 입력창 위에 계획이 표시됩니다. 형식은 [`src/lib/agent-plan.ts`](src/lib/agent-plan.ts)에 있습니다.
- CSP(`next.config.ts`)가 이미지 출처를 같은 출처, `data:`, `blob:`로 제한합니다. 외부 이미지를 쓰는 에이전트라면 신뢰하는 출처를 `img-src`에 추가합니다.

## 검증

PR 전에 CI와 같은 전체 검사를 돌립니다.

```sh
pnpm format:check && pnpm check-types && pnpm lint && pnpm test && pnpm build
pnpm e2e                          # 처음 한 번: pnpm exec playwright install chromium
node --test ".github/scripts/*.test.mjs"
```

- e2e는 AG-UI 엔드포인트를 흉내 내므로([`e2e/fixtures.ts`](e2e/fixtures.ts)) 모델이나 외부 서버가 필요 없습니다. 내장 데모의 실제 스트림으로 돌리려면 `pnpm e2e:live`를 씁니다.
- 카드 갤러리(`/gallery`, 개발 전용)는 [`src/gallery/states/`](src/gallery/states/)의 상태를 그립니다. 단위 테스트와 e2e도 같은 데이터를 쓰므로, 카드에 새 상태가 생기면 이 디렉터리에 추가합니다.

작업 중에는 바꾼 영역만 빠르게 검사합니다. git이 추적하는 파일만 보는 검사가 있으니 새 파일은 먼저 `git add` 합니다.

| 바꾼 영역 | 빠른 검사 |
| --- | --- |
| 앱 코드 `src/` | `pnpm test src/<경로>`, `pnpm exec eslint src/<경로>`, `pnpm check-types` |
| 채팅 화면 흐름 | `pnpm e2e e2e/<이름>.spec.ts` |
| 설정·의존성 | `pnpm install`, 전체 검사, `node .github/scripts/pins.mjs` |
| `.github/` | `node --test .github/scripts/<이름>.test.mjs`, `node .github/scripts/pins.mjs` |
| Markdown | `node .github/scripts/md-links.mjs` |

## 새 프로젝트에 적용

1. 이 폴더 내용을 새 프로젝트 루트에 복사합니다. `.claude/`, `.github/` 같은 숨김 폴더도 포함합니다. 기존 프로젝트에 적용할 때는 같은 이름의 지침과 워크플로를 비교해 병합합니다.
2. 프로젝트 README에 지원 환경, 설치·실행·검증 명령, 영역별 빠른 검사 표를 적고, 검증 명령을 [`ci.yml`](.github/workflows/ci.yml)의 `verify` job에 넣습니다. 모노레포라면 하위 프로젝트의 `AGENTS.md`에 그 범위의 명령을 두고, 같은 디렉터리의 `CLAUDE.md`에서 가져옵니다.
3. pstack을 설치합니다. Claude Code는 저장소를 열면 설치를 제안하고, Cursor에서는 `/add-plugin pstack`을 실행합니다. 처음 한 번 `/pstack:setup-pstack`(Cursor `/setup-pstack`)으로 모델을 고릅니다. 작업 방식은 [pstack 규칙](.claude/rules/pstack.md)에 있습니다.

## 구성

| 경로 | 내용 |
| --- | --- |
| [AGENTS.md](AGENTS.md), [CLAUDE.md](CLAUDE.md) | 공용 지침 시작점 |
| [`.claude/rules/`](.claude/rules/) | pstack, 코드, 테스트, 보안, 커밋·PR 규칙 |
| [`.claude/skills/`](.claude/skills/) | 코딩 에이전트 skill. AG-UI 이벤트 추가 절차는 [`agui-event-support`](.claude/skills/agui-event-support/SKILL.md)에 있습니다. |
| [`.claude/launch.json`](.claude/launch.json) | Claude 데스크톱 앱 미리보기용 dev 서버 설정. 다른 프로젝트에 복사하면 고치거나 지웁니다. |
| [`.github/`](.github/) | 공용 GitHub kit: PR 템플릿, CI, PR 자동화, Dependabot, 릴리스 노트 설정 |

## CI와 PR 자동화

- [`ci.yml`](.github/workflows/ci.yml)은 커밋마다 Conventional Commits 형식을 감사합니다. 배포 산출물을 바꾸는 커밋이 `docs`·`ci` type이면 실패합니다. Markdown 링크, 버전 고정값, skill frontmatter도 검사합니다.
- [`pr-automation.yml`](.github/workflows/pr-automation.yml)은 PR 본문의 커밋 목록, `Why PR?` 체크, 라벨을 채우고, 제목을 `<대표 커밋 제목> +N`으로 관리합니다. 머지 전에 `+N`을 지워 제목을 다듬습니다. 제목 자동 관리를 끄려면 본문 마지막 줄에 `<!-- pr-title: manual -->`를 넣습니다.
- 공개 저장소는 **Settings → Advanced Security → Private vulnerability reporting**을 켭니다([`SECURITY.md`](.github/SECURITY.md)). 비공개 저장소는 SECURITY.md의 제보 경로를 팀 연락처로 바꾸거나 파일을 지웁니다.

## 공용 GitHub kit 반영

`.github/`의 공용 부분을 고친 뒤 다른 템플릿에 반영합니다.

```sh
sh .github/sync-kit.sh --check ../nestjs-template ../nextjs-template   # 차이만 확인
sh .github/sync-kit.sh ../nestjs-template ../nextjs-template           # 복사
```

- 대상의 `.github`에 커밋하지 않은 변경이 있으면 그 대상은 건너뜁니다(`--force`면 덮어씀).
- 자동으로 반영할 수 없는 항목(PR 템플릿 구조 차이 등)은 수동 반영으로 알리고 실패 코드로 끝납니다.

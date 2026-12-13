# Common Agent Template

웹 화면과 에이전트 서버를 함께 담은 풀스택 템플릿입니다. 화면은 Next.js에서 AG-UI 프로토콜(`@ag-ui/client`)과 [OpenUI](https://github.com/thesysdev/openui) 생성형 UI로 그리고, 에이전트는 FastAPI 서버가 Claude로 돌립니다. 다른 템플릿이 함께 쓰는 공용 규칙(`.claude/rules/`)과 GitHub kit(`.github/`)의 원본이기도 합니다.

```
브라우저 ──► apps/web (Next.js) ── Bearer API_TOKEN ──► apps/api (FastAPI) ──► Claude
             화면 · /api/ag-ui · /api/sessions          모델 키 · 도구 정책 · 대화 저장(DB)
```

- 브라우저는 `apps/web`만 부릅니다. 모델 키(`ANTHROPIC_API_KEY`)는 `apps/api`에만 있고, 두 서버는 공유 서비스 토큰으로 이어집니다. 브라우저 번들에는 키도 토큰도 들어가지 않습니다.
- 대화는 `apps/api`의 DB(기본 SQLite)에 세션으로 저장됩니다. 사이드바는 그 세션 목록이고, 다른 기기에서 열어도 같은 대화가 보입니다.
- 에이전트가 승인이 필요한 도구를 부르면 run이 멈추고 화면에 승인 카드가 뜹니다. 답하면 이어서 실행합니다.

| 경로 | 내용 |
| --- | --- |
| `apps/web/` | Next.js 화면과 서버 라우트. 에이전트 백엔드 연결은 [`src/server/agent/`](apps/web/src/server/agent/) |
| `apps/api/` | FastAPI 앱: 에이전트 run(SSE), 세션·run·이벤트 저장, 감사 기록, 마이그레이션 |
| `packages/agent-core/` | 백엔드와 무관한 에이전트 런타임. 이벤트 계약은 [`events.py`](packages/agent-core/src/agent_core/events.py) |
| `packages/fastapi-common/` | 설정, 로그, 응답·오류 형식, DB 등 FastAPI 공용 기반 |
| `docker/` | API·웹 이미지와 [`compose.yml`](docker/compose.yml) |

## 시작하기

요구 환경: [uv](https://docs.astral.sh/uv/)(Python 3.14는 uv가 설치), Node.js ≥ 22, pnpm 11

```sh
uv sync
uv run poe web:install
cp apps/api/.env.example apps/api/.env.local   # ANTHROPIC_API_KEY 채우기
uv run poe dev                                 # API :3000 + 웹 :5173
```

http://127.0.0.1:5173 에서 대화합니다. API 문서는 http://127.0.0.1:3000/api (basic auth `DOCS_USER`/`DOCS_PASSWORD`)에 있습니다.

- 키 없이 써 보려면 `apps/api/.env.local`에 `AGENT_BACKEND=agent_sdk`를 둡니다. 로컬 Claude Code 로그인으로 돕니다.
- 모델 없이 화면만 보려면 웹만 `AGENT_BACKEND=demo pnpm --dir apps/web dev`로 띄웁니다. 대화는 브라우저에 저장됩니다.
- 에이전트가 공유 상태에 `plan`을 보내면 입력창 위에 계획이 표시됩니다. 형식은 [`agent-plan.ts`](apps/web/src/lib/agent-plan.ts)에 있습니다.
- CSP(`apps/web/next.config.ts`)가 이미지 출처를 같은 출처, `data:`, `blob:`로 제한합니다. 외부 이미지를 쓰는 에이전트라면 신뢰하는 출처를 `img-src`에 추가합니다.

## 명령

`uv run poe <명령>`으로 실행합니다. 정의는 루트 [`pyproject.toml`](pyproject.toml)에 있습니다.

| 명령 | 역할 |
| --- | --- |
| `dev` · `dev:api` · `dev:web` · `start:api` | 함께 실행 · API · 웹 · API 운영 모드 |
| `check-types` · `lint` · `test` · `test:e2e` | Python 검사 |
| `check-types:web` · `lint:web` · `test:web` · `e2e:web` · `build:web` | 웹 검사(`lint:web`은 Prettier 포함) |
| `lint:fix` · `format` | Python 자동 수정 |
| `db:upgrade` · `db:revision "<msg>"` | 마이그레이션 적용 · 새 리비전 |
| `docker:build` · `docker:build:web` | 로컬 이미지 |

## 에이전트 만들기

에이전트는 [`registry.py`](apps/api/src/api/modules/agents/registry.py)의 `AgentSpec`입니다. 템플릿에는 도구가 없습니다.

```python
@tool(risk=Risk.READ)                 # 부작용 선언 — 없으면 승인 없이는 돌지 않는다
async def lookup_order(args: LookupInput) -> str:
    """Look up an order's status."""
    return await orders.status(args.order_id)
```

`AgentSpec(tools=(lookup_order,))`로 붙입니다. 같은 에이전트를 세 백엔드 중 무엇으로 돌려도 같은 이벤트를 냅니다.

| `AGENT_BACKEND` (apps/api) | 루프가 도는 곳 | 필요한 것 |
| --- | --- | --- |
| `messages` (기본) | 이 프로세스, Messages API | `ANTHROPIC_API_KEY` |
| `agent_sdk` | 번들 Claude Code CLI | 키 또는 Claude Code 로그인 |
| `managed` | Anthropic 서버 세션(Claude Managed Agents) | `ANTHROPIC_API_KEY` |

도구 위험도, 승인 흐름, 백엔드 추가 규칙은 [Agent 규칙](.claude/rules/agent.md)에 있습니다. 웹이 쓸 에이전트는 `apps/web`의 `AGENT_NAME`(기본 `assistant`)으로 고릅니다.

## 웹 서버의 에이전트 연결

`/api/ag-ui`는 `apps/web`의 서버 환경 변수 `AGENT_BACKEND`로 연결할 곳을 고릅니다. 변수 목록은 [`apps/web/.env.example`](apps/web/.env.example)에 있습니다.

| `AGENT_BACKEND` (apps/web) | 연결 | 대화 저장 |
| --- | --- | --- |
| `fastapi` (기본) | `apps/api` (`AGENT_API_URL`, `AGENT_API_TOKEN`) | 서버 DB |
| `demo` | 내장 시나리오, 모델 없음 | 브라우저 |
| `proxy` | 외부 AG-UI 서버에 Bearer 토큰을 붙여 전달 | 브라우저 |
| `claude-code` · `codex` | 로컬 CLI와 그 CLI의 로그인(로컬 전용) | 브라우저 |

- `demo` 외 백엔드는 같은 출처 요청만, 그리고 localhost와 `AGENT_ALLOWED_HOSTS`의 호스트 이름으로 들어온 요청만 받습니다(CSRF·DNS rebinding 차단).
- **앱에는 사용자 로그인이 없습니다.** 웹에 닿는 사람은 누구나 에이전트를 쓰고 저장된 모든 대화를 읽을 수 있습니다. 배포할 때는 앞단에 인증을 두고, 사용자별로 대화를 나누려면 웹 서버의 인증과 세션 소유자 칼럼을 함께 더합니다.
- `apps/api`는 `API_TOKEN`이 있으면 `/v1/health`를 뺀 모든 요청에 Bearer 토큰을 요구하고, 운영 모드에서는 토큰 없이 뜨지 않습니다. 토큰 없이 띄운 로컬 API는 localhost로 들어온 요청만 받고 CORS를 열지 않으므로, 다른 사이트가 브라우저를 거쳐 부를 수 없습니다. `apps/api`는 공개 주소에 열지 않고 웹 서버만 닿게 둡니다.
- `docker compose`는 웹 포트를 이 컴퓨터(127.0.0.1)에만 엽니다. 다른 기기에서 쓰려면 앞단에 인증을 둔 뒤 포트 바인딩을 바꿉니다.
- CLI 백엔드는 요청마다 사용자 설정·MCP 서버·세션 저장 없이 실행합니다. localhost 확인은 Host 헤더로 하므로, CLI 백엔드를 켠 서버는 127.0.0.1에만 열어 둡니다(`pnpm dev`·`start` 기본값).

## 검증

PR 전에 CI와 같은 전체 검사를 돌립니다.

```sh
uv run poe check-types && uv run poe lint && uv run poe test && uv run poe test:e2e
uv run poe check-types:web && uv run poe lint:web && uv run poe test:web && uv run poe build:web
uv run poe e2e:web                # 처음 한 번: pnpm --dir apps/web exec playwright install chromium
node --test ".github/scripts/*.test.mjs"
```

- 웹 e2e는 에이전트 응답을 흉내 내므로([`fixtures.ts`](apps/web/e2e/fixtures.ts)) 모델이나 API 서버가 필요 없습니다. 브라우저 저장 화면과 서버 저장 화면([`e2e/server/`](apps/web/e2e/server/))을 각각 다른 설정의 웹 서버로 돌립니다. 내장 데모의 실제 스트림으로 돌리려면 `pnpm --dir apps/web e2e:live`를 씁니다.
- API e2e(`test:e2e`)는 테스트마다 실제 SQLite 파일과 마이그레이션을 쓰고, 모델 대신 스크립트 백엔드로 돕니다.
- 카드 갤러리(`/gallery`, 개발 전용)는 [`src/gallery/states/`](apps/web/src/gallery/states/)의 상태를 그립니다. 단위 테스트와 e2e도 같은 데이터를 씁니다.

작업 중에는 바꾼 영역만 빠르게 검사합니다. git이 추적하는 파일만 보는 검사가 있으니 새 파일은 먼저 `git add` 합니다.

| 바꾼 영역 | 빠른 검사 |
| --- | --- |
| `apps/api`, `packages/*` | `uv run pytest <경로>`, `uv run poe check-types`, `uv run poe lint` |
| `apps/web/src/` | `pnpm --dir apps/web test src/<경로>`, `pnpm --dir apps/web check-types` |
| 채팅 화면 흐름 | `pnpm --dir apps/web exec playwright test e2e/<이름>.spec.ts` |
| API 응답 모양 | 위 둘 모두 — 웹 서버가 [`fastapi-client.ts`](apps/web/src/server/agent/fastapi-client.ts)에서 검사합니다 |
| 설정·의존성 | 전체 검사, `node .github/scripts/pins.mjs` |
| `.github/` | `node --test .github/scripts/<이름>.test.mjs`, `node .github/scripts/pins.mjs` |
| Markdown | `node .github/scripts/md-links.mjs` |

## 배포

릴리스 태그와 Docker 배포는 저장소 변수로 켜는 선택 기능입니다. 두 이미지를 함께 띄우는 방법과 각 컨테이너의 환경 변수는 [CI/CD 문서](docs/ci-cd.md)에 있습니다.

```sh
AGENT_API_TOKEN=$(openssl rand -hex 32) ANTHROPIC_API_KEY=sk-ant-... \
  docker compose -f docker/compose.yml up --build   # http://localhost:8080
```

## 새 프로젝트에 적용

1. 이 폴더 내용을 새 프로젝트 루트에 복사합니다. `.claude/`, `.github/` 같은 숨김 폴더도 포함합니다. 기존 프로젝트에 적용할 때는 같은 이름의 지침과 워크플로를 비교해 병합합니다.
2. 프로젝트 README에 지원 환경, 설치·실행·검증 명령, 영역별 빠른 검사 표를 적고, 검증 명령을 [`ci.yml`](.github/workflows/ci.yml)의 프로젝트별 job에 넣습니다. 하위 프로젝트마다 다른 명령이 있으면 그 디렉터리의 `AGENTS.md`에 두고 같은 디렉터리의 `CLAUDE.md`에서 가져옵니다.
3. pstack을 설치합니다. Claude Code는 저장소를 열면 설치를 제안하고, Cursor에서는 `/add-plugin pstack`을 실행합니다. 처음 한 번 `/pstack:setup-pstack`(Cursor `/setup-pstack`)으로 모델을 고릅니다. 작업 방식은 [pstack 규칙](.claude/rules/pstack.md)에 있습니다.

## 구성

| 경로 | 내용 |
| --- | --- |
| [AGENTS.md](AGENTS.md), [CLAUDE.md](CLAUDE.md) | 공용 지침 시작점 |
| [`.claude/rules/`](.claude/rules/) | pstack, 코드, 테스트, 보안, 커밋·PR, 모노레포, FastAPI, 에이전트 규칙 |
| [`.claude/skills/`](.claude/skills/) | 코딩 에이전트 skill. AG-UI 이벤트 추가 절차는 [`agui-event-support`](.claude/skills/agui-event-support/SKILL.md)에 있습니다. |
| [`.claude/launch.json`](.claude/launch.json) | Claude 데스크톱 앱 미리보기용 웹 dev 서버 설정. 다른 프로젝트에 복사하면 고치거나 지웁니다. |
| [`.github/`](.github/) | 공용 GitHub kit: PR 템플릿, CI, PR 자동화, Dependabot, 릴리스 노트 설정, 릴리스·배포 워크플로 |
| [`docs/`](docs/) | CI/CD와 배포 |

## CI와 PR 자동화

- [`ci.yml`](.github/workflows/ci.yml)은 커밋마다 Conventional Commits 형식을 감사합니다. 배포 산출물을 바꾸는 커밋이 `docs`·`ci` type이면 실패합니다. Markdown 링크, 버전 고정값, skill frontmatter도 검사하고, Python·웹 검사와 웹 e2e를 돌립니다.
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

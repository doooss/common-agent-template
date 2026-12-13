# CI/CD

[README](../README.md) · [문서 목록](README.md)

**기본 = 커밋 단위 CI 만 켜져 있다.** 릴리스 태깅과 Docker 배포는 저장소 변수로 켜는 선택 기능.

| 계층                                   | 워크플로우                                                                                                                                                                      | 기본   | 켜는 법                             |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ----------------------------------- |
| 커밋 감사 + 검증                       | [ci.yml](../.github/workflows/ci.yml)                                                                                                                                           | **on** | —                                   |
| PR 본문 / 제목 / 라벨                  | [pr-automation.yml](../.github/workflows/pr-automation.yml)                                                                                                                     | **on** | —                                   |
| 릴리스 태그 (canary / stable / hotfix) | [sandbox-release](../.github/workflows/sandbox-release.yml) · [prod-release](../.github/workflows/prod-release.yml) · [hotfix-release](../.github/workflows/hotfix-release.yml) | off    | `RELEASE_ENABLED=true`              |
| Docker 배포 (GHCR + 훅)                | [\_deploy.yml](../.github/workflows/_deploy.yml)                                                                                                                                | off    | `DEPLOY_ENABLED=true` (+ 릴리스 on) |

변수 = GitHub **Settings → Secrets and variables → Actions → Variables**.

**공용 kit 원본** — 이 저장소의 `.github` 가 전 템플릿 공용 PR / CI 기반의 원본이다. 공용 부분을 고친 뒤 여기서 `sh .github/sync-kit.sh [--check] <대상 저장소>...` 로 다른 템플릿에 반영한다 ([sync-kit.sh](../.github/sync-kit.sh)).

| 범위                                  | 파일                                                                                                                                                                   |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 통째로 공용                           | `pr-automation.yml` · `dependabot.yml` · `release.yml` · `SECURITY.md` · `.github/scripts/{commit-audit,pr-body,release,md-links,pins,skills,test-env}.mjs` (+ 테스트) |
| 공용 섹션                             | `ci.yml` 의 `# ─── 프로젝트별` 줄까지 (commits · scripts job) · `labeler.yml` 의 `# ─── 공용` 아래                                                                     |
| 구조 공용                             | `pull_request_template.md` — 헤딩 · 체크박스 동일, `Local checks` 줄만 프로젝트별                                                                                      |
| 스택 템플릿 공용 (sync-kit 대상 아님) | `sandbox-release` · `prod-release` · `hotfix-release` (배포 방식은 `_deploy.yml` 에서만 다르다)                                                                        |

마커 아래 job · 라벨(verify · verify-web · e2e-web, 앱 · 패키지 라벨)은 이 저장소의 프로젝트별 부분이라 다른 템플릿으로 복사되지 않는다.

action 은 커밋 SHA 로 고정 (`uses: owner/repo@<sha> # vX.Y.Z`) — Dependabot 이 매주 SHA · 버전 주석을 함께 올리는 PR 을 만든다.

## 1. CI — 커밋 단위 (`ci.yml`)

모든 push / PR. secret 불필요.

| job              | 하는 일                                                                                                                                                                                                                     |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Commit audit** | 이번 push / PR 의 커밋을 **하나씩** 감사 → 실행 Summary 에 표 (`commit · subject · type · result`). PR 은 diff 공백 오류(`git diff --check`)도 검사                                                                         |
| CI scripts test  | `.github/scripts/*.test.mjs` — 릴리스 · PR 본문 · 커밋 감사 · Markdown 링크 · 도구 버전 고정값(node · pnpm · uv · python) · skill frontmatter. `scripts/*.test.mjs` (프로젝트 도구 — 있을 때), Node 24                      |
| Verify           | Python — `uv sync --locked` → `check-types` (mypy) → `lint` (ruff) → `test` → `test:e2e` (SQLite 파일 + Alembic)                                                                                                            |
| Verify web       | `apps/web` — `pnpm install --frozen-lockfile` → `format:check` (Prettier) → `check-types` (tsc) → `lint` (eslint) → `test` (vitest) → `build` (Next.js)                                                                     |
| E2E web          | `apps/web` Playwright (chromium). AG-UI 응답을 흉내 내므로([apps/web/e2e/fixtures.ts](../apps/web/e2e/fixtures.ts)) 모델 · API 서버 없이 돈다. 실패하면 `apps/web/test-results/` 를 `playwright-results` artifact 로 올린다 |

커밋 감사 규칙 ([commit-audit.mjs](../.github/scripts/commit-audit.mjs)):

| 수준    | 조건                                                                                                                                                                                                                                                                                                                                 |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| error   | subject 가 Conventional Commits 아님 (`Revert "…"` 기본 형식 · squash 머지의 ` (#N)` 접미 허용)                                                                                                                                                                                                                                      |
| error   | `docs` / `ci` type 커밋이 배포 산출물을 변경 (삭제 · rename 포함) — 앱 / 패키지 `src` 코드 · `docker/` · `.dockerignore` · `pyproject.toml` · `uv.lock` · `.python-version` · `apps/*/{package.json,tsconfig*.json,*.config.*}` · `apps/*/{VERSION,alembic.ini}` · `apps/*/{migrations,public,scripts}/`. 릴리스 · 배포에서 빠지므로 |
| warning | subject 72자 초과                                                                                                                                                                                                                                                                                                                    |
| skip    | 머지 커밋 · 저장소 첫 커밋 · 앱 버전 파일(`apps/*/VERSION` · `apps/*/package.json`) 만 바꾼 release 커밋                                                                                                                                                                                                                             |

`COMMIT_AUDIT_STRICT=true` → warning 도 실패. 로컬 범위 감사: `node .github/scripts/commit-audit.mjs --range main..HEAD`.

- 감사 범위: PR = base..head 전체 (매 push 마다 다시) · push = before..after. push 감사는 최선 노력 — force push · 기본 브랜치 첫 push 는 마지막 커밋만, 새 브랜치 첫 push 는 다른 원격 브랜치에 없는 커밋만 본다. **빠짐없는 감사는 PR run** (PR 경유 권장).
- push run 은 취소되지 않는다. PR run 은 새 push 가 이전 run 을 대체.
- **PR 안의 앞 커밋이 error 면 뒤에 고치는 커밋을 올려도 그 커밋은 계속 error** (커밋 단위 감사). 머지 전 자기 브랜치에서 fixup 으로 정리 → `git push --force-with-lease`. squash-merge 할 PR 이면 최종 squash 커밋이 기준이 되도록 해당 커밋을 정리.
- **squash 기본 메시지**: Settings → General → Pull Requests → "Default commit message" 를 **Default message**(커밋 메시지 목록) 로 — PR title 만 쓰면 커밋 본문(변경 이유)이 사라진다.

## 2. PR 자동화 (`pr-automation.yml`)

- `## Changes` 의 commits 마커 블록 = 커밋 목록 (type 별 + 커밋 링크). push 마다 갱신.
- 제목 = `<docs/ci 가 아닌 첫 커밋 subject> +N` (직접 고친 제목은 유지). 손으로 `docs:` / `ci:` 제목을 쓰면 squash 커밋 type 이 그것이 되므로 머지 전 확인. `Why PR?` 체크박스 = 커밋 type 으로 자동 체크.
- 본문의 `` `경로.md` `` = head 커밋 고정 blob 링크로 변환.
- 라벨 = 변경 경로 ([labeler.yml](../.github/labeler.yml) — `app: api` · `app: web` · `pkg: *` · `docker` · `db` · `dependencies` + 공용 `ci` · `docs`) + 제목 type (`type: feat` 등).

## 3. 릴리스 — 선택 (`RELEASE_ENABLED=true`)

develop / main 브랜치 흐름 전제. trunk(main 단일) 운영이면 꺼 둔다 (main push 마다 hotfix 태그가 생기므로).

```
feature PR ─► develop 머지 ─► [Sandbox Release] vX.Y.Z-canary.N pre-release (자동)
                                   │  수동 실행
                                   ▼
                            [Production Release] 최신 canary → vX.Y.Z + main force-with-lease
main 직접 PR 머지 (hotfix) ─► [Hotfix Release] patch 태그 + develop 역머지 (자동)
```

- 버전 정본 = git 태그. release 커밋이 앱마다 같은 버전을 기록한다 (`release.mjs set-version` — 에이전트는 버전 수정 금지): `apps/api/VERSION` (Python 앱 = `pyproject.toml` 옆 `VERSION`) · `apps/web/package.json#version` (Node 앱). `pyproject.toml` `version` 은 `0.0.0` 고정 — 바꾸면 `uv.lock` 이 어긋나 `uv sync --locked` 가 실패한다. API 는 `VERSION` 을 OpenAPI · `/v1/health` 버전으로 쓴다.
- 노트 = 직전 태그 이후 커밋을 type 별 분류. canary · stable 은 `docs` / `ci` 커밋뿐이면 발행 · 배포 생략 — 배포 산출물을 바꾸는 커밋은 `build` / `fix`. **hotfix 는 docs / ci 만이어도 patch 태그 발행** (main 단독 커밋을 태그로 고정).
- PR 자동 제목은 docs / ci 가 아닌 첫 커밋 subject — squash 커밋 type 이 코드 변경을 가리지 않게.
- Production Release 입력: `bump` (patch / minor / major) · `base` (비우면 최신 canary) · `skip_main_check`.
- main 에만 있는 커밋이 develop 에 없으면 Production Release 가 차단 → main → develop 역머지 후 재실행. 역머지했는데도 막히면 최신 canary 가 역머지 이전 커밋 → **Sandbox Release 를 develop 에서 수동 실행**해 새 canary 를 만든 뒤 재실행 (`skip_main_check` 는 핫픽스를 prod 에서 지운다).
- Production Release 재실행은 멱등 — base canary 가 이미 최신 stable 에 포함돼 있으면 중복 발행 없이 종료. 이때 deploy 도 생략되므로 부분 실패 복구 = GitHub Release 수동 생성 + **Actions → Deploy (reusable)** 로 그 태그 배포.
- Hotfix Release = `release` → (`deploy` ∥ `post`: canary 재태깅 · 역머지). `post` 실패는 배포를 막지 않고, "Re-run failed jobs" 로 복구. 역머지 충돌은 `backmerge/<tag>` 브랜치 PR — **merge commit 으로 머지** (squash 금지). PR 생성에는 Settings → Actions → General → "Allow GitHub Actions to create and approve pull requests" 가 필요 (`github.token`). `github.token` 운영이면 역머지 후 Sandbox Release 를 자동 dispatch. release job 이 태그 push 뒤 실패하면 재실행은 skip → Deploy (reusable) 수동 배포 + 역머지 수동.
- Production Release 와 Hotfix Release 는 concurrency group 이 다르다 (대기 중 run 취소 방지). 동시에 돌면 main push 가 lease / non-fast-forward 로 실패 — 끝난 뒤 재실행.
- 토큰: 기본 `github.token`. 보호 브랜치 bypass 나 후속 워크플로우 트리거가 필요하면 `RELEASE_TOKEN` secret (PAT / App 토큰).

## 4. Docker 배포 — 선택 (`DEPLOY_ENABLED=true`)

릴리스가 태그를 만든 뒤 [\_deploy.yml](../.github/workflows/_deploy.yml) 이 앱마다 호출된다:

1. 태그 checkout → `docker/<app>.Dockerfile` 빌드 (context = 저장소 루트).
   - [api](../docker/api.Dockerfile): `uv sync --locked --no-dev --package api` 로 그 앱과 워크스페이스 의존만. 포트 3000.
   - [web](../docker/web.Dockerfile): `apps/web` 을 Next.js `output: 'standalone'` 으로 빌드 → `node server.js` (non-root, 포트 8080).
2. `ghcr.io/<owner>/<repo>-<app>:<tag>` + `:<env>-latest` push (GITHUB_TOKEN).
3. environment secret `DEPLOY_WEBHOOK_URL` 이 있으면 POST `{ image, environment, app }` — 호스팅 재배포 훅.

| 설정                 | 위치                                    | 기본               |
| -------------------- | --------------------------------------- | ------------------ |
| `DEPLOY_APPS`        | variable (JSON 배열)                    | `["api","web"]`    |
| `DEPLOY_WEBHOOK_URL` | environment(`sandbox` / `prod`) secret  | 없음 = push 까지만 |
| 승인 게이트          | environment `prod` → required reviewers | 없음               |

수동 재배포 / 롤백: **Actions → Deploy (reusable) → Run workflow** (environment · tag).

**런타임 구성** — 브라우저는 web 서버만 부른다. web 서버가 API 를 서버 간 호출하므로 API 는 공개하지 않아도 된다. 키와 토큰은 런타임 환경 변수로만 넣는다 (이미지에 굽지 않는다 — `.dockerignore` 가 `.env*` 를 뺀다).

| 컨테이너 | 환경 변수                                                                                                                                                                                                                                                                  |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| api      | `APP_ENV=production` · `API_TOKEN` (공유 비밀, production 필수) · `ALLOWED_ORIGINS` (브라우저가 API 를 직접 부를 때만, `*` 불가) · `DOCS_PASSWORD` (기본값 `admin` 거부) · `ANTHROPIC_API_KEY` · `AGENT_BACKEND` (`messages` \| `agent_sdk` \| `managed`) · `DATABASE_URL` |
| web      | `AGENT_BACKEND=fastapi` · `AGENT_API_URL` (예: `http://api:3000`) · `AGENT_API_TOKEN` (= API 의 `API_TOKEN`) · `AGENT_ALLOWED_HOSTS` (web 의 공개 호스트 이름, localhost 는 항상 허용)                                                                                     |

- web 에는 로그인이 없다. 공개 배포 전에 앞단에 인증을 두고 공개 호스트 이름을 `AGENT_ALLOWED_HOSTS` 에 적는다 — 없으면 누구나 API 를 거쳐 키를 쓸 수 있다.
- `NEXT_PUBLIC_*` 는 빌드 시점에 번들로 들어간다. 이미지는 기본값(같은 출처 `/api/ag-ui`)으로 빌드한다.
- API 이미지 기본 = SQLite `/app/data` + 기동 시 `alembic upgrade head` (`DB_MIGRATE_ON_START=true`). 다중 인스턴스 · Postgres 는 `DATABASE_URL` 을 주고 마이그레이션을 배포 단계로 옮긴 뒤 끈다.

로컬 이미지:

```bash
uv run poe docker:build        # api:local
uv run poe docker:build:web    # web:local
docker run --rm -p 127.0.0.1:8080:8080 -e AGENT_BACKEND=demo web:local   # 내장 데모 (모델 · API 없음), http://localhost:8080

# 두 컨테이너 함께 (API 포트는 공개하지 않음) — 변수는 docker/.env 에 둬도 된다 (git 제외)
AGENT_API_TOKEN=$(openssl rand -hex 32) ANTHROPIC_API_KEY=<key> \
  docker compose -f docker/compose.yml up --build
```

[compose.yml](../docker/compose.yml) 은 `AGENT_API_TOKEN` 하나를 API 의 `API_TOKEN` 과 web 의 `AGENT_API_TOKEN` 에 함께 넣는다. 없으면 compose 가 시작하지 않는다.

## 로컬 검증

```bash
uv sync --locked && uv run poe check-types && uv run poe lint && uv run poe test && uv run poe test:e2e
pnpm --dir apps/web install --frozen-lockfile
pnpm --dir apps/web format:check && pnpm --dir apps/web check-types && pnpm --dir apps/web lint \
  && pnpm --dir apps/web test && pnpm --dir apps/web build
pnpm --dir apps/web e2e        # 처음 한 번: pnpm --dir apps/web exec playwright install chromium
node --test ".github/scripts/*.test.mjs"
```

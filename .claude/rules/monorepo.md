# Monorepo

앱 · 패키지를 넘나드는 수정, 새 앱 · 패키지, 의존성 추가에 적용한다. Python 은 uv workspace, 웹은 `apps/web` 단독 pnpm 프로젝트다.

## Layout

```
apps/
  api/                 FastAPI 앱 (project "api", import `api`) · migrations/ · VERSION · tests/
  web/                 Next.js 앱 (pnpm) · 브라우저 화면 + 서버 라우트(/api/*) · e2e/
packages/
  agent-core/          백엔드 무관 에이전트 런타임 (import `agent_core`)
  fastapi-common/      공유 FastAPI 인프라 (import `fastapi_common`)
docker/  docs/
```

## 경계

```
fastapi-common ──► apps/api ◄── agent-core
                      ▲
        apps/web 서버 (Bearer API_TOKEN) ◄── 브라우저
```

- 브라우저는 `apps/web` 만 부른다. 모델 키(`ANTHROPIC_API_KEY`)는 `apps/api` 에만, 서비스 토큰은 두 서버에만 둔다. 브라우저 번들에 들어가는 `NEXT_PUBLIC_*` 에 비밀 값을 두지 않는다.
- `apps/web` 과 `apps/api` 는 코드를 공유하지 않는다. 계약은 HTTP 다 — apps/api 의 응답 모양을 바꾸면 `apps/web/src/server/agent/fastapi-client.ts` 의 스키마와 테스트를 같은 커밋에서 맞춘다.
- `packages/*` 는 `apps/*` 를 import 하지 않는다. `agent-core` 는 FastAPI · DB 를 모른다 (HTTP 없는 worker 에서도 쓴다).
- 패키지 간 = 패키지 이름 import. `[tool.uv.sources] <pkg> = { workspace = true }` 로 연결.

## 알아둘 것

- Python lockfile = 루트 `uv.lock` 하나, 웹 = `apps/web/pnpm-lock.yaml`. `pip install` 쓰지 않는다. CI · 이미지 = `uv sync --locked` · `pnpm install --frozen-lockfile`.
- uv 버전(CI 0.13.13)으로 lock 을 쓴다 — 로컬 uv 가 다르면 `uvx --from uv==0.13.13 uv lock`. uv 를 올리면 `.github/workflows/ci.yml` 의 `setup-uv` `version` 과 `docker/api.Dockerfile` 의 uv 이미지 태그를 같이 올린다.
- 워크스페이스 멤버는 editable 설치 — 패키지 수정은 빌드 없이 바로 반영된다.
- `pyproject.toml` 의 `version` 은 올리지 않는다 (uv.lock 이 기록). 릴리스 버전 = `apps/api/VERSION` · `apps/web/package.json#version` (릴리스 파이프라인이 기록).
- API 작업 디렉터리 = `apps/api` — `.env.<APP_ENV>` · SQLite 파일 · `alembic.ini` 기준. 웹 = `apps/web` — `.env.local`.

## 명령

| 작업 | 명령 |
| --- | --- |
| Python 의존성 | `uv add --package <api\|agent-core\|fastapi-common> <dep>` · 개발 도구 `uv add --dev <dep>` |
| 웹 의존성 | `pnpm --dir apps/web add <dep>` |
| 새 패키지 | `packages/<name>/pyproject.toml` (build-backend `uv_build`, `src/<module>/`) → 루트 `[tool.uv.sources]` · `dependencies` · mypy `mypy_path` · ruff `known-first-party` |
| 새 앱 | `apps/<name>/` + `docker/<name>.Dockerfile` + `DEPLOY_APPS` 변수 |

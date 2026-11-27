# Common Agent Template

Claude Code와 Codex에서 공용으로 쓰는 프로젝트 템플릿입니다. 기존 Next.js, React, React Native, NestJS, FastAPI 템플릿의 작업 추적, 출고 게이트, 현재 사양과 ADR 관례를 가져왔습니다. 공용 단계를 실행하는 데 앱용 언어 런타임이나 패키지 설치가 필요하지 않습니다.

## 새 프로젝트에 적용

1. 이 폴더의 내용을 새 프로젝트 루트에 복사합니다. `.agents/`, `.claude/`, `.codex/`, `.github/` 등 숨김 폴더도 포함합니다. 기존 프로젝트에 적용할 때는 동명의 지침과 워크플로를 비교하고 필요한 항목을 병합합니다.
2. 프로젝트 README에 지원 환경과 설치, 실행, 검증 명령을 기록합니다. 예를 들어 Go 프로젝트는 `go test ./...`, Python 프로젝트는 `pytest`처럼 실제로 사용하는 명령을 적습니다. 모노레포라면 하위 프로젝트의 `AGENTS.md`에 해당 범위의 명령과 제약을 둡니다. Claude Code에서도 하위 `AGENTS.md`를 적용하려면 같은 디렉터리의 `CLAUDE.md`에서 가져옵니다. [Claude Code 지침 문서](https://code.claude.com/docs/en/memory)
3. 새 저장소의 작업은 루트에서 시작합니다. 작업을 등록하거나 재개할 때 Codex에서 `$start-task`, Claude Code에서 `/start-task`를 사용합니다. 구현과 확인을 마무리할 때는 각각 `$ship-task`, `/ship-task`를 사용합니다. 작업 파일은 스킬 없이도 직접 작성하고 이동할 수 있습니다.

## 구성

| 경로 | 내용 |
| --- | --- |
| [AGENTS.md](AGENTS.md), [CLAUDE.md](CLAUDE.md) | 두 도구의 공용 지침 시작점. `CLAUDE.md`에서 `AGENTS.md`를 가져옵니다. |
| [`.claude/rules/`](.claude/rules/) | 작업 추적, 리뷰, 현재 사양, ADR, 코드, 테스트, 보안, 커밋·PR 규칙 원본 |
| [`.claude/agents/`](.claude/agents/), [`.codex/agents/`](.codex/agents/) | 각 도구에서 독립적인 코드 리뷰를 실행하는 `adversarial-reviewer` 정의 |
| [`.agents/skills/`](.agents/skills/), [`.claude/skills/`](.claude/skills/) | `start-task`, `ship-task` 본문과 Claude Code용 호출 파일 |
| [`agent-work/`](agent-work/README.md), [`docs/`](docs/README.md) | 작업별 체크포인트와 재개 메모, 현재 사양과 ADR을 관리하는 디렉터리 |
| [`.github/`](.github/) | PR 템플릿, 공용 PR 검사, 생성 릴리스 노트 분류 설정 |

두 도구에서 쓸 규칙은 `.claude/rules/`에 작성합니다. `AGENTS.md`가 공용 규칙을 읽도록 안내하고 `CLAUDE.md`에서도 같은 지침을 가져옵니다. 스킬 절차는 `.agents/skills/`에서 관리합니다. [Codex 스킬 문서](https://learn.chatgpt.com/docs/build-skills), [Claude Code 스킬 문서](https://code.claude.com/docs/en/skills)

## 작업 체크포인트

각 작업 파일의 `## 체크포인트`에 확인할 단계와 완료 근거를 적습니다. 에이전트는 시작·재개 시, 체크포인트를 마칠 때, 작업을 넘기기 전에 해당 파일을 검사합니다. 완료 처리에는 `--ready` 검사를 사용합니다. 검사 명령에는 `sh`와 `awk`가 필요합니다. [작업 운영 안내](agent-work/README.md)

## 검증과 릴리스

- 출고 시 프로젝트 README의 명령을 사용해 실제 변경을 검증합니다. Git 저장소에서 `git diff --check`와 `git diff --cached --check`로 공백 오류를 확인할 수 있습니다.
- GitHub 공용 워크플로는 PR diff를 검사하고 Conventional Commits 제목 형식을 안내합니다. 프로젝트 빌드 및 테스트가 필요하면 해당 프로젝트의 워크플로에 명령을 추가합니다.
- GitHub에서 릴리스 노트를 생성하면 `.github/release.yml`이 PR의 `type:` 라벨로 항목을 분류합니다. 저장소에서 분류에 사용할 라벨을 생성해 PR에 달면 됩니다. [GitHub 릴리스 노트 문서](https://docs.github.com/en/repositories/releasing-projects-on-github/automatically-generated-release-notes)

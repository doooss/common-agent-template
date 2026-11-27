# 프로젝트 공용 지침

프로젝트의 실행과 검증 명령은 `README.md`와 적용 범위 안의 추가 지침에서 확인한다. 명령이 문서에 없다면 저장소의 CI와 빌드 설정에서 해당 작업에 쓰는 명령을 찾는다.

## 공용 규칙

Codex와 Claude Code는 [`.claude/rules/`](.claude/rules/)의 같은 문서를 적용한다. 새 세션에서 프로젝트 작업을 시작하기 전에 아래 규칙 본문을 읽는다. 프로젝트가 그 디렉터리에 규칙을 추가했으면 함께 확인하고, `paths`로 적용 범위를 지정한 규칙은 작업 경로가 일치할 때 적용한다.

| 적용 상황 | 공용 규칙 |
| --- | --- |
| 작업 추적과 완료 처리 | [Agent Work](.claude/rules/agent-work.md) |
| 독립 리뷰 | [Adversarial Review](.claude/rules/adversarial-review.md) |
| 사용자 동작, 인터페이스, 계약 변경 | [Current Spec](.claude/rules/current-spec.md) |
| 아키텍처, 의존성, 운영에 영향을 주는 결정 | [ADR](.claude/rules/adr.md) |
| 코드 수정 | [Code Style](.claude/rules/code-style.md) |
| 검증 명령 선택, 테스트 작성 및 수정 | [Testing](.claude/rules/testing.md) |
| 민감정보, 권한, 외부 입력과 서비스 | [Security](.claude/rules/security.md) |
| 커밋, PR, 릴리스 변경 기록 | [Commit & PR](.claude/rules/commit-pr.md) |

## 작업 체크포인트

1. 저장소 변경을 시작하거나 재개할 때 [`start-task`](.agents/skills/start-task/SKILL.md)를 적용한다. [`agent-work/`](agent-work/README.md)에서 관련 작업 파일을 찾거나 만들고, 실제 변경 상태와 기존 체크포인트를 대조해 다음 작업을 고른다.
2. 영향을 받는 [현재 사양](docs/specs/README.md)과 [ADR](docs/adr/README.md)을 확인한 뒤 체크포인트 단위로 작업한다. 완료한 단계에 검증 근거를 남긴다. 시작·재개 시, 각 체크포인트를 갱신한 뒤, 작업을 넘기기 전에 `sh agent-work/checkpoint.sh <task-file>`로 상태를 확인한다.
3. 작업을 마무리할 때 [`ship-task`](.agents/skills/ship-task/SKILL.md)를 적용한다. 모든 체크포인트와 완료 조건, 필수 검사 및 독립 리뷰 결과를 확인한 뒤 `done`으로 이동한다. 커밋, 푸시, PR 생성은 사용자 요청 범위 안에서만 수행한다.

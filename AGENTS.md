# 프로젝트 공용 지침

프로젝트의 실행과 검증 명령은 `README.md`와 적용 범위 안의 추가 지침에서 확인한다. 명령이 문서에 없다면 저장소의 CI와 빌드 설정에서 해당 작업에 쓰는 명령을 찾는다.

## 작업 방식

[pstack](.claude/rules/pstack.md)을 따른다. 엄밀함이 필요한 작업은 `/pstack:poteto-mode`로 시작하고, 머지 전 `/pstack:interrogate`로 독립 리뷰를 받는다. 커밋, 푸시, PR 생성은 사용자 요청 범위 안에서만 수행한다.

## 공용 규칙

Claude Code와 Cursor는 [`.claude/rules/`](.claude/rules/)의 같은 문서를 적용한다. 새 세션에서 프로젝트 작업을 시작하기 전에 아래 규칙 본문을 읽는다. 프로젝트가 그 디렉터리에 규칙을 추가했으면 함께 확인하고, `paths`로 적용 범위를 지정한 규칙은 작업 경로가 일치할 때 적용한다.

| 적용 상황 | 공용 규칙 |
| --- | --- |
| 작업 시작, 리뷰, 완료 확인 | [pstack](.claude/rules/pstack.md) |
| 코드 수정 | [Code Style](.claude/rules/code-style.md) |
| 검증 명령 선택, 테스트 작성 및 수정 | [Testing](.claude/rules/testing.md) |
| 민감정보, 권한, 외부 입력과 서비스 | [Security](.claude/rules/security.md) |
| 커밋, PR, 릴리스 변경 기록 | [Commit & PR](.claude/rules/commit-pr.md) |
| 앱·패키지를 넘나드는 수정, 새 앱·패키지, 의존성 | [Monorepo](.claude/rules/monorepo.md) |
| `apps/api` 코드·DB | [FastAPI](.claude/rules/fastapi.md) |
| `packages/agent-core`, 에이전트 spec·도구, 웹의 이벤트 변환 | [Agent](.claude/rules/agent.md) |

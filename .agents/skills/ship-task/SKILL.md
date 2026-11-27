---
name: ship-task
description: 구현이 끝난 agent-work 작업의 출고 조건과 체크포인트를 확인하고 완료 기록을 준비한다. 출고, 작업 마무리, done 처리 요청에 사용한다.
---

# Ship Task

[작업 규칙](../../../.claude/rules/agent-work.md)과 [리뷰 규칙](../../../.claude/rules/adversarial-review.md)을 읽는다. 이번 요청의 작업 ID와 검토 범위를 확정한다. Git을 사용한다면 관련 커밋과 staged·unstaged·untracked 변경을 모두 확인하고, 사용자의 다른 변경은 범위에서 제외한다.

1. **로컬 검증.** `sh agent-work/checkpoint.sh <task-file>`로 현재 상태를 확인한다. 프로젝트가 정한 검사에서 확인한 단계에 근거를 남기고 해당 체크포인트를 닫는다. 변경으로 근거가 유효하지 않게 된 단계는 다시 열어 검증한다. 실패하거나 확인할 수 없는 항목과 그 영향을 기록한다.
2. **독립 리뷰.** 새 컨텍스트의 `adversarial-reviewer`에게 변경 내용, task의 목표·범위·Acceptance, 영향받는 현재 사양만 준다. Claude Code의 리뷰어에게는 diff 본문이나 읽을 수 있는 패치 파일과 새 파일 경로를 준다. 필요한 수정 후 다시 검증하고 새 리뷰를 받는다. 리뷰를 통과하면 `review`에 `passed (YYYY-MM-DD, rounds N)`을 적는다. 필수 검사나 리뷰가 완료되지 않았거나 차단 결함이 남으면 `progress`에서 목표와 완료 조건을 유지하고 남은 항목을 적는다.
3. **작업 기록 정리.** 필수 검증과 리뷰가 끝나면 근거로 확인한 `## Acceptance` 항목을 체크한다. `## Acceptance`와 `## 체크포인트`를 보존하고 `## 최종 사양`, `## 예외 케이스`, `## 결정`, `## 검증`을 작성한다. 테스트 결과와 리뷰 판정의 근거를 남긴다.
4. **ADR.** [ADR 규칙](../../../.claude/rules/adr.md)에 해당하는 결정이 있으면 문서와 인덱스를 갱신한다. task의 `adr` 필드에 번호나 적용할 결정이 없는 이유를 적는다.
5. **현재 사양.** [사양 규칙](../../../.claude/rules/current-spec.md)에 따라 최종 동작과 예외를 문서에 반영한다. task의 `spec` 필드에 문서 경로나 사양 변경이 없는 이유를 적는다.
6. **완료 처리.** 출고 조건을 확인하고 `sh agent-work/checkpoint.sh --ready <task-file>`을 실행한다. 열린 체크포인트나 미충족 조건이 남으면 `progress`에서 `## 재개 메모`를 갱신한다. 모두 충족하면 재개 메모를 정리하고 `status`, `completed-at`을 갱신한 뒤 파일을 `done/`으로 옮긴다. 에픽 소속 작업이라면 에픽 README의 상태도 갱신한다. [커밋·PR 규칙](../../../.claude/rules/commit-pr.md)에 따라 검증 결과, 리뷰, 사양과 ADR을 보고한다. 사용자가 커밋을 요청했다면 이번 작업의 파일만 포함해 변경과 기록을 함께 커밋한다.

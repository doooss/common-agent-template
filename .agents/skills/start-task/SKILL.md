---
name: start-task
description: agent-work 작업을 등록하거나 재개하고, 실제 변경 상태와 체크포인트를 확인한다. 저장소 변경에 착수하거나 기존 작업을 이어갈 때 사용한다.
---

# Start Task

1. [작업 운영 안내](../../../agent-work/README.md)와 [작업 규칙](../../../.claude/rules/agent-work.md)을 읽는다. Git 저장소라면 `git status --short`로 이미 진행 중인 변경을 확인한다.
2. `agent-work/`에서 목표가 같은 작업을 찾아 기존 ID를 사용한다. 새 작업은 [템플릿](../../../agent-work/_templates/task.md)을 복사하고 `YYMMDD_NNN_<slug>.md` 규칙으로 사용 중인 ID와 겹치지 않는 파일명을 고른다. 에픽이 없으면 `misc/`를 사용한다.
3. 목표, 범위와 최종 `## Acceptance`를 작성하고, 독립적으로 확인할 수 있는 단계를 `## 체크포인트`에 적는다. 체크포인트가 없는 기존 `pending`·`progress` 작업을 재개할 때도 이 섹션을 추가한다. 계획은 `pending`에 두고, 착수하면 `progress`로 옮기며 `status`와 에픽의 작업 표를 갱신한다.
4. 작업을 재개할 때는 `## 재개 메모`와 실제 변경 상태를 대조하고 근거가 유효하지 않은 단계만 다시 연다. `sh agent-work/checkpoint.sh <task-file>` 결과를 확인하고 다음 열린 단계와 관련 사양, ADR, 검증 명령을 확인한다. 단계별 검증부터 결과를 기록하고 다음 단계로 넘어간다. 사람이 직접 해야 하는 작업에는 [manual-task 템플릿](../../../agent-work/_templates/manual-task.md)을 사용한다.

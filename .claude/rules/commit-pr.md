# Commit & PR

커밋과 PR에는 변경 목적과 검증 근거가 보여야 한다. 커밋, 푸시, PR 생성은 사용자가 승인한 범위에서 수행한다.

## 커밋

[Conventional Commits](https://www.conventionalcommits.org/) 형식을 사용한다. 적용할 범위가 있으면 scope를 쓰고, 공개 계약이 깨지면 `!` 또는 `BREAKING CHANGE:`로 알린다.

```text
fix(config): keep the previous value after a failed reload

<왜 바꿨는지. 코드만 봐서는 알 수 없는 이유와 제약>
```

- 본문에는 무엇이 아니라 왜를 적는다. 별도 작업·사양·결정 문서를 두지 않으므로 커밋 메시지가 변경 이유의 기록이다.
- 승인된 커밋에는 스테이징된 diff를 확인한다. 로컬 검사를 우회하거나 공유 브랜치의 이력을 재작성하지 않는다.
- CI(`ci.yml`의 Commit audit)가 커밋마다 형식을 검사한다. 배포 산출물(코드, 의존성, 빌드 설정)을 바꾸는 커밋을 `docs`나 `ci`로 쓰면 실패한다. kit 릴리스 스크립트(`release.mjs`)를 쓰는 저장소는 `docs`·`ci`만 쌓인 구간의 배포를 생략하므로, 그 변경이 배포에서 빠지지 않게 하려는 규칙이다.

## PR

- 브랜치와 머지 방식은 적용 대상 저장소의 정책에 따른다. PR 제목에는 커밋과 같은 형식을 적용한다. squash 커밋 메시지를 PR 제목으로 쓰는 저장소에서는 제목이 기본 브랜치의 커밋이 되므로 `pr-automation.yml`이 PR 전체 변경에 대해 커밋과 같은 규칙으로 검사한다. 자동 관리 제목의 `+N`은 머지 전에 다듬는다.
- [PR 템플릿](../../.github/pull_request_template.md)의 `What is this PR?`에 변경 요약과 배포 영향을 적는다. `Links`에는 이슈나 관련 PR만 적고 문서 경로는 나열하지 않는다. `Ship gate`는 실제로 실행한 근거로 체크한다.
- `## Changes`의 커밋 목록, `Why PR?` 체크, 라벨은 `pr-automation.yml`이 채운다. 자동 생성 블록은 직접 고치지 않는다.

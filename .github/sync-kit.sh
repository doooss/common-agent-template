#!/bin/sh
# 공용 GitHub kit 동기화 — 이 저장소(common-agent-template)의 .github 가 원본.
#
# usage: sh .github/sync-kit.sh [--check] <target-repo>...
#   기본    : 공용 파일 · 공용 섹션을 대상 저장소에 복사 (프로젝트별 부분은 유지)
#   --check : 복사하지 않고 차이만 보고 (차이가 있으면 exit 1)
#   --force : 대상 .github 에 커밋 안 된 변경이 있어도 덮어쓴다 (기본은 그 대상을 건너뜀)
#   수동 반영이 남으면(마커 없음 · PR 템플릿 구조 차이) 복사 모드도 exit 1
#
# 공용 파일 (통째로 동일)
#   .github/dependabot.yml · .github/release.yml · .github/SECURITY.md · .github/workflows/pr-automation.yml · .github/scripts/{kit}.mjs (+ .test.mjs)
# 공용 섹션 (마커 기준)
#   .github/workflows/ci.yml   맨 앞 ~ `# ─── 프로젝트별` 줄  (commits · scripts job)
#   .github/labeler.yml        `# ─── 공용` 줄 ~ 끝          (ci · docs)
# 구조만 검사 (--check 에서 비교, 복사하지 않음)
#   .github/pull_request_template.md   헤딩 · 체크박스 (Local checks · UI 확인 줄은 프로젝트별)
# 삭제 (kit 에서 빠진 파일 — 대상에 남아 있으면 지운다)
#   .github/scripts/ship-gate.mjs (+ .test.mjs)

set -eu

SRC=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
KIT_SCRIPTS="commit-audit pr-body release md-links pins skills test-env"
REMOVED=".github/scripts/ship-gate.mjs .github/scripts/ship-gate.test.mjs"
CI_MARK='# ─── 프로젝트별'
LABEL_MARK='# ─── 공용'

check=0
force=0
targets=""
opts=1
for arg in "$@"; do
  # 빈 인자(비어 있는 변수 등)를 대상 없음으로 삼키면 검사 없이 성공한다
  if [ -z "$arg" ]; then
    echo "empty target argument" >&2
    exit 2
  fi
  if [ "$opts" -eq 0 ]; then
    targets="$targets
$arg"
    continue
  fi
  case "$arg" in
    --check) check=1 ;;
    --force) force=1 ;;
    --) opts=0 ;;
    -*)
      echo "unknown option: $arg" >&2
      exit 2
      ;;
    *) targets="$targets
$arg" ;;
  esac
done
if [ -z "$targets" ]; then
  echo "usage: sh .github/sync-kit.sh [--check] [--force] <target-repo>..." >&2
  exit 2
fi

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
drift=0
manual=0

# 기대 내용($2)과 대상 파일($1) 비교 → --check 면 보고, 아니면 덮어쓰기
apply() {
  if [ -f "$1" ] && cmp -s "$2" "$1"; then
    return 0
  fi
  if [ "$check" -eq 1 ]; then
    echo "  drift: ${1#"$target"/}"
    drift=1
  else
    mkdir -p "$(dirname -- "$1")"
    cp "$2" "$1"
    echo "  synced: ${1#"$target"/}"
  fi
}

# 마커 줄까지 (포함)
head_to() { awk -v m="$2" '{ print } index($0, m) == 1 || index($0, "  " m) == 1 { exit }' "$1"; }
# 마커 줄 다음부터
after() { awk -v m="$2" 'f { print } index($0, m) == 1 || index($0, "  " m) == 1 { f = 1 }' "$1"; }
# 마커 줄 앞까지
before() { awk -v m="$2" 'index($0, m) == 1 || index($0, "  " m) == 1 { exit } { print }' "$1"; }
# 마커 줄부터
from() { awk -v m="$2" 'index($0, m) == 1 || index($0, "  " m) == 1 { f = 1 } f { print }' "$1"; }
# 마커 줄 판정은 head_to · after 와 같게 (0칸 또는 2칸 들여쓰기) — 어긋나면 프로젝트별 부분이 통째로 빠진다
mark_count() { [ -f "$1" ] && awk -v m="$2" 'index($0, m) == 1 || index($0, "  " m) == 1 { n++ } END { print n + 0 }' "$1" || echo 0; }
# 마커가 정확히 한 줄일 때만 자동 반영 — 여러 줄이면 첫 줄 기준으로 잘라 job 이 중복 · 유실될 수 있다
has_mark() { [ "$(mark_count "$1" "$2")" -eq 1 ]; }

# 경로에 공백이 있어도 대상 하나 = 한 줄
printf '%s\n' "$targets" | sed '/^$/d' > "$TMP/targets"
while IFS= read -r target; do
  if ! resolved=$(CDPATH= cd -- "$target" 2>/dev/null && pwd); then
    echo "== $target"
    echo "  skip: 디렉터리 없음"
    manual=1
    continue
  fi
  target=$resolved
  [ "$target" = "$SRC" ] && continue
  echo "== $target"
  if [ "$check" -eq 0 ] && [ "$force" -eq 0 ] &&
    git -C "$target" rev-parse --git-dir >/dev/null 2>&1 &&
    [ -n "$(git -C "$target" status --porcelain -- .github)" ]; then
    echo "  skip: .github 에 커밋 안 된 변경 — 커밋 · stash 후 재실행 (덮어쓰려면 --force)"
    manual=1
    continue
  fi

  for f in dependabot.yml release.yml SECURITY.md workflows/pr-automation.yml; do
    apply "$target/.github/$f" "$SRC/.github/$f"
  done
  for s in $KIT_SCRIPTS; do
    apply "$target/.github/scripts/$s.mjs" "$SRC/.github/scripts/$s.mjs"
    apply "$target/.github/scripts/$s.test.mjs" "$SRC/.github/scripts/$s.test.mjs"
  done

  for f in $REMOVED; do
    [ -e "$target/$f" ] || continue
    if [ "$check" -eq 1 ]; then
      echo "  drift: $f (kit 에서 삭제됨)"
      drift=1
    else
      rm -f "$target/$f"
      echo "  removed: $f"
    fi
  done

  ci="$target/.github/workflows/ci.yml"
  if has_mark "$ci" "$CI_MARK"; then
    { head_to "$SRC/.github/workflows/ci.yml" "$CI_MARK"; after "$ci" "$CI_MARK"; } > "$TMP/ci.yml"
    apply "$ci" "$TMP/ci.yml"
  else
    echo "  skip: .github/workflows/ci.yml — '$CI_MARK' 마커가 한 줄이 아님 (verify job 앞에 한 줄만 두고 재실행)"
    manual=1
  fi

  labeler="$target/.github/labeler.yml"
  if has_mark "$labeler" "$LABEL_MARK"; then
    { before "$labeler" "$LABEL_MARK"; from "$SRC/.github/labeler.yml" "$LABEL_MARK"; } > "$TMP/labeler.yml"
    apply "$labeler" "$TMP/labeler.yml"
  else
    echo "  skip: .github/labeler.yml — '$LABEL_MARK' 마커가 한 줄이 아님 (프로젝트별 라벨 뒤에 한 줄만 두고 재실행)"
    manual=1
  fi

  # PR 템플릿 = 구조만 비교 (헤딩 · 체크박스 · 자동 생성 마커). 괄호 보충 설명(formatter 이름 등)과 프로젝트별 줄은 무시
  pr="$target/.github/pull_request_template.md"
  shape() { grep -E '^#|^- \[ \] |^<!-- commits:' "$1" | grep -v -e 'Local checks' -e 'UI verified' | sed 's/ (.*)$//' || true; }
  shape "$SRC/.github/pull_request_template.md" > "$TMP/pr.src"
  if [ ! -f "$pr" ] || ! shape "$pr" | cmp -s "$TMP/pr.src" -; then
    echo "  drift: .github/pull_request_template.md 구조 (수동 반영 — Local checks · UI 확인 줄만 프로젝트별)"
    manual=1
  fi
done < "$TMP/targets"

[ "$manual" -eq 1 ] && exit 1
[ "$check" -eq 1 ] && [ "$drift" -eq 1 ] && exit 1
exit 0

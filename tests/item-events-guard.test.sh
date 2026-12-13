#!/usr/bin/env bash
# kind: guard
# reads: repo
# 条目的事件记录只经 scripts/item_events.py 读（GitHub#870）。
#
# GitHub 的 REST 事件接口（repos/<仓库>/issues/<编号>/events）只给一个条目最早的 310 条，长条目上直接读它
# 拿到的是旧历史，而且不报错。公共读取会在截断时按类补上最新的记录、核对不上就明说判不了。这里逐字扫
# scripts/ 下受 git 管的全部文件：除 item_events.py 外，任何一行出现这个接口的写法都算违规。
# 逐字匹配（不分注释、字符串）：说明文字要提它时写成「事件接口」，不写路径。
#
# 测两件事：1. 检查认得出几种真实写法（各一例，放进临时目录里扫）；2. 仓库里现在一处都没有。
#
#   bash tests/item-events-guard.test.sh
set -uo pipefail
# shellcheck source=lib/report.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/report.sh"

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
SANDBOX="$(mktemp -d)"
trap 'rm -rf "$SANDBOX"' EXIT
pass=0; fail=0
chk() {
    if [ "$2" = "$3" ]; then echo "  ✅ $1"; pass=$((pass+1))
    else echo "  ❌ $1 (期望 [$3]，实得 [$2])"; fail=$((fail+1)); fi
}
# 每行「文件:行号:内容」；只看给出的文件
PATTERN='issues/[^[:space:]"'"'"']*/events([^[:alnum:]_]|$)'
scan() { grep -nE "$PATTERN" "$@" 2>/dev/null || true; }

echo "【1】认得出的写法"
cat > "$SANDBOX/a.sh" <<'SH'
ev=$(gh api --paginate --slurp "repos/$REPO/issues/$num/events" 2>/dev/null)
rows=$(gh api --paginate "repos/$REPO/issues/$1/events" --jq '.[] | .id')
ev=$(ah_pages "repos/$1/issues/$2/events" "$OK")
gh api "repos/o/r/issues/12/events?per_page=100"
e=$(stuck_max_id "issues/$n/events" '.[] | .id')
SH
cat > "$SANDBOX/b.py" <<'PY'
pages = gh(["api", "--paginate", "--slurp", "repos/%s/issues/%d/events" % (repo, num)])
url = f"repos/{repo}/issues/{n}/events"
PY
cat > "$SANDBOX/ok.sh" <<'SH'
ev=$(item_events --slurp "$REPO" "$num" labeled unlabeled)
gh api "repos/$REPO/issues/$n/timeline"
gh api "repos/$REPO/events"
x="issues/$n/eventsource"
SH
chk "七种直接读事件接口的写法都报出" "$(scan "$SANDBOX/a.sh" "$SANDBOX/b.py" | wc -l | tr -d ' ')" 7
chk "公共读取、时间线、仓库事件流、名字相近的不报" "$(scan "$SANDBOX/ok.sh" | wc -l | tr -d ' ')" 0

echo "【2】仓库里除公共读取外一处都没有"
mapfile -t files < <(git -C "$REPO_DIR" ls-files scripts | grep -vxF scripts/item_events.py | sed "s|^|$REPO_DIR/|")
chk "到达性 · 扫了 scripts/ 下的文件（多于 50 个）" "$([ "${#files[@]}" -gt 50 ] && echo yes || echo no)" yes
chk "到达性 · 公共读取自己确实有这个写法（检查在它身上会报）" "$(scan "$REPO_DIR/scripts/item_events.py" | wc -l | awk '{print ($1 > 0) ? "yes" : "no"}')" yes
hits=$(scan "${files[@]}")
[ -z "$hits" ] || printf '%s\n' "$hits" | sed "s|^$REPO_DIR/|    |"
chk "scripts/ 下没有别处直接读事件接口" "$(printf '%s' "$hits" | grep -c . || true)" 0

echo
echo "item-events-guard：$pass 通过 / $fail 失败"
report_counts "$pass" "$fail"
[ "$fail" -eq 0 ]

#!/usr/bin/env bash
# kind: e2e
# 托管 PR 合并即关 issue，并挂 pending/human 提醒人看 —— GitHub#461（父 issue #444）。
#
# 跑法：bash tests/autopilot-merge-close.test.sh
# 依赖：bash、jq、python3、git。不碰网络：有状态的假 GitHub（tests/lib/fake_github.py；merge_closes 文件打开
# 「合并时按正文关闭关键词关掉 issue」）+ 假 tmux，HOME 指向临时目录。每一轮都**真的**起 agent-poll.sh 子进程，
# 结论都从假 GitHub 的标签、事件、评论、调用记录和 state.json 里读，不读源码。
#
# 这块错了的方向都不报错，只会让看板悄悄不对：
#   · 关闭清扫照旧摘掉所有流程标签 → 合并后挂上的 pending/human 下一轮就没了，人收不到提醒
#   · 先后比时间戳 → 合并关 issue 和 daemon 挂提醒在同一秒，提醒被当成关闭前的旧标签摘掉
#   · 判定之后不重读 / 写完一步不核对 → 人刚重新挂的提醒、刚重开的 issue 被按旧结论接着写
#   · 读不到事件记录当成「没有提醒」→ 照摘不误
#   · 人摘掉提醒后又被加回
# 人在 pending/human 状态下直接关 issue 的清扫：写入与改动前（merge-base）逐字一致（合并路径 GitHub#656 起按新规则交接，
# 见 tests/merge-followup.test.sh）。
set -uo pipefail
# shellcheck source=lib/report.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/report.sh"

TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(dirname "$TEST_DIR")"
# shellcheck source=lib/compat.sh
source "$TEST_DIR/lib/compat.sh"

SANDBOX=$(mktemp -d)
trap '[ -n "${KEEP_SANDBOX:-}" ] && echo "SANDBOX=$SANDBOX" || rm -rf "$SANDBOX"' EXIT
mkdir -p "$SANDBOX/bin" "$SANDBOX/home"
export HOME="$SANDBOX/home"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export TZ=UTC
unset CODING_AGENT_RELEASE_ROOT LABEL_AUTOPILOT DISPATCH_AUTOPILOT DISPATCH_AUTOPILOT_ISSUE DISPATCH_AUTOPILOT_PR \
      DISPATCH_AUTOPILOT_WHERE DISPATCH_PROMPT_KIND TRUSTED_REPOS
unset GH_TOKEN WRITE_GH_TOKEN GITHUB_TOKEN
export FAKE_GH_LISTS=1 FAKE_GH_REPO="example/ap"

bash "$TEST_DIR/lib/fake_gh_client.sh" install "$SANDBOX/bin/gh" python3 "$TEST_DIR/lib/fake_github.py"
cat > "$SANDBOX/bin/tmux" <<'SH'
#!/usr/bin/env bash
case "$1" in has-session) exit 1 ;; ls|list-sessions) exit 1 ;; esac
exit 0
SH
chmod +x "$SANDBOX/bin/tmux"

pass=0; fail=0
chk() {
    if [ "$2" = "$3" ]; then
        echo "  ✅ $1"; pass=$((pass+1))
    else
        echo "  ❌ $1 (期望 [$3]，实得 [$2])"; fail=$((fail+1))
        if [ -n "${KEEP_SANDBOX:-}" ] && [ -n "${W:-}" ]; then
            cp "$W/state/poll.log" "$SANDBOX/fail-$fail.poll.log" 2>/dev/null; cp "$W/gh/calls.log" "$SANDBOX/fail-$fail.calls.log" 2>/dev/null
        fi
    fi
}
section() { echo "$1"; }

H1=1111111111111111111111111111111111111111
SUMMARY='<!-- autopilot-summary:begin -->
<details><summary>背景</summary>

合并后 issue 一直开着。

</details>
<details><summary>采用的方案</summary>

合并即关、挂提醒。

</details>
<details><summary>排除的方案和原因</summary>

没有考虑别的方案：维护者已选定。

</details>
<!-- autopilot-summary:end -->'

BASE_REV=$(git -C "$REPO_DIR" merge-base HEAD origin/main 2>/dev/null || git -C "$REPO_DIR" rev-parse HEAD~1)
mkdir -p "$SANDBOX/old"
git -C "$REPO_DIR" archive "$BASE_REV" scripts prompts | tar -x -C "$SANDBOX/old"

W="$SANDBOX/run"
R="repos/example/ap"
SCRIPTS="$REPO_DIR/scripts"
fresh() {   # [额外配置行…]
    rm -rf "$W"; mkdir -p "$W/state" "$W/wt" "$W/gh"
    git init -q -b main "$W/project" 2>/dev/null
    GD="$W/gh"; export FAKE_GH_DIR="$GD"; CALLS="$GD/calls.log"; STATE="$W/state/state.json"
    CONF="$W/cavil-loop.config"
    cat > "$CONF" <<CONF
REPO="example/ap"
PROJECT_ROOT="$W/project"
WORKTREE_BASE="$W/wt"
STATE_DIR="$W/state"
TMUX_PREFIX="mctest"
BRANCH_PREFIX="feature/issue-"
SESSION_NAME_PREFIX="issue"
LABEL_PENDING_AGENT="pending/agent"
LABEL_PENDING_HUMAN="pending/human"
LABEL_PENDING_PR="pending/PR"
LABEL_AGENT_DOING="doing/agent"
LABEL_PENDING_REVIEW="pending/review"
LABEL_DONE="Done"
LABEL_AUTOPILOT="autopilot"
LABEL_PENDING_BLOCKED="pending/blocked"
BLOCKED_RECHECK_SECS=0
POST_MERGE_RETROSPECTIVE=false
PENDING_HUMAN_CONFLICT_CHECK=false
POLL_BACKOFF_LADDER=""
PRICE_AUTO_FETCH=0
MAX_CONCURRENT_WORKERS=0
AUTOPILOT_UNKNOWN_MAX=3
PATH="$SANDBOX/bin:\$PATH"
GH_TOKEN="fake-token-for-test"
CONF
    local l; for l in "$@"; do printf '%s\n' "$l" >> "$CONF"; done
    EVN=0
    echo '{}' > "$GD/items.json"; echo '{}' > "$GD/labels.json"; echo '{}' > "$GD/events.json"
    echo '{}' > "$GD/comments.json"; echo '{"maint":"admin"}' > "$GD/perms.json"
    echo '{}' > "$GD/checks.json"; echo '{}' > "$GD/files.json"; echo loop-bot > "$GD/me"
    # 已装好的项目：两份「已处理」记录早就存在，合并后关掉的 issue 会进关闭清扫
    echo '{"cleaned_prs":[],"cleaned_issues":[]}' > "$STATE"
}
jset() { local f="$GD/$1" e="$2"; shift 2; jq "$@" "$e" "$f" > "$f.tmp" && mv "$f.tmp" "$f"; }
ev() {   # <n> <labeled|unlabeled|closed|reopened> <标签或 -> <操作人>（时间全部同一秒：先后只能看记录里的位置）
    jset events.json '.[$n] = ((.[$n] // []) + [({event:$e, actor:{login:$a, type:"User"}, created_at:"2026-01-01T00:00:00Z"}
            + (if $l == "-" then {} else {label:{name:$l}} end))])' --arg n "$1" --arg e "$2" --arg l "$3" --arg a "$4"
}
mkissue() {   # <n> <labels_csv> [open|closed] [作者]：每个标签补一条「打上」，已关闭的再补一条 closed（都在它们之后）
    local L
    jset items.json '.[$n] = {kind:"issue", state:$s, state_reason:(if $s == "closed" then "completed" else null end),
            title:"t", body:"需求", user:{login:$a}, updated_at:"2026-01-01T00:00:00Z"}' \
        --arg n "$1" --arg s "${3:-open}" --arg a "${4:-maint}"
    jset labels.json '.[$n] = ($l | split(",") | map(select(. != "")))' --arg n "$1" --arg l "$2"
    for L in ${2//,/ }; do ev "$1" labeled "$L" "$( [ "$L" = autopilot ] && echo maint || echo loop-bot)"; done
    [ "${3:-open}" != closed ] || ev "$1" closed - maint
}
mkpr() {   # <n> <分支> <正文> <labels_csv> [目标分支]
    jset items.json '.[$n] = {kind:"pr", state:"open", merged:false, draft:false, title:"合并即关", body:$b,
            user:{login:"loop-bot"}, updated_at:"2026-01-01T00:00:00Z", created_at:"2025-12-01T00:00:00Z",
            head:{sha:$h, ref:$r, repo:{full_name:"example/ap"}}, base:{ref:$base},
            mergeable:true, mergeable_state:"clean"}' \
        --arg n "$1" --arg r "$2" --arg b "$3" --arg h "$H1" --arg base "${5:-main}"
    jset labels.json '.[$n] = ($l | split(",") | map(select(. != "")))' --arg n "$1" --arg l "$4"
    local L; for L in ${4//,/ }; do ev "$1" labeled "$L" loop-bot; done
}
review_ok() {   # <pr>：复审通过、留了测试记录
    jq --arg p "$1" --arg h "$H1" '.autopilot.prs[$p] = {reviewed_head:$h, reviewed_at:"2026-01-01T00:00:00Z", reviewed_base:"main"}' \
        "$STATE" > "$STATE.tmp" && mv "$STATE.tmp" "$STATE"
    jset comments.json '.[$p] = ((.[$p] // []) + [{id: 900, user:{login:"loop-bot"}, created_at:"2026-06-01T00:00:00Z",
            body:("## ✅ 复审通过\n\n<!-- autopilot-review-pass head=" + $h + " passed=5 failed=0 -->")}])' --arg p "$1" --arg h "$H1"
}
# 托管 issue 7（维护者打的托管）+ 它的 PR 8（复审已通过、等合并），正文按 <正文> 写
ready() {   # <正文> [目标分支]
    mkissue 7 "autopilot,pending/PR"
    mkpr 8 feature/issue-7 "$1" "pending/merge" "${2:-main}"
    review_ok 8
}
# 等 #7 的下游条目 90
downstream() {
    mkissue 90 "pending/blocked"
    jset comments.json '.["90"] = [{id: 5001, user:{login:"loop-bot"}, author_association:"NONE", created_at:"2026-06-01T00:00:00Z",
            body:"## 等前置\n\n<!-- agent-blocked-by: #7 resume=pending/agent -->"}]'
}
hook() {   # <钩子名> <脚本>：假 GitHub 在对应请求之前 / 之后跑它（见 tests/lib/fake_github.py 开头）
    printf 'set -e\ncd %q\n%s\n' "$GD" "$2" > "$GD/$1"
}
human_relabel() {   # <n> <标签>：人摘掉再加回（标签集合不变，事件多两条）
    printf '%s' "python3 - <<'PY'
import json
e = json.load(open('events.json')); a = {'login': 'maint', 'type': 'User'}
e.setdefault('$1', []).extend([{'event': 'unlabeled', 'label': {'name': '$2'}, 'actor': a, 'created_at': '2026-01-01T00:00:00Z'},
                               {'event': 'labeled', 'label': {'name': '$2'}, 'actor': a, 'created_at': '2026-01-01T00:00:00Z'}])
json.dump(e, open('events.json', 'w'))
PY"
}
human_add() {   # <n> <标签>：人加上一个标签
    printf '%s' "python3 - <<'PY'
import json
l = json.load(open('labels.json')); e = json.load(open('events.json'))
l.setdefault('$1', []).append('$2')
e.setdefault('$1', []).append({'event': 'labeled', 'label': {'name': '$2'}, 'actor': {'login': 'maint', 'type': 'User'}, 'created_at': '2026-01-01T00:00:00Z'})
json.dump(l, open('labels.json', 'w')); json.dump(e, open('events.json', 'w'))
PY"
}
human_reopen() {   # <n>
    printf '%s' "python3 - <<'PY'
import json
i = json.load(open('items.json')); e = json.load(open('events.json'))
i['$1']['state'] = 'open'; i['$1']['state_reason'] = 'reopened'
e.setdefault('$1', []).append({'event': 'reopened', 'actor': {'login': 'maint', 'type': 'User'}, 'created_at': '2026-01-01T00:00:00Z'})
json.dump(i, open('items.json', 'w')); json.dump(e, open('events.json', 'w'))
PY"
}

tick() { : > "$CALLS"; env CODING_AGENT_CONFIG="$CONF" bash "$SCRIPTS/agent-poll.sh" >/dev/null 2>&1; }
n_calls() { grep -cE -- "$1" "$CALLS" 2>/dev/null || true; }
merged() { n_calls "^gh api -X PUT $R/pulls/$1/merge "; }
labels_of() { jq -r --arg n "$1" '(.[$n] // []) | sort | join(",")' "$GD/labels.json"; }
has_label() { case ",$(labels_of "$1")," in *",$2,"*) echo yes ;; *) echo no ;; esac; }
comments_with() { jq -r --arg n "$1" '(.[$n] // [])[].body' "$GD/comments.json" | grep -cF -- "$2" || true; }
label_writes() { n_calls "^gh api -X (POST|DELETE) $R/issues/$1/labels"; }
issue_state() { jq -r --arg n "$1" '.[$n].state // ""' "$GD/items.json"; }
queued() { jq -r --arg i "$1" '(.closed_done_queue // {}) | if has($i) then .[$i] | tostring else "无" end' "$STATE" 2>/dev/null; }
# 合并后的交接（GitHub#656）：目标还没收敛 = 留在重试里；PR 记录还没被已收敛的版本覆盖 = 交接记录还在
mqueued() { jq -r --arg i "$1" '(.merge_followup.targets[$i] // null) | if . == null then false else ((.converged // "") != (.fp // "")) end' "$STATE" 2>/dev/null; }
handoff() { jq -r --arg p "$1" '(.merge_followup.prs[$p] // null) | if . != null and (.found // false) and .handed == null then "rec" else "none" end' "$STATE"; }
event_reads() { n_calls "^gh api --paginate --slurp $R/issues/$1/events"; }

# ── 【1】主路径 ──
section "【1】托管 PR 写 Closes #7：合并即关 issue；Done + pending/human；合并说明；清扫不摘提醒；下游开工；人摘掉后不加回"
fresh; : > "$GD/merge_closes"
ready "做了 X。

Closes #7

$SUMMARY"
downstream
tick
chk "PR 8 合并了" "$(merged 8)" 1
chk "issue 7 随合并关闭" "$(issue_state 7)" closed
chk "issue 7：Done + pending/human，pending/PR 摘掉，托管标签不动" "$(labels_of 7)" "Done,autopilot,pending/human"
chk "合并说明发在 issue 7，只有一条" "$(comments_with 7 'autopilot-merged pr=8 ')" 1
chk "  → 写明已随合并关闭、看完摘 pending/human" "$(comments_with 7 '本 issue 已随合并关闭，挂着 `pending/human` 提醒人看')" 1
chk "  → 写明返工步骤" "$(comments_with 7 '要返工就重开本 issue、摘掉 `Done` 和 `pending/human`、打 `pending/agent`')" 1
chk "  → 照搬总结段" "$(comments_with 7 '合并即关、挂提醒。')" 1
chk "交接记录已清" "$(handoff 8)" none
chk "关闭清扫读过事件记录、认出提醒是关闭之后挂的、出队" "$( [ "$(event_reads 7)" -gt 0 ] && echo read)/$(queued 7)" "read/无"
tick
chk "第 2 轮：提醒还在" "$(labels_of 7)" "Done,autopilot,pending/human"
chk "第 2 轮：issue 7 零标签写入" "$(label_writes 7)" 0
chk "下游 90 自动开工（翻回 pending/agent）" "$(has_label 90 pending/agent)/$(has_label 90 pending/blocked)" "yes/no"
jset labels.json '.["7"] = ["Done", "autopilot"]'; ev 7 unlabeled pending/human maint
tick; tick
chk "人摘掉 pending/human 之后：两轮都没加回" "$(labels_of 7)/$(label_writes 7)" "Done,autopilot/0"

# ── 【2】同一秒 ──
section "【2】关闭和挂提醒在同一秒：按记录里的先后认，关闭之后挂的留着、之前挂的照旧摘"
fresh
mkissue 20 "pending/PR" closed; ev 20 labeled pending/human loop-bot
jset labels.json '.["20"] += ["pending/human"]'
mkissue 21 "pending/human,pending/PR" closed
tick
chk "关闭之后挂的：留着；pending/PR 摘掉、加 Done" "$(labels_of 20)" "Done,pending/human"
chk "关闭之前挂的（人在 pending/human 状态下直接关）：照旧摘掉" "$(labels_of 21)" "Done"
chk "两条都出队" "$(queued 20)/$(queued 21)" "无/无"

# ── 【3】判定后写入前的变化 ──
section "【3】清扫判定之后、写入之前人摘掉又挂上提醒 → 本轮不写；下一轮保留提醒"
fresh
mkissue 22 "pending/human,pending/PR" closed
hook hook_issues_22_2 "$(human_relabel 22 pending/human)"
tick
chk "第 1 轮：零标签写入、留队" "$(label_writes 22)/$(queued 22)" "0/1"
tick
chk "第 2 轮：提醒留着（现在是关闭之后挂的），pending/PR 摘掉、加 Done" "$(labels_of 22)" "Done,pending/human"
chk "第 2 轮：出队" "$(queued 22)" "无"

section "【3b】两次写之间人重新挂上提醒（daemon 刚摘掉它）→ 停手；下一轮保留提醒"
fresh
mkissue 23 "pending/human,pending/PR" closed
hook hook_issues_23_3 "$(human_add 23 pending/human)"
tick
chk "第 1 轮：只写了那一次摘除，之后停手、留队" "$(label_writes 23)/$(queued 23)" "1/1"
tick
chk "第 2 轮：人挂的提醒留着，其余照常收敛" "$(labels_of 23)" "Done,pending/human"

section "【3c】对照：同样的 issue、什么都不变 → 第 1 轮就收敛（摘 pending/human、pending/PR，加 Done）"
fresh
mkissue 24 "pending/human,pending/PR" closed
tick
chk "收敛到 Done、出队" "$(labels_of 24)/$(queued 24)" "Done/无"
chk "三次写" "$(label_writes 24)" 3

# ── 【4】重开 ──
section "【4】清扫判定之后、写入之前人重开 issue → 不打 Done、不摘标签"
fresh
mkissue 25 "pending/human,pending/PR" closed
hook hook_issues_25_2 "$(human_reopen 25)"
tick
chk "第 1 轮：零标签写入" "$(label_writes 25)" 0
tick
chk "第 2 轮：仍然零写入、标签原样、出队" "$(label_writes 25)/$(labels_of 25)/$(queued 25)" "0/pending/PR,pending/human/无"

section "【4b】合并后交接加上 Done 之后、下一步之前人重开 issue → 停手，之后不再写"
fresh; : > "$GD/merge_closes"
ready "Closes #7

$SUMMARY"
hook hook_after_POST_issues_7_labels_1 "$(human_reopen 7)"
tick
chk "合并了；交接只写了加 Done 那一次" "$(merged 8)/$(label_writes 7)" "1/1"
tick
chk "下一轮：issue 开着，不摘 pending/PR、不挂 pending/human" "$(issue_state 7)/$(labels_of 7)/$(label_writes 7)" "open/Done,autopilot,pending/PR/0"

section "【4c】对照：同形场景什么都不变 → 交接三步写成"
fresh; : > "$GD/merge_closes"
ready "Closes #7

$SUMMARY"
tick
chk "交接写了三次（加 Done、摘 pending/PR、加 pending/human）" "$(label_writes 7)/$(labels_of 7)" "3/Done,autopilot,pending/human"

# ── 【5】读不到事件记录 ──
section "【5】清扫读不到事件记录 → 本轮零写入、留队；恢复后完成"
fresh
mkissue 26 "pending/human,pending/PR" closed; ev 26 labeled pending/human loop-bot
: > "$GD/F_issues_26_events"
tick
chk "第 1 轮：零写入、留队" "$(label_writes 26)/$(queued 26)" "0/1"
rm -f "$GD/F_issues_26_events"
tick
chk "恢复后：关闭之后挂的提醒留着、其余收敛、出队" "$(labels_of 26)/$(queued 26)" "Done,pending/human/无"

section "【5b】合并后交接读不到事件记录 → issue 零标签写入（交接和清扫都不写）、留在重试队列；恢复后完成"
fresh; : > "$GD/merge_closes"
ready "Closes #7

$SUMMARY"
# 合并之后才读不到（合并前的授权判断也读这份记录）：发合并说明之前打开故障
hook hook_after_POST_issues_7_comments_1 ': > F_issues_7_events'
tick
chk "合并了、说明发了，issue 7 零标签写入、在两个重试队列里（清扫这一轮跳过它，不算一次重试）" "$(merged 8)/$(comments_with 7 'autopilot-merged pr=8 ')/$(label_writes 7)/$(mqueued 7)/$(queued 7)" "1/1/0/true/0"
chk "  → 标签原样" "$(labels_of 7)" "autopilot,pending/PR"
rm -f "$GD/F_issues_7_events"
tick
chk "恢复后：Done + pending/human、两个队列都出队、说明没重发" "$(labels_of 7)/$(mqueued 7)/$(queued 7)/$(comments_with 7 'autopilot-merged pr=8 ')" "Done,autopilot,pending/human/false/无/1"

section "【5b2】交接停在读不到事件时，人在关闭后挂上又摘掉 pending/human → 恢复后不加回"
fresh; : > "$GD/merge_closes"
ready "Closes #7

$SUMMARY"
hook hook_after_POST_issues_7_comments_1 ': > F_issues_7_events'
tick
jset labels.json '.["7"] += ["pending/human"]'; ev 7 labeled pending/human maint
jset labels.json '.["7"] -= ["pending/human"]'; ev 7 unlabeled pending/human maint
rm -f "$GD/F_issues_7_events"
tick
chk "恢复后：没加回 pending/human；Done 加上、pending/PR 摘掉、交接记录清掉" "$(has_label 7 pending/human)/$(labels_of 7)/$(handoff 8)" "no/Done,autopilot/none"
chk "  → 这一轮没有加 pending/human 的请求" "$(n_calls "^gh api -X POST $R/issues/7/labels -f labels\[\]=pending/human")" 0
tick
chk "再一轮：仍然没加回" "$(has_label 7 pending/human)/$(label_writes 7)" "no/0"

section "【5b3】对照：同形场景、人没动 → 恢复后照常挂上 pending/human"
fresh; : > "$GD/merge_closes"
ready "Closes #7

$SUMMARY"
hook hook_after_POST_issues_7_comments_1 ': > F_issues_7_events'
tick
rm -f "$GD/F_issues_7_events"
tick
chk "挂上 pending/human" "$(labels_of 7)" "Done,autopilot,pending/human"

section "【5b4】清扫：没挂提醒的已关闭 issue，读不到事件记录 → 零写入、留队；恢复后收敛"
fresh
mkissue 71 "pending/PR" closed
: > "$GD/F_issues_71_events"
tick
chk "第 1 轮：零写入、留队、标签原样" "$(label_writes 71)/$(queued 71)/$(labels_of 71)" "0/1/pending/PR"
chk "  → 到达性：确实去读了事件记录" "$( [ "$(event_reads 71)" -gt 0 ] && echo read)" read
rm -f "$GD/F_issues_71_events"
tick
chk "恢复后：摘 pending/PR、加 Done、出队" "$(labels_of 71)/$(queued 71)" "Done/无"

section "【5b5】清扫：没挂提醒，两次判定之间被重开又关上 → 本轮不写；下一轮收敛"
fresh
mkissue 72 "pending/PR" closed
hook hook_issues_72_2 "python3 - <<'PY'
import json
e = json.load(open('events.json')); a = {'login': 'maint', 'type': 'User'}
e.setdefault('72', []).extend([{'event': 'reopened', 'actor': a, 'created_at': '2026-01-01T00:00:00Z'},
                               {'event': 'closed', 'actor': a, 'created_at': '2026-01-01T00:00:00Z'}])
json.dump(e, open('events.json', 'w'))
PY"
tick
chk "第 1 轮：零写入、留队" "$(label_writes 72)/$(queued 72)" "0/1"
tick
chk "第 2 轮：收敛到 Done、出队" "$(labels_of 72)/$(queued 72)" "Done/无"

section "【5c】挂着 pending/human 却找不到「加上」它的记录 → 判不了，零写入"
fresh
mkissue 27 "pending/PR" closed; jset labels.json '.["27"] += ["pending/human"]'
tick
chk "零写入、留队" "$(label_writes 27)/$(queued 27)" "0/1"

section "【5c2】记录说提醒已摘掉、标签却还挂着（响应互相矛盾）→ 判不了，零写入、留队"
fresh
mkissue 73 "pending/human,pending/PR" closed
ev 73 unlabeled pending/human maint
tick
chk "零写入、留队、标签原样" "$(label_writes 73)/$(queued 73)/$(labels_of 73)" "0/1/pending/PR,pending/human"
chk "  → 到达性：确实读了事件记录" "$( [ "$(event_reads 73)" -gt 0 ] && echo read)" read

section "【5c3】交接：记录说关闭后挂了提醒、之后没摘，标签却不在 → 判不了，交接记录留着、不写标签"
fresh; : > "$GD/merge_closes"
ready "Closes #7

$SUMMARY"
hook hook_after_POST_issues_7_comments_1 ': > F_issues_7_events'
tick
ev 7 labeled pending/human maint      # 事件有、标签没有
rm -f "$GD/F_issues_7_events"
tick
chk "零标签写入、交接记录还在、在重试队列" "$(label_writes 7)/$(handoff 8)/$(mqueued 7)" "0/rec/true"

section "【5c4】对照：同样的记录、标签和记录一致（挂着）→ 交接照常收敛、提醒留着"
fresh; : > "$GD/merge_closes"
ready "Closes #7

$SUMMARY"
hook hook_after_POST_issues_7_comments_1 ': > F_issues_7_events'
tick
ev 7 labeled pending/human maint; jset labels.json '.["7"] += ["pending/human"]'
rm -f "$GD/F_issues_7_events"
tick
chk "收敛：Done + 人挂的提醒、pending/PR 摘掉、交接完成" "$(labels_of 7)/$(handoff 8)" "Done,autopilot,pending/human/none"

section "【4e】交接加上 Done、人随后又加又摘提醒，下一次读到的 issue 状态词不认识、再下一次恢复（同一轮里）→ 整轮停手"
fresh; : > "$GD/merge_closes"
ready "Closes #7

$SUMMARY"
cat > "$GD/round4-relabel.py" <<'PY'
import json
e = json.load(open('events.json')); a = {'login': 'maint', 'type': 'User'}
e.setdefault('7', []).extend([{'event': 'labeled', 'label': {'name': 'pending/human'}, 'actor': a, 'created_at': '2026-01-01T00:00:00Z'},
                              {'event': 'unlabeled', 'label': {'name': 'pending/human'}, 'actor': a, 'created_at': '2026-01-01T00:00:00Z'}])
json.dump(e, open('events.json', 'w'))
PY
cat > "$GD/hook_after_POST_issues_7_labels_1" <<'HOOK'
set -e
cd "$(dirname "$0")"
python3 round4-relabel.py
c=$(cat count_issues_7)
printf '%s' '.state = "weird"' > jq_issues_7
printf 'rm -f "%s/jq_issues_7"\n' "$PWD" > "hook_issues_7_$((c + 2))"
HOOK
tick
chk "第 1 轮：只写了加 Done，之后整轮停手（同一轮里状态读回正常也不接着写）" "$(label_writes 7)/$(handoff 8)/$(mqueued 7)" "1/rec/true"
chk "  → 不认识的状态词确实读到过；之后这一轮没再读这个 issue（恢复要等下一次读）" "$(grep -c '状态异常\|对不上' "$W/state/poll.log" | awk '{print ($1>0)?"seen":"no"}')/$( [ -f "$GD/jq_issues_7" ] && echo still || echo cleared)" "seen/still"
tick
chk "  → 第 2 轮的读取恢复了正常" "$( [ -f "$GD/jq_issues_7" ] && echo still || echo cleared)" cleared
chk "第 2 轮：收尾，人摘掉过的提醒不再挂" "$(labels_of 7)/$(handoff 8)/$(mqueued 7)" "Done,autopilot/none/false"

section "【4f】交接加上 Done 之后，下一次读到的事件缺编号、再下一次恢复（同一轮里）→ 整轮停手"
fresh; : > "$GD/merge_closes"
ready "Closes #7

$SUMMARY"
cat > "$GD/round4-badid.py" <<'PY'
import json
e = json.load(open('events.json'))
e.setdefault('7', []).append({'id': None, 'event': 'labeled', 'label': {'name': 'pending/human'}, 'actor': {'login': 'maint', 'type': 'User'}})
json.dump(e, open('events.json', 'w'))
PY
cat > "$GD/round4-fixid.py" <<'PY'
import json
e = json.load(open('events.json'))
e['7'] = [x for x in e['7'] if not ('id' in x and x['id'] is None)]
json.dump(e, open('events.json', 'w'))
PY
cat > "$GD/hook_after_POST_issues_7_labels_1" <<'HOOK'
set -e
cd "$(dirname "$0")"
c=$(cat count_issues_7_events)
printf 'cd "%s"; python3 round4-badid.py\n' "$PWD" > "hook_issues_7_events_$((c + 1))"
printf 'cd "%s"; python3 round4-fixid.py\n' "$PWD" > "hook_issues_7_events_$((c + 2))"
HOOK
tick
chk "第 1 轮：只写了加 Done，之后整轮停手（同一轮里事件读回正常也不接着写）" "$(label_writes 7)/$(handoff 8)/$(mqueued 7)" "1/rec/true"
chk "  → 缺编号的事件确实读到过；之后这一轮没再读事件记录（恢复要等下一次读）" "$(jq -r '[.["7"][] | select(has("id") and .id == null)] | length' "$GD/events.json")" 1
tick
chk "  → 第 2 轮的读取恢复了正常" "$(jq -r '[.["7"][] | select(has("id") and .id == null)] | length' "$GD/events.json")" 0
chk "第 2 轮：收尾，提醒照常挂上（人没动过）" "$(labels_of 7)/$(handoff 8)" "Done,autopilot,pending/human/none"

section "【5c5】清扫：issue 读到已关闭，记录里最后却是重开（响应互相矛盾）→ 判不了，零写入、留队"
fresh
mkissue 75 "pending/PR" closed
ev 75 reopened - maint
tick
chk "零写入、留队、标签原样" "$(label_writes 75)/$(queued 75)/$(labels_of 75)" "0/1/pending/PR"
chk "  → 到达性：确实读了事件记录" "$( [ "$(event_reads 75)" -gt 0 ] && echo read)" read

section "【5c6】交接：issue 读到已关闭，记录里关闭之后又有重开 → 判不了，交接记录留着、不写标签"
fresh; : > "$GD/merge_closes"
ready "Closes #7

$SUMMARY"
hook hook_after_POST_issues_7_comments_1 ': > F_issues_7_events'
tick
ev 7 reopened - maint                 # 记录说重开了，issue 读到的却还是已关闭
rm -f "$GD/F_issues_7_events"
tick
chk "零标签写入、交接记录还在、在重试队列" "$(label_writes 7)/$(handoff 8)/$(mqueued 7)" "0/rec/true"

section "【3d】清扫：daemon 摘掉旧提醒之后、下一次读之前，人又挂上再摘掉 → 停手（只留已写成的那次）；下一轮收敛"
fresh
mkissue 74 "pending/human,pending/PR" closed
hook hook_issues_74_3 "python3 - <<'PY'
import json
e = json.load(open('events.json')); a = {'login': 'maint', 'type': 'User'}
e.setdefault('74', []).extend([{'event': 'labeled', 'label': {'name': 'pending/human'}, 'actor': a, 'created_at': '2026-01-01T00:00:00Z'},
                               {'event': 'unlabeled', 'label': {'name': 'pending/human'}, 'actor': a, 'created_at': '2026-01-01T00:00:00Z'}])
json.dump(e, open('events.json', 'w'))
PY"
tick
chk "第 1 轮：只写了那一次摘除、留队" "$(label_writes 74)/$(queued 74)/$(labels_of 74)" "1/1/pending/PR"
tick
chk "第 2 轮：收敛到 Done、出队" "$(labels_of 74)/$(queued 74)" "Done/无"

section "【4d】交接：daemon 加上 Done 之后、下一步之前，人挂上又摘掉提醒 → 停手；下一轮收尾、不再挂提醒"
fresh; : > "$GD/merge_closes"
ready "Closes #7

$SUMMARY"
hook hook_after_POST_issues_7_labels_1 "python3 - <<'PY'
import json
e = json.load(open('events.json')); a = {'login': 'maint', 'type': 'User'}
e.setdefault('7', []).extend([{'event': 'labeled', 'label': {'name': 'pending/human'}, 'actor': a, 'created_at': '2026-01-01T00:00:00Z'},
                              {'event': 'unlabeled', 'label': {'name': 'pending/human'}, 'actor': a, 'created_at': '2026-01-01T00:00:00Z'}])
json.dump(e, open('events.json', 'w'))
PY"
tick
chk "第 1 轮：只写了加 Done、之后整轮停手（重试队列和关闭清扫都不再碰它）" "$(label_writes 7)/$(handoff 8)/$(mqueued 7)" "1/rec/true"
chk "  → 停手的原因写进日志" "$(grep -c '托管合并交接：issue #7 在 daemon 两次写标签之间有变化' "$W/state/poll.log")" 1
tick
chk "第 2 轮：从头现读再判：摘 pending/PR、交接完成，人摘掉过的提醒不再挂" "$(labels_of 7)/$(handoff 8)/$(mqueued 7)" "Done,autopilot/none/false"
chk "  → 两轮都没有加 pending/human 的请求" "$(n_calls "^gh api -X POST $R/issues/7/labels -f labels\\[\\]=pending/human")" 0

# ── 【6】GitHub 晚一步关 / 不会关 ──
section "【6】合并时 GitHub 还没关掉 issue → 交接等着（零标签写入）；关掉之后收敛"
fresh
ready "Closes #7

$SUMMARY"
tick
chk "合并了；issue 还开着、标签零写入、在重试队列" "$(merged 8)/$(issue_state 7)/$(label_writes 7)/$(mqueued 7)" "1/open/0/true"
jset items.json '.["7"].state = "closed" | .["7"].state_reason = "completed"'; ev 7 closed - loop-bot
tick
chk "关掉之后：Done + pending/human" "$(labels_of 7)/$(mqueued 7)" "Done,autopilot,pending/human/false"

section "【6b】合进的不是默认分支（GitHub 不会关 issue）→ 照旧：issue 留着、翻 pending/human"
fresh
echo develop > "$GD/default_branch"
ready "Closes #7

$SUMMARY"
tick
chk "合并了、交接没记「合并即关」" "$(merged 8)/$(handoff 8)" "1/none"
chk "issue 开着、pending/human + Done、摘 pending/PR" "$(issue_state 7)/$(labels_of 7)" "open/Done,autopilot,pending/human"
chk "说明是「满意就关闭」那一版" "$(comments_with 7 '要人做的：看过之后满意就关闭本 issue')" 1

section "【7b】老的 Refs 交接：发说明之后读到的 issue 状态词不认识 → 这一轮零标签写入、留在重试里；下一轮恢复就收尾"
# GitHub#656 起合并后的交接读不到就停在这一轮、下一轮从头现读（以前的标签重试队列会在同一轮再试一次）
fresh
ready "Refs #7

$SUMMARY"
cat > "$GD/hook_after_POST_issues_7_comments_1" <<'HOOK'
set -e
cd "$(dirname "$0")"
printf '%s' '.state = "weird"' > jq_issues_7
HOOK
tick
chk "第 1 轮：说明发了、issue 零标签写入、交接还在重试里" \
    "$(comments_with 7 'autopilot-merged pr=8 ')/$(label_writes 7)/$(handoff 8)/$(mqueued 7)" "1/0/rec/true"
chk "  → 到达性：不认识的状态词确实读到过" "$(grep -c '状态异常' "$W/state/poll.log" | awk '{print ($1>0)?"seen":"no"}')" "seen"
rm -f "$GD/jq_issues_7"
tick
chk "第 2 轮：issue 开着、pending/human + Done（一个请求）、pending/PR 摘掉，交接完成、说明没重发" \
    "$(label_writes 7)/$(labels_of 7)/$(handoff 8)/$(mqueued 7)/$(comments_with 7 'autopilot-merged pr=8 ')" "2/Done,autopilot,pending/human/none/false/1"

section "【7c】交接记录是哪一种：缺 closes / false → 老交接；true → 合并即关；形状不对 / 读不出 → 判不了"
fresh
mode_of() {   # <state.json 内容>
    printf '%s' "$1" > "$STATE"
    env CODING_AGENT_CONFIG="$CONF" bash -c 'source "$1/_lib.sh" >/dev/null 2>&1; autopilot_handoff_mode 8' _ "$SCRIPTS" 2>/dev/null
}
chk "记录没有 closes 字段" "$(mode_of '{"autopilot":{"handoff":{"8":{"issue":"7","body":""}}}}')" refs
chk "closes 是 false" "$(mode_of '{"autopilot":{"handoff":{"8":{"issue":"7","closes":false}}}}')" refs
chk "closes 是 true" "$(mode_of '{"autopilot":{"handoff":{"8":{"issue":"7","closes":true}}}}')" closes
chk "closes 是别的值" "$(mode_of '{"autopilot":{"handoff":{"8":{"issue":"7","closes":"yes"}}}}')" unknown
chk "记录不是对象" "$(mode_of '{"autopilot":{"handoff":{"8":"x"}}}')" unknown
chk "状态文件读不出" "$(mode_of '{not json')" unknown

# ── 【7】和改动前一致 ──
section "【7】Refs 写法、非托管 PR、人在 pending/human 状态下直接关 issue：清扫的写入与改动前逐字一致"
# 合并路径（#7 / #8 / #30 / #31）GitHub#656 起按新规则交接（Refs 的 issue 上多一条清单评论、托管说明随交接发），
# 不再和改动前比；那部分在 tests/merge-followup.test.sh 测。这里只比关闭清扫（#32）
same_scene() {
    fresh 'LABEL_PENDING_AGENT_EXTRA="pending/agent/05"'
    ready "做了 X。

Refs #7

$SUMMARY"
    mkissue 30 "pending/PR"
    jset items.json '.["31"] = {kind:"pr", state:"closed", merged:true, title:"t", body:"Refs #30", user:{login:"loop-bot"},
            updated_at:"2026-01-01T00:00:00Z", head:{sha:"2222222222222222222222222222222222222222", ref:"feature/issue-30", repo:{full_name:"example/ap"}}, base:{ref:"main"}}'
    jset labels.json '.["31"] = ["pending/review"]'
    mkissue 32 "pending/human,bug" closed
}
run_two() {   # <scripts 目录>：跑两轮，输出两轮里 #32 的写请求、#32 的最终标签和评论
    local s="$1" out="" r
    for r in 1 2; do
        : > "$CALLS"; env CODING_AGENT_CONFIG="$CONF" bash "$s/agent-poll.sh" >/dev/null 2>&1
        out="$out$(grep -E '^gh (api -X (POST|PUT|DELETE|PATCH)|issue comment|pr comment)' "$CALLS" | grep -E 'issues/32(/|$)')"$'\n'
    done
    printf '%s\n%s\n%s\n' "$out" "$(jq -cS '.["32"]' "$GD/labels.json")" "$(jq -cS '(.["32"] // []) | map(.body)' "$GD/comments.json")"
}
if ! compat_skip "直接关闭的清扫与改动前" "$SANDBOX/old" "$REPO_DIR" scripts prompts; then
    same_scene; old_out=$(run_two "$SANDBOX/old/scripts")
    same_scene; new_out=$(run_two "$SCRIPTS")
    chk "两轮里 #32 的写请求、最终标签、评论逐字一致" "$([ "$old_out" = "$new_out" ] && echo same || diff <(echo "$old_out") <(echo "$new_out") | head -8 | tr '\n' ' ')" same
fi
same_scene; tick; tick
chk "到达性 · Refs 写法照旧：合并、issue 开着、pending/human + Done" "$(merged 8)/$(issue_state 7)/$(labels_of 7)" "0/open/Done,autopilot,pending/human"
chk "到达性 · 非托管 PR 的 issue → pending/human + Done，并有一条清单评论" "$(labels_of 30)/$(comments_with 30 'cavil-loop:merge-followup target=30 ')" "Done,pending/human/1"
chk "到达性 · 直接关闭的 issue → Done、pending/human 摘掉" "$(labels_of 32)" "Done,bug"
chk "到达性 · Refs 写法的 PR 确实合并过（第 1 轮）" "$(comments_with 7 'autopilot-merged pr=8 ')" 1

# ── 【8】合并说明的开头：结论和注意事项（GitHub#915）──
CONCL='有效，保留。查库从约 6,000 次降到 1 次。'
FOLLOW='<!-- merge-followup:begin -->
- 谁做：维护者 ｜ 做什么：看周末的数据 ｜ 怎么触发：下周一
<!-- merge-followup:end -->'
with_lead() { printf '%s\n' "${SUMMARY%%$'\n'*}" "$1" "" "${SUMMARY#*$'\n'}"; }   # 开头写进总结段的第一个折叠块之前
note_of() { jq -r '(.["7"] // [])[].body | select(contains("autopilot-merged pr=8 "))' "$GD/comments.json"; }
order() {   # stdin：说明；参数：各段的特征文字 → 每段出现几次、是不是照这个次序
    python3 -c '
import sys
t = sys.stdin.read(); at = [t.find(x) for x in sys.argv[1:]]
print(",".join(str(t.count(x)) for x in sys.argv[1:]), "ordered" if -1 not in at and at == sorted(at) else at)' "$@"
}
section "【8】写了结论和两条注意事项、还有待办 → 标题 → 结论 → 注意事项 → 要人做的 → 待办 → 三个折叠块 → 合并依据，各一次"
fresh; : > "$GD/merge_closes"
ready "Closes #7

$FOLLOW

$(with_lead "$CONCL"$'\n\n⚠️ 只统计了工作日。\n\n⚠️ 旧数据没补。')"
tick
chk "合并了、说明一条" "$(merged 8)/$(comments_with 7 'autopilot-merged pr=8 ')" "1/1"
chk "次序和次数" "$(note_of | order '## ✅ 托管：已自动合并 PR #8' "$CONCL" '⚠️ 只统计了工作日。' '⚠️ 旧数据没补。' '要人做的：' \
    '### 合并后还要做的事' '看周末的数据' '<summary>背景</summary>' '<summary>采用的方案</summary>' '<summary>排除的方案和原因</summary>' '<summary>合并依据</summary>')" \
    "1,1,1,1,1,1,1,1,1,1,1 ordered"
chk "标题下面隔一个空行就是结论" "$(note_of | sed -n '/^## ✅/,$p' | sed -n 3p)" "$CONCL"
tick; tick
chk "之后两轮不重发" "$(comments_with 7 'autopilot-merged pr=8 ')" 1

section "【8b】只写结论 → 结论后面直接是「要人做的」，没有多出来的 ⚠️"
fresh; : > "$GD/merge_closes"
ready "Closes #7

$(with_lead "$CONCL")"
tick
chk "标题、空行、结论、空行、要人做的；没有 ⚠️" "$(note_of | sed -n '/^## ✅/,$p' | sed -n '2,5p' | sed 's/^要人做的：.*/要人做的/' | tr '\n' '|')$(note_of | grep -c '⚠️')" "|$CONCL||要人做的|0"

section "【8c】没有合格的结论 → 照常合并，说明和指纹与改动前逐字相同"
# 合并时刻进说明、也进指纹：固定下来，新旧两边才能逐字比
lead_scene() { fresh; : > "$GD/merge_closes"; ready "Closes #7

$FOLLOW

$1"
    hook hook_after_PUT_pulls_8_merge "jq '.[\"8\"].merged_at = \"2026-06-02T00:00:00Z\"' items.json > items.tmp && mv items.tmp items.json"; }
lead_out() { env CODING_AGENT_CONFIG="$CONF" bash "$1/agent-poll.sh" >/dev/null 2>&1; note_of; jq -r '.merge_followup.targets["7"].fp' "$STATE"; }
lead_same() {   # <说明> <总结段> <必须出现的文字>
    local n old=""
    if ! compat_skip "合并说明与改动前（$1）" "$SANDBOX/old" "$REPO_DIR" scripts prompts; then
        # 旧的那一边在自己的目录里同时跑
        ( W="$SANDBOX/run-old"; lead_scene "$2"; lead_out "$SANDBOX/old/scripts" > "$SANDBOX/old.note" ) & old=$!
    fi
    lead_scene "$2"; n=$(lead_out "$SCRIPTS")
    chk "$1：说明发出、文字没丢、待办在「要人做的」之后" "$(printf '%s' "$n" | order '要人做的：' '看周末的数据' "$3")" "1,1,1 ordered"
    chk "  → 没存结论这一项" "$(jq -c '.merge_followup.prs["8"].ap | has("conclusion")' "$STATE")" false
    [ -n "$old" ] || return 0
    wait "$old"
    chk "  → 与改动前逐字相同（含指纹）" "$(printf '%s\n' "$n" | diff "$SANDBOX/old.note" - >/dev/null && echo same || printf '%s\n' "$n" | diff "$SANDBOX/old.note" - | head -6 | tr '\n' ' ')" same
}
lead_same "总结段没写结论" "$SUMMARY" '合并即关、挂提醒。'
lead_same "正文没有总结段" "没有总结段。" '的正文里没有总结段'
lead_same "结论里有没关上的注释" "$(with_lead "$CONCL <!-- 没关上")" "$CONCL"
lead_same "结论里有没关上的代码块" "$(with_lead "$CONCL"$'\n\n```\n没关上')" "$CONCL"

echo
echo "正式版：$pass 通过 / $fail 失败"
compat_summary
report_counts "$pass" "$fail"
[ "$fail" -eq 0 ]

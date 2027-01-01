#!/usr/bin/env bash
# kind: e2e
# parts: 2
# 派工先认领、再交任务（GitHub#700）。
#
# 跑法：bash tests/dispatch-claim.test.sh     （第 1 份是 ①–⑦，约 1.5 分钟；第 2 份是 ⑧⑨，约 2.5 分钟）
# 依赖：bash、jq、python3、git。不碰网络：常驻假 GitHub（tests/lib/fake_github.py，按状态回答、记下每次调用）
# + 假 tmux（记下送任务 / 起程序，和假 GitHub 的调用写进同一条时间线），HOME 指向临时目录；
# 派工脚本、轮询主程序都是真脚本。
#
# 以前三个派工脚本先把任务交给 worker、之后才翻 doing/agent：worker 一拿到任务就读状态，读到
# 「一个流程标签都没有」或还没摘的 pending/agent，就判定本次派工不持有条目、停下（GigleStudyBuddy#494）。
# 这里断言的是先后和结果，不是源码：
#   ① 认领（加 doing/agent、摘触发标签、读回）全部发生在送任务 / 起程序之前；送任务之后没有标签写入
#   ② 送任务那一刻跑真实的状态读取脚本，输出 holding yes；worker 秒交回下一轮不会被 daemon 盖掉
#   ③ 正常复审（pending/review）、挂着等前置标签又被打了派工标签的，照常认领、交任务；打开的 issue 上的 Done
#     随认领摘掉，PR 上的不动（GitHub#854）
#   ④ 认领前人已撤回 / 关闭 / PR 变了 → 78，什么都不写；读不到 → 77，什么都不写
#   ⑤ 认领只做成一部分 → 复原成原样、读回一致 → 1；复原前人改了 → 78；读回读不到 → 77
#   ⑥ 交任务开始后起程序报错 → 77，doing/agent 留着
#   ⑦ 真实轮询主程序：失败次数到上限减一时，77 / 78 不留言、不写标签、计数不动；确定失败（1）照旧转人工
#   ⑧ 真实轮询主程序：查不清远端有没有任务分支 → 第一次就转人工，什么都不建、不再自动试；人恢复后接着远端那份做
#   ⑨ 同上，但暂停只做成一半（加标签被拒、留言回执丢了、被杀、读不到、条目被人改了、本机存不下记录、记录坏了）
#     → 下一轮就算网络好了也不派，只把暂停做完、不重复留言；交到人手上之后人重新挂派工标签才派
set -uo pipefail
# shellcheck source=lib/report.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/report.sh"
# shellcheck source=lib/parts.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/parts.sh"

TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(dirname "$TEST_DIR")"

SANDBOX=$(mktemp -d)
trap '[ -n "${KEEP_SANDBOX:-}" ] && echo "SANDBOX=$SANDBOX" || rm -rf "$SANDBOX"' EXIT
mkdir -p "$SANDBOX/bin" "$SANDBOX/home"
export HOME="$SANDBOX/home"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 TZ=UTC
unset CODING_AGENT_RELEASE_ROOT LABEL_AUTOPILOT LABEL_PENDING_BLOCKED GH_TOKEN WRITE_GH_TOKEN GITHUB_TOKEN POLL_FAKE_NOW
unset DISPATCH_AUTOPILOT DISPATCH_AUTOPILOT_ISSUE DISPATCH_AUTOPILOT_PR DISPATCH_PROMPT_KIND DISPATCH_PENDING_AGENT_LABEL
unset DISPATCH_CLAIM_SOURCE DISPATCH_PR_BASE DISPATCH_PR_HEAD DISPATCH_PR_SOURCE DISPATCH_STUCK_RELEASE
export FAKE_GH_LISTS=1 FAKE_GH_REPO="example/dc"

bash "$TEST_DIR/lib/fake_gh_client.sh" install "$SANDBOX/bin/gh" python3 "$TEST_DIR/lib/fake_github.py"
# 假 tmux：会话名单在 $FAKE_TMUX_DIR/live；每个动作记进假 GitHub 的 calls.log（同一条时间线）。
#   paste-buffer      = 往会话里送任务；之后画面变成「在忙」，注入判成功
#   send-keys Enter   = 提交；有 $FAKE_TMUX_DIR/on_enter 就跑它（模拟 worker 一拿到任务就干的事）
#   new-session       = 起程序；有 $FAKE_TMUX_DIR/fail_new 就报错
cat > "$SANDBOX/bin/tmux" <<'SH'
#!/usr/bin/env bash
d="${FAKE_TMUX_DIR:?}"
# 起 worker 前的 agent 命令检查（GitHub#731）开的检查会话：假 tmux 起不了，检查按「不知道」照常往下走；
# 不记进调用记录，「起程序」的计数只算 worker 本身（检查在 tests/agent-bin-check.test.sh 测）
[[ "$*" == *" -s cavil-bincheck-"* ]] && exit 1
printf 'tmux %s\n' "$*" >> "$FAKE_GH_DIR/calls.log"
tgt=""; prev=""
for a in "$@"; do [ "$prev" = -t ] || [ "$prev" = -s ] && tgt="${a#=}"; prev="$a"; done
tgt="${tgt%%:*}"
case "$1" in
    has-session) grep -qxF -- "$tgt" "$d/live" 2>/dev/null; exit $? ;;
    new-session)
        [ -e "$d/fail_new" ] && exit 1
        echo "$tgt" >> "$d/live"; exit 0 ;;
    ls|list-sessions) [ -s "$d/live" ] && cat "$d/live"; exit 0 ;;
    show-options) exit 0 ;;
    capture-pane) [ -e "$d/busy" ] && echo "✻ Working… (esc to interrupt)"; exit 0 ;;
    paste-buffer) [ -e "$d/no_paste" ] && exit 1; : > "$d/busy"; exit 0 ;;
    kill-session) grep -vxF -- "$tgt" "$d/live" > "$d/live.t"; mv "$d/live.t" "$d/live"; exit 0 ;;
    send-keys)
        case " $* " in *" Enter "*) [ -e "$d/on_enter" ] && bash "$d/on_enter" ;; esac
        exit 0 ;;
esac
exit 0
SH
printf '#!/usr/bin/env bash\nexit 0\n' > "$SANDBOX/bin/claude"
chmod +x "$SANDBOX/bin/gh" "$SANDBOX/bin/tmux" "$SANDBOX/bin/claude"

pass=0; fail=0
chk() {
    if [ "$2" = "$3" ]; then echo "  ✅ $1"; pass=$((pass+1))
    else echo "  ❌ $1 (期望 [$3]，实得 [$2])"; fail=$((fail+1)); fi
}

git init -q --bare -b main "$SANDBOX/origin.git"
git clone -q "$SANDBOX/origin.git" "$SANDBOX/seed" 2>/dev/null
(cd "$SANDBOX/seed" && git -c user.email=t@x -c user.name=t commit -q --allow-empty -m init && git push -q origin HEAD:main \
    && git -c user.email=t@x -c user.name=t commit -q --allow-empty -m "pr work" && git push -q origin "HEAD:refs/pull/40/head") >/dev/null 2>&1

W="$SANDBOX/w"; GD="$W/gh"; CONF="$W/cavil-loop.config"; CALLS="$GD/calls.log"; TD="$W/tmux"
R="repos/example/dc"
HEAD_SHA="1111111111111111111111111111111111111111"
export FAKE_GH_DIR="$GD" FAKE_TMUX_DIR="$TD"

# 一套全新的环境。$1 = 追加进配置的行
fresh() {
    rm -rf "$W"; mkdir -p "$W/state" "$W/wt" "$GD" "$TD"
    git clone -q "$SANDBOX/origin.git" "$W/project" 2>/dev/null
    cat > "$CONF" <<CONF
REPO="example/dc"
PROJECT_ROOT="$W/project"
WORKTREE_BASE="$W/wt"
STATE_DIR="$W/state"
TMUX_PREFIX="dctest"
BRANCH_PREFIX="feature/issue-"
SESSION_NAME_PREFIX="issue"
LABEL_PENDING_AGENT="pending/agent"
LABEL_PENDING_HUMAN="pending/human"
LABEL_PENDING_PR="pending/PR"
LABEL_PENDING_REVIEW="pending/review"
LABEL_PENDING_BLOCKED="pending/blocked"
LABEL_AGENT_DOING="doing/agent"
LABEL_DONE="Done"
LABEL_AUTOPILOT=""
POST_MERGE_RETROSPECTIVE=false
PENDING_HUMAN_CONFLICT_CHECK=false
POLL_BACKOFF_LADDER=""
PRICE_AUTO_FETCH=0
MAX_CONCURRENT_WORKERS=3
DISPATCH_MAX_RETRIES=3
AGENT_TRUST_PROMPT_WAIT_SECS=1
INJECT_STATE_WAIT_SECS=0
WORKER_SECRET_ENV=""
ENABLE_ROUND_LOG=false
AUTO_ASSIGN_REQUESTER=false
PATH="$SANDBOX/bin:\$PATH"
GH_TOKEN="fake-token-for-test"
${1:-}
CONF
    chmod 600 "$CONF"
    echo '{}' > "$GD/events.json"; echo '{}' > "$GD/perms.json"; echo loop-bot > "$GD/me"
    echo '{}' > "$GD/items.json"; echo '{}' > "$GD/labels.json"; echo '{}' > "$GD/comments.json"
    echo '{"cleaned_prs":[],"cleaned_issues":[]}' > "$W/state/state.json"
    : > "$CALLS"; : > "$TD/live"
}
mkissue() {   # <编号> <标签逗号串> [state]
    local t; t=$(mktemp)
    jq --arg n "$1" --arg s "${3:-open}" '.[$n] = {kind:"issue", state:$s, title:"t", body:"b", user:{login:"maint"},
        updated_at:"2026-01-01T00:00:00Z"}' "$GD/items.json" > "$t" && mv "$t" "$GD/items.json"
    setlabels "$1" "$2"
}
mkpr() {   # <编号> <标签逗号串> [merged]
    local t; t=$(mktemp)
    jq --arg n "$1" --arg sha "$HEAD_SHA" --argjson m "${3:-false}" '.[$n] = {kind:"pr", state:(if $m then "closed" else "open" end),
        merged:$m, draft:false, title:"p", body:"x", user:{login:"loop-bot"}, updated_at:"2026-01-01T00:00:00Z",
        head:{sha:$sha, ref:("feature/issue-" + $n), repo:{full_name:"example/dc"}}, base:{ref:"main"}}' "$GD/items.json" > "$t" \
        && mv "$t" "$GD/items.json"
    setlabels "$1" "$2"
}
setlabels() {   # <编号> <标签逗号串>
    local t; t=$(mktemp)
    jq --arg n "$1" --arg l "$2" '.[$n] = ($l | split(",") | map(select(length > 0)))' "$GD/labels.json" > "$t" && mv "$t" "$GD/labels.json"
}
labels_of() { jq -r --arg n "$1" '(.[$n] // []) | sort | join(",")' "$GD/labels.json"; }
live() { echo "dctest-issue$1" >> "$TD/live"; }
# 时间线里第一处匹配的行号（没有 = 0）
at() { grep -n -m1 -E -- "$1" "$CALLS" 2>/dev/null | cut -d: -f1 | grep . || echo 0; }
# 某一行号之后有没有标签写入
label_writes_after() { awk -v n="$1" 'NR > n && /^gh api -X (POST|DELETE) [^ ]*\/labels/' "$CALLS" | wc -l | tr -d ' '; }
label_writes() { grep -cE '^gh api -X (POST|DELETE) [^ ]*/labels' "$CALLS" || true; }
delivered() { grep -cE '^tmux (paste-buffer|new-session)' "$CALLS" || true; }

# 跑一个派工脚本。$1 = 脚本名，其余是它的参数；环境变量里放本次派工的期望（和轮询主程序传的一样）
RC=""
run_dispatch() {
    local s="$1"; shift
    RC=0
    (cd "$W/project" && env CODING_AGENT_CONFIG="$CONF" timeout 120 bash "$REPO_DIR/scripts/$s.sh" "$@" >/dev/null 2>&1) || RC=$?
}

# 真实轮询主程序跑一轮，和读结果的几个小函数（⑦⑧⑨ 用）
poll() { (cd "$W/project" && env CODING_AGENT_CONFIG="$CONF" timeout 180 bash "$REPO_DIR/scripts/agent-poll.sh" >/dev/null 2>&1) || true; }
preset_fail() { mkdir -p "$W/state/dispatch-fail"; echo 2 > "$W/state/dispatch-fail/$1"; }
fails_of() { cat "$W/state/dispatch-fail/$1" 2>/dev/null || echo 0; }
comments_on() { jq -r --arg n "$1" '(.[$n] // []) | length' "$GD/comments.json"; }
poll_case() {   # <说明> <键> <编号> <期望标签>
    poll
    chk "$1：没有留言" "$(comments_on "$3")" 0
    chk "$1：失败次数不变" "$(fails_of "$2")" 2
    chk "$1：标签" "$(labels_of "$3")" "$4"
}

if part_on 1; then
echo "── ① 先认领、再送任务（issue 新评论，往活着的会话里送）──"
fresh; mkissue 11 "pending/agent"; live 11
DISPATCH_PENDING_AGENT_LABEL=pending/agent DISPATCH_CLAIM_SOURCE=label run_dispatch dispatch-issue-comment 11 0
chk "退出 0（已送出）" "$RC" 0
chk "标签只剩 doing/agent" "$(labels_of 11)" "doing/agent"
add=$(at "^gh api -X POST $R/issues/11/labels"); del=$(at "^gh api -X DELETE $R/issues/11/labels/pending%2Fagent"); paste=$(at '^tmux paste-buffer')
chk "到达性 · 加 doing/agent、摘 pending/agent、送任务都发生了" "$([ "$add" -gt 0 ] && [ "$del" -gt 0 ] && [ "$paste" -gt 0 ] && echo yes)" yes
chk "加 doing/agent 在摘触发标签之前" "$([ "$add" -lt "$del" ] && echo yes)" yes
chk "认领在送任务之前" "$([ "$del" -lt "$paste" ] && echo yes)" yes
chk "送任务之后没有任何标签写入" "$(label_writes_after "$paste")" 0

echo "── ② 送任务那一刻 worker 读状态：真实的状态读取脚本 ──"
fresh; mkissue 12 "pending/agent"; live 12
cat > "$TD/on_enter" <<EOF
env CODING_AGENT_CONFIG="$CONF" bash "$REPO_DIR/scripts/feedback-fingerprint.sh" snapshot 12 2>/dev/null | grep -E '^(holding|write) ' > "$TD/worker-saw"
EOF
DISPATCH_PENDING_AGENT_LABEL=pending/agent DISPATCH_CLAIM_SOURCE=label run_dispatch dispatch-issue-comment 12 0
chk "退出 0" "$RC" 0
chk "worker 一拿到任务就读：持有条目" "$(grep '^holding' "$TD/worker-saw" 2>/dev/null)" "holding yes"
chk "worker 一拿到任务就读：可以写" "$(grep -c '^write ok' "$TD/worker-saw" 2>/dev/null)" 1

echo "── ② worker 秒答、立刻交回下一轮：daemon 不覆盖 ──"
fresh; mkissue 13 "pending/agent"; live 13
cat > "$TD/on_enter" <<EOF
env CODING_AGENT_CONFIG="$CONF" bash -c 'gh api -X POST $R/issues/13/labels -f "labels[]=pending/review" >/dev/null; gh api -X DELETE $R/issues/13/labels/doing%2Fagent >/dev/null'
EOF
DISPATCH_PENDING_AGENT_LABEL=pending/agent DISPATCH_CLAIM_SOURCE=label run_dispatch dispatch-issue-comment 13 0
chk "退出 0" "$RC" 0
chk "条目停在 worker 交回的 pending/review" "$(labels_of 13)" "pending/review"

echo "── ③ 正常复审 / 等前置期间又被打了派工标签：照常认领、交任务 ──"
fresh; mkissue 14 "pending/review"; live 14
DISPATCH_PENDING_AGENT_LABEL=pending/review DISPATCH_CLAIM_SOURCE=label run_dispatch dispatch-issue-comment 14 0
chk "issue · pending/review 派工：退出 0" "$RC" 0
chk "issue · pending/review 换成 doing/agent" "$(labels_of 14)" "doing/agent"
chk "issue · 任务送出去了" "$(delivered)" 1
fresh; mkpr 40 "pending/review"; live 40
DISPATCH_PENDING_AGENT_LABEL=pending/review DISPATCH_CLAIM_SOURCE=label DISPATCH_PR_BASE=main DISPATCH_PR_HEAD="$HEAD_SHA" \
    DISPATCH_PR_SOURCE=example/dc run_dispatch dispatch-pr-comment 40 feature/issue-40 0
chk "PR · pending/review 派工：退出 0" "$RC" 0
chk "PR · pending/review 换成 doing/agent" "$(labels_of 40)" "doing/agent"
chk "PR · 任务送出去了" "$(delivered)" 1
chk "PR · 认领在送任务之前" "$([ "$(at "^gh api -X DELETE $R/issues/40/labels/pending%2Freview")" -lt "$(at '^tmux paste-buffer')" ] && echo yes)" yes
fresh; mkissue 15 "pending/agent,pending/blocked"; live 15
DISPATCH_PENDING_AGENT_LABEL=pending/agent DISPATCH_CLAIM_SOURCE=label run_dispatch dispatch-issue-comment 15 0
chk "等前置标签 + 派工标签：退出 0" "$RC" 0
chk "等前置标签一并摘掉" "$(labels_of 15)" "doing/agent"
fresh; mkissue 16 "autopilot"; live 16
DISPATCH_PENDING_AGENT_LABEL=pending/agent DISPATCH_CLAIM_SOURCE=autopilot run_dispatch dispatch-issue-comment 16 0
chk "只挂托管标签的（当作派工标签派）：托管关着时认领前就撤回 → 78" "$RC" 78
fresh 'LABEL_AUTOPILOT="autopilot"'; mkissue 16 "autopilot"; live 16
DISPATCH_PENDING_AGENT_LABEL=pending/agent DISPATCH_CLAIM_SOURCE=autopilot run_dispatch dispatch-issue-comment 16 0
chk "只挂托管标签的：照常认领、交任务（退出 0）" "$RC" 0
chk "只挂托管标签的：托管标签留着、加上 doing/agent" "$(labels_of 16)" "autopilot,doing/agent"
fresh; mkissue 17 ""; live 17
DISPATCH_CLAIM_SOURCE=free run_dispatch dispatch-issue-comment 17 0
chk "greedy 兜底派的（没有标签）：退出 0" "$RC" 0
chk "greedy 兜底派的：加上 doing/agent" "$(labels_of 17)" "doing/agent"

echo "── ③b 打开的 issue 上的 Done 随认领摘掉，PR 上的不动（GitHub#854）──"
fresh; mkissue 18 "pending/agent,Done"; live 18
DISPATCH_PENDING_AGENT_LABEL=pending/agent DISPATCH_CLAIM_SOURCE=label run_dispatch dispatch-issue-comment 18 0
chk "issue · 退出 0，Done 和派工标签一起摘、只剩 doing/agent" "$RC/$(labels_of 18)" "0/doing/agent"
chk "issue · 确实发了摘 Done 的请求，且在送任务之前" \
    "$(d=$(at "^gh api -X DELETE $R/issues/18/labels/Done"); [ "$d" -gt 0 ] && [ "$d" -lt "$(at '^tmux paste-buffer')" ] && echo yes)" yes
fresh; mkpr 49 "pending/agent,Done"; live 49
DISPATCH_PENDING_AGENT_LABEL=pending/agent DISPATCH_CLAIM_SOURCE=label DISPATCH_PR_BASE=main DISPATCH_PR_HEAD="$HEAD_SHA" \
    DISPATCH_PR_SOURCE=example/dc run_dispatch dispatch-pr-comment 49 feature/issue-49 0
chk "PR 对照 · 退出 0、任务送出，Done 不动" "$RC/$(delivered)/$(labels_of 49)" "0/1/Done,doing/agent"
chk "PR 对照 · 没有摘 Done 的请求" "$(grep -c "^gh api -X DELETE $R/issues/49/labels/Done" "$CALLS")" 0
fresh; mkissue 19 "pending/agent,Done"; live 19
printf 'touch "%s/F_delete_labels"\n' "$GD" > "$GD/hook_DELETE_issues_19_labels_2"
printf 'rm -f "%s/F_delete_labels"\n' "$GD" > "$GD/hook_DELETE_issues_19_labels_3"
DISPATCH_PENDING_AGENT_LABEL=pending/agent DISPATCH_CLAIM_SOURCE=label run_dispatch dispatch-issue-comment 19 0
chk "摘 Done 失败（只做成一半）：复原成认领前的样子，退出 1" "$RC/$(labels_of 19)/$(delivered)" "1/Done,pending/agent/0"

echo "── ④ 认领前：人已撤回 / 关闭 / PR 变了 → 78；读不到 → 77。都什么都不写 ──"
pre_case() {   # <说明> <期望退出码> <脚本> <参数…>（条目已经造好）
    local what="$1" want="$2"; shift 2
    run_dispatch "$@"
    chk "$what：退出 $want" "$RC" "$want"
    chk "$what：没有标签写入" "$(label_writes)" 0
    chk "$what：没有送任务 / 起程序" "$(delivered)" 0
}
fresh; mkissue 21 "pending/agent" closed; live 21
DISPATCH_PENDING_AGENT_LABEL=pending/agent DISPATCH_CLAIM_SOURCE=label pre_case "issue 已关闭" 78 dispatch-issue-comment 21 0
fresh; mkissue 22 ""; live 22
DISPATCH_PENDING_AGENT_LABEL=pending/agent DISPATCH_CLAIM_SOURCE=label pre_case "人已摘掉派工标签" 78 dispatch-issue-comment 22 0
fresh; mkissue 23 "pending/human"; live 23
DISPATCH_CLAIM_SOURCE=free pre_case "greedy：人打上了挡工标签" 78 dispatch-issue-comment 23 0
fresh; mkpr 41 "pending/agent" true; live 41
DISPATCH_PENDING_AGENT_LABEL=pending/agent DISPATCH_CLAIM_SOURCE=label DISPATCH_PR_BASE=main DISPATCH_PR_HEAD="$HEAD_SHA" \
    pre_case "PR 已合并" 78 dispatch-pr-comment 41 feature/issue-41 0
fresh; mkpr 42 "pending/agent"; live 42
DISPATCH_PENDING_AGENT_LABEL=pending/agent DISPATCH_CLAIM_SOURCE=label DISPATCH_PR_BASE=main DISPATCH_PR_HEAD=2222222222222222222222222222222222222222 \
    pre_case "PR 有了新提交" 78 dispatch-pr-comment 42 feature/issue-42 0
fresh; mkpr 43 "pending/agent"; live 43
DISPATCH_PENDING_AGENT_LABEL=pending/agent DISPATCH_CLAIM_SOURCE=label DISPATCH_PR_BASE=release DISPATCH_PR_HEAD="$HEAD_SHA" \
    pre_case "PR 换了目标分支" 78 dispatch-pr-comment 43 feature/issue-43 0
PRX=(DISPATCH_PENDING_AGENT_LABEL=pending/agent DISPATCH_CLAIM_SOURCE=label DISPATCH_PR_BASE=main DISPATCH_PR_HEAD="$HEAD_SHA" DISPATCH_PR_SOURCE=example/dc)
# PR 详情读到的样子不对：轮询主程序派工时的完整参数，只改 PR 详情（条目接口照常说开着）
pr_case() {   # <说明> <期望退出码> <PR 编号> <PR 详情上套的 jq>
    fresh; mkpr "$3" "pending/agent"; live "$3"
    echo "$4" > "$GD/jq_pulls_$3"
    RC=0
    (cd "$W/project" && env "${PRX[@]}" CODING_AGENT_CONFIG="$CONF" timeout 120 \
        bash "$REPO_DIR/scripts/dispatch-pr-comment.sh" "$3" "feature/issue-$3" 0 >/dev/null 2>&1) || RC=$?
    chk "$1：退出 $2，没有标签写入、没有送任务" "$RC/$(label_writes)/$(delivered)" "$2/0/0"
}
fresh; mkpr 44 "pending/agent"; live 44
RC=0; (cd "$W/project" && env "${PRX[@]}" CODING_AGENT_CONFIG="$CONF" timeout 120 bash "$REPO_DIR/scripts/dispatch-pr-comment.sh" 44 feature/issue-44 0 >/dev/null 2>&1) || RC=$?
chk "PR 正例对照：退出 0、认领并送出任务" "$RC/$(labels_of 44)/$(delivered)" "0/doing/agent/1"
pr_case "条目接口说开着、PR 详情说已关闭" 78 45 '.state = "closed"'
pr_case "PR 详情的状态是不认识的值" 77 46 '.state = "unexpected"'
pr_case "PR 详情缺状态字段" 77 47 'del(.state)'
pr_case "PR 详情缺来源仓库字段" 77 48 'del(.head.repo)'
pr_case "PR 详情缺目标分支" 77 49 'del(.base.ref)'
fresh; mkpr 50 "pending/agent"; live 50
RC=0; (cd "$W/project" && env DISPATCH_PENDING_AGENT_LABEL=pending/agent DISPATCH_CLAIM_SOURCE=label DISPATCH_PR_BASE=main DISPATCH_PR_SOURCE=example/dc \
    CODING_AGENT_CONFIG="$CONF" timeout 120 bash "$REPO_DIR/scripts/dispatch-pr-comment.sh" 50 feature/issue-50 0 >/dev/null 2>&1) || RC=$?
chk "轮询主程序派工却没传 PR 最新提交（依据不全）：退出 77，不写、不送" "$RC/$(label_writes)/$(delivered)" "77/0/0"
fresh; mkpr 51 "pending/agent"; live 51
# 来源仓库被删（GitHub 给 head.repo = null）是已知状态：派工时快照里也是空，照常派
echo '.head.repo = null' > "$GD/jq_pulls_51"
RC=0; (cd "$W/project" && env DISPATCH_PENDING_AGENT_LABEL=pending/agent DISPATCH_CLAIM_SOURCE=label DISPATCH_PR_BASE=main DISPATCH_PR_HEAD="$HEAD_SHA" DISPATCH_PR_SOURCE= \
    CODING_AGENT_CONFIG="$CONF" timeout 120 bash "$REPO_DIR/scripts/dispatch-pr-comment.sh" 51 feature/issue-51 0 >/dev/null 2>&1) || RC=$?
chk "来源仓库已删（详情里是 null、派工依据也是空）：照常认领送出" "$RC/$(labels_of 51)/$(delivered)" "0/doing/agent/1"
fresh; mkissue 24 "pending/agent"; live 24; touch "$GD/F_issues_24"
DISPATCH_PENDING_AGENT_LABEL=pending/agent DISPATCH_CLAIM_SOURCE=label pre_case "认领前读不到条目" 77 dispatch-issue-comment 24 0
fresh; mkissue 25 "pending/agent"; live 25; echo 'del(.labels)' > "$GD/jq_issues_25"
DISPATCH_PENDING_AGENT_LABEL=pending/agent DISPATCH_CLAIM_SOURCE=label pre_case "认领前读到的条目缺标签字段" 77 dispatch-issue-comment 25 0

echo "── ⑤ 认领只做成一部分 / 认领期间被人改了 ──"
fresh; mkissue 31 "pending/agent"; live 31
mkdir -p "$GD/F_post_label_doing"; touch "$GD/F_post_label_doing/agent"
DISPATCH_PENDING_AGENT_LABEL=pending/agent DISPATCH_CLAIM_SOURCE=label run_dispatch dispatch-issue-comment 31 0
chk "加 doing/agent 失败：退出 1（确定失败）" "$RC" 1
chk "加 doing/agent 失败：条目原样" "$(labels_of 31)" "pending/agent"
chk "加 doing/agent 失败：没有摘标签" "$(grep -cE "^gh api -X DELETE $R/issues/31/labels" "$CALLS")" 0
chk "加 doing/agent 失败：没有送任务" "$(delivered)" 0

fresh; mkissue 32 "pending/agent"; live 32
touch "$GD/F_delete_labels"; printf 'rm -f "%s/F_delete_labels"\n' "$GD" > "$GD/hook_DELETE_issues_32_labels_2"
DISPATCH_PENDING_AGENT_LABEL=pending/agent DISPATCH_CLAIM_SOURCE=label run_dispatch dispatch-issue-comment 32 0
chk "摘触发标签失败（只做成一半）：退出 1" "$RC" 1
chk "复原成认领前的样子" "$(labels_of 32)" "pending/agent"
chk "到达性 · 复原确实摘了 doing/agent" "$(grep -cE "^gh api -X DELETE $R/issues/32/labels/doing%2Fagent" "$CALLS")" 1
chk "只做成一半：没有送任务" "$(delivered)" 0

fresh; mkissue 33 "pending/agent"; live 33
touch "$GD/F_delete_labels"
# 摘触发标签（失败）之后、复原之前，人打上了 pending/human：读回是第 c+1 次读条目，复原前的核对是第 c+2 次
cat > "$GD/human_adds_33" <<EOF
jq '.["33"] += ["pending/human"]' "$GD/labels.json" > "$GD/l.tmp" && mv "$GD/l.tmp" "$GD/labels.json"
EOF
cat > "$GD/hook_DELETE_issues_33_labels_1" <<EOF
c=\$(cat "$GD/count_issues_33" 2>/dev/null || echo 0)
cp "$GD/human_adds_33" "$GD/hook_issues_33_\$((c + 2))"
EOF
DISPATCH_PENDING_AGENT_LABEL=pending/agent DISPATCH_CLAIM_SOURCE=label run_dispatch dispatch-issue-comment 33 0
chk "只做成一半、复原前人打上了 pending/human：退出 78" "$RC" 78
chk "到达性 · 人的标签确实打上了" "$(labels_of 33 | grep -c 'pending/human')" 1
chk "不复原：doing/agent 没被 daemon 摘掉" "$(grep -cE "^gh api -X DELETE $R/issues/33/labels/doing%2Fagent" "$CALLS")" 0
chk "不复原：没往回加派工标签" "$(grep -cE "^gh api -X POST $R/issues/33/labels" "$CALLS")" 1

fresh; mkissue 34 "pending/agent"; live 34
# 加上 doing/agent 之后、摘派工标签之前，人关了条目：之后一个写请求都不发
printf 'jq ".[\\"34\\"].state = \\"closed\\"" "%s/items.json" > "%s/i.tmp" && mv "%s/i.tmp" "%s/items.json"\n' "$GD" "$GD" "$GD" "$GD" \
    > "$GD/hook_after_POST_issues_34_labels_1"
DISPATCH_PENDING_AGENT_LABEL=pending/agent DISPATCH_CLAIM_SOURCE=label run_dispatch dispatch-issue-comment 34 0
chk "加上 doing/agent 后人关了条目：退出 78" "$RC" 78
chk "加上 doing/agent 后人关了条目：没有送任务" "$(delivered)" 0
chk "加上 doing/agent 后人关了条目：只发过加 doing/agent 那一次写，没再摘派工标签" \
    "$(label_writes)/$(grep -cE "^gh api -X DELETE $R/issues/34/labels" "$CALLS")" "1/0"
fresh; mkissue 36 "pending/agent"; live 36
# 同样的位置，人改的是标签（打上 pending/human）
printf 'jq ".[\\"36\\"] += [\\"pending/human\\"]" "%s/labels.json" > "%s/l.tmp" && mv "%s/l.tmp" "%s/labels.json"\n' "$GD" "$GD" "$GD" "$GD" \
    > "$GD/hook_after_POST_issues_36_labels_1"
DISPATCH_PENDING_AGENT_LABEL=pending/agent DISPATCH_CLAIM_SOURCE=label run_dispatch dispatch-issue-comment 36 0
chk "加上 doing/agent 后人打了 pending/human：退出 78、之后没再写" "$RC/$(label_writes)/$(delivered)" "78/1/0"
fresh; mkissue 37 "pending/agent,pending/blocked"; live 37
# 正例：要摘两个标签时，两次摘之间读回都对得上，照常做完
DISPATCH_PENDING_AGENT_LABEL=pending/agent DISPATCH_CLAIM_SOURCE=label run_dispatch dispatch-issue-comment 37 0
chk "连续三次写（加一个、摘两个）都照常做完" "$RC/$(label_writes)/$(labels_of 37)/$(delivered)" "0/3/doing/agent/1"

fresh; mkissue 38 "pending/agent,pending/blocked"; live 38
# 摘第二个标签失败 → 复原：加回 pending/agent 之后人关了条目 → 复原停下，doing/agent 不再摘
printf ': > "%s/F_delete_labels"\n' "$GD" > "$GD/hook_DELETE_issues_38_labels_2"
printf 'rm -f "%s/F_delete_labels"; jq ".[\\"38\\"].state = \\"closed\\"" "%s/items.json" > "%s/i.tmp" && mv "%s/i.tmp" "%s/items.json"\n' "$GD" "$GD" "$GD" "$GD" "$GD" \
    > "$GD/hook_after_POST_issues_38_labels_2"
DISPATCH_PENDING_AGENT_LABEL=pending/agent DISPATCH_CLAIM_SOURCE=label run_dispatch dispatch-issue-comment 38 0
chk "复原途中人关了条目：退出 78" "$RC" 78
chk "到达性 · 复原确实开始了（加回过 pending/agent）" "$(grep -cE "^gh api -X POST $R/issues/38/labels -f labels\[\]=pending/agent" "$CALLS")" 1
chk "复原途中人关了条目：之后没再摘 doing/agent、没送任务" "$(grep -cE "^gh api -X DELETE $R/issues/38/labels/doing%2Fagent" "$CALLS")/$(delivered)" "0/0"
fresh; mkissue 35 "pending/agent"; live 35
printf "echo 'del(.labels)' > '%s/jq_issues_35'\n" "$GD" > "$GD/hook_DELETE_issues_35_labels_1"
DISPATCH_PENDING_AGENT_LABEL=pending/agent DISPATCH_CLAIM_SOURCE=label run_dispatch dispatch-issue-comment 35 0
chk "认领后读不回：退出 77" "$RC" 77
chk "认领后读不回：没有送任务" "$(delivered)" 0
chk "认领后读不回：之后不再写" "$(label_writes)" 2

echo "── ⑥ 交任务开始后起程序报错 → 结果不明（77），不写标签 ──"
fresh; mkissue 51 "pending/agent"; touch "$TD/fail_new"
DISPATCH_PENDING_AGENT_LABEL=pending/agent DISPATCH_CLAIM_SOURCE=label run_dispatch dispatch-new-issue 51
chk "起程序报错：退出 77" "$RC" 77
chk "doing/agent 留着（交给自愈）" "$(labels_of 51)" "doing/agent"
chk "到达性 · 确实试过起程序" "$(grep -c '^tmux new-session' "$CALLS")" 1
chk "认领在起程序之前" "$([ "$(at "^gh api -X DELETE $R/issues/51/labels/pending%2Fagent")" -lt "$(at '^tmux new-session')" ] && echo yes)" yes
chk "起程序之后没有标签写入" "$(label_writes_after "$(at '^tmux new-session')")" 0

echo "── ⑦ 真实轮询主程序：失败次数到上限减一 ──"
# 先确认预置的计数文件名和轮询主程序用的一致：确定失败（复原成功 → 1）照旧计数、满次转人工
fresh; mkissue 61 "pending/agent"; preset_fail issue-61
mkdir -p "$GD/F_post_label_doing"; touch "$GD/F_post_label_doing/agent"
poll
chk "确定失败（新 issue 入口）：照旧转人工" "$(labels_of 61)" "pending/human"
chk "确定失败：留了转人工说明" "$(comments_on 61)" 1
chk "到达性 · 这一轮确实派了它" "$(grep -c "^gh api -X POST $R/issues/61/labels -f labels\[\]=doing/agent" "$CALLS")" 1

fresh; mkissue 67 "pending/agent"; preset_fail issue-67
mkdir -p "$GD/F_post_label_doing"; touch "$GD/F_post_label_doing/agent"
# 确定失败满次转人工：留言之后、翻标签之前，人摘掉了派工标签 → 不再翻标签
printf 'jq ".[\\"67\\"] -= [\\"pending/agent\\"]" "%s/labels.json" > "%s/l.tmp" && mv "%s/l.tmp" "%s/labels.json"\n' "$GD" "$GD" "$GD" "$GD" \
    > "$GD/hook_after_POST_issues_67_comments_1"
poll
chk "满次转人工 · 留言后人摘了派工标签：留言发了，但一个标签都没再写" \
    "$(comments_on 67)/$(grep -cE "^gh api -X (POST|DELETE) $R/issues/67/labels.*(pending/human|pending%2Fagent)" "$CALLS")/$(labels_of 67)" "1/0/"
fresh; mkissue 62 "pending/agent"; preset_fail issue-62; touch "$TD/fail_new"
poll_case "新 issue 入口 · 结果不明（起程序报错）" issue-62 62 "doing/agent"
chk "到达性 · 确实试过起程序" "$(grep -c '^tmux new-session' "$CALLS")" 1

fresh; mkissue 63 "pending/agent"; preset_fail issue-63
printf 'jq ".[\\"63\\"] += [\\"pending/human\\"]" "%s/labels.json" > "%s/l.tmp" && mv "%s/l.tmp" "%s/labels.json"\n' "$GD" "$GD" "$GD" "$GD" \
    > "$GD/hook_POST_issues_63_labels_1"
# 加完 doing/agent 读回就发现了：派工标签没再摘，人加的标签和 doing/agent 都留着，daemon 不再替人改
poll_case "新 issue 入口 · 认领期间人改了标签（78）" issue-63 63 "doing/agent,pending/agent,pending/human"

fresh; mkissue 64 "pending/agent"; preset_fail issue-64; live 64; touch "$GD/F_issues_64"
poll_case "issue 新评论入口 · 认领前读不到（77）" issue-64 64 "pending/agent"
chk "到达性 · 这一轮确实把它派给了评论派工" "$(grep -c "issues/64/comments" "$CALLS" | awk '{print ($1 > 0)}')" 1

fresh; mkissue 65 "pending/agent"; preset_fail issue-65; live 65
printf 'jq ".[\\"65\\"].state = \\"closed\\"" "%s/items.json" > "%s/i.tmp" && mv "%s/i.tmp" "%s/items.json"\n' "$GD" "$GD" "$GD" "$GD" \
    > "$GD/hook_POST_issues_65_labels_1"
poll_case "issue 新评论入口 · 认领期间人关了条目（78）" issue-65 65 "doing/agent,pending/agent"

fresh; mkpr 44 "pending/agent"; preset_fail pr-44; live 44
echo '.head.sha = "3333333333333333333333333333333333333333"' > "$GD/jq_pulls_44"
poll_case "PR 入口 · PR 在派工前有了新提交（78）" pr-44 44 "pending/agent"

fresh; mkpr 45 "pending/agent"; preset_fail pr-45; live 45; touch "$GD/F_pulls_45"
poll_case "PR 入口 · 认领前读不到 PR（77）" pr-45 45 "pending/agent"

fresh; mkissue 66 "pending/agent"; preset_fail issue-66; live 66
poll
chk "已送出：失败次数清零" "$(fails_of issue-66)" 0
chk "已送出：标签是 doing/agent" "$(labels_of 66)" "doing/agent"

fi

if part_on 2; then
echo "── ⑧ 真实轮询主程序：查不清远端有没有任务分支（GitHub#938）──"
# 远端已有一份做了一半的任务分支，本机没见过；只让「问远端有没有它」这一条命令失败
mkdir -p "$SANDBOX/gitbin" || fixture_die "假 git 的目录"
{ printf '#!/usr/bin/env bash\nif [[ " $* " == *" ls-remote "*" refs/heads/feature/issue-"* ]]; then\n    [ ! -e "%s/on_ask" ] || bash "%s/on_ask"; echo "git $*" >> "%s"\n    if [ -e "%s/remote_down" ]; then echo "fatal: injected" >&2; exit 128; fi\nfi\nexec "%s" "$@"\n' \
    "$GD" "$GD" "$CALLS" "$GD" "$(command -v git)" > "$SANDBOX/gitbin/git" && chmod +x "$SANDBOX/gitbin/git"; } || fixture_die "假 git"
fresh "PATH=\"$SANDBOX/gitbin:\$PATH\""; mkissue 71 "pending/agent"; : > "$GD/remote_down"   # 先克隆，再推任务分支：本机没见过它
(cd "$SANDBOX/seed" && git -c user.email=t@x -c user.name=t commit -q --allow-empty -m "half done" && git push -q origin HEAD:refs/heads/feature/issue-71) >/dev/null 2>&1 \
    || fixture_die "远端的任务分支"
task_tip=$(git -C "$SANDBOX/origin.git" rev-parse refs/heads/feature/issue-71) || fixture_die "任务分支的提交号"
asked_of() { grep -c "^git .*ls-remote .*refs/heads/feature/issue-$1\$" "$CALLS"; }
asked() { asked_of 71; }
built() { echo "$([ -e "$W/wt/issue-71" ] && echo dir)/$(git -C "$W/project" branch --list feature/issue-71)/$(grep -c '^tmux new-session' "$CALLS")"; }
poll
chk "第一次就转人工：标签、留言各一次，不计失败" "$(labels_of 71) $(comments_on 71) $(fails_of issue-71)" "pending/human 1 0"
chk "到达性 · 确实问过远端一次" "$(asked)" 1
chk "没有建目录、分支，也没有起会话" "$(built)" "//0"
poll
chk "人没恢复之前不再自动试：没有再问远端，没有再留言" "$(asked) $(comments_on 71) $(labels_of 71)" "1 1 pending/human"
# 人照留言做：先跑里面那条命令（故障修好之后），再换回标签
rm -f "$GD/remote_down"
cmd=$(jq -r '.["71"][0].body' "$GD/comments.json" | grep -oE 'git ls-remote [^`]+' | head -1)
chk "留言里的命令照字面跑：看得到远端那个分支" "$(cd "$W/project" && bash -c "$cmd" 2>&1 | cut -f2)" "refs/heads/feature/issue-71"
setlabels 71 "pending/agent"; poll
chk "恢复后派出去了，从远端任务分支的提交接着做" \
    "$(labels_of 71) $(git -C "$W/wt/issue-71" rev-parse HEAD) $(git -C "$W/wt/issue-71" symbolic-ref HEAD)" "doing/agent $task_tip refs/heads/feature/issue-71"

echo "── ⑨ 真实轮询主程序：暂停只做成一半（GitHub#938）──"
# 一条 pending/agent 的新 issue，远端有它的任务分支、本机没见过，第一轮问不清。$2 = 标签，$3 = 追加的配置
half() {   # <编号> [标签] [配置行]
    fresh "PATH=\"$SANDBOX/gitbin:\$PATH\"
${3:-}"; mkissue "$1" "${2-pending/agent}"; : > "$GD/remote_down"
    git -C "$SANDBOX/origin.git" branch -f "feature/issue-$1" "$task_tip" || fixture_die "远端的任务分支 $1"
    N="$1"; SF="$W/state/state.json"
}
sf_edit() { jq "$@" "$SF" > "$SF.t" && cat "$SF.t" > "$SF" && rm -f "$SF.t" || fixture_die "改状态文件 $*"; }
heal() { rm -rf "$GD/remote_down" "$GD"/F_* "$GD"/jq_*; }           # 网络和 GitHub 全好了
rec() { jq -r --arg n "$N" '(.dispatch_hold // {})[$n] | if . == null then "无记录" else "\(.posted)\(.tries)" end' "$SF" 2>/dev/null || echo 读不出; }
state_of() { echo "$(labels_of "$N") 留言$(comments_on "$N") 起$(grep -c '^tmux new-session' "$CALLS") $([ -e "$W/wt/issue-$N" ] && echo 有目录 || echo 没目录) $(rec)"; }
writes() { grep -cE "^gh api -X (POST|DELETE) $R/issues/$N/" "$CALLS"; }
as_maint() {   # 人在网页上做的标签操作：<DELETE|POST> <标签>
    echo maint > "$GD/me"
    if [ "$1" = POST ]; then "$SANDBOX/bin/gh" api -X POST "$R/issues/$N/labels" -f "labels[]=$2"
    else "$SANDBOX/bin/gh" api -X DELETE "$R/issues/$N/labels/$(printf %s "$2" | jq -sRr @uri)"; fi >/dev/null 2>&1 || fixture_die "人的标签操作 $*"
    echo loop-bot > "$GD/me"
}
confirm() { as_maint DELETE pending/human; as_maint POST pending/agent; }   # 留言第 3 步
plog() { grep -c -- "$1" "$W/state/poll.log"; }
refuse_human_label() { mkdir -p "$GD/F_post_label_pending" && touch "$GD/F_post_label_pending/human"; }
done_="pending/human 留言1 起0 没目录 无记录"        # 交到人手上了
nothing="pending/agent 留言0 起0 没目录"             # 什么都没写、没派
midway="pending/agent 留言1 起0 没目录"              # 停在留言之后
started="doing/agent 留言1 起1 有目录 无记录"

half 81; refuse_human_label; poll
chk "加 pending/human 被拒：留言发了，标签没换，没派" "$(state_of)" "$midway yes1"
heal; poll
chk "下一轮网络和 GitHub 都好了：不派，接着把标签换完，不重复留言" "$(state_of)" "$done_"
poll; chk "之后停着不动" "$(state_of)" "$done_"
confirm; poll
chk "对照 · 人照留言恢复：派出去，接着远端那份做" "$(state_of) $(git -C "$W/wt/issue-81" rev-parse HEAD 2>/dev/null)" "$started $task_tip"

# 没交完之前挂的派工标签不算确认，不管是哪一枚
half 82; refuse_human_label; poll
as_maint DELETE pending/agent; as_maint POST pending/agent; heal; poll
chk "没交完时人摘了又挂同一枚：不派，照样交人" "$(state_of)" "$done_"
confirm; poll; chk "对照 · 交完之后再挂：派" "$(state_of)" "$started"
half 83; refuse_human_label; poll; heal
as_maint POST pending/review; as_maint POST pending/human; poll
chk "没交完时人加了复审和等人标签、原来的派工标签还在：不派，只留等人标签" "$(state_of)" "$done_"
half 84; touch "$GD/F_issues_84"; poll
chk "整个网络都断了（条目也读不到）：什么都没写，记录在" "$(state_of)" "$nothing no0"
as_maint DELETE pending/agent; as_maint POST pending/agent; heal; poll
chk "断网期间人重新挂过：网络恢复后照样先交人，不直接派" "$(state_of)" "$done_"
chk "隔了一轮才发的留言是完整的：原因、命令和三步都在" \
    "$(jq -r '.["84"][0].body' "$GD/comments.json" | grep -cE '^\*\*原因\*\*：.*没问清|^1\. .*git ls-remote origin refs/heads/feature/issue-84`|^2\. 等 daemon .*`pending/human`|^3\. 摘掉 `pending/human`，挂上 `pending/agent`')" 4

half 85; touch "$GD/F_post_comment_lost"; poll
chk "留言回执丢了：留言其实在，标签没换，没派" "$(state_of)" "$midway unknown1"
rm -f "$GD/F_post_comment_lost"; : > "$GD/F_issues_85_comments"; poll
chk "评论读不到：不重发，继续停着" "$(state_of)" "$midway unknown1"
rm -f "$GD/F_issues_85_comments"; cp "$GD/comments.json" "$GD/comments.ok"
for miss in user body id; do
    jq --arg k "$miss" '.["85"][0] |= del(.[$k])' "$GD/comments.ok" > "$GD/comments.json" || fixture_die "去掉评论的 $miss"
    poll; chk "那条留言缺 ${miss}：不知道是不是它，不重发" "$(state_of)" "$midway unknown1"
done
cp "$GD/comments.ok" "$GD/comments.json"; heal; poll
chk "读全了：认出那条留言，只换标签，不发第二条" "$(state_of)" "$done_"

# 轮询进程整组被杀：正在问远端 / 留言生效之后 / 加上 pending/human 之后
poll_killed() {
    (cd "$W/project" && env CODING_AGENT_CONFIG="$CONF" setsid bash -c 'echo $$ > "$1"; exec bash "$2"' _ "$W/poll.pid" "$REPO_DIR/scripts/agent-poll.sh" >/dev/null 2>&1) 2>/dev/null || true
}
for at_step in ask comments labels; do
    half 86
    case "$at_step" in
        ask)      hook="$GD/on_ask"; want="$nothing no0" ;;
        comments) hook="$GD/hook_after_POST_issues_86_comments_1"; want="$midway unknown1" ;;
        labels)   hook="$GD/hook_after_POST_issues_86_labels_1"; want="pending/agent,pending/human 留言1 起0 没目录 yes1" ;;
    esac
    printf ': > "%s/killed"; kill -9 -- "-$(cat "%s/poll.pid")"\n' "$W" "$W" > "$hook"; poll_killed
    chk "做到 ${at_step} 时被杀：停在半途，记录在" "$([ -e "$W/killed" ] && echo killed) $(state_of)" "killed $want"
    rm -f "$hook"; heal; poll
    chk "做到 ${at_step} 时被杀：重启后不派，接着做完，不重复留言" "$(state_of)" "$done_"
done

# 条目在两次读取之间变了。这一轮读它三次：动手前、留言前、换标签前
for k in 1 2 3; do
    [ "$k" = 3 ] && c=1 || c=0
    half 87; printf 'jq ".[\\"87\\"].state = \\"closed\\"" "%s/items.json" > "%s/i.tmp" && mv "%s/i.tmp" "%s/items.json"; : > "%s/hooked"\n' \
        "$GD" "$GD" "$GD" "$GD" "$W" > "$GD/hook_issues_87_$k"; poll
    chk "第 $k 次读取之前人关了条目：之后不再写，记录留着" "$([ -e "$W/hooked" ] && echo 到了) $(state_of | sed 's/ [a-z]*[0-9]$/ 记录在/')" \
        "到了 pending/agent 留言$c 起0 没目录 记录在"
    if [ "$k" = 2 ]; then
        poll; w0=$(writes); jq '.["87"].state = "open"' "$GD/items.json" > "$GD/i.tmp" && mv "$GD/i.tmp" "$GD/items.json" || fixture_die "重新打开"
        heal; poll; chk "关着的时候不写；重新打开后接着交人，不直接派" "$w0 $(state_of)" "0 $done_"
    fi
    half 88; printf 'echo maint > "%s/me"; "%s" api -X DELETE "%s/issues/88/labels/pending%%2Fagent" >/dev/null; echo loop-bot > "%s/me"; : > "%s/hooked"\n' \
        "$GD" "$SANDBOX/bin/gh" "$R" "$GD" "$W" > "$GD/hook_issues_88_$k"; poll
    chk "第 $k 次读取之前人摘了派工标签：之后不再写，不用再交" "$([ -e "$W/hooked" ] && echo 到了) $(state_of)" "到了  留言$c 起0 没目录 无记录"
done
heal; as_maint POST pending/agent; poll
chk "对照 · 撤回之后人再挂：当作新的一次，照常派" "$(state_of)" "$started"

# 状态文件写不进：不问远端、不派。问清之后删不掉记录：不开工，下一轮交人
half 89; heal; mkdir -p "$W/state/prompts"; : > "$W/state/poll.log"; : > "$W/state/poll.lock"; chmod 500 "$W/state"
DISPATCH_CLAIM_SOURCE=label run_dispatch dispatch-new-issue 89; chmod 700 "$W/state"
chk "写不了记录：没有问远端，没派，算一次失败" "$RC $(state_of) 问$(asked_of 89) 说明$(plog '暂停记录记不下来')" "1 $nothing 无记录 问0 说明1"
printf 'chmod 500 "%s/state"\n' "$W" > "$GD/on_ask"
DISPATCH_CLAIM_SOURCE=label run_dispatch dispatch-new-issue 89; chmod 700 "$W/state"; rm -f "$GD/on_ask"
chk "问清了、记录却删不掉：不开工，记录在" "$RC $(state_of) 问$(asked_of 89)" "77 pending/agent 留言0 起0 有目录 no0 问1"
poll; chk "下一轮照有记录处理：交人" "$(state_of)" "pending/human 留言1 起0 有目录 无记录"

# 状态文件读不出 = 不知道谁停着。已有空闲会话和工作目录的条目也不许派、不许再留言、不计失败
half 90; refuse_human_label; poll; heal; live 90; mkdir -p "$W/wt/issue-90"; mkissue 91 "pending/agent"; cp "$SF" "$W/good.json"
given() { grep -cE '^tmux (paste-buffer|new-session)' "$CALLS"; }
for how in 读不了 空的 半截 不是对象 两份 这一项不是对象 编号带前导零; do
    case "$how" in
        读不了) chmod 000 "$SF" ;;
        空的) : > "$SF" ;;
        半截) printf '{"dispatch_hold":{"90":' > "$SF" ;;
        不是对象) echo '[]' > "$SF" ;;
        两份) cat "$W/good.json" "$W/good.json" > "$SF" ;;
        这一项不是对象) jq '.dispatch_hold = "x"' "$W/good.json" > "$SF" ;;
        编号带前导零) jq '.dispatch_hold |= {"090": .["90"]}' "$W/good.json" > "$SF" ;;   # 认不出是哪一条停着
    esac
    : > "$W/state/poll.log"; poll; chmod 600 "$SF"
    # 同一轮里别的环节也写这个文件：不许把它写成一份「没有暂停记录」的好文件，那样下一轮就放行了
    chk "状态文件${how}：停着的、没停的 issue 都不派，不留言、不计失败" \
        "$(labels_of 90) $(labels_of 91) 留言$(comments_on 90)$(comments_on 91) 送$(given) 失败$(fails_of issue-90)$(fails_of issue-91) 说明$(plog '不知道哪些条目停着') $(jq -se 'length == 1 and (.[0] | type == "object" and (has("dispatch_hold") | not))' "$SF" >/dev/null 2>&1 && echo 记录丢了 || echo 没丢)" \
        "pending/agent pending/agent 留言10 送0 失败00 说明1 没丢"
    cat "$W/good.json" > "$SF"
done
poll; chk "读得出了：停着的那条接着交人，没往旧会话里送" "$(state_of)" "pending/human 留言1 起1 有目录 无记录"
chk "对照 · 没停的那条同一轮就派了" "$(labels_of 91) 送$(given)" "doing/agent 送1"
confirm; poll; chk "对照 · 交完之后人再挂：送进原来的会话" "$(labels_of 90) 送$(given)" "doing/agent 送2"

# 某一条的记录坏了：每条坏一处，一轮全看。都不派、不写、记录原样留着
half 99; refuse_human_label; poll; heal
bad=('del(.posted)' 'del(.tries)' 'del(.at)' 'del(.token)' '.tries = -1' '.tries = 1.5' '.tries = 0' '.at = -1' '.posted = null' '.posted = "no"' '.token = ""' '.extra = 1' 'null' '"x"')
for i in "${!bad[@]}"; do
    n=$((200 + i)); mkissue "$n" "pending/agent"; sf_edit --arg n "$n" ".dispatch_hold[\$n] = (.dispatch_hold[\"99\"] | ${bad[$i]})"
done
before=$(jq -c '.dispatch_hold | del(.["99"])' "$SF"); poll
chk "坏记录 · 14 条都没动：标签、留言、会话、记录本身" \
    "$(for n in $(seq 200 213); do printf '%s%s\n' "$(labels_of "$n")" "$(comments_on "$n")"; done | sort -u) 起$(grep -c '^tmux new-session' "$CALLS") $([ "$before" = "$(jq -c .dispatch_hold "$SF")" ] && echo 原样) 说明$(plog '暂停记录读不出或不成形')" \
    "pending/agent0 起0 原样 说明14"
chk "对照 · 同一轮里没坏的那条接着交完了" "$(state_of)" "$done_"
N=200; as_maint POST pending/human; as_maint DELETE pending/agent; poll
chk "照日志在 GitHub 上把标签换成等人：坏记录清掉" "$(labels_of 200) $(rec)" "pending/human 无记录"
confirm; poll; chk "再换回派工标签：开工；别的坏记录照旧停着" "$(labels_of 200) $(labels_of 201)" "doing/agent pending/agent"

# 中途某一步的命令自己出错（PR #966 第 10 轮复审）：不许当成「没有记录」「删掉记录」「人撤回了」。拦的是真实命令行里带
# 某段文字的那一次调用；三种坏法轮着来：退出 2、退出 0 但没输出、输出认不出的东西。到没到达看 hit
mkdir -p "$SANDBOX/faultbin"
for c in jq python3 tr; do
    printf '#!/bin/bash\nif [ -s "%s/fault" ]; then { read -r how; read -r what; } < "%s/fault"\n    if [[ "$*" == *"$what"* ]]; then echo x >> "%s/hit"; case "$how" in exit) exit 2 ;; empty) exit 0 ;; junk) echo "held 9x"; exit 0 ;; esac; fi\nfi\nexec "%s" "$@"\n' \
        "$GD" "$GD" "$W" "$(command -v $c)" > "$SANDBOX/faultbin/$c"; chmod +x "$SANDBOX/faultbin/$c"
done
FAULT="PATH=\"$SANDBOX/faultbin:\$PATH\""
fault() { printf '%s\n%s\n' "$1" "$2" > "$GD/fault"; rm -f "$W/hit"; }          # <坏法> <命令行里的文字>
hit() { rm -f "$GD/fault"; if [ -s "$W/hit" ]; then echo 拦到; else echo 没拦到; fi; }
ROUND_SCAN="state.json scan"; HOLD_OPEN="state.json open"; HOLD_TAKE="state.json take"; HOLD_POSTED="state.json posted"; HOLD_DROP="state.json drop"
TAKE_LABELS='"=" + (.labels'

# 列不出谁停着：旧会话、只有工作目录、已认领而会话没了，三个入口都不放行
for way in "exit 旧会话" "empty 只有目录" "junk 已认领"; do
    half 101 pending/agent "$FAULT"; refuse_human_label; poll; heal
    case "$way" in
        *旧会话) live 101; keep=pending/agent ;;
        *只有目录) mkdir -p "$W/wt/issue-101"; keep=pending/agent ;;
        *已认领) setlabels 101 doing/agent; keep=doing/agent ;;
    esac
    fault "${way%% *}" "$ROUND_SCAN"; poll
    chk "列不出谁停着（${way#* }，${way%% *}）：不派，不翻标签，记录在" "$(hit) $(labels_of 101) 送$(given) $(rec)" "拦到 $keep 送0 yes1"
    poll; chk "读得出了（${way#* }）：先交人" "$(labels_of 101) 留言$(comments_on 101) 送$(given) $(rec)" "pending/human 留言1 送0 无记录"
    confirm; poll; chk "对照（${way#* }）：人再挂，派一次" "$(labels_of 101) 送$(given)" "doing/agent 送1"
done

# 记录生成不出来、次数占不上、发送结果记不下来、删不掉
half 102 pending/agent "$FAULT"; fault empty "$HOLD_OPEN"; poll
chk "第一份记录没生成：不问远端、不派，算一次失败" "$(hit) $(state_of) 问$(asked_of 102) 失败$(fails_of issue-102)" "拦到 $nothing 无记录 问0 失败1"
poll; chk "下一轮生成出来了、远端仍问不清：照常交人" "$(state_of)" "$done_"
half 103 pending/agent "$FAULT"; touch "$GD/F_issues_103"; poll; rm -f "$GD/F_issues_103"; w0=$(writes); fault exit "$HOLD_TAKE"; poll
chk "次数占不上：不留言、不换标签，记录没变" "$(hit) $(state_of) 写$(( $(writes) - w0 ))" "拦到 $nothing no0 写0"
heal; poll; chk "占得上了：接着交人，只有一条留言" "$(state_of)" "$done_"
half 104 pending/agent "$FAULT"; refuse_human_label; fault exit "$HOLD_POSTED"; poll
chk "留言发了、结果记不下来：还是「结果不明」，记录没丢" "$(hit) $(state_of)" "拦到 $midway unknown1"
heal; poll; chk "下一轮先找到那条留言，只换标签" "$(state_of)" "$done_"
half 105 pending/agent "$FAULT"; fault exit "$HOLD_DROP"; poll
chk "交完了、记录删不掉：标签已换好，记录留着" "$(hit) $(state_of)" "拦到 pending/human 留言1 起0 没目录 yes1"
poll; chk "下一轮补删" "$(state_of)" "$done_"
confirm; heal; poll; chk "对照 · 人再挂：派" "$(state_of)" "$started"

# 取不出标签 ≠ 人撤回了（真撤回、真交完在上面各有用例）
half 106 pending/agent "$FAULT"; refuse_human_label; poll; heal; fault exit "$TAKE_LABELS"; poll
chk "取不出标签：不当成人撤回，记录在，不写" "$(hit) $(state_of)" "拦到 $midway yes1"
fault empty "$TAKE_LABELS"; poll; chk "取标签没输出：也不当成一个标签都没有" "$(hit) $(state_of)" "拦到 $midway yes1"
poll; chk "取得出了：接着交人，不派" "$(state_of)" "$done_"

# 只挂着多机分工追加的派工标签：名单漏掉它，就会把「还停着」看成「人撤回了」
EXTRA='LABEL_PENDING_AGENT_EXTRA="pending/agent/05, ,pending/agent/06"'
half 108 pending/agent/06 "$FAULT
$EXTRA"; refuse_human_label; poll; heal
chk "只挂追加标签的条目：停在留言之后" "$(state_of)" "pending/agent/06 留言1 起0 没目录 yes1"
fault exit ', \n'; poll; rm -f "$GD/fault"
chk "拆标签的命令出错的那一轮：照样认得出它停着，接着交人" "$(state_of)" "$done_"
poll; chk "之后停着不动" "$(state_of)" "$done_"
as_maint DELETE pending/human; as_maint POST pending/agent/06; poll
chk "对照 · 人重新挂上追加标签：派" "$(state_of)" "$started"

# 摘标签时名字没转成网址：少了名字的地址指的是这个条目的全部标签，不许发
half 109 bug,pending/agent "$FAULT"; fault exit '@uri'; poll
chk "标签名转不出来：没有发删除请求，别的标签都在，记录在" "$(hit) $(state_of) 删$(grep -c "^gh api -X DELETE $R/issues/109/labels" "$CALLS")" "拦到 bug,pending/agent,pending/human 留言1 起0 没目录 yes1 删0"
poll; chk "转得出来了：只摘派工标签，别的标签不动" "$(state_of)" "bug,$done_"

half 92; refuse_human_label; poll; poll
chk "一直写不成：每次占一次，仍然只有一条留言" "$(state_of)" "$midway yes2"
sf_edit '.dispatch_hold["92"].tries = 10'
w0=$(writes); heal; poll
chk "试满 10 次：这一轮不写，也不派" "$(state_of) $(( $(writes) - w0 ))" "$midway yes10 0"
export POLL_FAKE_NOW=$(( $(jq -r '.dispatch_hold["92"].at' "$SF") + 3600 )); poll; unset POLL_FAKE_NOW
chk "过一小时再试，交完" "$(state_of)" "$done_"

# 往旧会话里送失败、目录也没了，转到新 issue 脚本：这时已经认领，条目挂着 doing/agent
half 93; live 93; : > "$TD/no_paste"; refuse_human_label; poll
chk "认领之后才问不清、标签没换成：停在 doing/agent" "$(state_of)" "doing/agent 留言1 起0 没目录 yes1"
heal; chmod 000 "$SF"; poll; chmod 600 "$SF"
chk "会话没了、状态文件这一轮读不出：自愈不翻标签" "$(state_of)" "doing/agent 留言1 起0 没目录 yes1"
poll
chk "自愈不把它翻回派工标签，接着做完" "$(state_of)" "$done_"

# 停着的条目会话又活了（结束会话没成功，或人自己开的）：卡住检测不判它，免得两边同时管一条
half 107 pending/agent 'STUCK_WORKER_QUIET_SECS=60'; live 107; : > "$TD/no_paste"; refuse_human_label; poll; live 107; poll
watched() { jq -r '(.stuck_workers // {}) | has("107")' "$SF"; }
chk "停着的条目：卡住检测不开始计时" "$(state_of) $(watched)" "doing/agent 留言1 起0 没目录 yes2 false"
sf_edit 'del(.dispatch_hold)'; poll
chk "对照 · 同一条没有暂停记录时：开始计时" "$(watched)" "true"

# 「条目还排不排得进派工队列」逐行核对：真实的 _lib.sh，两种派工方式
queued() {   # <配置行> <标签逗号串>... → 每条一个字：在 / 不
    fresh "$1"; shift
    (cd "$W/project" && env CODING_AGENT_CONFIG="$CONF" bash -c 'source "$0" && for l in "$@"; do dispatch_hold_queued "$l" && printf 在 || printf 不; done' \
        "$REPO_DIR/scripts/_lib.sh" "$@" 2>/dev/null)
}
chk "排得进队列 · 有派工标签或 doing/agent 就算，不管还挂着什么；托管标签要没有挡工标签" \
    "$(queued 'LABEL_AUTOPILOT="autopilot"' pending/agent doing/agent pending/review,pending/human autopilot autopilot,pending/human pending/human bug "")" "在在在在不不不不"
chk "排得进队列 · 多机分工追加的每一枚都算，空的和只有空格的不算" "$(queued "$EXTRA" pending/agent/05 pending/agent/06 pending/agent/07 " ")" "在在不不"
chk "排得进队列 · greedy：没有挡工标签就算" "$(queued 'DISPATCH_MODE="greedy"' "" bug pending/human pending/blocked pending/agent,pending/human)" "在在不不在"

# 不靠派工标签排进来的：greedy 兜底
half 94 "" 'DISPATCH_MODE="greedy"'; refuse_human_label; poll
chk "greedy 条目停在留言之后" "$(state_of)" " 留言1 起0 没目录 yes1"
heal; poll; chk "greedy 条目：不派，接着做完" "$(state_of)" "$done_"
as_maint DELETE pending/human; poll; chk "对照 · 人摘掉等人标签：派" "$(state_of)" "$started"

# 卡住检测的恢复派工（GitHub#339）里问不清：由它自己再次停住，这里不记、不写
half 95; DISPATCH_STUCK_RELEASE='{"n":"95"}' DISPATCH_CLAIM_SOURCE=label run_dispatch dispatch-new-issue 95
chk "恢复派工里问不清：77，不留记录、不写 GitHub" "$RC $(state_of) 问$(asked_of 95)" "77 $nothing 无记录 问1"
fi

echo
echo "结果：$pass 通过 / $fail 失败"
report_counts "$pass" "$fail"
[ "$fail" -eq 0 ]

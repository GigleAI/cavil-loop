#!/usr/bin/env bash
# kind: e2e
# 托管 PR 等合并时撞上冲突：明确冲突不等检查就交回 worker、「能不能合并」只认明确的状态组合、交回前两次重判
# —— GitHub#846。
#
# 跑法：bash tests/autopilot-conflict.test.sh
# 依赖：bash、jq、python3、git。不碰网络：有状态的假 GitHub（tests/lib/fake_github.py）+ 假 tmux，HOME 指向临时目录。
# 每一轮都真的起 agent-poll.sh 子进程；结论全从假 GitHub 的状态、调用记录和 state.json 里读，不读源码。
#
# 这块错了的方向都不报错，所以每组都配正对照：
#   · 冲突判定挪到检查之后 → 检查在跑时冲突要等检查跑完才交回（【1】断言交回发生在检查还在跑的那一轮）
#   · 把没见过的状态当成「没冲突」→ 检查通过就合并（【2】每个认不出的组合都断言没合并，clean 作正对照）
#   · 把「还在算」当成「判不了」或反过来 → 多轮后误交人 / 不计数（【2】两种各跑三轮）
#   · 写前只比原因的大类 / 显示名 → 换了一项失败（或同名的另一个检查失败）仍发旧说明（【3】）
#   · 只在发说明前重判 → 说明发出后人叫停，标签照改（【3】）
set -uo pipefail
# shellcheck source=lib/report.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/report.sh"

TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(dirname "$TEST_DIR")"

SANDBOX=$(mktemp -d)
trap '[ -n "${KEEP_SANDBOX:-}" ] && echo "SANDBOX=$SANDBOX" || rm -rf "$SANDBOX"' EXIT
mkdir -p "$SANDBOX/bin" "$SANDBOX/home"
export HOME="$SANDBOX/home"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
unset CODING_AGENT_RELEASE_ROOT LABEL_AUTOPILOT DISPATCH_AUTOPILOT DISPATCH_AUTOPILOT_ISSUE DISPATCH_AUTOPILOT_PR \
      DISPATCH_AUTOPILOT_WHERE DISPATCH_PROMPT_KIND AUTOPILOT_HUMAN_PATHS AUTOPILOT_HUMAN_PATHS_DEFAULT TRUSTED_REPOS
unset GH_TOKEN WRITE_GH_TOKEN GITHUB_TOKEN
export FAKE_GH_REPO="example/ap"

bash "$TEST_DIR/lib/fake_gh_client.sh" install "$SANDBOX/bin/gh" python3 "$TEST_DIR/lib/fake_github.py"
cat > "$SANDBOX/bin/tmux" <<'SH'
#!/usr/bin/env bash
case "$1" in has-session) exit 1 ;; ls|list-sessions) exit 1 ;; esac
exit 0
SH
chmod +x "$SANDBOX/bin/tmux"

# 「维护者改了 GitHub」：在假 GitHub 的目录里原地改状态，标签改动都带上真 GitHub 会有的那条标签记录
cat > "$SANDBOX/bin/gd-act" <<'SH'
#!/usr/bin/env bash
# gd-act <假 GitHub 目录> <动作> [编号]
cd "$1" || exit 1
n="${3:-8}"
j() { jq "${@:3}" "$2" "$1" > "$1.t" && mv "$1.t" "$1"; }
lab() {   # <labeled|unlabeled> <标签> [操作人]
    if [ "$1" = labeled ]; then j labels.json '.[$n] = (((.[$n] // []) + [$l]) | unique)' --arg n "$n" --arg l "$2"
    else j labels.json '.[$n] = ((.[$n] // []) - [$l])' --arg n "$n" --arg l "$2"; fi
    j events.json '.[$n] = ((.[$n] // []) + [{event: $e, label: {name: $l}, actor: {login: $a, type: "User"}, created_at: "2026-03-01T00:00:00Z"}])' \
        --arg n "$n" --arg e "$1" --arg l "$2" --arg a "${3:-maint}"
}
case "$2" in
    close)        j items.json '.[$n].state = "closed"' --arg n "$n" ;;
    unqueue)      lab unlabeled pending/merge ;;
    add-human)    lab labeled pending/human ;;
    rm-human)     lab unlabeled pending/human ;;
    add-other)    lab labeled bug ;;
    push)         j items.json '.[$n].head.sha = "2222222222222222222222222222222222222222"' --arg n "$n" ;;
    rebase)       j items.json '.[$n].base.ref = "dev"' --arg n "$n" ;;
    body)         j items.json '.[$n].body = (.[$n].body + "\n\n补充说明")' --arg n "$n" ;;
    requeue)      lab unlabeled pending/merge; lab labeled pending/merge ;;
    rm-autopilot) lab unlabeled autopilot ;;
    undraft)      j items.json '.[$n].draft = false' --arg n "$n" ;;
    kill)         kill -9 "$(cat poll.pid)" 2>/dev/null ;;
    *) echo "gd-act: 不认识的动作 $2" >&2; exit 1 ;;
esac
SH
chmod +x "$SANDBOX/bin/gd-act"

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
H2=2222222222222222222222222222222222222222
R="repos/example/ap"
SCRIPTS="$REPO_DIR/scripts"
W="$SANDBOX/run"
OFF='LABEL_AUTOPILOT=""'

fresh() {   # [额外配置行…]
    rm -rf "$W"; mkdir -p "$W/state" "$W/wt" "$W/gh"
    git init -q "$W/project" 2>/dev/null
    GD="$W/gh"; export FAKE_GH_DIR="$GD"; CALLS="$GD/calls.log"; STATE="$W/state/state.json"
    CONF="$W/cavil-loop.config"
    cat > "$CONF" <<CONF
REPO="example/ap"
PROJECT_ROOT="$W/project"
WORKTREE_BASE="$W/wt"
STATE_DIR="$W/state"
TMUX_PREFIX="aptest"
BRANCH_PREFIX="feature/issue-"
SESSION_NAME_PREFIX="issue"
LABEL_PENDING_AGENT="pending/agent"
LABEL_PENDING_HUMAN="pending/human"
# 等前置 / 暂缓 GitHub#551 起没写就开；这里比的是它们关着的状态，写成空值
LABEL_PENDING_BLOCKED=""
LABEL_PENDING_LATER=""
LABEL_AGENT_DOING="doing/agent"
LABEL_PENDING_REVIEW="pending/review"
LABEL_AUTOPILOT="autopilot"
POST_MERGE_RETROSPECTIVE=false
AUTO_CLEANUP_ON_MERGE=false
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
    echo '{}' > "$GD/comments.json"; echo '{"maint":"admin","helper":"read"}' > "$GD/perms.json"
    echo '{}' > "$GD/checks.json"; echo '{}' > "$GD/files.json"; echo loop-bot > "$GD/me"
    echo '{}' > "$STATE"
}
conf_line() { printf '%s\n' "$1" >> "$CONF"; }            # 改配置：后写的一行生效
jset() { local f="$GD/$1" e="$2"; shift 2; jq "$@" "$e" "$f" > "$f.tmp" && mv "$f.tmp" "$f"; }
sset() { jq "$@" "$STATE" > "$STATE.tmp" && mv "$STATE.tmp" "$STATE"; }
ev() {   # <n> <labeled|unlabeled> <标签> <操作人>
    EVN=$((EVN + 1))
    jset events.json '.[$n] = ((.[$n] // []) + [{event:$e, label:{name:$l}, actor:{login:$a, type:"User"}, created_at:$c}])' \
        --arg n "$1" --arg e "$2" --arg l "$3" --arg a "$4" --arg c "$(printf '2026-01-01T00:%02d:00Z' "$EVN")"
}
act() { "$SANDBOX/bin/gd-act" "$GD" "$@"; }               # 现在就改（两轮之间）
# 一个准备好合并的托管 PR：issue 7（maint 打的托管标签）+ PR 8，复审记录和测试重跑记录齐全。
# PR 8 的标签记录：托管标签副本（编号 5000）、复审送进合并队列（5001）——假 GitHub 按位置给编号
happy() {
    jset items.json '.["7"] = {kind:"issue", state:"open", title:"t", body:"需求", user:{login:"maint"}, updated_at:"2026-01-01T00:00:00Z"}'
    jset labels.json '.["7"] = ["autopilot","pending/PR"]'
    ev 7 labeled autopilot maint
    jset items.json '.["8"] = {kind:"pr", state:"open", merged:false, draft:false, title:"t", body:"做了 X。\n\nRefs #7",
            user:{login:"loop-bot"}, updated_at:"2026-01-01T00:00:00Z", created_at:"2025-12-01T00:00:00Z",
            head:{sha:$h, ref:"feature/issue-7", repo:{full_name:"example/ap"}}, base:{ref:"main"},
            mergeable:true, mergeable_state:"clean"}' --arg h "$H1"
    jset labels.json '.["8"] = ["pending/merge","autopilot"]'
    ev 8 labeled autopilot loop-bot
    ev 8 labeled pending/merge loop-bot
    sset --arg h "$H1" '.autopilot.prs["8"] = {reviewed_head:$h, reviewed_at:"2026-01-01T00:00:00Z", reviewed_base:"main"}'
    jset comments.json '.["8"] = [{id:900, user:{login:"loop-bot"}, created_at:"2026-06-01T00:00:00Z",
            body:("## ✅ 复审通过\n\n<!-- autopilot-review-pass head=" + $h + " passed=12 failed=0 -->")}]' --arg h "$H1"
}
draft() { happy; jset items.json '.["8"].draft = true'; }   # 最简单的交人原因：草稿
tick() {   # [scripts 目录]
    : > "$CALLS"
    env CODING_AGENT_CONFIG="$CONF" bash "${1:-$SCRIPTS}/agent-poll.sh" >/dev/null 2>&1 &
    echo $! > "$GD/poll.pid"; wait $! 2>/dev/null
    return 0
}
n_calls() { grep -cE -- "$1" "$CALLS" 2>/dev/null || true; }
merged() { jq -r --arg n "${1:-8}" 'if .[$n].merged then 1 else 0 end' "$GD/items.json"; }   # 真的合并了没有
labels_of() { jq -r --arg n "$1" '(.[$n] // []) | sort | join(",")' "$GD/labels.json"; }
comments_with() { jq -r --arg n "${2:-8}" '(.[$n] // [])[].body' "$GD/comments.json" | grep -cF -- "$1" || true; }
writes() { n_calls "^gh api -X (POST|PUT|DELETE|PATCH) "; }
# 这一轮的写入顺序，缩成三个字母：C = 发评论，H = 加标签，M = 摘标签
wseq() {
    grep -E "^gh api -X (POST|DELETE) " "$CALLS" 2>/dev/null | sed -E \
        -e 's#^gh api -X POST [^ ]*/comments .*#C#' -e 's#^gh api -X POST [^ ]*/labels .*#H#' -e 's#^gh api -X DELETE [^ ]*/labels/.*#M#' | tr -d '\n'
}
pr_reads() { n_calls "^gh api $R/pulls/${1:-8}\$"; }
ev_reads() { n_calls "^gh api --paginate --slurp $R/issues/${1:-8}/events"; }
log_has() { grep -cF -- "$1" "$W/state/poll.log" 2>/dev/null || true; }
off_rec() { jq -r '(.autopilot.prs["8"] // {}) | if has("off_handover") then "待办" else "" end' "$STATE" 2>/dev/null; }
hook() {   # <hook 文件名（不带 hook_ 前缀）> <动作…>：到那个时刻由假 GitHub 执行「维护者的操作」
    printf '%q %q %s < /dev/null\n' "$SANDBOX/bin/gd-act" "$GD" "$2 ${3:-}" > "$GD/hook_$1"
}
nohooks() { rm -f "$GD"/hook_*; }
# 等假 GitHub 把某一次写入完整落盘（它写完会留下 done_<…> 文件）。调用方被杀之后请求还在假 GitHub 里继续跑，
# 「GitHub 上已生效」要等到这个信号才成立——不靠固定的睡眠。最多等 20 秒，等不到返回 1

st() { jq -r --arg k "$1" '.autopilot.prs["8"][$k] // empty' "$STATE"; }
check_reads() { n_calls "^gh api --paginate --slurp $R/commits/$H1/check-runs"; }
mergeable() { jset items.json '.["8"].mergeable = $m | .["8"].mergeable_state = $s' --argjson m "$1" --argjson s "$2"; }
fails_with() {   # <失败的检查编号>：两个都叫 test 的检查，一个失败、一个通过
    jset checks.json '.[$h] = {check_runs: [
        {id: 101, name: "test", status: "completed", conclusion: (if $f == 101 then "failure" else "success" end)},
        {id: 102, name: "test", status: "completed", conclusion: (if $f == 102 then "failure" else "success" end)}]}' \
        --arg h "$H1" --argjson f "$1"
}
bounced() { jq -r '.autopilot.prs["8"].bounces // 0' "$STATE"; }

# ═════════════════════════════════════════════════════════════════════════
section "【1】明确冲突：不等检查跑完就交回 worker"
fresh; happy; mergeable false '"dirty"'
jset checks.json '.[$h] = {check_runs:[{id:1, name:"ios", status:"in_progress"}]}' --arg h "$H1"
tick
chk "检查还在跑 + 冲突 → 本轮就交回 worker（pending/agent）" "$(merged)/$(labels_of 8)" "0/autopilot,pending/agent"
chk "  → 交回说明写明只合主干、解冲突" "$(comments_with '只把 `main` 合进来、解冲突，不顺手改别的')" 1
chk "  → 不写等检查的计时" "$(st checks_pending_since)" ""
chk "  → 打回次数 +1" "$(bounced)" 1
chk "  → 没去读检查结果（冲突判定用的是同一份 PR 数据）" "$(check_reads)" 0
fresh; happy; mergeable null '"dirty"'; tick
chk "可合并为空值、状态 dirty → 冲突，交回" "$(labels_of 8)" "autopilot,pending/agent"
fresh; happy; mergeable false '"dirty"'; jset checks.json '.[$h] = {check_runs:[{id:7, name:"unit", status:"completed", conclusion:"failure"}]}' --arg h "$H1"; tick
chk "检查失败 + 冲突 → 只报冲突" "$(comments_with '与目标分支 `main` 有冲突')/$(comments_with '自动检查没过')" "1/0"
fresh; happy; mergeable null '"unknown"'; jset checks.json '.[$h] = {check_runs:[{id:7, name:"unit", status:"completed", conclusion:"failure"}]}' --arg h "$H1"; tick
chk "检查失败 + 还在算 → 照旧因检查失败交回" "$(labels_of 8)/$(comments_with '自动检查没过：unit')" "autopilot,pending/agent/1"

# ═════════════════════════════════════════════════════════════════════════
section "【2】能不能合并：只认明确的状态组合"
fresh; happy; tick
chk "正对照：可合并为真 + clean → 合并" "$(merged)" 1
for combo in 'true "dirty"' 'true "unknown"' 'true ""' 'true "weird"' 'true null' '"yes" "clean"' 'null ""' 'null "weird"'; do
    fresh; happy; mergeable ${combo% *} "${combo#* }"; tick
    chk "（$combo）→ 判不了：不合并、不写、判不了计数 1" "$(merged)/$(writes)/$(st unknown)" "0/0/1"
done
fresh; happy; jset items.json '.["8"] |= del(.mergeable)'; tick
chk "缺可合并字段 → 判不了" "$(merged)/$(writes)/$(st unknown)" "0/0/1"
fresh; happy; mergeable true '"dirty"'; tick; tick; tick
chk "判不了连续三轮（上限 3）→ 交人" "$(merged)/$(labels_of 8)" "0/autopilot,pending/human"
fresh; happy; mergeable null '"unknown"'; tick; tick; tick
chk "空值 + unknown（还在算）连跑三轮 → 只等，不计判不了、不交人、不合并" "$(merged)/$(writes)/$(st unknown)/$(labels_of 8)" "0/0//autopilot,pending/merge"
fresh; happy; mergeable null '"unknown"'; jset checks.json '.[$h] = {check_runs:[{id:1, name:"ios", status:"in_progress"}]}' --arg h "$H1"; tick
chk "还在算 + 检查在跑 → 照旧写等检查的计时" "$([ -n "$(st checks_pending_since)" ] && echo yes || echo no)/$(writes)" "yes/0"
sset '.autopilot.prs["8"].checks_pending_since = 1'; tick
chk "  → 等到上限 → 照旧按超时交人" "$(labels_of 8)" "autopilot,pending/human"
fresh; happy; mergeable true '"weird"'; jset checks.json '.[$h] = {check_runs:[{id:1, name:"ios", status:"in_progress"}]}' --arg h "$H1"; tick
chk "判不了 + 检查在跑 → 照旧写等检查的计时、不合并" "$([ -n "$(st checks_pending_since)" ] && echo yes || echo no)/$(merged)" "yes/0"

# ═════════════════════════════════════════════════════════════════════════
section "【3】交回前两次重判：依据一字不差才写"
fresh; happy; fails_with 101; tick
chk "正对照：同一个检查运行两次读取都失败 → 正常交回（说明、标签、次数 +1）" \
    "$(comments_with '自动检查没过：test')/$(labels_of 8)/$(bounced)" "1/autopilot,pending/agent/1"
chk "  → 初判 + 两次写前重判，检查结果读了三次" "$(check_reads)" 3
chk "  → 写入顺序：说明、摘等合并、加派工标签" "$(wseq)" "CMH"

# 首判是 101 失败；第一次写前重判时 101 已过、102 失败（显示名都是 test）
fresh; happy; fails_with 101; printf 'jq %q %q > %q.t && mv %q.t %q\n' \
    '.["'"$H1"'"].check_runs |= map(.conclusion = (if .id == 102 then "failure" else "success" end))' \
    "$GD/checks.json" "$GD/checks.json" "$GD/checks.json" "$GD/checks.json" > "$GD/hook_commits_${H1}_check-runs_2"
tick
chk "同名的另一个检查换成失败（发说明前）→ 不发说明、不改标签、次数不变" "$(writes)/$(labels_of 8)/$(bounced)" "0/autopilot,pending/merge/0"
chk "  → 写前重判确实读了检查" "$(check_reads)" 2
rm -f "$GD"/hook_*; tick
chk "  → 下一轮按新的失败项正常交回 1 次" "$(comments_with '自动检查没过：test')/$(labels_of 8)/$(bounced)" "1/autopilot,pending/agent/1"

# 失败检查的身份读不全（缺编号）：不交回、不写、计一次判不了；身份完整时正常交回作对照（上面第一例）
fresh; happy; fails_with 101; jset checks.json '.[$h].check_runs |= map(del(.id))' --arg h "$H1"; tick
chk "失败的检查运行缺编号 → 读不全：不发说明、不改标签、不计打回，判不了 +1" "$(writes)/$(bounced)/$(st unknown)/$(labels_of 8)" "0/0/1/autopilot,pending/merge"
chk "  → 确实读了检查结果" "$(check_reads)" 1
fresh; happy; jset checks.json '.[$h] = {statuses:[{context:"ci/x", state:"failure"}]}' --arg h "$H1"; tick
chk "提交状态失败但缺编号 → 同样读不全、不写" "$(writes)/$(st unknown)" "0/1"
# 字段在、值无效：编号 0、编号是小数、名字为空 —— 都算读不全；下一轮数据恢复正常后照常交回
for bad in '.id = 0' '.id = 1.5' '.name = ""'; do
    fresh; happy; fails_with 101; jset checks.json '.[$h].check_runs |= map(if .id == 101 then ('"$bad"') else . end)' --arg h "$H1"; tick
    chk "失败检查（$bad）→ 读不全：不写、不计打回、判不了 +1" "$(writes)/$(bounced)/$(st unknown)/$(labels_of 8)" "0/0/1/autopilot,pending/merge"
    fails_with 101; tick
    chk "  → 下一轮身份完整了 → 正常交回 1 次" "$(comments_with '自动检查没过：test')/$(labels_of 8)/$(bounced)" "1/autopilot,pending/agent/1"
done
fresh; happy; jset checks.json '.[$h] = {statuses:[{id:0, context:"ci/x", state:"failure"}]}' --arg h "$H1"; tick
chk "提交状态编号为 0 → 同样读不全、不写" "$(writes)/$(st unknown)" "0/1"
fresh; happy; jset checks.json '.[$h] = {statuses:[{id:9, context:"", state:"failure"}]}' --arg h "$H1"; tick
chk "提交状态名字为空 → 同样读不全、不写" "$(writes)/$(st unknown)" "0/1"
# 提交状态（老式 commit status）：同名的两个状态互换失败，按状态编号认出来
fresh; happy; jset checks.json '.[$h] = {statuses:[{id:301, context:"ci/test", state:"failure"}, {id:302, context:"ci/test", state:"success"}]}' --arg h "$H1"
printf 'jq %q %q > %q.t && mv %q.t %q\n' \
    '.["'"$H1"'"].statuses |= map(.state = (if .id == 302 then "failure" else "success" end))' \
    "$GD/checks.json" "$GD/checks.json" "$GD/checks.json" "$GD/checks.json" > "$GD/hook_commits_${H1}_status_2"
tick
chk "同名的两个提交状态互换失败（发说明前）→ 不发说明、不改标签、次数不变" "$(writes)/$(bounced)" "0/0"
rm -f "$GD"/hook_*; tick
chk "  → 下一轮按新的失败状态正常交回，说明里写的是这个状态的名字" "$(comments_with '自动检查没过：ci/test')/$(labels_of 8)/$(bounced)" "1/autopilot,pending/agent/1"

# 首判编译失败，发说明前编译转绿、单元测试失败（同一提交、结论仍是检查没过）
fresh; happy; jset checks.json '.[$h] = {check_runs:[{id:201, name:"build", status:"completed", conclusion:"failure"}, {id:202, name:"unit", status:"completed", conclusion:"success"}]}' --arg h "$H1"
printf 'jq %q %q > %q.t && mv %q.t %q\n' \
    '.["'"$H1"'"].check_runs |= map(.conclusion = (if .id == 202 then "failure" else "success" end))' \
    "$GD/checks.json" "$GD/checks.json" "$GD/checks.json" "$GD/checks.json" > "$GD/hook_commits_${H1}_check-runs_2"
tick
chk "编译失败换成单元测试失败（发说明前）→ 不发旧说明、不改标签" "$(writes)/$(comments_with 'build')/$(bounced)" "0/0/0"

# 发说明前：人推了新提交 / 挂上叫停 / 冲突消失
for what in push add-human; do
    fresh; happy; fails_with 101; hook pulls_8_2 "$what"; tick
    chk "发说明前 $what → 不发说明、不改标签、次数不变" "$(comments_with '自动检查没过')/$(bounced)/$(n_calls '^gh api -X POST [^ ]*/labels')" "0/0/0"
    chk "  → 是发说明前的重判挡下的" "$(log_has '交回 worker 之前重判有变化')" 1
done
fresh; happy; mergeable false '"dirty"'
printf 'jq %q %q > %q.t && mv %q.t %q\n' '.["8"].mergeable = true | .["8"].mergeable_state = "clean"' \
    "$GD/items.json" "$GD/items.json" "$GD/items.json" "$GD/items.json" > "$GD/hook_pulls_8_2"
tick
chk "冲突在发说明前消失 → 不发说明、不改标签、次数不变" "$(comments_with '有冲突')/$(labels_of 8)/$(bounced)" "0/autopilot,pending/merge/0"
chk "  → 写前重判确实重读了 PR" "$([ "$(pr_reads)" -ge 2 ] && echo yes || echo no)" yes

# 说明发出之后、改标签之前：人叫停
fresh; happy; fails_with 101; hook after_POST_issues_8_comments_1 add-human; tick
chk "说明发出后人挂上 pending/human → 不改流程标签、次数不变" \
    "$(comments_with '自动检查没过')/$(labels_of 8)/$(bounced)" "1/autopilot,pending/human,pending/merge/0"
chk "  → 改标签前确实又重判了（日志记下了重判有变化）" "$(log_has '交回说明发出后重判有变化')" 1
fresh; happy; mergeable false '"dirty"'; hook after_POST_issues_8_comments_1 push; tick
chk "冲突说明发出后人推了新提交 → 不改标签、次数不变" "$(comments_with '有冲突')/$(labels_of 8)/$(bounced)" "1/autopilot,pending/merge/0"

echo
echo "通过 $pass / 失败 $fail"
report_counts "$pass" "$fail"
[ "$fail" -eq 0 ]

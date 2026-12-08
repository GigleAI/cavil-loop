#!/usr/bin/env bash
# kind: e2e
# 托管 PR 的「授权自动合并」—— GitHub#837：碰了合并前需人过目文件的托管 PR 交人时，交人说明带一份有编号的授权说明；
# 维护者回复 `授权自动合并 <编号>`、再自己改标签入队，合并检查核对授权和改动范围后合并。
#
# 跑法：bash tests/autopilot-grant.test.sh
# 依赖：bash、jq、python3、git。不碰网络：有状态的假 GitHub（tests/lib/fake_github.py，用 now 文件固定 daemon
# 写入的时间）+ 本地裸仓库当 origin（PR 的 refs/pull/8/head 真的在里面）。每一轮都真的起 agent-poll.sh。
#
# 这块错了的方向都不报错：
#   · 含糊回复、没写权限、被编辑、编号写错、旧编号、交人没做完时的回复、同一秒的回复、回复后没人重新入队 被当成授权
#     → daemon 合并了维护者没批准过的改动
#   · 授权之后改动变了（改到别处、多一行、多碰一个文件、改投分支）照样合并
#   · 主干只在同一文件别处插了几行就判成「变了」→ 授权形同虚设
#   · 现在不碰、但发过授权说明的 PR 被当成普通 PR 合并
#   · 读不到标签记录当成「没授权」交人或当成「有授权」合并
#   · 交人说明里的三步原文和文档里那段不一致 → 维护者照文档做却不生效
set -uo pipefail
# shellcheck source=lib/report.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/report.sh"

TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(dirname "$TEST_DIR")"
SANDBOX=$(mktemp -d)
trap '[ -n "${KEEP_SANDBOX:-}" ] && echo "SANDBOX=$SANDBOX" || rm -rf "$SANDBOX"' EXIT
mkdir -p "$SANDBOX/bin" "$SANDBOX/home"
export HOME="$SANDBOX/home" TZ=UTC
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@x GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@x
unset CODING_AGENT_RELEASE_ROOT LABEL_AUTOPILOT DISPATCH_AUTOPILOT DISPATCH_AUTOPILOT_ISSUE DISPATCH_AUTOPILOT_PR \
      DISPATCH_AUTOPILOT_WHERE DISPATCH_PROMPT_KIND AUTOPILOT_HUMAN_PATHS AUTOPILOT_HUMAN_PATHS_DEFAULT
unset GH_TOKEN WRITE_GH_TOKEN GITHUB_TOKEN
export FAKE_GH_REPO="example/ap"

bash "$TEST_DIR/lib/fake_gh_client.sh" install "$SANDBOX/bin/gh" python3 "$TEST_DIR/lib/fake_github.py"
cat > "$SANDBOX/bin/tmux" <<'SH'
#!/usr/bin/env bash
case "$1" in has-session) exit 1 ;; ls|list-sessions) exit 1 ;; esac
exit 0
SH
chmod +x "$SANDBOX/bin/tmux"
# git 读失败注入：假 GitHub 目录里有 F_git_ls_tree 时 ls-tree 失败，其余原样交给真 git
REAL_GIT=$(command -v git)
cat > "$SANDBOX/bin/git" <<SH
#!/usr/bin/env bash
for a in "\$@"; do
    if [ "\$a" = ls-tree ] && [ -n "\${FAKE_GH_DIR:-}" ] && [ -e "\$FAKE_GH_DIR/F_git_ls_tree" ]; then echo "fatal: injected" >&2; exit 128; fi
done
exec "$REAL_GIT" "\$@"
SH
chmod +x "$SANDBOX/bin/git"

pass=0; fail=0
chk() {
    if [ "$2" = "$3" ]; then echo "  ✅ $1"; pass=$((pass+1))
    else
        echo "  ❌ $1 (期望 [$3]，实得 [$2])"; fail=$((fail+1))
        if [ -n "${KEEP_SANDBOX:-}" ]; then cp "$W/state/poll.log" "$SANDBOX/fail-$fail.poll.log" 2>/dev/null; cp -r "$W/gh" "$SANDBOX/fail-$fail.gh" 2>/dev/null; fi
    fi
}
section() { echo "$1"; }

R="repos/example/ap"
SCRIPTS="$REPO_DIR/scripts"
W="$SANDBOX/run"
CI=.github/workflows/ci.yml

# ── git：origin 是本地裸仓库；main 上有工作流文件，PR 分支改了 test 任务的权限 ──
g() { git -C "$W/seed" "$@"; }
commit_file() {   # <文件> <内容> <提交说明> → 打印新提交
    mkdir -p "$W/seed/$(dirname "$1")"; printf '%s' "$2" > "$W/seed/$1"
    g add -A >/dev/null; g commit -qm "$3" >/dev/null; g rev-parse HEAD
}
WF_MAIN=$'jobs:\n  test:\n    permissions:\n      contents: read\n    steps: []\n  release:\n    permissions:\n      contents: read\n    steps: []\n'
WF_PR=$'jobs:\n  test:\n    permissions:\n      contents: write\n    steps: []\n  release:\n    permissions:\n      contents: read\n    steps: []\n'
push_pr() { g push -qf origin "$1:refs/pull/8/head" >/dev/null 2>&1; }
push_main() { g push -qf origin "$1:refs/heads/main" >/dev/null 2>&1; }

fresh() {   # [额外配置行…]
    rm -rf "$W"; mkdir -p "$W/state" "$W/wt" "$W/gh"
    git init -q --bare "$W/origin.git"
    git init -q -b main "$W/seed"; g remote add origin "$W/origin.git"
    commit_file README.md "hi" init >/dev/null
    M0=$(commit_file "$CI" "$WF_MAIN" wf)
    push_main "$M0"
    g checkout -qb pr
    A=$(commit_file "$CI" "$WF_PR" "test 任务改写权限")
    push_pr "$A"
    git clone -q "$W/origin.git" "$W/project" 2>/dev/null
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
LABEL_PENDING_BLOCKED=""
LABEL_PENDING_LATER=""
ENABLE_ROUND_LOG=""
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
    echo '{}' > "$GD/items.json"; echo '{}' > "$GD/labels.json"; echo '{}' > "$GD/events.json"
    echo '{}' > "$GD/comments.json"; echo '{"maint":"admin","helper":"read","maint2":"write"}' > "$GD/perms.json"
    echo '{}' > "$GD/checks.json"; echo '{}' > "$GD/files.json"; echo '{}' > "$GD/trees.json"; echo loop-bot > "$GD/me"
    T=1000   # 假 GitHub 的「现在」：第 T 秒（2026-03-01 起算）
    setnow
    happy
}
ts() { jq -nr --argjson s "$1" '1772323200 + $s | strftime("%Y-%m-%dT%H:%M:%SZ")'; }   # 2026-03-01T00:00:00Z + s 秒
setnow() { ts "$T" > "$GD/now"; }
jset() { local f="$GD/$1" e="$2"; shift 2; jq "$@" "$e" "$f" > "$f.tmp" && mv "$f.tmp" "$f"; }
ev() {   # <n> <labeled|unlabeled> <标签> <操作人> [秒，默认现在] [账号类型]
    jset events.json '.[$n] = ((.[$n] // []) + [{event:$e, label:{name:$l}, actor:{login:$a, type:$ty}, created_at:$c}])' \
        --arg n "$1" --arg e "$2" --arg l "$3" --arg a "$4" --arg c "$(ts "${5:-$T}")" --arg ty "${6:-User}"
}
lab() { jset labels.json '.[$n] = (((.[$n] // []) + $add) - $del | unique)' --arg n "$1" --argjson add "$2" --argjson del "$3"; }
happy() {
    jset items.json '.["7"] = {kind:"issue", state:"open", title:"t", body:"需求", user:{login:"maint"}, updated_at:"2026-01-01T00:00:00Z"}'
    jset labels.json '.["7"] = ["autopilot","pending/PR"]'
    ev 7 labeled autopilot maint 1
    jset items.json '.["8"] = {kind:"pr", state:"open", merged:false, draft:false, title:"t", body:"做了 X。\n\nRefs #7",
            user:{login:"loop-bot"}, updated_at:"2026-01-01T00:00:00Z", created_at:"2025-12-01T00:00:00Z",
            head:{sha:$h, ref:"feature/issue-7", repo:{full_name:"example/ap"}}, base:{ref:"main", sha:$b},
            mergeable:true, mergeable_state:"clean"}' --arg h "$A" --arg b "$M0"
    jset labels.json '.["8"] = ["pending/merge","autopilot"]'
    ev 8 labeled autopilot loop-bot 2
    ev 8 labeled pending/merge loop-bot 3
    files "[{\"filename\":\"$CI\",\"status\":\"modified\",\"additions\":1,\"deletions\":1}]"
    reviewed "$A"
}
reviewed() {   # <提交>：复审记录和测试重跑记录对上这个提交
    [ -f "$STATE" ] || echo '{}' > "$STATE"
    jq --arg h "$1" '.autopilot.prs["8"] = {reviewed_head:$h, reviewed_at:"2026-01-01T00:00:00Z", reviewed_base:"main"}' \
        "$STATE" > "$STATE.tmp" && mv "$STATE.tmp" "$STATE"
    jset comments.json '.["8"] = ((.["8"] // []) + [{id:(900 + ((.["8"] // []) | length)), user:{login:"loop-bot"}, created_at:"2026-02-01T00:00:00Z",
            body:("## ✅ 复审通过\n\n<!-- autopilot-review-pass head=" + $h + " passed=12 failed=0 -->")}])' --arg h "$1"
}
files() { jset files.json '.["8"] = $f' --argjson f "$1"; jset items.json '.["8"].changed_files = ($f | length)' --argjson f "$1"; }
head_to() {   # <提交> [目标分支提交]：PR 推了新提交（复审记录跟上：本测试只管授权）
    jset items.json '.["8"].head.sha = $h' --arg h "$1"; push_pr "$1"
    [ -z "${2:-}" ] || jset items.json '.["8"].base.sha = $b' --arg b "$2"
    reviewed "$1"
}
reply() {   # <正文> [账号] [秒] [编辑于（秒）] [账号类型]
    local at; at=$(ts "${3:-$T}")
    jset comments.json '.["8"] += [{id:(2000 + (.["8"] | length)), body:$b, user:{login:$u, type:$ty}, created_at:$c,
            updated_at:$e, html_url:("https://github.com/example/ap/pull/8#issuecomment-" + (2000 + (.["8"] | length) | tostring))}]' \
        --arg b "$1" --arg u "${2:-maint}" --arg c "$at" --arg e "$(ts "${4:-${3:-$T}}")" --arg ty "${5:-User}"
}
requeue() {   # <标签> [秒] [操作人]：人把 pending/human 换成 <标签>
    ev 8 labeled "$1" "${3:-maint}" "${2:-$T}"; ev 8 unlabeled pending/human "${3:-maint}" "${2:-$T}"
    lab 8 "[\"$1\"]" '["pending/human"]'
}
tick() { : > "$CALLS"; T=$((T + 60)); setnow; env CODING_AGENT_CONFIG="$CONF" bash "$SCRIPTS/agent-poll.sh" >/dev/null 2>&1; }
review_starts() { grep -c '托管：PR #8 派复审，记下复审的提交' "$W/state/poll.log" 2>/dev/null || true; }
review_pass() {   # 复审 agent 做的事：贴通过评论（带测试重跑记录，时间在派复审之后），把标签翻成 pending/merge
    local h; h=$(jq -r '.["8"].head.sha' "$GD/items.json")
    jset comments.json '.["8"] += [{id:(3000 + (.["8"] | length)), user:{login:"loop-bot"}, created_at:$t,
            body:("## ✅ 复审通过\n\n<!-- autopilot-review-pass head=" + $h + " passed=12 failed=0 -->")}]' \
        --arg h "$h" --arg t "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    ev 8 labeled pending/merge loop-bot; ev 8 unlabeled doing/agent loop-bot
    lab 8 '["pending/merge"]' '["doing/agent","pending/review"]'
}
n_calls() { grep -cE -- "$1" "$CALLS" 2>/dev/null || true; }
merged() { jq -r '.["8"].merged' "$GD/items.json"; }
labels_of() { jq -r '(.["8"] // []) | sort | join(",")' "$GD/labels.json"; }
has_label() { case ",$(labels_of)," in *",$1,"*) echo yes ;; *) echo no ;; esac; }
bodies() { jq -r '(.["8"] // [])[].body' "$GD/comments.json"; }
comments_with() { bodies | grep -cF -- "$1" || true; }
codes() { bodies | grep -oE 'auth-offer pr=8 code=[A-Z0-9]{6}' | sed 's/.*code=//'; }
last_code() { codes | tail -1; }
n_offers() { codes | grep -c . || true; }
handed() { echo "$(has_label pending/human)/$(has_label pending/merge)/$(merged)"; }   # 交人后应为 yes/no/false

# ─────────────────────────────────────────────────────────────────────────
section "【1】命中需人过目文件、没有授权 → 交人，交人说明里有带编号的授权说明"
fresh
tick
chk "交人：挂 pending/human、摘 pending/merge、没合并" "$(handed)" "yes/no/false"
chk "说明里有一份授权说明（编号 6 位）" "$(n_offers)" 1
C1=$(last_code)
OFFER=$(bodies | grep -F 'auth-offer' | tail -1)
chk "标记里记着提交、目标分支、分叉点、受控文件" \
    "$(printf '%s' "$OFFER" | grep -cE "head=$A base=main mergebase=$M0 files=\.github%2Fworkflows%2Fci\.yml -->")" 1
chk "正文给人看：编号、受控文件，查看链接固定在说明的提交上（比较分叉点和提交）" \
    "$(comments_with "说明编号：\`$C1\`")/$(comments_with "- \`$CI\`（modified，+1 / -1）[查看](https://github.com/example/ap/compare/$M0...$A#diff-")" "1/1"
# 三步原文取自真实轮询发出的正文（编号换回占位），和两份文档逐字比
STEPS=$(bodies | grep -F '①等 PR 的标签里有' | tail -1)
chk "正文里有三步原文，编号已填" "$(printf '%s' "$STEPS" | grep -cF "②再回复 \`授权自动合并 $C1\`")" 1
STEPS="${STEPS//$C1/<编号>}"
for d in docs/operations.md docs/operations.zh.md; do
    chk "$d 里的三步原文和交人说明一字不差" \
        "$(sed -n '/<!-- autopilot-grant:steps:begin -->/,/<!-- autopilot-grant:steps:end -->/p' "$REPO_DIR/$d" | grep -cxF -- "$STEPS")" 1
done
tick
chk "下一轮不再重复交人、不再发说明" "$(n_offers)/$(handed)" "1/yes/no/false"

# ─────────────────────────────────────────────────────────────────────────
section "【2】照说明的三步做：等交人做完、再等 1 秒、回复带编号的授权语、改标签 → 合并"
fresh; tick; C1=$(last_code)
T=$((T + 1)); reply "授权自动合并 $C1"
T=$((T + 1)); requeue pending/merge
tick
chk "没冲突 → 改 pending/merge → 合并" "$(merged)" true
chk "合并说明里写明授权依据（回复链接、编号）" "$(jq -r '.merge_followup // {} | tostring' "$STATE" | grep -cF "说明编号 \`$C1\`")" 1

fresh; tick; C1=$(last_code)
T=$((T + 1)); reply "
同意当前改动，解冲突后自动合并 $C1。
"
T=$((T + 1)); requeue pending/merge
tick
chk "issue 原话加编号（前后空行、句号）同样有效" "$(merged)" true

# 走真实派工：允许起 worker，派复审的次数从 daemon 的日志数（「派复审，记下复审的提交」，每派一次复审写一行）
fresh 'MAX_CONCURRENT_WORKERS=5'; tick; C1=$(last_code)
T=$((T + 1)); reply "授权自动合并 $C1"
T=$((T + 1)); ev 8 labeled pending/review maint; lab 8 '["pending/review"]' '[]'
tick
chk "加了 pending/review、pending/human 还在 → 复审派 0 次、不合并" "$(review_starts)/$(merged)/$(has_label pending/human)" "0/false/yes"
T=$((T + 1)); ev 8 unlabeled pending/human maint; lab 8 '[]' '["pending/human"]'
tick
chk "已有 pending/review 时只摘 pending/human → 复审派 1 次（daemon 认领了 PR）" "$(review_starts)/$(has_label doing/agent)" "1/yes"
# 复审 agent 的那一部分（贴测试重跑记录、把标签翻成 pending/merge）由测试代做；daemon 的复审记录是真实派工时记下的
review_pass
tick
chk "复审通过后 → 合并" "$(merged)" true

fresh 'MAX_CONCURRENT_WORKERS=5'; tick; C1=$(last_code)
T=$((T + 1)); reply "授权自动合并 $C1"
T=$((T + 1)); ev 8 unlabeled pending/human maint; lab 8 '[]' '["pending/human"]'
tick; tick
chk "PR 上没有别的队列标签时只摘 pending/human → 复审派 0 次、没进合并检查、不合并" \
    "$(review_starts)/$(n_calls '^gh api -X PUT [^ ]*/pulls/8/merge')/$(merged)/$(labels_of)" "0/0/false/autopilot"

fresh 'AUTOPILOT_HUMAN_PATHS="default /docs/"'; tick; C1=$(last_code)
chk "配了清单的路径同样带授权说明" "$(n_offers)/$(comments_with '改动碰了合并前需人过目的文件：`.github/workflows/ci.yml`')" "1/1"
reply "授权自动合并 $C1" maint $((T + 1)); requeue pending/merge $((T + 2))
T=$((T + 5)); tick
chk "配了清单的路径：照三步做 → 合并" "$(merged)" true

fresh; tick; C1=$(last_code)
reply "授权自动合并 $C1" maint $((T + 1)); requeue pending/merge $((T + 2))
# 第一次判定读评论之后、合并前复判读评论之前，回复被改了（GitHub 记下编辑时间）
printf 'cd %q && jq %q comments.json > c.tmp && mv c.tmp comments.json\n' "$GD" \
    '.["8"] |= map(if (.body | startswith("授权自动合并")) then .updated_at = "2099-01-01T00:00:00Z" else . end)' > "$GD/hook_issues_8_comments_$(( $(cat "$GD/count_issues_8_comments" 2>/dev/null || echo 0) + 2 ))"
T=$((T + 5)); tick
chk "判定之后、合并请求之前回复被编辑 → 合并前复判拦下，不合并" "$(merged)/$(n_calls ' -X PUT [^ ]*/pulls/8/merge')" "false/0"

# ─────────────────────────────────────────────────────────────────────────
section "【3】不算授权（其余条件都满足，只坏一条）→ 不合并，重新交人并给新编号"
bad_case() {   # <说明> <回复正文模板，CODE 换成编号> [账号] [编辑] [账号类型] [回复秒偏移] [放行秒偏移] [放行人]
    fresh; tick; C1=$(last_code)
    local body="${2//CODE/$C1}"
    reply "$body" "${3:-maint}" $((T + ${6:-1})) "${4:+$((T + ${6:-1} + 5))}" "${5:-User}"
    requeue pending/merge $((T + ${7:-2})) "${8:-maint}"
    T=$((T + 5)); tick
    chk "$1 → 不合并、重新交人" "$(handed)" "yes/no/false"
    chk "$1 → 发了新说明、编号换了" "$(n_offers)/$([ "$(last_code)" != "$C1" ] && echo new || echo same)" "2/new"
}
bad_case "含糊回复「同意，合吧」" "同意，合吧"
bad_case "不带编号" "授权自动合并"
bad_case "编号写错" "授权自动合并 ZZZZZZ"
bad_case "缩进（代码示例）" "    授权自动合并 CODE"
bad_case "回复里还有别的话" "授权自动合并 CODE，顺便看下 X"
bad_case "没写权限的账号" "授权自动合并 CODE" helper
bad_case "机器人账号" "授权自动合并 CODE" ci-bot "" Bot
bad_case "loop 自己的写入账号" "授权自动合并 CODE" loop-bot
bad_case "回复被编辑过" "授权自动合并 CODE" maint yes
bad_case "回复和交人做完同一秒" "授权自动合并 CODE" maint "" User 0
bad_case "放行和交人做完同一秒" "授权自动合并 CODE" maint "" User 1 0
C2=$(last_code)
reply "授权自动合并 $C2" maint $((T + 1)); requeue pending/merge $((T + 2))
T=$((T + 5)); tick
chk "同一秒不算之后，按新说明的编号重来 → 合并" "$(merged)" true
bad_case "只有机器人改了标签" "授权自动合并 CODE" maint "" User 1 2 loop-bot

fresh; tick; C1=$(last_code)
reply "授权自动合并 $C1" maint $((T + 1))
T=$((T + 5)); tick; tick
chk "只回复、不改标签 → 不合并、标签不动、零新评论" "$(handed)/$(n_offers)" "yes/no/false/1"

# ─────────────────────────────────────────────────────────────────────────
section "【4】交人做一半：加了 pending/human、没摘 pending/merge"
fresh
# 第一次摘 pending/merge 失败（交人停在两枚标签并存）
: > "$GD/F_DELETE_issues_8_labels"
tick
rm -f "$GD/F_DELETE_issues_8_labels"
chk "注入：两枚标签并存" "$(has_label pending/human)/$(has_label pending/merge)" "yes/yes"
C1=$(last_code)
reply "授权自动合并 $C1" maint $((T + 1)); ev 8 labeled pending/review maint $((T + 1)); lab 8 '["pending/review"]' '[]'
T=$((T + 2)); tick
chk "(a) 下一轮只补摘 pending/merge，不重发说明" "$(has_label pending/human)/$(has_label pending/merge)/$(has_label pending/review)/$(n_offers)" "yes/no/yes/1"
ev 8 unlabeled pending/review loop-bot; ev 8 labeled pending/merge loop-bot; lab 8 '["pending/merge"]' '["pending/review"]'
T=$((T + 2)); tick
chk "(a) 交人做完之前的回复不算 → 不合并" "$(merged)" false
C2=$(last_code)
reply "授权自动合并 $C2" maint $((T + 1)); requeue pending/merge $((T + 2))
T=$((T + 5)); tick
chk "(a) 交人做完之后用最新编号回复、放行 → 合并" "$(merged)" true

fresh
: > "$GD/F_DELETE_issues_8_labels"
tick
rm -f "$GD/F_DELETE_issues_8_labels"
C1=$(last_code)
reply "授权自动合并 $C1" maint $((T + 1)); ev 8 labeled pending/review maint $((T + 1)); ev 8 unlabeled pending/human maint $((T + 1))
lab 8 '["pending/review"]' '["pending/human"]'
T=$((T + 2)); tick
chk "(b) 人摘了 pending/human → 完整重做交人：新说明、新编号，人加的 pending/review 保留" \
    "$(n_offers)/$([ "$(last_code)" != "$C1" ] && echo new)/$(has_label pending/human)/$(has_label pending/merge)/$(has_label pending/review)" "2/new/yes/no/yes"

# ─────────────────────────────────────────────────────────────────────────
section "【5】编号绑定到那一次交人：后来又交过人，旧编号不再算"
fresh; tick; C1=$(last_code)
reply "授权自动合并 $C1" maint $((T + 1)); requeue pending/merge $((T + 2))
# 回复之后 PR 有了新提交（同样的改动重新做了一遍）→ 复审后再次进合并检查前，daemon 又交过一次人
B=$(g commit -q --allow-empty -m 再推一次 && g rev-parse HEAD); head_to "$B"
T=$((T + 5)); tick
chk "新提交、改动相同、授权仍有效 → 合并（编号绑定那次交人，之后没再交人）" "$(merged)" true

fresh; tick; C1=$(last_code)
# 范围变了 → 再交人一次（给新编号 C2）；之后 PR 回到第一版改动，维护者复制旧编号回复
B=$(commit_file "$CI" "${WF_PR/release:/release2:}" "多改一处"); head_to "$B"
reply "授权自动合并 $C1" maint $((T + 1)); requeue pending/merge $((T + 2))
T=$((T + 5)); tick
C2=$(last_code)
chk "改动超出授权时的内容 → 交人、新编号" "$(handed)/$([ "$C2" != "$C1" ] && echo new)" "yes/no/false/new"
chk "  → 原因写明是哪个文件对不上" "$(comments_with "这些文件现在的改动和授权时不一样：\`$CI\`")" 1
head_to "$A"
reply "授权自动合并 $C1" maint $((T + 1)); requeue pending/merge $((T + 2))
T=$((T + 5)); tick
chk "PR 回到第一版改动、用旧编号回复 → 不算" "$(merged)" false
C3=$(last_code)
reply "授权自动合并 $C3" maint $((T + 1)); requeue pending/merge $((T + 2))
T=$((T + 5)); tick
chk "用最新编号回复 → 合并" "$(merged)" true

# ─────────────────────────────────────────────────────────────────────────
section "【6】范围核对：主干在同一文件别处插了几行 → 仍是同一处改动；改到别的任务 → 交人"
grant_then() {   # <说明> <期望 merged> ：先拿到有效授权，再执行 $NEXT_STEP 改 PR，最后跑一轮
    fresh; tick; C1=$(last_code)
    reply "授权自动合并 $C1" maint $((T + 1)); requeue pending/merge $((T + 2))
    eval "$NEXT_STEP"
    T=$((T + 5)); tick
    chk "$1" "$(merged)" "$2"
}
NEXT_STEP='g checkout -q main; M1=$(commit_file "$CI" "# 顶部注释"$'"'"'\n'"'"'"$WF_MAIN" 主干加注释); push_main "$M1"; g checkout -q pr; B=$(g merge -q --no-edit main >/dev/null 2>&1; g rev-parse HEAD); head_to "$B" "$M1"'
grant_then "主干在同一文件顶部插了一行、PR 合进主干 → 合并" true
NEXT_STEP='WF_X=$'"'"'jobs:\n  test:\n    permissions:\n      contents: read\n    steps: []\n  release:\n    permissions:\n      contents: write\n    steps: []\n'"'"'; B=$(commit_file "$CI" "$WF_X" 改到发布任务); head_to "$B"'
grant_then "权限改到了发布任务（增删行数相同）→ 不合并" false
chk "  → 交人" "$(has_label pending/human)" yes
NEXT_STEP='B=$(commit_file .github/other.yml x 多碰一个); head_to "$B"; files "[{\"filename\":\"$CI\"},{\"filename\":\".github/other.yml\"}]"'
grant_then "多碰一个需人过目文件 → 不合并" false
chk "  → 说明点名多出来的文件" "$(comments_with '授权说明里没有列出的受控文件：`.github/other.yml`')" 1
NEXT_STEP='chmod +x "$W/seed/$CI"; g add -A; g commit -qm 加执行位; B=$(g rev-parse HEAD); head_to "$B"'
grant_then "文件模式变了 → 不合并" false
NEXT_STEP='jset items.json '"'"'.["8"].base.ref = "dev"'"'"'; g push -q origin "$M0:refs/heads/dev" 2>/dev/null; jq '"'"'.autopilot.prs["8"].reviewed_base = "dev"'"'"' "$STATE" > "$STATE.t" && mv "$STATE.t" "$STATE"'
grant_then "改投了别的目标分支 → 不合并" false
chk "  → 原因写明目标分支变了" "$(comments_with '授权时 PR 要合进 `main`，现在改投了 `dev`')" 1

# ─────────────────────────────────────────────────────────────────────────
section "【7】现在不碰需人过目文件、但发过授权说明 → 仍要有效授权"
fresh; tick; C1=$(last_code)
B=$(commit_file "$CI" "$WF_MAIN" 改回去); head_to "$B"; files '[]'
ev 8 labeled pending/merge maint $((T + 1)); ev 8 unlabeled pending/human maint $((T + 1)); lab 8 '["pending/merge"]' '["pending/human"]'
T=$((T + 5)); tick
chk "worker 撤回了受控改动、没有授权 → 交人、新说明" "$(handed)/$(n_offers)" "yes/no/false/2"
C2=$(last_code)
reply "授权自动合并 $C2" maint $((T + 1)); requeue pending/merge $((T + 2))
T=$((T + 5)); tick
chk "用新编号授权（零命中，按现在的改动）→ 合并" "$(merged)" true

fresh; tick; C1=$(last_code)
reply "授权自动合并 $C1" maint $((T + 1)); requeue pending/merge $((T + 2))
B=$(commit_file "$CI" "$WF_MAIN" 改回去); head_to "$B"; files '[]'
T=$((T + 5)); tick
chk "授权过、之后 worker 把受控改动撤了 → 和授权时不一样 → 不合并" "$(merged)/$(has_label pending/human)" "false/yes"

# ─────────────────────────────────────────────────────────────────────────
section "【7b】那次交人没生成出授权段（拉不到提交）→ 之后受控改动撤掉了，仍要人确认"
fresh
git -C "$W/project" remote set-url origin "$W/nowhere.git"
tick
chk "拉不到提交 → 照旧交人、交人说明不带授权段" "$(handed)/$(n_offers)/$(comments_with '改动碰了 `.github/` 目录')" "yes/no/false/0/1"
git -C "$W/project" remote set-url origin "$W/origin.git"
B=$(commit_file "$CI" "$WF_MAIN" 改回去); head_to "$B"; files '[]'
ev 8 labeled pending/merge maint $((T + 1)); ev 8 unlabeled pending/human maint $((T + 1)); lab 8 '["pending/merge"]' '["pending/human"]'
T=$((T + 5)); tick
chk "撤掉受控改动、维护者重新入队 → 不合并、再交人，这次带授权说明" "$(handed)/$(n_offers)" "yes/no/false/1"
chk "  → 原因写明之前因需人过目文件交过人" "$(comments_with '之前因为改了需人过目的文件交过人')" 1

section "【7c】授权说明算好之后、发出之前目标分支推进了 → 这一轮不发，下一轮按新提交重算"
fresh
# 交人函数读已有评论（这一轮第 2 次读评论）之后就开始算授权说明：这次读之前推进主干
g checkout -q main; M1=$(commit_file README.md "hi2" 主干推进); g checkout -q pr
printf 'cd %q && git -C %q push -qf origin %s:refs/heads/main >/dev/null 2>&1; jq %q items.json > i.tmp && mv i.tmp items.json\n' \
    "$GD" "$W/seed" "$M1" '.["8"].base.sha = "'"$M1"'"' > "$GD/hook_issues_8_comments_2"
tick
chk "目标分支提交变了 → 这一轮不发说明、不翻标签" "$(n_offers)/$(has_label pending/human)/$(grep -c '目标分支提交或分叉点变了' "$W/state/poll.log")" "0/no/1"
tick
chk "下一轮 → 按新提交发说明、交人" "$(n_offers)/$(handed)" "1/yes/no/false"

section "【7d】文件读不到 ≠ 文件不在；文件名带换行也按完整名字比"
fresh; tick; C1=$(last_code)
reply "授权自动合并 $C1" maint $((T + 1)); requeue pending/merge $((T + 2))
: > "$GD/F_git_ls_tree"
T=$((T + 5)); tick
chk "比较文件时读不到 → 判不了：不合并、不交人、零写入" "$(merged)/$(has_label pending/human)/$(n_calls '^gh api -X (POST|PUT|DELETE|PATCH) ')" "false/no/0"
chk "  → 日志写明读不了" "$(grep -c '读不了 `.github/workflows/ci.yml` 在授权时或现在的内容' "$W/state/poll.log")" 1
rm -f "$GD/F_git_ls_tree"
tick
chk "恢复后 → 合并" "$(merged)" true

fresh; tick; C1=$(last_code)
reply "授权自动合并 $C1" maint $((T + 1)); requeue pending/merge $((T + 2))
g rm -q "$CI"; g commit -qm 删掉工作流; B=$(g rev-parse HEAD); head_to "$B"
T=$((T + 5)); tick
chk "受控文件确实被删了（修改变删除）→ 不合并、交人" "$(merged)/$(has_label pending/human)" "false/yes"

NL=$'.github/we\nird.yml'
fresh
A=$(commit_file "$NL" "x" 换行文件名); push_pr "$A"
jset items.json '.["8"].head.sha = $h' --arg h "$A"; reviewed "$A"
files "$(jq -cn --arg a "$CI" --arg b "$NL" '[{filename:$a, status:"modified", additions:1, deletions:1}, {filename:$b, status:"added", additions:1, deletions:0}]')"
tick; C1=$(last_code)
chk "文件名带换行：授权说明的受控文件按完整名字记" "$(bodies | grep -F 'auth-offer' | grep -cF 'files=.github%2Fwe%0Aird.yml,.github%2Fworkflows%2Fci.yml -->')" 1
reply "授权自动合并 $C1" maint $((T + 1)); requeue pending/merge $((T + 2))
T=$((T + 5)); tick
chk "文件名带换行：改动和授权时一样 → 合并" "$(merged)" true

# 文件名末尾带制表符：授权前后都在，授权之后又改了它 → 必须认出「变了」。把末尾制表符丢掉的读法会把三处都当成
# 「不在」，于是误判成一致、照样合并
TB=$'.github/tail.yml\t'
fresh
g checkout -q main; M1=$(commit_file "$TB" "a" 主干加带制表符的文件); push_main "$M1"; g checkout -q pr
g merge -q --no-edit main >/dev/null 2>&1; A=$(commit_file "$TB" "b" 改带制表符的文件); push_pr "$A"
jset items.json '.["8"].head.sha = $h | .["8"].base.sha = $b' --arg h "$A" --arg b "$M1"; reviewed "$A"
files "$(jq -cn --arg a "$CI" --arg b "$TB" '[{filename:$a, status:"modified", additions:1, deletions:1}, {filename:$b, status:"modified", additions:1, deletions:1}]')"
tick; C1=$(last_code)
chk "文件名末尾带制表符：授权说明按完整名字记" "$(bodies | grep -F 'auth-offer' | grep -cF 'files=.github%2Ftail.yml%09,')" 1
reply "授权自动合并 $C1" maint $((T + 1)); requeue pending/merge $((T + 2))
B=$(commit_file "$TB" "c" 授权后又改了它); head_to "$B"
T=$((T + 5)); tick
chk "文件名末尾带制表符：授权之后又改了 → 不合并、交人，点名这个文件" \
    "$(merged)/$(has_label pending/human)/$(comments_with '这些文件现在的改动和授权时不一样：`.github/tail.yml')" "false/yes/1"

# ─────────────────────────────────────────────────────────────────────────
section "【8】读不全 → 判不了：不合并、不交人；恢复后照常"
fresh; tick; C1=$(last_code)
reply "授权自动合并 $C1" maint $((T + 1)); requeue pending/merge $((T + 2))
: > "$GD/F_issues_8_events"
T=$((T + 5)); tick
chk "标签记录读不到 → 不合并、不写任何东西" "$(merged)/$(n_calls '^gh api -X (POST|PUT|DELETE|PATCH) ')" "false/0"
rm -f "$GD/F_issues_8_events"
tick
chk "恢复后 → 合并" "$(merged)" true

fresh; tick; C1=$(last_code)
reply "授权自动合并 $C1" maint2 $((T + 1)); requeue pending/merge $((T + 2))
: > "$GD/F_collaborators_maint2_permission"
T=$((T + 5)); tick
chk "回复人的权限查不到 → 不合并、不写" "$(merged)/$(n_calls '^gh api -X (POST|PUT|DELETE|PATCH) ')" "false/0"
rm -f "$GD/F_collaborators_maint2_permission"
tick
chk "恢复后（write 权限）→ 合并" "$(merged)" true

# ─────────────────────────────────────────────────────────────────────────
section "【9】授权有效也不越过别的关卡：复审测试记录对不上 → 交人"
fresh; tick; C1=$(last_code)
reply "授权自动合并 $C1" maint $((T + 1)); requeue pending/merge $((T + 2))
jset comments.json '.["8"] |= map(if (.body | contains("autopilot-review-pass")) then .body = "## ✅ 复审通过" else . end)'
T=$((T + 5)); tick
chk "缺复审测试记录 → 不合并、交人" "$(merged)/$(has_label pending/human)" "false/yes"
chk "  → 原因是测试记录，不是授权" "$(comments_with '找不到提交')" 1

report_counts "$pass" "$fail"
echo
echo "结果: $pass passed, $fail failed"
[ "$fail" -eq 0 ]

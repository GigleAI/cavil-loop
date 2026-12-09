#!/usr/bin/env bash
# kind: e2e
# 合并后 issue 仍开着：一个请求挂 pending/human + 打 Done，结果拿不准就停手 —— GitHub#854。
#
# 跑法：bash tests/merge-handoff-open-done.test.sh
# 依赖：bash、jq、python3、git。不碰网络：有状态的假 GitHub（tests/lib/fake_github.py）+ 假 tmux，HOME 指向临时目录。
# 每一轮都**真的**起 agent-poll.sh 子进程；标签、请求次数、state.json 都从假 GitHub 和状态文件里读，不读源码。
#
# 这块错了的方向都不报错，只会悄悄改错标签：
#   · 两个标签分两次写 → 中间失败时留下「只有提醒」的半截状态（断言：加标签的请求恰好一次、同时带两个标签）
#   · 结果拿不准还重发 → 把维护者刚摘掉的提醒挂回去（断言：请求次数、提醒仍不在）
#   · 被拒两次还再发 → 同一次合并发出第三次请求（断言：请求总数为 2）
#   · 「已发过」的记号随临时记录删掉 → PR 收尾失败后重来时再发一次（断言：重来那一轮 issue 零请求）
#   · 停手也记成「提醒是 daemon 挂的」/ 报成交接完成（断言：持久记号、日志）
#   · 坏记录被当成新一次交接、读回不完整或错误文本里的「HTTP 404」被当成明确拒绝 → 多发请求（断言：零请求、记录原样）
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
export TZ=UTC
unset CODING_AGENT_RELEASE_ROOT LABEL_AUTOPILOT GH_TOKEN WRITE_GH_TOKEN GITHUB_TOKEN
export FAKE_GH_LISTS=1 FAKE_GH_REPO="example/mf"

bash "$TEST_DIR/lib/fake_gh_client.sh" install "$SANDBOX/bin/gh" python3 "$TEST_DIR/lib/fake_github.py"
cat > "$SANDBOX/bin/tmux" <<'SH'
#!/usr/bin/env bash
case "$1" in has-session) exit 1 ;; ls|list-sessions) exit 1 ;; esac
exit 0
SH
chmod +x "$SANDBOX/bin/gh" "$SANDBOX/bin/tmux"

pass=0; fail=0
chk() {
    if [ "$2" = "$3" ]; then echo "  ✅ $1"; pass=$((pass+1))
    else echo "  ❌ $1 (期望 [$3]，实得 [$2])"; fail=$((fail+1)); fi
}

W="$SANDBOX/run"
fresh() {
    rm -rf "$W"; mkdir -p "$W/state" "$W/wt" "$W/gh"
    git init -q -b main "$W/project" 2>/dev/null
    GD="$W/gh"; export FAKE_GH_DIR="$GD"; CALLS="$GD/calls.log"; STATE="$W/state/state.json"; LOG="$W/state/poll.log"
    CONF="$W/cavil-loop.config"
    cat > "$CONF" <<CONF
REPO="example/mf"
PROJECT_ROOT="$W/project"
WORKTREE_BASE="$W/wt"
STATE_DIR="$W/state"
TMUX_PREFIX="mfdone"
BRANCH_PREFIX="feature/issue-"
SESSION_NAME_PREFIX="issue"
LABEL_PENDING_AGENT="pending/agent"
LABEL_PENDING_HUMAN="pending/human"
LABEL_PENDING_BLOCKED=""
LABEL_PENDING_LATER=""
LABEL_PENDING_PR="pending/PR"
LABEL_AGENT_DOING="doing/agent"
LABEL_PENDING_REVIEW="pending/review"
LABEL_DONE="Done"
LABEL_AUTOPILOT=""
POST_MERGE_RETROSPECTIVE=false
PENDING_HUMAN_CONFLICT_CHECK=false
POLL_BACKOFF_LADDER=""
PRICE_AUTO_FETCH=0
MAX_CONCURRENT_WORKERS=0
PATH="$SANDBOX/bin:\$PATH"
GH_TOKEN="fake-token-for-test"
CONF
    echo '{}' > "$GD/items.json"; echo '{}' > "$GD/labels.json"; echo '{}' > "$GD/events.json"
    echo '{}' > "$GD/comments.json"; echo '{"maint":"admin"}' > "$GD/perms.json"; echo loop-bot > "$GD/me"
    echo '{"cleaned_prs":[],"cleaned_issues":[]}' > "$STATE"
    POSTS=0; ALLCALLS="$W/allcalls.log"; : > "$ALLCALLS"
}
jset() { local f="$GD/$1" e="$2"; shift 2; jq "$@" "$e" "$f" > "$f.tmp" && mv "$f.tmp" "$f"; }
mkissue() {   # <n> <labels_csv>
    jset items.json '.[$n] = {kind:"issue", state:"open", state_reason:null, title:"需求", body:"需求",
            user:{login:"maint"}, updated_at:"2026-01-01T00:00:00Z"}' --arg n "$1"
    jset labels.json '.[$n] = ($l | split(",") | map(select(. != "")))' --arg n "$1" --arg l "$2"
    jset events.json '.[$n] = [$l | split(",")[] | select(. != "") | {event:"labeled", label:{name:.}, actor:{login:"maint", type:"User"}, created_at:"2026-01-01T00:00:00Z"}]' \
        --arg n "$1" --arg l "$2"
}
mkmerged() {   # <n> <分支> <正文> <合并时间>
    jset items.json '.[$n] = {kind:"pr", state:"closed", merged:true, title:("PR " + $n), body:$b,
            merged_at:$t, merge_commit_sha:("c" * 40), user:{login:"loop-bot"}, updated_at:"2026-01-01T00:00:00Z",
            head:{sha:"1111111111111111111111111111111111111111", ref:$r, repo:{full_name:"example/mf"}}, base:{ref:"main"}}' \
        --arg n "$1" --arg r "$2" --arg b "$3" --arg t "$4"
    jset labels.json '.[$n] = []' --arg n "$1"
}
# 每一轮：真的跑一次 agent-poll.sh；把这一轮对 issue 的加标签请求次数累加进 POSTS
tick() {
    : > "$CALLS"; : > "$LOG"
    env CODING_AGENT_CONFIG="$CONF" bash "$REPO_DIR/scripts/agent-poll.sh" >/dev/null 2>&1
    cat "$CALLS" >> "$ALLCALLS"
    LAST_POSTS=$(grep -c -- "-X POST repos/example/mf/issues/$ISSUE/labels" "$CALLS" || true)
    POSTS=$((POSTS + LAST_POSTS))
}
labels_of() { jq -r --arg n "$1" '(.[$n] // []) | sort | join(",")' "$GD/labels.json"; }
iw() { jq -c --arg n "$1" '.merge_followup.targets[$n].issue_write // null | if . == null then null else {attempts, inflight, outcome, residual} end' "$STATE"; }
human_mark() { jq -r --arg n "$1" '.merge_followup.targets[$n].human_added // false' "$STATE"; }
converged() { jq -r --arg n "$1" '(.merge_followup.targets[$n].converged // "") != ""' "$STATE"; }
log_has() { grep -qF -- "$1" "$LOG" && echo yes || echo no; }
comments_on() { jq -r --arg n "$1" '(.[$n] // []) | length' "$GD/comments.json"; }
# 这次测试开始以来对 <n> 的标签写入次数（加 + 摘），跨轮累计
writes_on() { grep -cE -- "-X (POST|DELETE) repos/example/mf/issues/$1/labels" "$ALLCALLS" || true; }

LIST=$'<!-- merge-followup:begin -->\n- 谁做：维护者 ｜ 做什么：部署后读回 ｜ 怎么触发：部署完成后\n<!-- merge-followup:end -->'
NONE='<!-- merge-followup:none -->'

echo "① 正常：Refs 的 PR 合并、issue 开着 → 一个请求挂 pending/human + Done，摘 pending/PR，交接收齐"
for body in "$LIST" "$NONE" ""; do
    fresh; ISSUE=10
    mkissue 10 "pending/PR"
    mkmerged 11 feature/issue-10 "Refs #10"$'\n\n'"$body" 2026-03-01T10:00:00Z
    tick
    what=$([ -z "$body" ] && echo 没写 || { [ "$body" = "$NONE" ] && echo 写明没有 || echo 有待办; })
    chk "（$what）issue 最终 Done + pending/human，pending/PR 已摘" "$(labels_of 10)" "Done,pending/human"
    chk "（$what）加标签的请求恰好一次" "$POSTS" 1
    chk "（$what）那一次请求同时带两个标签" "$(grep -- "-X POST repos/example/mf/issues/10/labels" "$CALLS" | grep -c -- 'labels\[\]=pending/human.*labels\[\]=Done')" 1
    chk "（$what）记录：收齐" "$(iw 10)" '{"attempts":1,"inflight":false,"outcome":"finished","residual":null}'
    chk "（$what）提醒记成 daemon 挂的" "$(human_mark 10)" true
    chk "（$what）PR 打 Done" "$(labels_of 11)" "Done"
    tick
    chk "（$what）下一轮零请求" "$LAST_POSTS" 0
done

echo "② 第一次被明确拒绝（4xx）、两个都不在 → 下一轮再试一次并写成（请求共 2 次）"
fresh; ISSUE=10
mkissue 10 "pending/PR"
mkmerged 11 feature/issue-10 "Refs #10" 2026-03-01T10:00:00Z
touch "$GD/F403rl_POST_issues_10_labels"
tick
chk "第一轮：请求 1 次、标签没变" "$POSTS|$(labels_of 10)" "1|pending/PR"
chk "第一轮：记录 rejected、次数 1" "$(iw 10)" '{"attempts":1,"inflight":false,"outcome":"rejected","residual":null}'
rm -f "$GD/F403rl_POST_issues_10_labels"
tick
chk "第二轮：再发一次写成" "$POSTS|$(labels_of 10)" "2|Done,pending/human"
chk "第二轮：记录收齐、次数 2" "$(iw 10)" '{"attempts":2,"inflight":false,"outcome":"finished","residual":null}'

echo "③ 连续两次被拒 → 第二次后停手，之后零请求（不会有第三次）"
fresh; ISSUE=10
mkissue 10 "pending/PR"
mkmerged 11 feature/issue-10 "Refs #10" 2026-03-01T10:00:00Z
touch "$GD/F403rl_POST_issues_10_labels"
tick; tick
chk "两轮共 2 次请求" "$POSTS" 2
chk "停手、残留 pending/PR" "$(iw 10)" '{"attempts":2,"inflight":false,"outcome":"yielded","residual":["pending/PR"]}'
rm -f "$GD/F403rl_POST_issues_10_labels"
tick; tick
chk "之后两轮零请求，总数仍是 2" "$POSTS" 2
chk "pending/PR 留着、没加任何标签" "$(labels_of 10)" "pending/PR"
chk "停手不把提醒记成 daemon 挂的" "$(human_mark 10)" false

echo "④ 歧义情况：都不再发，提醒不被挂回，pending/PR 留着"
# a. 请求成功、服务端只写了 Done
fresh; ISSUE=10
mkissue 10 "pending/PR"
mkmerged 11 feature/issue-10 "Refs #10" 2026-03-01T10:00:00Z
mkdir -p "$GD/F_post_label_noop_pending"; touch "$GD/F_post_label_noop_pending/human"
tick
chk "a 当轮停手" "$(iw 10 | jq -r .outcome)|$(log_has '让位停手')" "yielded|yes"
chk "a 日志不报交接完成" "$(log_has '交接完成（第')" no
rm -rf "$GD/F_post_label_noop_pending"
tick
chk "a 下一轮零请求（共 1 次），提醒仍不在，pending/PR 留着" "$POSTS|$(labels_of 10)" "1|Done,pending/PR"
chk "a 停手不把提醒记成 daemon 挂的" "$(human_mark 10)" false
# b. 两个都写上，维护者在第一次读回前摘掉提醒
fresh; ISSUE=10
mkissue 10 "pending/PR"
mkmerged 11 feature/issue-10 "Refs #10" 2026-03-01T10:00:00Z
cat > "$GD/hook_after_POST_issues_10_labels_1" <<SH
jq '.["10"] -= ["pending/human"]' "$GD/labels.json" > "$GD/l.tmp" && mv "$GD/l.tmp" "$GD/labels.json"
SH
tick
chk "b 当轮停手" "$(iw 10 | jq -r .outcome)" yielded
tick
chk "b 下一轮零请求，人摘掉的提醒没被挂回" "$POSTS|$(labels_of 10)" "1|Done,pending/PR"
# c. 请求成功、读回失败；维护者随后摘掉提醒，下一轮才读到只剩 Done
fresh; ISSUE=10
mkissue 10 "pending/PR"
mkmerged 11 feature/issue-10 "Refs #10" 2026-03-01T10:00:00Z
cat > "$GD/hook_after_POST_issues_10_labels_1" <<SH
touch "$GD/F_issues_10"
SH
tick
chk "c 当轮不记完成、请求在途记号留着" "$(iw 10 | jq -c '{inflight, outcome}')" '{"inflight":true,"outcome":""}'
rm -f "$GD/F_issues_10"
jset labels.json '.["10"] -= ["pending/human"]'
tick
chk "c 下一轮进入交接、判为结果不明而停手" "$(log_has '让位停手')|$(iw 10 | jq -r .outcome)" "yes|yielded"
chk "c 下一轮零请求，提醒没被挂回" "$POSTS|$(labels_of 10)" "1|Done,pending/PR"
# d. 服务端已写入、回 504 一类的服务器错误，维护者在读回前摘掉两个标签
fresh; ISSUE=10
mkissue 10 "pending/PR"
mkmerged 11 feature/issue-10 "Refs #10" 2026-03-01T10:00:00Z
touch "$GD/Flost_post_labels"
cat > "$GD/hook_after_POST_issues_10_labels_1" <<SH
jq '.["10"] -= ["pending/human", "Done"]' "$GD/labels.json" > "$GD/l.tmp" && mv "$GD/l.tmp" "$GD/labels.json"
SH
tick
chk "d 读回两个都不在仍停手（服务器错误不算拒绝）" "$(iw 10 | jq -r .outcome)" yielded
rm -f "$GD/Flost_post_labels"
tick; tick
chk "d 之后零请求，两个标签都没被挂回" "$POSTS|$(labels_of 10)" "1|pending/PR"

echo "⑤ 回复没有状态码（连接断开）→ 当轮不记完成；下一轮按可能已写停手，不重发"
fresh; ISSUE=10
mkissue 10 "pending/PR"
mkmerged 11 feature/issue-10 "Refs #10" 2026-03-01T10:00:00Z
touch "$GD/Fnostatus_post_labels"
tick
chk "当轮：请求在途记号留着" "$(iw 10 | jq -c '{attempts, inflight}')" '{"attempts":1,"inflight":true}'
rm -f "$GD/Fnostatus_post_labels"
tick
chk "下一轮停手、零请求" "$POSTS|$(iw 10 | jq -r .outcome)" "1|yielded"
chk "已写上的两个标签留着，pending/PR 也留着（不确定就不摘）" "$(labels_of 10)" "Done,pending/PR,pending/human"
chk "残留标签照实记" "$(iw 10 | jq -c .residual)" '["Done","pending/PR","pending/human"]'

echo "⑥ 服务器错误（5xx）且没写上 → 当轮停手，之后零请求"
fresh; ISSUE=10
mkissue 10 "pending/PR"
mkmerged 11 feature/issue-10 "Refs #10" 2026-03-01T10:00:00Z
touch "$GD/F_post_labels"
tick
rm -f "$GD/F_post_labels"
tick
chk "共 1 次请求、停手、只剩 pending/PR" "$POSTS|$(iw 10 | jq -r .outcome)|$(labels_of 10)" "1|yielded|pending/PR"

echo "⑦ 发请求前的记录落不下 / 读不出 → 不发请求"
fresh; ISSUE=10
mkissue 10 "pending/PR"
mkmerged 11 feature/issue-10 "Refs #10" 2026-03-01T10:00:00Z
tick   # 先让这次交接建好目标记录，再把记录写坏
jq '.merge_followup.targets["10"].issue_write = {prs: [11], attempts: "x", inflight: false, outcome: ""} | del(.merge_followup.targets["10"].converged)' \
    "$STATE" > "$STATE.tmp" && mv "$STATE.tmp" "$STATE"
jset labels.json '.["10"] = ["pending/PR"]'
POSTS=0
tick
chk "记录读不出：零请求、标签不动" "$POSTS|$(labels_of 10)" "0|pending/PR"
chk "记录读不出：确实走到了交接（日志）" "$(log_has '加标签记录读不出')" yes

echo "⑧ 人在交接前已亲手挂 pending/human → 让位，零请求；之后再合并一个 PR 仍不动人挂的提醒"
fresh; ISSUE=10
mkissue 10 "pending/PR,pending/human"
mkmerged 11 feature/issue-10 "Refs #10" 2026-03-01T10:00:00Z
tick
chk "零请求、确实走到了交接并停手" "$POSTS|$(log_has '让位停手')" "0|yes"
chk "人挂的提醒保留、没有 Done" "$(labels_of 10)" "pending/PR,pending/human"
chk "停手不把提醒记成 daemon 挂的" "$(human_mark 10)" false
mkmerged 12 feature/issue-10 "Refs #10" 2026-03-02T10:00:00Z
tick
chk "第二次合并：仍零请求" "$POSTS" 0
chk "第二次合并：记录按新的 PR 集合重来并停手" "$(jq -c '.merge_followup.targets["10"].issue_write | [.prs, .outcome]' "$STATE")" '[[11,12],"yielded"]'

echo "⑨ 第一次交接收齐后再合并第二个 PR → 让位、零请求，标签不变"
fresh; ISSUE=10
mkissue 10 "pending/PR"
mkmerged 11 feature/issue-10 "Refs #10" 2026-03-01T10:00:00Z
tick
mkmerged 12 feature/issue-10 "Refs #10" 2026-03-02T10:00:00Z
tick
chk "共 1 次请求，标签仍是 Done + pending/human" "$POSTS|$(labels_of 10)" "1|Done,pending/human"
chk "第二次合并的交接也收敛了" "$(converged 10)" true

echo "⑩ issue 已有结果之后 PR 自己的标签写失败 → 下一轮只补 PR，issue 零请求"
for pre in finished yielded; do
    fresh; ISSUE=10
    mkissue 10 "pending/PR"
    mkmerged 11 feature/issue-10 "Refs #10" 2026-03-01T10:00:00Z
    [ "$pre" = yielded ] && touch "$GD/F_post_labels"
    touch "$GD/F_POST_issues_11_labels"
    tick
    rm -f "$GD/F_post_labels"
    chk "（$pre）第一轮：issue 有结果、PR 没写成、没收敛" "$(iw 10 | jq -r .outcome)|$(labels_of 11)|$(converged 10)" "$pre||false"
    rm -f "$GD/F_POST_issues_11_labels"
    tick
    chk "（$pre）第二轮：issue 零请求（共 1 次），PR 补上 Done，收敛" "$POSTS|$(labels_of 11)|$(converged 10)" "1|Done|true"
done

echo "⑪ 同一批 PR 的交接在 issue 结果落盘之后、收敛之前中断 → 重来时不再发请求"
fresh; ISSUE=10
mkissue 10 "pending/PR"
mkmerged 11 feature/issue-10 "Refs #10" 2026-03-01T10:00:00Z
tick
# 模拟收敛记录没写成就退出：只抹掉「已收敛」，issue 的结果记录照旧
jq 'del(.merge_followup.targets["10"].converged) | .merge_followup.prs["11"] |= del(.handed)' "$STATE" > "$STATE.tmp" && mv "$STATE.tmp" "$STATE"
tick
chk "重来那一轮 issue 零请求（共 1 次），标签不变" "$POSTS|$(labels_of 10)" "1|Done,pending/human"
chk "重来那一轮确实读了记录（日志）" "$(log_has '这次交接已有结果')" yes

echo "⑫ 人先挂了提醒（零次请求就让位）、PR 自己的标签写失败 → 下一轮记录读得出，只补 PR，提醒不动"
fresh; ISSUE=10
mkissue 10 "pending/PR,pending/human"
mkmerged 11 feature/issue-10 "Refs #10" 2026-03-01T10:00:00Z
touch "$GD/F_POST_issues_11_labels"
tick
chk "第一轮：零请求、让位、PR 没写成、没收敛" "$POSTS|$(iw 10 | jq -r .outcome)|$(labels_of 11)|$(converged 10)" "0|yielded||false"
chk "零次请求的让位记录形状完整（次数 0）" "$(iw 10)" '{"attempts":0,"inflight":false,"outcome":"yielded","residual":["pending/PR","pending/human"]}'
rm -f "$GD/F_POST_issues_11_labels"
tick
chk "第二轮：PR 补上 Done、收敛，issue 仍零请求" "$POSTS|$(labels_of 11)|$(converged 10)" "0|Done|true"
chk "第二轮：没有「记录读不出」" "$(log_has '加标签记录读不出')" no
chk "人挂的提醒留着、没有 Done" "$(labels_of 10)" "pending/PR,pending/human"

echo "⑬ 已有记录坏了（缺 PR 列表、类型不对、编号写成字符串 / 重复 / 乱序、次数无效）→ 停手核实：零请求、记录原样留着"
for bad in '{attempts: 2, inflight: false, outcome: "rejected"}' \
           '{prs: "11", attempts: 2, inflight: false, outcome: "rejected"}' \
           '{prs: [], attempts: 2, inflight: false, outcome: "rejected"}' \
           '{prs: [11], attempts: -1, inflight: false, outcome: "rejected"}' \
           '{prs: [11], attempts: 1.5, inflight: false, outcome: "rejected"}' \
           '{prs: [11], attempts: 3, inflight: false, outcome: "rejected"}' \
           '{prs: ["11"], attempts: 2, inflight: false, outcome: "rejected"}' \
           '{prs: [11, 11], attempts: 2, inflight: false, outcome: "rejected"}' \
           '{prs: [12, 11], attempts: 2, inflight: false, outcome: "rejected"}' \
           '"broken"'; do
    fresh; ISSUE=10
    mkissue 10 "pending/PR"
    mkmerged 11 feature/issue-10 "Refs #10" 2026-03-01T10:00:00Z
    tick
    jq ".merge_followup.targets[\"10\"].issue_write = $bad | del(.merge_followup.targets[\"10\"].converged)" \
        "$STATE" > "$STATE.tmp" && mv "$STATE.tmp" "$STATE"
    jset labels.json '.["10"] = ["pending/PR"]'
    before=$(jq -c '.merge_followup.targets["10"].issue_write' "$STATE")
    POSTS=0
    tick
    chk "（$bad）零请求、标签不动" "$POSTS|$(labels_of 10)" "0|pending/PR"
    chk "（$bad）记录原样留着" "$(jq -c '.merge_followup.targets["10"].issue_write' "$STATE")" "$before"
    chk "（$bad）确实走到了交接（日志）" "$(log_has '加标签记录读不出')" yes
done

echo "⑭ 被拒之后读回的标签有一项缺名字 → 不算「两个都不在」：不重发，下一轮按可能已写让位"
fresh; ISSUE=10
mkissue 10 "pending/PR"
mkmerged 11 feature/issue-10 "Refs #10" 2026-03-01T10:00:00Z
touch "$GD/F403rl_POST_issues_10_labels"
cat > "$GD/hook_fail_POST_issues_10_labels" <<SH
echo '.labels += [{}]' > "$GD/jq_issues_10"
SH
tick
chk "当轮：请求 1 次、不记被拒、在途记号留着" "$POSTS|$(iw 10 | jq -c '{attempts, inflight, outcome}')" '1|{"attempts":1,"inflight":true,"outcome":""}'
chk "当轮：日志说读回不完整" "$(log_has '读回不完整')" yes
rm -f "$GD/F403rl_POST_issues_10_labels" "$GD/hook_fail_POST_issues_10_labels" "$GD/jq_issues_10"
tick; tick
chk "之后零请求（共 1 次）、停手、只剩 pending/PR" "$POSTS|$(iw 10 | jq -r .outcome)|$(labels_of 10)" "1|yielded|pending/PR"

echo "⑮ 504 的错误正文里提到 HTTP 404 → 按状态行算服务器错误：停手，不重发"
fresh; ISSUE=10
mkissue 10 "pending/PR"
mkmerged 11 feature/issue-10 "Refs #10" 2026-03-01T10:00:00Z
touch "$GD/F504msg_post_labels"
tick
chk "当轮停手、日志记的是 504" "$(iw 10 | jq -r .outcome)|$(log_has '状态 504')" "yielded|yes"
rm -f "$GD/F504msg_post_labels"
tick; tick
chk "之后零请求（共 1 次），只剩 pending/PR" "$POSTS|$(labels_of 10)" "1|pending/PR"

echo "⑯ 请求结果不明之后连续两轮读回的标签不完整（有一项缺名字）→ 不记结果、不收敛、不发请求；读得完整之后照实停手"
fresh; ISSUE=10
mkissue 10 "pending/PR"
mkmerged 11 feature/issue-10 "Refs #10" 2026-03-01T10:00:00Z
touch "$GD/Fnostatus_post_labels"
tick
rm -f "$GD/Fnostatus_post_labels"
echo '.labels += [{}]' > "$GD/jq_issues_10"   # issue 状态照常读得到，只有标签不完整
tick; tick
chk "两轮读回不完整：零新请求、在途记号留着、没收敛" "$POSTS|$(iw 10 | jq -c '{inflight, outcome}')|$(converged 10)" '1|{"inflight":true,"outcome":""}|false'
# 发清单前的读取也要求标签读全（PR #865 复审第 3 轮），所以停在交接最前面的判定，比让位更早；结果一样：不记、不发
chk "两轮读回不完整：确实走到了交接，停在最先读 issue 的那次判定（日志）" "$(log_has '有标签缺名字')" yes
rm -f "$GD/jq_issues_10"
tick
chk "读得完整之后：停手、残留照实记、仍零新请求" "$POSTS|$(iw 10 | jq -r .outcome)|$(iw 10 | jq -c .residual)" '1|yielded|["Done","pending/PR","pending/human"]'
chk "读得完整之后：交接收敛（PR 有 Done）" "$(converged 10)|$(labels_of 11)" "true|Done"

echo "⑰ 连续两次被拒停手之后，真的又合并了一个 PR → 新的一次交接，可以再发请求并写成"
fresh; ISSUE=10
mkissue 10 "pending/PR"
mkmerged 11 feature/issue-10 "Refs #10" 2026-03-01T10:00:00Z
touch "$GD/F403rl_POST_issues_10_labels"
tick; tick
chk "第一次合并：共 2 次请求后停手" "$POSTS|$(iw 10 | jq -c '{attempts, outcome}')" '2|{"attempts":2,"outcome":"yielded"}'
rm -f "$GD/F403rl_POST_issues_10_labels"
mkmerged 12 feature/issue-10 "Refs #10" 2026-03-02T10:00:00Z
tick
chk "第二次合并：再发 1 次并写成（共 3 次）" "$POSTS|$(labels_of 10)" "3|Done,pending/human"
chk "第二次合并：记录按新的 PR 集合从头记" "$(jq -c '.merge_followup.targets["10"].issue_write | [.prs, .attempts, .outcome]' "$STATE")" '[[11,12],1,"finished"]'

echo "⑱ 读到的 issue 标签有一项缺名字 → 不发清单、不写任何标签、不记结果；读得完整之后只补一次清单并写成"
fresh; ISSUE=10
mkissue 10 "pending/PR"
mkmerged 11 feature/issue-10 "Refs #10" 2026-03-01T10:00:00Z
echo '.labels += [{}]' > "$GD/jq_issues_10"
tick; tick
chk "读不完整（两轮）：零清单、零标签写入、标签不动、没收敛" "$(comments_on 10)|$(writes_on 10)|$(writes_on 11)|$(labels_of 10)|$(converged 10)" "0|0|0|pending/PR|false"
chk "读不完整：确实到了发清单前的判定（日志）" "$(log_has '有标签缺名字')" yes
chk "读不完整：没有记任何结果" "$(iw 10)" null
rm -f "$GD/jq_issues_10"
tick
chk "读得完整之后：清单恰好一条，一个请求写成、收敛" "$(comments_on 10)|$POSTS|$(labels_of 10)|$(converged 10)" "1|1|Done,pending/human|true"
chk "读得完整之后：PR 打上 Done" "$(labels_of 11)" "Done"

echo "⑲ 读到的合并 PR 标签有一项缺名字 → 同样不发清单、不写标签；恢复后照常"
fresh; ISSUE=10
mkissue 10 "pending/PR"
mkmerged 11 feature/issue-10 "Refs #10" 2026-03-01T10:00:00Z
echo '.labels += [{}]' > "$GD/jq_pulls_11"
tick
chk "读不完整：零清单、零标签写入、没收敛" "$(comments_on 10)|$(writes_on 10)|$(writes_on 11)|$(converged 10)" "0|0|0|false"
chk "读不完整：确实走到了交接（日志里发现了合并）" "$(log_has '发现 1 个新合并的 PR')" yes
rm -f "$GD/jq_pulls_11"
tick
chk "读得完整之后：清单一条，issue 和 PR 都写成" "$(comments_on 10)|$(labels_of 10)|$(labels_of 11)|$(converged 10)" "1|Done,pending/human|Done|true"

echo "⑳ PR 登记了合并后待办、读到的 issue 状态词不认得 → 不发清单、不写标签；恢复后清单只补一条并写成"
fresh; ISSUE=10
mkissue 10 "pending/PR"
mkmerged 11 feature/issue-10 "Refs #10"$'\n\n'"$LIST" 2026-03-01T10:00:00Z
echo '.state = "weird"' > "$GD/jq_issues_10"
tick; tick
chk "状态不认得（两轮）：零清单、零标签写入、标签不动、没收敛" "$(comments_on 10)|$(writes_on 10)|$(writes_on 11)|$(labels_of 10)|$(converged 10)" "0|0|0|pending/PR|false"
chk "状态不认得：确实到了发清单前的判定（日志）" "$(log_has '状态不认得')" yes
chk "状态不认得：没有记任何结果" "$(iw 10)" null
rm -f "$GD/jq_issues_10"
tick
chk "恢复后：清单恰好一条且带着待办，issue 和 PR 都写成、收敛" "$(comments_on 10)|$(jq -r '.["10"][0].body | contains("部署后读回")' "$GD/comments.json")|$(labels_of 10)|$(labels_of 11)|$(converged 10)" "1|true|Done,pending/human|Done|true"
tick
chk "再下一轮：清单仍只有一条" "$(comments_on 10)" 1

report_counts "$pass" "$fail"
[ "$fail" = 0 ]

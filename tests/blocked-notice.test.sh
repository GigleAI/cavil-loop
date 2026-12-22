#!/usr/bin/env bash
# kind: e2e
# parts: 5
# 等前置时同时告知人（GitHub#904）：条件满足后照样自动继续，人亲手叫停仍然有效。
#
# 跑法：bash tests/blocked-notice.test.sh（TEST_PART=K/5 只跑一份）
# 依赖：bash、jq、python3、git。不碰网络：有状态的假 GitHub（tests/lib/fake_github.py；放了 events_cap，事件才带
# 真格式的全局编号）+ 假 tmux，HOME 在临时目录。登记走真实的 scripts/blocked-notice.sh，轮询每轮真的起 agent-poll.sh。
#
# 错了都不报错：把叫停当告知 → 人喊停了照样开工；把告知当叫停 → 条目永远停着；恢复到一半没接上 → 丢了派工标签。
#   第 1 份：共享样例（和客户端同一份）+ 登记脚本的每个失败点
#   第 2 份：登记之后的整个生命周期（恢复、叫停、人摘掉、交人、读失败）
#   第 3 份：恢复的每个写入步骤失败 / 结果未知、写入之间人插手、等人 PR 的冲突检查、派工说明
#   第 4、5 份：登记、恢复的每一次写之前，条目在最后一次查询期间变了（关闭、交接、PR 换了提交……）→ 后面零写入
set -uo pipefail
# shellcheck source=lib/report.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/report.sh"
# shellcheck source=lib/parts.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/parts.sh"
TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(dirname "$TEST_DIR")"
SANDBOX=$(mktemp -d)
trap '[ -n "${KEEP_SANDBOX:-}" ] && echo "SANDBOX=$SANDBOX" || rm -rf "${SANDBOX:?}"' EXIT
mkdir -p "$SANDBOX/bin" "$SANDBOX/home"
export HOME="$SANDBOX/home" GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 TZ=UTC CAVIL_STEP_RETRY_SLEEP=0
unset CODING_AGENT_RELEASE_ROOT LABEL_PENDING_BLOCKED LABEL_PENDING_LATER LABEL_AUTOPILOT LOOP_ACCOUNT_DEDICATED
for __v in $(compgen -v DISPATCH_); do unset "$__v"; done; unset __v
unset GH_TOKEN WRITE_GH_TOKEN GITHUB_TOKEN POLL_FAKE_NOW
bash "$TEST_DIR/lib/fake_gh_client.sh" install "$SANDBOX/bin/gh" python3 "$TEST_DIR/lib/fake_github.py"
printf '#!/usr/bin/env bash\ncase "$1" in has-session|ls|list-sessions) exit 1 ;; esac\nexit 0\n' > "$SANDBOX/bin/tmux"
chmod +x "$SANDBOX/bin/tmux"

pass=0; fail=0
chk() {
    if [ "$2" = "$3" ]; then echo "  ✅ $1"; pass=$((pass+1)); else echo "  ❌ $1 (期望 [$3]，实得 [$2])"; fail=$((fail+1)); fi
}
T0=1790000000
export FAKE_GH_REPO="example/ap"
R="repos/example/ap"; W="$SANDBOX/run"; GD="$W/gh"; CONF="$W/c.config"; CALLS="$GD/calls.log"; STATE="$W/state/state.json"

fresh() {   # <专用声明那一行，可空> [额外配置行…]
    rm -rf "${W:?}"; mkdir -p "$W/state" "$W/wt" "$GD"; export FAKE_GH_DIR="$GD"
    git init -q "$W/project"
    cat > "$CONF" <<CONF
REPO="example/ap"
PROJECT_ROOT="$W/project"
WORKTREE_BASE="$W/wt"
STATE_DIR="$W/state"
TMUX_PREFIX="bntest"
BRANCH_PREFIX="feature/issue-"
SESSION_NAME_PREFIX="issue"
LABEL_PENDING_AGENT="pending/agent"
LABEL_PENDING_HUMAN="pending/human"
LABEL_AGENT_DOING="doing/agent"
LABEL_PENDING_REVIEW="pending/review"
LABEL_AUTOPILOT=""
ENABLE_ROUND_LOG=""
POST_MERGE_RETROSPECTIVE=false
AUTO_CLEANUP_ON_MERGE=false
PENDING_HUMAN_CONFLICT_CHECK=false
POLL_BACKOFF_LADDER=""
PRICE_AUTO_FETCH=0
MAX_CONCURRENT_WORKERS=0
PATH="$SANDBOX/bin:\$PATH"
GH_TOKEN="fake-token-for-test"
CONF
    local l; for l in "$@"; do [ -z "$l" ] || printf '%s\n' "$l" >> "$CONF"; done
    local f; for f in items labels events comments perms blocked_by; do echo '{}' > "$GD/$f.json"; done
    echo loop-bot > "$GD/me"; echo 310 > "$GD/events_cap"
    printf '## 告知：结论写好了\n\n在等 #11。\n\n<!-- agent-blocked-by: #11 resume=pending/agent -->\n\n<!-- agent-metrics x=1 -->\n' > "$W/body.md"
}
DED='LOOP_ACCOUNT_DEDICATED=true'
jset() { local f="$GD/$1" e="$2"; shift 2; jq "$@" "$e" "$f" > "$f.tmp" && mv "$f.tmp" "$f"; }
mkissue() {   # <n> <labels_csv> [state] [reason]
    jset items.json '.[$n] = {kind:"issue", state:$s, title:"t", body:"需求", user:{login:"maint"}, updated_at:"2026-01-01T00:00:00Z"} | if $r == "" then . else .[$n].state_reason = $r end' \
        --arg n "$1" --arg s "${3:-open}" --arg r "${4:-}"
    jset labels.json '.[$n] = ($l | split(",") | map(select(. != "")))' --arg n "$1" --arg l "$2"
    jset events.json '.[$n] = [($l | split(",")[] | select(. != "")) | {event:"labeled", label:{name:.}, actor:{login:"loop-bot", type:"User"}, created_at:"2026-01-01T00:00:00Z"}]' --arg n "$1" --arg l "$2"
}
finish11() { jset items.json '.["11"].state = "closed" | .["11"].state_reason = $r' --arg r "${1:-completed}"; }
as() { local who="$1"; shift; echo "$who" > "$GD/me"; "$SANDBOX/bin/gh" "$@" >/dev/null 2>&1; echo loop-bot > "$GD/me"; }
put() { as "$1" api -X POST "$R/issues/10/labels" -f "labels[]=$2"; }         # <谁> <标签>
drop() { as "$1" api -X DELETE "$R/issues/10/labels/${2//\//%2F}"; }           # <谁> <标签>
gh_snip() { printf 'export FAKE_GH_DIR=%q FAKE_GH_REPO=%q; echo %q > %q/me; %q %s >/dev/null 2>&1; echo loop-bot > %q/me\n' "$GD" "$FAKE_GH_REPO" "$1" "$GD" "$SANDBOX/bin/gh" "$2" "$GD"; }
S_PUT="api -X POST $R/issues/10/labels -f 'labels[]=pending/human'"
S_DROP="api -X DELETE $R/issues/10/labels/pending%2Fhuman"
hook() { { echo '#!/usr/bin/env bash'; cat; } > "$GD/$1"; }                    # <hook 文件名>，内容走 stdin
reg() { bash "$REPO_DIR/scripts/blocked-notice.sh" --config "$CONF" 10 --body "$W/body.md" > "$W/out" 2>/dev/null; echo "$?/$(tail -1 "$W/out" | sed 's/^RESULT=//')"; }
tick() { : > "$CALLS"; env POLL_FAKE_NOW="$1" CODING_AGENT_CONFIG="$CONF" bash "$REPO_DIR/scripts/agent-poll.sh" >/dev/null 2>&1; }
labels_of() { jq -r --arg n "${1:-10}" '(.[$n] // []) | sort | join(",")' "$GD/labels.json"; }
n_calls() { grep -cE -- "$1" "$CALLS" 2>/dev/null || true; }
writes() { n_calls "^gh api -X (POST|PUT|DELETE|PATCH) "; }
yes_if_pos() { [ "${1:-0}" -gt 0 ] && echo yes || echo no; }
cwith() { jq -r '(.["10"] // [])[].body' "$GD/comments.json" | grep -cF -- "$1" || true; }
notice_id() { jq -r '(.["10"] // [])[].body' "$GD/comments.json" | grep -oE ' notice=[^ ]+' | head -1 | sed 's/ notice=//'; }
queued() { grep -E '派工队列' "$W/state/poll.log" | tail -1 | grep -c "issue#10(" || true; }
last_human_id() { "$SANDBOX/bin/gh" api "$R/issues/10/events" | jq -r '[.[] | select(.event == "labeled" and .label.name == "pending/human")] | last | .node_id'; }
ready() { fresh "${1-$DED}" "${@:2}"; mkissue 10 doing/agent; mkissue 11 ""; }   # 派工手里的条目 10，等 11
noticed() { ready "$DED" "$@"; NR=$(reg); [ "$NR" = "0/noticed" ] || chk "布置：登记成告知" "$NR" 0/noticed; }

# 查询期间条目变了（PR #906 复审）：钩子直接改假 GitHub 的数据，并记下那一刻的调用日志行数；之后不许再有写入。
# 不产生标签记录，所以测到的是「写之前重读条目」，不是「从标签记录里看出来」
mkpr10() { jset items.json '.["10"] += {kind:"pr", merged:false, draft:false, head:{sha:("1" * 40), ref:"feature/issue-10", repo:{full_name:"example/ap"}}, base:{ref:"main"}}'; }
change_snip() {   # <变化>
    local f=items.json e
    case "$1" in
        关闭) e='.["10"].state = "closed"' ;;
        交人) f=labels.json; e='.["10"] = ((.["10"] - ["doing/agent"]) + ["pending/human"] | unique)' ;;
        暂缓) f=labels.json; e='.["10"] += ["pending/later"]' ;;
        新提交) e='.["10"].head.sha = ("2" * 40)' ;;
        换目标分支) e='.["10"].base.ref = "dev"' ;;
        换来源) e='.["10"].head.repo.full_name = "fork/ap"' ;;
        读不到) printf 'touch %q\n' "$GD/F_issues_10" ;;
    esac
    [ -z "${e:-}" ] || printf 'jq %q %q > %q && mv %q %q\n' "$e" "$GD/$f" "$GD/x" "$GD/x" "$GD/$f"
    printf 'wc -l < %q > %q\n' "$CALLS" "$GD/changed_at"
}
writes_after() {   # 变化之后的写入次数；钩子没跑过 = 「没变过」
    [ -s "$GD/changed_at" ] || { echo 没变过; return; }
    tail -n "+$(($(cat "$GD/changed_at") + 1))" "$CALLS" | grep -cE '^gh api -X (POST|PUT|DELETE|PATCH) ' || true
}

if part_on 1; then
echo "【1】共享样例：告知 / 叫停 / 分不清"
fresh ""
cat > "$W/verdicts.sh" <<'V'
source "$1/scripts/_lib.sh" >/dev/null 2>&1; set +e
F="$1/tests/fixtures/blocked-notices.json"; me=$(jq -r .me "$F")
for i in $(seq 0 $(( $(jq '.cases | length' "$F") - 1 ))); do
    ev=$(jq -c --argjson i "$i" '[[.cases[$i].events[] | {id: .[0], node_id: "LE_\(.[0])", event: .[1], label: {name: .[2]}, actor: {login: .[3]}, created_at: (1767225600 + .[0] | todate)}]]' "$F")
    cm=$(jq -c --argjson i "$i" '[[.cases[$i].comments[] | {id: .[0], body: .[1], user: {login: .[2]}, author_association: .[3], created_at: (1767225600 + .[0] | todate)}]]' "$F")
    since=$(jq -r '[.[][] | select(.event == "unlabeled" and .label.name == "pending/blocked")] | last | .created_at // ""' <<<"$ev")
    round=$(jq '[.[][] | select(.event == "labeled" and .label.name == "pending/blocked")] | last | .id' <<<"$ev")
    n=$(blocked_mark_pick "$me" example/ap "$since" <<<"$cm" | jq -c .notices)
    on=$(jq -r --argjson i "$i" 'if .cases[$i].on then "yes" else "no" end' "$F")
    blocked_human_verdict "$n" "$on" pending/human "$round" "$me" <<<"$ev" | jq -r .h
done
V
got=$(CODING_AGENT_CONFIG="$CONF" bash "$W/verdicts.sh" "$REPO_DIR")
FIX="$TEST_DIR/fixtures/blocked-notices.json"
i=0; while IFS=$'\t' read -r name want; do i=$((i+1)); chk "$name" "$(sed -n "${i}p" <<<"$got")" "$want"; done < <(jq -r '.cases[] | [.name, .want] | @tsv' "$FIX")
chk "样例五种结论都有" "$(jq -c '[.cases[].want] | unique' "$FIX")" '["none","notice","restop","stop","unknown"]'

echo "【2】登记成功：两个标签、编号对得上、只发一条"
ready
chk "声明专用 → noticed" "$(reg)" 0/noticed
chk "标签" "$(labels_of)" pending/blocked,pending/human
chk "登记里的编号就是打上等人标签那次" "$(notice_id)" "$(last_human_id)"
chk "评论只有一条、正文其余原样、机器记录仍在最后" "$(jq -r '.["10"] | length' "$GD/comments.json")/$(cwith '## 告知：结论写好了')/$(jq -r '.["10"][0].body' "$GD/comments.json" | grep . | tail -1)" "1/1/<!-- agent-metrics x=1 -->"
chk "一次请求加两个标签" "$(n_calls 'POST .*issues/10/labels -f labels\[\]=pending/blocked -f labels\[\]=pending/human')" 1

echo "【3】没声明 / 空 / 写错 / 查不到写入账号：只挂等前置标签、没有编号，之后照常自动继续"
for c in "" 'LOOP_ACCOUNT_DEDICATED=""' 'LOOP_ACCOUNT_DEDICATED=yes' NOLOGIN; do
    if [ "$c" = NOLOGIN ]; then ready "$DED"; : > "$GD/F_user"; else ready "$c"; fi
    chk "[${c:-没写}] → waiting" "$(reg)" 0/waiting
    chk "[${c:-没写}] 标签 / 编号" "$(labels_of)/$(cwith notice=)" pending/blocked/0
    rm -f "${GD:?}/F_user"; finish11; tick $T0
    chk "[${c:-没写}] 前置完成 → 自动继续" "$(labels_of)" pending/agent
done

echo "【4】同一时刻人先打了 pending/human"
# 人的请求在 agent 那次加标签之前生效；之后 daemon 必须当叫停
race4() {   # <声明> <谁>
    ready "$1"; gh_snip "$2" "$S_PUT" | hook hook_POST_issues_10_labels_1
}
race4 "$DED" maint
chk "声明专用、人用自己的账号先成功 → stopped" "$(reg)" 5/stopped
chk "没有编号、两个标签都在" "$(cwith notice=)/$(labels_of)" 0/pending/blocked,pending/human
finish11; tick $T0
chk "条件满足后零写入" "$(writes)" 0
chk "到达性 · 那一轮读了 #10 的评论" "$(yes_if_pos "$(n_calls "$R/issues/10/comments")")" yes
race4 "" loop-bot
chk "共用账号（没声明）、人先成功 → 读回多了人的标签，停止登记" "$(reg)" 6/failed
chk "人的 pending/human 还在、没发登记" "$(cwith agent-blocked-by)/$(labels_of)" 0/doing/agent,pending/blocked,pending/human
finish11; tick $T0
chk "共用账号：条件满足后零写入、不派工" "$(writes)/$(queued)" 0/0

echo "【5】登记的每个失败点：不写错编号；人随后打 pending/human 不会自动继续"
after_stop() {   # <名字>：人用自己的账号重新打一次，条件满足，daemon 不动
    drop maint pending/human; put maint pending/human; put loop-bot pending/blocked; drop loop-bot doing/agent; finish11; tick $T0
    chk "$1：之后人打 pending/human → 不自动继续" "$(writes)/$(labels_of)" 0/pending/blocked,pending/human
    chk "$1：到达性 · 那一轮读了标签记录" "$(yes_if_pos "$(n_calls "$R/issues/10/events")")" yes
}
ready; : > "$GD/F_post_labels"; chk "加标签失败 → failed" "$(reg)" 6/failed
chk "加标签失败：没发评论、标签没动" "$(cwith agent-blocked-by)/$(labels_of)" 0/doing/agent; rm "${GD:?}/F_post_labels"; after_stop 加标签失败
ready; : > "$GD/Flost_post_labels"; chk "加标签已生效、回音丢了 → 记录证明得了，仍是 noticed" "$(reg)" 0/noticed
chk "编号正确" "$(notice_id)" "$(last_human_id)"; rm "${GD:?}/Flost_post_labels"; after_stop 加标签回音丢失
ready; echo "touch $GD/F_issues_10_events" | hook hook_after_POST_issues_10_labels_1
chk "加完一直读不到标签记录 → 核对不了归属，不发登记" "$(reg)" 6/failed
chk "没发登记、标签没再动" "$(cwith agent-blocked-by)/$(labels_of)" 0/doing/agent,pending/blocked,pending/human; rm "${GD:?}/F_issues_10_events"; after_stop 记录读不到
ready; { gh_snip maint "$S_DROP"; gh_snip maint "$S_PUT"; } | hook hook_after_POST_issues_10_labels_1
chk "期间多出一次事件 → stopped" "$(reg)/$(cwith notice=)" 5/stopped/0; after_stop 多出一次事件
ready; gh_snip maint "$S_DROP" | hook hook_after_POST_issues_10_labels_1
chk "期间人摘掉了 pending/human → 停止登记，不替人改回去" "$(reg)/$(cwith agent-blocked-by)/$(labels_of)" "6/failed/0/doing/agent,pending/blocked"
ready; gh_snip loop-bot "api -X DELETE $R/issues/10/labels/doing%2Fagent" | hook hook_after_POST_issues_10_labels_1
chk "期间 doing/agent 被摘（daemon 交人）→ 不再发登记" "$(reg)/$(cwith agent-blocked-by)" 6/failed/0; after_stop 正在处理标签被摘
ready; : > "$GD/F_post_comment"; chk "评论失败 → failed" "$(reg)" 6/failed
chk "评论失败：doing/agent 留着" "$(labels_of)" doing/agent,pending/blocked,pending/human; rm "${GD:?}/F_post_comment"; after_stop 评论失败
ready; : > "$GD/F_post_comment_lost"; chk "评论已发、回音丢了 → noticed" "$(reg)" 0/noticed
chk "评论没有重复" "$(cwith agent-blocked-by)" 1; rm "${GD:?}/F_post_comment_lost"; after_stop 评论回音丢失
ready; : > "$GD/F_delete_labels"; chk "摘 doing/agent 失败 → failed" "$(reg)" 6/failed
ready; : > "$GD/F_issues_10_events"; : > "$CALLS"; chk "开始前读不到标签记录 → unknown、零写入" "$(reg)/$(writes)" 4/unknown/0
for l in pending/human pending/blocked; do ready; put maint $l; : > "$CALLS"; chk "已经挂着 $l → refused、零写入" "$(reg)/$(writes)" 3/refused/0; done
ready; drop maint doing/agent; : > "$CALLS"; chk "已不在这次派工手里 → refused、零写入" "$(reg)/$(writes)" 3/refused/0
for b in '没有登记' '<!-- agent-blocked-by: #1 --> <!-- agent-blocked-by: #2 -->' '<!-- agent-blocked-by: #11 notice=LE_1 -->' '<!-- agent-blocked-by: resume=pending/agent -->' '<!-- agent-blocked-by: #11 not-before=2026-12-17 -->'; do
    ready; echo "$b" > "$W/body.md"; : > "$CALLS"; chk "正文写错（$b）→ usage、零写入" "$(reg)/$(writes)" 64/usage/0
done
fi

if part_on 2; then
echo "【6】告知 + 条件满足 → 自动继续，两种恢复标签 × 前置完成 / 时间到点"
for resume in pending/agent pending/review; do for how in pre time; do
    ready
    if [ $how = pre ]; then m="#11"; else m="not-before=$(jq -nr "$((T0 + 600)) | todate")"; fi
    if [ $how = pre ]; then echo "<!-- agent-blocked-by: $m resume=$resume -->"; else echo "<!-- agent-blocked-by: resume=$resume $m -->"; fi > "$W/body.md"
    chk "$resume/$how 登记" "$(reg)" 0/noticed
    [ $how = time ] || put maint priority/x
    tick $T0
    chk "$resume/$how 条件没满足 → 零写入" "$(writes)/$(labels_of | sed 's/,priority.*//')" 0/pending/blocked,pending/human
    chk "$resume/$how 到达性 · 查了 Blocked by（当成在等，不是叫停）" "$(yes_if_pos "$(n_calls 'dependencies/blocked_by')")" yes
    finish11; tick $((T0 + 700))
    chk "$resume/$how 满足 → 只剩恢复标签" "$(labels_of | sed 's/,priority.*//')" "$resume"
    chk "$resume/$how 只有一条自动继续、带告知链接" "$(cwith 'v=resume')/$(cwith "https://github.com/example/ap/issues/10#issuecomment-$(jq '.["10"][0].id' "$GD/comments.json")")" 1/1
    tick $((T0 + 760))
    chk "$resume/$how 下一轮真的进派工队列" "$(queued)" 1
done; done
noticed; finish11; tick $T0
chk "先摘 pending/human、再加恢复标签、最后摘 pending/blocked" "$(grep -oE '^gh api -X (POST|DELETE) [^ ]*issues/10/labels(/[^ ]*)?' "$CALLS" | awk '{print $4 " " $5}' | sed 's|repos/example/ap/issues/10/||' | paste -sd'|')" "DELETE labels/pending%2Fhuman|POST labels|DELETE labels/pending%2Fblocked"

echo "【7】人看完摘掉 pending/human → 等待不受影响"
noticed; drop maint pending/human; tick $T0
chk "没满足时照常等" "$(writes)/$(labels_of)" 0/pending/blocked
finish11; tick $((T0 + 400)); chk "满足后继续" "$(labels_of)" pending/agent

echo "【8】登记成功后有人再打 pending/human → 叫停（loop 账号、人的账号各一次）"
for who in loop-bot maint; do
    noticed; drop $who pending/human; put $who pending/human; finish11; tick $T0
    chk "$who 摘了再打 → 零写入" "$(writes)/$(labels_of)" 0/pending/blocked,pending/human
    chk "到达性 · $who：读了标签记录" "$(yes_if_pos "$(n_calls "$R/issues/10/events")")" yes
    tick $((T0 + 60)); chk "$who：5 分钟内不重复细查" "$(n_calls "$R/issues/10/events")" 0
    drop maint pending/human; tick $((T0 + 120)); chk "$who：人解除叫停 → 马上重新查并继续" "$(labels_of)" pending/agent
done
noticed; drop maint pending/blocked; finish11; tick $T0
chk "摘掉 pending/blocked、只留 pending/human → 也是叫停" "$(writes)/$(labels_of)" 0/pending/human

echo "【9】读不到就不写，恢复后继续"
for f in issues_10_events issues_10_comments issues_11; do
    noticed; finish11; : > "$GD/F_$f"; tick $T0
    chk "$f 读失败 → 零写入" "$(writes)" 0
    chk "到达性 · $f 那一轮读过 #10" "$(yes_if_pos "$(n_calls "$R/issues/10$")")" yes
    rm "${GD:?}/F_${f:?}"; tick $((T0 + 301)); chk "$f 恢复 → 继续" "$(labels_of)" pending/agent
done

echo "【10】前置失败收场 → 只剩 pending/human；声明改成关之后，已登记的等待照旧"
noticed; finish11 not_planned; tick $T0
chk "只剩 pending/human" "$(labels_of)/$(cwith 'v=failed')" pending/human/1
noticed; sed -i 's/^LOOP_ACCOUNT_DEDICATED=.*/LOOP_ACCOUNT_DEDICATED=false/' "$CONF"; finish11; tick $T0
chk "关掉声明后照旧继续" "$(labels_of)" pending/agent
fi

if part_on 3; then
echo "【11】恢复的四步，各测失败和「已生效但回音丢了」：跨轮续完、评论不重复"
for resume in pending/agent pending/review; do
    for f in F_post_comment F_post_comment_lost F_delete_labels Flost_delete_labels F_post_labels Flost_post_labels; do
        ready; echo "<!-- agent-blocked-by: #11 resume=$resume -->" > "$W/body.md"
        [ "$(reg)" = 0/noticed ] || chk 布置 bad ok
        finish11; : > "$GD/$f"; tick $T0
        chk "$resume/$f 确实碰到了这次失败" "$(yes_if_pos "$(writes)")" yes
        case "$f" in
            F_post_comment) chk "$resume/$f 留言没发成 → 标签不动" "$(labels_of)" pending/blocked,pending/human ;;
            F_post_labels) chk "$resume/$f 恢复标签没加上 → 还在等前置标签上" "$(labels_of)" pending/blocked ;;
        esac
        rm "${GD:?}/${f:?}"; tick $((T0 + 60)); tick $((T0 + 120))
        chk "$resume/$f 续完" "$(labels_of | tr ',' '\n' | grep -vx pending/blocked | paste -sd,)" "$resume"
        chk "$resume/$f 自动继续只有一条" "$(cwith 'v=resume')" 1
        chk "$resume/$f 进派工队列" "$(queued)" 1
    done
done
# 最后一步（摘 pending/blocked）单独失败：恢复标签已在，直接进队列
noticed; finish11; echo "touch $GD/F_delete_labels" | hook hook_after_POST_issues_10_labels_2; tick $T0
chk "摘 pending/blocked 失败 → 恢复标签 + pending/blocked" "$(labels_of)" pending/agent,pending/blocked
rm "${GD:?}/F_delete_labels"; tick $((T0 + 60)); chk "照样进派工队列" "$(queued)" 1

echo "【12】写入之间人插手 → 人的标签保留，本轮停下，之后也不自动继续"
# 登记时已经摘过一次 doing/agent（第 1 次 DELETE），所以 daemon 摘 pending/human 是第 2 次
noticed; finish11; { gh_snip maint "$S_DROP"; gh_snip maint "$S_PUT"; } | hook hook_DELETE_issues_10_labels_2; tick $T0
chk "摘的那一刻人刚重新打上 → 补回 pending/human、没加恢复标签" "$(labels_of)" pending/blocked,pending/human
tick $((T0 + 400)); chk "下一轮仍是叫停" "$(writes)" 0
noticed; finish11; { gh_snip maint "$S_DROP"; gh_snip maint "$S_PUT"; } | hook hook_DELETE_issues_10_labels_2
echo "touch $GD/F_issues_10_events" >> "$GD/hook_DELETE_issues_10_labels_2"; tick $T0
chk "补回之前读不到记录 → 没加恢复标签" "$(labels_of)" pending/blocked
rm "${GD:?}/F_issues_10_events"; tick $((T0 + 400)); chk "下一轮从记录里认出来、补回" "$(labels_of)" pending/blocked,pending/human
noticed; finish11; gh_snip maint "api -X POST $R/issues/10/labels -f 'labels[]=pending/PR'" | hook hook_DELETE_issues_10_labels_2; tick $T0
chk "人加了别的流程标签 → 不加恢复标签" "$(labels_of)" pending/PR,pending/blocked
noticed; finish11; { gh_snip maint "$S_DROP"; gh_snip maint "$S_PUT"; } | hook hook_issues_10_comments_2; tick $T0
# 那一轮的两次写入都是上面模拟的人（摘一次、打一次）；登记脚本读过 1 次评论，daemon 两次判定各 1 次
chk "两次判定之间人重新打 → daemon 零写入、没有自动继续评论" "$(( $(writes) - 2 ))/$(cwith 'v=resume')/$(labels_of)" 0/0/pending/blocked,pending/human
chk "到达性 · 留言之前的重新判定确实发生" "$(cat "$GD/count_issues_10_comments")" 4

echo "【13】等人 PR 的冲突检查不碰还在等前置的条目"
busy() { CODING_AGENT_CONFIG="$CONF" bash -c 'source "$1/scripts/_lib.sh" >/dev/null 2>&1; pr_conflict_labels_busy "$2" && echo busy || echo free' _ "$REPO_DIR" "$1"; }
fresh ""; chk "pending/human + pending/blocked → 跳过；只有 pending/human → 照查" "$(busy pending/human,pending/blocked)/$(busy pending/human)" busy/free

echo "【14】派工说明随声明变化"
sect() { CODING_AGENT_CONFIG="$CONF" bash -c 'source "$1/scripts/_lib.sh" >/dev/null 2>&1; blocked_handoff_section' _ "$REPO_DIR"; }
fresh ""; off=$(sect); fresh "$DED"; on=$(sect)
chk "没声明：不叫 agent 挂两个标签、没有登记命令" "$(grep -c 'blocked-notice.sh' <<<"$off")/$(grep -c '也\*\*不要\*\*同时挂它' <<<"$off")" 0/1
chk "声明了：给出登记命令和两个标签" "$(grep -c "blocked-notice.sh' --config" <<<"$on")/$(grep -c '`pending/blocked` + `pending/human`' <<<"$on")" 1/1
chk "两份都有判断表、没有没换掉的占位" "$(grep -c '剩下的事在等什么' <<<"$off$on")/$(grep -c '@@' <<<"$off$on")" 2/0
fi

if part_on 4; then
echo "【15】登记期间条目变了：每次写之前都看得出来，后面零写入"
# 三个时点都是那一次写入之前最后一次可能很慢的查询
for at in "issues_10_events_2|加标签之前" "issues_10_comments_1|发登记之前" "issues_10_events_6|摘 doing 之前"; do
    for c in 关闭 交人 暂缓 读不到 新提交 换目标分支 换来源; do
        ready; case "$c" in 新提交|换*) mkpr10 ;; esac
        : > "$CALLS"; change_snip "$c" | hook "hook_${at%%|*}"; r=$(reg)
        case "$at/$c" in issues_10_events_2*/读不到) w=4/unknown ;; issues_10_events_2*) w=3/refused ;; *) w=6/failed ;; esac
        chk "${at#*|} $c" "$r/$(writes_after)" "$w/0"
    done
done
ready; mkpr10; chk "对照 · PR 没变化 → noticed" "$(reg)/$(labels_of)" 0/noticed/pending/blocked,pending/human
ready; put maint priority/x; printf 'jq %q %q > %q && mv %q %q\n' '.["10"] += ["priority/p1"]' "$GD/labels.json" "$GD/x" "$GD/x" "$GD/labels.json" | hook hook_issues_10_comments_1
chk "期间只加了和流程无关的标签 → 照常登记完" "$(reg)" 0/noticed
ready; { gh_snip loop-bot "api -X DELETE $R/issues/10/labels/doing%2Fagent"; gh_snip loop-bot "api -X POST $R/issues/10/labels -f 'labels[]=doing/agent'"; change_snip 无; } | hook hook_issues_10_comments_1
chk "期间 doing/agent 摘了又打（换了一次派工）→ 后面零写入" "$(reg)/$(writes_after)" 6/failed/0
for f in F_post_labels F_delete_labels; do   # 第一次写失败、重试之前条目被关 → 不再重试
    ready; : > "$GD/$f"; : > "$CALLS"
    case $f in F_post_labels) m=POST ;; *) m=DELETE ;; esac
    change_snip 关闭 | hook "hook_${m}_issues_10_labels_1"
    chk "$f：失败后条目被关 → 不重试" "$(reg)/$(n_calls "^gh api -X $m .*issues/10/labels")" 6/failed/1
done

fi

if part_on 5; then
echo "【16】恢复期间条目变了：每次写之前都看得出来，后面零写入"
# 登记用掉第 1 次加标签和第 1 次读评论。查前置是每次判定的最后一次查询：第 1 次是首次判定，之后依次是留言、
# 摘 pending/human、加恢复标签之前；最后一个时点在加恢复标签刚生效时，后面只剩摘 pending/blocked
for at in "issues_10_comments_3|查是否留过言" "issues_11_2|留言之前" "issues_11_3|摘 pending/human 之前" "issues_11_4|加恢复标签之前" "after_POST_issues_10_labels_2|摘 pending/blocked 之前"; do
    for c in 关闭 暂缓 读不到 新提交 换目标分支 换来源; do
        noticed; case "$c" in 新提交|换*) mkpr10 ;; esac
        finish11; change_snip "$c" | hook "hook_${at%%|*}"; tick $T0
        chk "${at#*|} $c" "$(writes_after)" 0
    done
done
noticed; mkpr10; finish11; tick $T0; chk "对照 · PR 没变化 → 继续" "$(labels_of)" pending/agent
noticed; finish11; change_snip 读不到 | hook hook_issues_11_3; tick $T0
rm "${GD:?}/F_issues_10"; tick $((T0 + 60)); chk "读不到的那一轮停下，恢复后续完、留言不重复" "$(labels_of)/$(cwith 'v=resume')" pending/agent/1
# 要补回叫停时条目已经关了 → 不补
noticed; finish11; { gh_snip maint "$S_DROP"; gh_snip maint "$S_PUT"; } | hook hook_DELETE_issues_10_labels_2
change_snip 关闭 | hook hook_issues_10_events_9; tick $T0; r=$(writes_after)
chk "补回叫停之前条目被关 → 零写入" "$r" 0
fi

echo
echo "通过 $pass，失败 $fail"
report_counts "$pass" "$fail"
[ "$fail" = 0 ]

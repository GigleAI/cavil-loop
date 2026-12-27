#!/usr/bin/env bash
# kind: e2e
# 等前置标签：前置完成后自动接着干 —— GitHub#157。
#
# 跑法：bash tests/blocked-label.test.sh
# 依赖：bash、jq、python3、git。不碰网络：假 GitHub（tests/lib/fake_github.py，有状态：标签、
# 标签记录、评论、「Blocked by」关系）+ 假 tmux，HOME 指向临时目录。每一轮都**真的**起
# agent-poll.sh 子进程；提示词走真实的派工脚本（dispatch-new-issue.sh / dispatch-issue-comment.sh）。
#
# 这块错了的方向都不报错，只会悄悄派错工或永远不派：
#   · 「查不到」当成「已完成」→ 前置没合并就开工；当成「没有前置」→ 无端交人
#   · 判定之后不重读 → 判定与写入之间人加了 pending/human / 新前置，照样自动开工
#   · 认了任何人写的标记 → 外部用户一句评论就能决定什么时候开工
#   · 功能关着也改了状态文件 / 提示词 → 没开这项的项目悄悄变了
#   · 有条目在等时轮询照样退避到 30 分钟 → 「前置完成后几分钟接上」落空
set -uo pipefail
# shellcheck source=lib/report.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/report.sh"
# shellcheck source=lib/review-converge.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/review-converge.sh"

TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(dirname "$TEST_DIR")"
# shellcheck source=lib/compat.sh
source "$TEST_DIR/lib/compat.sh"
# shellcheck source=lib/prompt-files.sh
source "$TEST_DIR/lib/prompt-files.sh"

SANDBOX=$(mktemp -d)
trap '[ -n "${KEEP_SANDBOX:-}" ] && echo "SANDBOX=$SANDBOX" || rm -rf "$SANDBOX"' EXIT
mkdir -p "$SANDBOX/bin" "$SANDBOX/home"
export HOME="$SANDBOX/home"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 TZ=UTC
unset CODING_AGENT_RELEASE_ROOT LABEL_PENDING_BLOCKED LABEL_PENDING_LATER LABEL_AUTOPILOT
# 在派工会话里跑时会继承派工变量（如 DISPATCH_PROMPT_KIND=review），派工脚本会照它拼成别的提示词：全部清掉
for __v in $(compgen -v DISPATCH_); do unset "$__v"; done; unset __v
unset GH_TOKEN WRITE_GH_TOKEN GITHUB_TOKEN POLL_FAKE_NOW

bash "$TEST_DIR/lib/fake_gh_client.sh" install "$SANDBOX/bin/gh" python3 "$TEST_DIR/lib/fake_github.py"
cat > "$SANDBOX/bin/tmux" <<'SH'
#!/usr/bin/env bash
case "$1" in has-session) exit 1 ;; ls|list-sessions) exit 1 ;; esac
exit 0
SH
chmod +x "$SANDBOX/bin/gh" "$SANDBOX/bin/tmux"

pass=0; fail=0; QUIET=0; FAILED_NAMES=""
chk() {
    if [ "$2" = "$3" ]; then
        [ "$QUIET" = 1 ] || echo "  ✅ $1"; pass=$((pass+1))
    else
        [ "$QUIET" = 1 ] || echo "  ❌ $1 (期望 [$3]，实得 [$2])"; fail=$((fail+1)); FAILED_NAMES+="[$1]"
    fi
}
section() { [ "$QUIET" = 1 ] || echo "$1"; }

# ── 改动前的版本：merge-base 上的 scripts/，配本版的 prompts/（守的是「功能关着时脚本不改拼法」）──
BASE_REV=$(git -C "$REPO_DIR" merge-base HEAD origin/main 2>/dev/null || git -C "$REPO_DIR" rev-parse HEAD~1)
mkdir -p "$SANDBOX/old"
git -C "$REPO_DIR" archive "$BASE_REV" scripts | tar -x -C "$SANDBOX/old"
# GitHub#599 的新占位：旧派工脚本照新脚本的办法换掉（tests/lib/compat.sh）
compat_step_dir_patch "$SANDBOX/old" || exit 1
cp -r "$REPO_DIR/prompts" "$SANDBOX/old/prompts"
mkdir -p "$SANDBOX/new"; cp -r "$REPO_DIR/scripts" "$REPO_DIR/prompts" "$SANDBOX/new/"
# 旧脚本还写 /tmp 下的固定提示词文件名时，改到本次运行自己的目录（GitHub#396）
prompt_tree_isolate "$SANDBOX/old" "$SANDBOX/old-prompts" || { echo "❌ 改动前的派工脚本认不出提示词写在哪"; exit 1; }

T0=1790000000   # 受控时钟的起点（agent-poll 的节奏和细查间隔都读 POLL_FAKE_NOW）

# ─────────────────────────────────────────────────────────────────────────
# 轮询场景。$1 = 被测的根目录（含 scripts/ prompts/）。$2 = 只跑哪几组（空 = 全部）
# ─────────────────────────────────────────────────────────────────────────
run_poll_scenarios() {
    local ROOT="$1" ONLY="${2:-}" W="$SANDBOX/run"
    export FAKE_GH_REPO="example/ap"
    local R="repos/example/ap"
    local CONF STATE CALLS GD
    want() { [ -z "$ONLY" ] || case " $ONLY " in *" $1 "*) return 0 ;; esac; [ -z "$ONLY" ]; }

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
TMUX_PREFIX="bltest"
BRANCH_PREFIX="feature/issue-"
SESSION_NAME_PREFIX="issue"
LABEL_PENDING_AGENT="pending/agent"
LABEL_PENDING_HUMAN="pending/human"
LABEL_AGENT_DOING="doing/agent"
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
        local l; for l in "$@"; do printf '%s\n' "$l" >> "$CONF"; done
        EVN=0; CMN=0
        echo '{}' > "$GD/items.json"; echo '{}' > "$GD/labels.json"; echo '{}' > "$GD/events.json"
        echo '{}' > "$GD/comments.json"; echo '{}' > "$GD/perms.json"; echo '{}' > "$GD/blocked_by.json"
        echo loop-bot > "$GD/me"
    }
    on() { fresh 'LABEL_PENDING_BLOCKED="pending/blocked"' "$@"; }
    jset() { local f="$GD/$1" e="$2"; shift 2; jq "$@" "$e" "$f" > "$f.tmp" && mv "$f.tmp" "$f"; }
    mkissue() {   # <n> <labels_csv> [state] [state_reason]
        jset items.json '.[$n] = {kind:"issue", state:$s, title:"t", body:"需求", user:{login:"maint"}, updated_at:"2026-01-01T00:00:00Z"}
                         | if $r == "" then . else .[$n].state_reason = $r end' \
            --arg n "$1" --arg s "${3:-open}" --arg r "${4:-}"
        jset labels.json '.[$n] = ($l | split(",") | map(select(. != "")))' --arg n "$1" --arg l "$2"
    }
    mkpr() {   # <n> <labels_csv> [open|merged|closed]
        local st="${3:-open}"
        jset items.json '.[$n] = {kind:"pr", state:(if $s == "open" then "open" else "closed" end), merged:($s == "merged"),
                draft:false, title:"t", body:"x", user:{login:"loop-bot"}, updated_at:"2026-01-01T00:00:00Z",
                head:{sha:"1111111111111111111111111111111111111111", ref:("feature/issue-" + $n), repo:{full_name:"example/ap"}}, base:{ref:"main"}}' \
            --arg n "$1" --arg s "$st"
        jset labels.json '.[$n] = ($l | split(",") | map(select(. != "")))' --arg n "$1" --arg l "$2"
    }
    # 别的仓库的条目（GitHub#243）：假 GitHub 的 repos/<owner>__<repo>/ 目录是那个仓库的同一套状态（GitHub#233）
    odir() { local d="$GD/repos/${1%%/*}__${1#*/}"; mkdir -p "$d"; [ -s "$d/items.json" ] || echo '{}' > "$d/items.json"; [ -s "$d/labels.json" ] || echo '{}' > "$d/labels.json"; printf '%s' "$d"; }
    mkforeign() {   # <owner/repo> <n> <issue|pr> <open|closed|merged> [state_reason]
        local d; d=$(odir "$1")
        jq --arg n "$2" --arg k "$3" --arg s "$4" --arg sr "${5:-}" \
            '.[$n] = ({kind:$k, state:(if $s == "merged" then "closed" else $s end), merged:($s == "merged"), title:"t"}
                      + (if $sr == "" then {} else {state_reason:$sr} end))' "$d/items.json" > "$d/items.json.tmp" && mv "$d/items.json.tmp" "$d/items.json"
    }
    set_state() { jset items.json '.[$n].state = $s | if $r == "" then del(.[$n].state_reason) else .[$n].state_reason = $r end' --arg n "$1" --arg s "$2" --arg r "${3:-}"; }
    ev() {   # <n> <labeled|unlabeled> <标签> [操作人]
        EVN=$((EVN + 1))
        jset events.json '.[$n] = ((.[$n] // []) + [{id:($i|tonumber), event:$e, label:{name:$l}, actor:{login:$a, type:"User"}, created_at:$c}])' \
            --arg n "$1" --arg e "$2" --arg l "$3" --arg a "${4:-loop-bot}" --arg i "$EVN" \
            --arg c "$(printf '2026-01-01T%02d:%02d:00Z' $((EVN / 60)) $((EVN % 60)))"
    }
    comment() {   # <n> <正文> [作者] [author_association] [时间]
        CMN=$((CMN + 1))
        jset comments.json '.[$n] = ((.[$n] // []) + [{id:(700 + ($i|tonumber)), body:$b, user:{login:$u}, author_association:$a, created_at:$t}])' \
            --arg n "$1" --arg b "$2" --arg u "${3:-loop-bot}" --arg a "${4:-COLLABORATOR}" --arg i "$CMN" \
            --arg t "${5:-$(printf '2026-01-02T00:%02d:00Z' "$CMN")}"
    }
    mark() {   # <n> <"#11 #12"> [resume] [作者] [author_association] [时间]
        comment "$1" "## 在等前置

<!-- agent-blocked-by: $2${3:+ resume=$3} -->" "${4:-loop-bot}" "${5:-COLLABORATOR}" "${6:-}"
    }
    # 一条在等的 issue 10：worker 挂的标签 + 标记等 issue 11
    waiting() {   # [前置] [resume]
        mkissue 10 "pending/blocked"
        ev 10 labeled pending/blocked
        mark 10 "${1:-#11}" "${2:-}"
    }

    tick() { : > "$CALLS"; env ${NOW:+POLL_FAKE_NOW=$NOW} CODING_AGENT_CONFIG="$CONF" bash "$ROOT/scripts/agent-poll.sh" >/dev/null 2>&1; }
    n_calls() { grep -cE -- "$1" "$CALLS" 2>/dev/null || true; }
    labels_of() { jq -r --arg n "$1" '(.[$n] // []) | sort | join(",")' "$GD/labels.json"; }
    has_label() { case ",$(labels_of "$1")," in *",$2,"*) echo yes ;; *) echo no ;; esac; }
    comments_with() { jq -r --arg n "$1" '(.[$n] // [])[].body' "$GD/comments.json" | grep -cF -- "$2" || true; }
    writes() { n_calls "^gh api -X (POST|PUT|DELETE|PATCH) "; }
    read_deps() { n_calls "^gh api --paginate --slurp $R/issues/$1/dependencies/blocked_by"; }
    yes_if_pos() { [ "${1:-0}" -gt 0 ] && echo yes || echo no; }
    log_has() { grep -cF -- "$1" "$W/state/poll.log" 2>/dev/null || true; }
    hook() {   # <路径 key> <第几次 GET> <shell 片段>
        printf '#!/usr/bin/env bash\nGD=%q\n%s\n' "$GD" "$3" > "$GD/hook_$1_$2"
    }
    queued() { grep -E '派工队列' "$W/state/poll.log" | tail -1 | grep -c "issue#$1(" || true; }

    # ── 【1】功能关着：和改动前逐字节一致 ──
    if want off; then
    section "【1】功能关着（写成空值）：轮询的 GitHub 调用、state.json 和改动前一致（多轮）"
    local side sides="old new" csame=0
    if compat_skip "功能关着：三轮轮询的 GitHub 调用、state.json 与改动前" "$SANDBOX/old" "$ROOT" scripts prompts; then
        sides="new"; csame=1
    fi
    for side in $sides; do
        fresh 'LABEL_PENDING_BLOCKED=""'
        waiting; mkissue 11 "" closed completed
        mkissue 20 "pending/agent"; mkissue 21 "doing/agent,pending/blocked"
        local r; for r in 1 2 3; do
            if [ "$side" = old ]; then RR="$SANDBOX/old"; else RR="$ROOT"; fi
            : > "$CALLS"; env POLL_FAKE_NOW=$((T0 + r * 400)) CODING_AGENT_CONFIG="$CONF" bash "$RR/scripts/agent-poll.sh" >/dev/null 2>&1
            # 合并后交接（GitHub#656）在合并清理关着时也读已合并列表、写已清理列表：按新规则做，用 compat.sh 里同一套写法去掉
            compat_merge_calls < "$CALLS" > "$SANDBOX/off-$side-calls-$r.log"
        done
        jq -S "$COMPAT_MERGE_STATE_JQ" "$STATE" > "$SANDBOX/off-$side-state.json"
        labels_of 10 > "$SANDBOX/off-$side-labels"
    done
    local same=same r
    if [ "$csame" = 0 ]; then
    for r in 1 2 3; do cmp -s "$SANDBOX/off-old-calls-$r.log" "$SANDBOX/off-new-calls-$r.log" || same=diff; done
    chk "关闭：三轮的 GitHub 调用逐条相同" "$same" same
    chk "关闭：state.json 逐字节相同" "$(cmp -s "$SANDBOX/off-old-state.json" "$SANDBOX/off-new-state.json" && echo same || echo diff)" same
    fi
    chk "关闭：state.json 没有新字段" "$(jq 'has("blocked_resume")' "$SANDBOX/off-new-state.json")" false
    chk "关闭：一次「Blocked by」都没读" "$(grep -c dependencies "$SANDBOX/off-new-calls-1.log" || true)" 0
    chk "关闭：挂着的等前置标签原样不动" "$(cat "$SANDBOX/off-new-labels")" "pending/blocked"
    chk "到达性 · 关闭时确实在轮询（读了 open 列表）" "$(yes_if_pos "$(grep -c "issues -f state=open" "$SANDBOX/off-new-calls-1.log")")" yes
    fi

    # ── 【2】主路径：前置 issue 以 completed 关闭 → 接力 ──
    if want resume; then
    section "【2】前置 issue 以「已完成」关闭 → 留言、翻回 pending/agent，下一轮进派工队列"
    on; waiting; mkissue 11 "" closed completed
    NOW=$T0 tick
    chk "留一条接力评论" "$(comments_with 10 'v=resume')" 1
    chk "评论里列出前置和结局" "$(comments_with 10 '#11：已完成并关闭')" 1
    chk "翻回 pending/agent" "$(has_label 10 pending/agent)" yes
    chk "摘掉等前置标签" "$(has_label 10 pending/blocked)" no
    chk "进度清掉" "$(jq -r '(.blocked_resume // {}) | has("10")' "$STATE")" false
    NOW=$((T0 + 60)) tick
    chk "下一轮进派工队列" "$(queued 10)" 1
    chk "不重复评论" "$(comments_with 10 'agent-blocked-resolved')" 1
    # GitHub#551：配置里没写这一行 = 开，同一个场景同样接力
    fresh; waiting; mkissue 11 "" closed completed
    NOW=$T0 tick
    chk "没写这一行：同样留接力评论" "$(comments_with 10 'v=resume')" 1
    chk "没写这一行：同样翻回 pending/agent、摘掉等前置标签" "$(has_label 10 pending/agent)/$(has_label 10 pending/blocked)" yes/no

    section "【2b】标记写了 resume=pending/agent/fable → 翻回 fable 队列；写了不认识的 → 回落默认"
    on; waiting "#11" "pending/agent/fable"; mkissue 11 "" closed completed
    NOW=$T0 tick
    chk "fable 队列" "$(labels_of 10)" "pending/agent/fable"
    on; waiting "#11" "Done"; mkissue 11 "" closed completed
    NOW=$T0 tick
    chk "不认识的恢复标签回落 pending/agent" "$(labels_of 10)" "pending/agent"

    section "【2c】只有原生「Blocked by」关系（没有标记）也认"
    on; mkissue 10 "pending/blocked"; ev 10 labeled pending/blocked maint
    mkissue 11 "" closed completed; jset blocked_by.json '.["10"] = [11]'
    NOW=$T0 tick
    chk "原生关系的前置完成 → 接力" "$(labels_of 10)" "pending/agent"

    section "【2d】被挡的是 PR、等的是 PR：PR 已合并 → 接力"
    on; mkpr 30 "pending/blocked"; ev 30 labeled pending/blocked; mark 30 "#31"; mkpr 31 "" merged
    NOW=$T0 tick
    chk "PR 30 翻回 pending/agent" "$(labels_of 30)" "pending/agent"
    chk "评论写前置已合并" "$(comments_with 30 '#31：已合并')" 1
    fi

    # ── 【3】失败收场 → 交人 ──
    if want failed; then
    section "【3】前置失败收场 → 交人，写明哪个前置怎么收场"
    local c
    for c in "pr-unmerged:PR 没合并就关了" "not_planned:关闭为「不做」" "no-reason:没写关闭原因" "missing:读不到（不存在"; do
        on
        case "${c%%:*}" in
            pr-unmerged) waiting "#31"; mkpr 31 "" closed ;;
            not_planned) waiting; mkissue 11 "" closed not_planned ;;
            no-reason) waiting; mkissue 11 "" closed ;;
            missing) waiting "#99" ;;
        esac
        NOW=$T0 tick
        chk "${c%%:*} → 交人" "$(labels_of 10)" "pending/human"
        chk "${c%%:*} → 评论写明原因" "$(yes_if_pos "$(comments_with 10 "${c#*:}")")" yes
        chk "${c%%:*} → 没翻回派工标签" "$(has_label 10 pending/agent)" no
    done
    fi

    # ── 【4】部分完成 / 读失败 → 不写；恢复后才写 ──
    if want wait; then
    section "【4】还有没完成的前置 → 什么都不写；读失败 → 不写，恢复后下一轮才写"
    on; waiting "#11 #12"; mkissue 11 "" closed completed; mkissue 12 ""
    NOW=$T0 tick
    chk "部分完成：不写" "$(writes)" 0
    chk "到达性 · 这一轮读了 #10 的「Blocked by」" "$(yes_if_pos "$(read_deps 10)")" yes
    chk "到达性 · 这一轮读了还开着的 #12" "$(yes_if_pos "$(n_calls "^gh api $R/issues/12\$")")" yes
    NOW=$((T0 + 60)) tick
    chk "5 分钟内不重复细查" "$(read_deps 10)" 0
    set_state 12 closed completed
    NOW=$((T0 + 301)) tick
    chk "过了细查间隔、前置全部完成 → 接力" "$(labels_of 10)" "pending/agent"

    local f
    for f in issues_11 issues_10_comments issues_10_events issues_10_dependencies_blocked_by; do
        on; waiting; mkissue 11 "" closed completed
        : > "$GD/F_$f"
        NOW=$T0 tick
        chk "读 $f 失败 → 不写" "$(writes)" 0
        chk "读 $f 失败 → 标签不动" "$(labels_of 10)" "pending/blocked"
        chk "到达性 · 读 $f 失败那一轮确实读过 #10" "$(yes_if_pos "$(n_calls "^gh api $R/issues/10\$")")" yes
        rm -f "$GD/F_$f"
        NOW=$((T0 + 301)) tick
        chk "读 $f 恢复后 → 接力" "$(labels_of 10)" "pending/agent"
    done

    # GitHub#551：打开条目列表（issue 一张、PR 一张）有一张读不到 → 一条进度记录都不删；读到的那一边照常检查。
    # issue #10 在等还开着的 #12，PR #30 在等还开着的 PR #31——两边各有一条真在等的条目；#40 是一条已经不在等的旧记录，
    # 只有两张列表都读全时才该被清掉。
    # 整轮轮询在列表读不到时会更早退出（无法确认活跃 worker），走不到这一步；所以这里直接调用等前置检查本身
    # （真实的 _lib.sh、真实的 gh 调用路径，每次用一个空的本轮缓存目录，读失败由假 GitHub 注入）
    local rec10 rec30 rec40
    btick() {   # <时间>
        local td; td=$(mktemp -d "$SANDBOX/tick.XXXXXX")
        : > "$CALLS"
        env POLL_FAKE_NOW="$1" TICK_DIR="$td" CODING_AGENT_CONFIG="$CONF" \
            bash -c 'source "$1/scripts/_lib.sh" >/dev/null 2>&1 || exit 9; blocked_tick "$STATE_DIR/state.json"' _ "$ROOT" >/dev/null 2>&1
    }
    on; waiting "#11 #12"; mkissue 11 "" closed completed; mkissue 12 ""
    mkpr 30 "pending/blocked"; ev 30 labeled pending/blocked; mark 30 "#31"; mkpr 31 ""
    NOW=$T0 tick
    jq '.blocked_resume["40"] = {"event": 99, "tries": 2, "commented": true, "checked_at": 1}' "$STATE" > "$STATE.tmp" && mv "$STATE.tmp" "$STATE"
    rec40=$(jq -c '.blocked_resume["40"]' "$STATE")
    chk "到达性 · 第一轮给 issue #10、PR #30 都记下了检查时间" "$(jq -r '"\(.blocked_resume["10"].checked_at)/\(.blocked_resume["30"].checked_at)"' "$STATE")" "$T0/$T0"

    : > "$GD/F_pulls"
    rec30=$(jq -c '.blocked_resume["30"]' "$STATE")
    btick $((T0 + 301))
    chk "PR 列表读不到：PR #30 的进度一字不变" "$(jq -c '.blocked_resume["30"]' "$STATE")" "$rec30"
    chk "PR 列表读不到：已不在等的 #40 也不删" "$(jq -c '.blocked_resume["40"]' "$STATE")" "$rec40"
    chk "PR 列表读不到：issue #10 照常检查（检查时间更新了）" "$(jq -r '.blocked_resume["10"].checked_at' "$STATE")" "$((T0 + 301))"
    chk "PR 列表读不到：日志写明不清理" "$(grep -c '读不到打开条目列表，等待进度不清理' "$W/state/poll.log" || true)" 1
    chk "到达性 · 这一次确实去读了 PR 列表" "$(yes_if_pos "$(n_calls "^gh api --method GET --paginate --slurp $R/pulls")")" yes

    rm -f "$GD/F_pulls"; : > "$GD/F_issues"
    rec10=$(jq -c '.blocked_resume["10"]' "$STATE")
    btick $((T0 + 602))
    chk "issue 列表读不到：issue #10 的进度一字不变" "$(jq -c '.blocked_resume["10"]' "$STATE")" "$rec10"
    chk "issue 列表读不到：已不在等的 #40 也不删" "$(jq -c '.blocked_resume["40"]' "$STATE")" "$rec40"
    chk "issue 列表读不到：PR #30 照常检查（检查时间更新了）" "$(jq -r '.blocked_resume["30"].checked_at' "$STATE")" "$((T0 + 602))"
    chk "到达性 · issue 列表读不到那一次确实读了 PR #30 的评论" "$(yes_if_pos "$(n_calls "^gh api .*$R/issues/30/comments")")" yes
    chk "issue 列表读不到：日志写明不清理" "$(grep -c '读不到打开条目列表，等待进度不清理' "$W/state/poll.log" || true)" 2

    rm -f "$GD/F_issues"; mkpr 31 "" merged
    btick $((T0 + 903))
    chk "两张都读到：已不在等的 #40 这时才清掉" "$(jq -r '.blocked_resume | has("40")' "$STATE")" false
    chk "两张都读到：issue #10 进度接着用（检查时间更新）" "$(jq -r '.blocked_resume["10"].checked_at' "$STATE")" "$((T0 + 903))"
    chk "两张都读到：PR #30 的前置已合并 → 接力翻回 pending/agent" "$(labels_of 30)" "pending/agent"
    fi

    # ── 【5】读全了但没有前置 → 交人一次 ──
    if want none; then
    section "【5】挂了标签但找不到前置 → 评论一次 + 交人；再跑一轮不重复"
    on; mkissue 10 "pending/blocked"; ev 10 labeled pending/blocked
    NOW=$T0 tick
    chk "交人" "$(labels_of 10)" "pending/human"
    chk "评论说明找不到在等谁" "$(comments_with 10 '## 挂了等前置标签，但找不到在等谁')" 1
    NOW=$((T0 + 400)) tick
    chk "再跑一轮不重复评论" "$(comments_with 10 '## 挂了等前置标签，但找不到在等谁')" 1
    fi

    # ── 【5b】最早开工时间（GitHub#868：登记里的 not-before=）──
    if want notbefore; then
    section "【5b】登记了最早开工时间：前置完成也要等到点；只写时间到点放行；时间写错交人；读失败不写"
    # 「现在」由 POLL_FAKE_NOW 控制；时间点设在 T0 之后 10 分钟，写成北京时间（+08:00）
    local NB NBZ
    NB=$(jq -nr "$((T0 + 600 + 28800)) | todate | sub(\"Z$\"; \"+08:00\")")
    NBZ=$(jq -nr "$((T0 + 600)) | todate")
    nbmark() {   # <n> <前置，可空> <not-before 原文> [作者] [author_association]
        comment "$1" "## 在等

<!-- agent-blocked-by: ${2:+$2 }resume=pending/agent not-before=$3 -->" "${4:-loop-bot}" "${5:-COLLABORATOR}"
    }
    nbwaiting() { mkissue 10 "pending/blocked"; ev 10 labeled pending/blocked; nbmark 10 "$@"; }

    on; nbwaiting "#11" "$NB"; mkissue 11 "" closed completed
    NOW=$T0 tick
    chk "前置已完成、时间没到 → 不写" "$(writes)" 0
    chk "前置已完成、时间没到 → 标签不动" "$(labels_of 10)" "pending/blocked"
    chk "到达性 · 这一轮确实读了前置 #11 和 #10 的评论" "$(yes_if_pos "$(n_calls "^gh api $R/issues/11\$")")/$(yes_if_pos "$(n_calls "^gh api .*$R/issues/10/comments")")" yes/yes
    NOW=$((T0 + 301)) tick
    chk "过了一个检查间隔、仍差几分钟 → 仍不写" "$(writes)" 0
    chk "到达性 · 第二次检查确实又读了前置 #11" "$(yes_if_pos "$(n_calls "^gh api $R/issues/11\$")")" yes
    NOW=$((T0 + 602)) tick
    chk "到点后的下一次检查 → 翻回 pending/agent、摘掉等前置标签" "$(labels_of 10)" "pending/agent"
    chk "接力评论照旧是「前置已完成，自动继续」" "$(comments_with 10 '## 前置已完成，自动继续')" 1
    chk "接力评论写明按哪个时间放行" "$(comments_with 10 "登记的最早开工时间 \`$NB\` 也已到")" 1
    chk "接力评论的结论标记是 v=resume" "$(comments_with 10 'v=resume')" 1
    chk "日志写明时间已到" "$(yes_if_pos "$(log_has "最早开工时间 $NB 已到")")" yes

    section "【5b】只写时间、不写前置：到点前不交人不留言，到点后放行"
    on; nbwaiting "" "$NBZ"
    NOW=$T0 tick
    chk "只写时间、没到 → 不写（不再当成「找不到在等谁」）" "$(writes)" 0
    chk "只写时间、没到 → 没挂 pending/human" "$(has_label 10 pending/human)" no
    chk "到达性 · 这一轮确实细查了 #10（读了「Blocked by」）" "$(yes_if_pos "$(read_deps 10)")" yes
    NOW=$((T0 + 600)) tick
    chk "正好到点 → 翻回 pending/agent" "$(labels_of 10)" "pending/agent"
    chk "评论标题是「已到登记的开工时间」" "$(comments_with 10 '## 已到登记的开工时间，自动继续')" 1
    chk "评论写明时间" "$(comments_with 10 "最早开工时间 \`$NBZ\` 已到")" 1
    chk "没有「找不到在等谁」的评论" "$(comments_with 10 '找不到在等谁')" 0
    NOW=$((T0 + 660)) tick
    chk "下一轮进派工队列" "$(queued 10)" 1

    section "【5b】时间写不对 → 交人并写明原因和正确写法"
    local c raw why
    for c in "2026-12-17T00:00|没写时区" "2026-12-17|格式不对" "2026-02-30T00:00Z|日期或时刻不存在"; do
        raw=${c%%|*}; why=${c#*|}
        on; nbwaiting "#11" "$raw"; mkissue 11 ""
        NOW=$T0 tick
        chk "$raw → 交人" "$(labels_of 10)" "pending/human"
        chk "$raw → 评论标题" "$(comments_with 10 '## 登记的开工时间读不懂，交给人决定')" 1
        chk "$raw → 评论里有原文" "$(comments_with 10 "\`not-before=$raw\`")" 1
        chk "$raw → 评论写明原因（$why）" "$(yes_if_pos "$(comments_with 10 "$why")")" yes
        chk "$raw → 评论给出正确写法和恢复步骤" "$(comments_with 10 '正确写法：`not-before=2026-12-17T00:00+08:00`')/$(comments_with 10 '**改好时间接着等**')" 1/1
        chk "$raw → 结论标记 v=badtime" "$(comments_with 10 'v=badtime')" 1
        body=$(jq -r '.["10"][-1].body' "$GD/comments.json")
        chk "$raw → 评论不用「你」「我」" "$(printf '%s' "$body" | grep -cE '[你我]')" 0
    done

    section "【5b】时间写错交人后，照评论里的步骤逐字做：重新登记 → 摘 pending/human → 重挂 → 先等着，到点且前置完成后回到原定的恢复标签"
    # 原登记的恢复标签不是默认的 pending/agent（PR #869 代码复审第 1 轮问题 2：指引曾一律写成 pending/agent，
    # 原定回别的队列的条目照做后会被改派）；这里用一个带后缀的触发标签，和【2b】同一种
    local tpl
    as_human() { echo maint > "$GD/me"; env FAKE_GH_DIR="$GD" "$SANDBOX/bin/gh" "$@" >/dev/null 2>&1; echo loop-bot > "$GD/me"; }
    on; mkissue 10 "pending/blocked"; ev 10 labeled pending/blocked
    comment 10 "## 在等

<!-- agent-blocked-by: #11 resume=pending/agent/fable not-before=2026-12-17T00:00 -->"
    mkissue 11 ""
    NOW=$T0 tick
    chk "先交人" "$(labels_of 10)" "pending/human"
    body=$(jq -r '.["10"][-1].body' "$GD/comments.json")
    # 第 1 步给的那一行，原样取出来，只把「#编号」和示例时间换成这次要等的
    tpl=$(printf '%s' "$body" | grep -o '<!-- agent-blocked-by: #编号 resume=[^ ]* not-before=2026-12-17T00:00+08:00 -->' | head -1)
    chk "步骤里有可照抄的登记行" "$([ -n "$tpl" ] && echo yes)" yes
    chk "登记行用的是原定的恢复标签" "$(printf '%s' "$tpl" | grep -c 'resume=pending/agent/fable ')" 1
    chk "「成功的样子」「不需要再等」也是原定的恢复标签，没有一处写默认的 pending/agent" "$(printf '%s' "$body" | grep -c '改挂 `pending/agent/fable`')/$(printf '%s' "$body" | grep -c '打 `pending/agent/fable` 接着干')/$(printf '%s' "$body" | grep -cE '`pending/agent`')" 1/1/0
    chk "步骤里有「摘掉 pending/human」「重新挂 pending/blocked」" "$(printf '%s' "$body" | grep -c '摘掉本条的 `pending/human` 标签')/$(printf '%s' "$body" | grep -c '重新挂\*\* `pending/blocked`')" 1/1
    sleep 1.2   # 和 daemon 摘标签不在同一秒（GitHub 的时间只到秒）
    as_human api -X POST "repos/example/ap/issues/10/comments" -f "body=改好时间
$(printf '%s' "$tpl" | sed -e 's/#编号/#11/' -e "s/2026-12-17T00:00+08:00/$NB/")"
    as_human api -X DELETE "repos/example/ap/issues/10/labels/pending%2Fhuman"
    as_human api -X POST "repos/example/ap/issues/10/labels" -f "labels[]=pending/blocked"
    NOW=$((T0 + 400)) tick
    chk "照做后、前置还开着且时间没到 → 只挂着等前置标签、不留言" "$(labels_of 10)/$(writes)" "pending/blocked/0"
    chk "到达性 · 照做后那一轮确实细查了它" "$(yes_if_pos "$(read_deps 10)")" yes
    set_state 11 closed completed
    NOW=$((T0 + 800)) tick
    chk "前置完成、时间已到 → 回到原定的 pending/agent/fable" "$(labels_of 10)" "pending/agent/fable"
    chk "接力评论写明按改好的时间放行" "$(comments_with 10 "登记的最早开工时间 \`$NB\` 也已到")" 1

    section "【5b】前置失败收场、时间没到 → 照旧交人，和时间无关"
    on; nbwaiting "#11" "$NB"; mkissue 11 "" closed not_planned
    NOW=$T0 tick
    chk "前置关成不做 → 交人" "$(labels_of 10)" "pending/human"
    chk "评论是「前置没有完成」" "$(comments_with 10 '## 前置没有完成，交给人决定')" 1

    section "【5b】时间已到、前置已合并，但读前置这一轮超时 / 限流 → 不写；恢复后放行"
    local f
    for f in F_issues_11 F429_issues_11; do
        on; nbwaiting "#11" "$NB"; mkissue 11 "" closed completed
        : > "$GD/$f"
        NOW=$((T0 + 700)) tick
        chk "$f → 不写" "$(writes)" 0
        chk "$f → 标签不动" "$(labels_of 10)" "pending/blocked"
        chk "到达性 · $f 那一轮确实发出了读前置 #11 的请求" "$(yes_if_pos "$(n_calls "^gh api $R/issues/11\$")")" yes
        rm -f "$GD/$f"
        NOW=$((T0 + 1001)) tick
        chk "$f 恢复后 → 放行" "$(labels_of 10)" "pending/agent"
    done

    section "【5b】判定之后、写之前有人发了改时间的新登记 → 本轮不写"
    on; nbwaiting "#11" "$NB"; mkissue 11 "" closed completed
    hook issues_10_comments 2 'jq '"'"'.["10"] += [{id:998, body:"<!-- agent-blocked-by: #11 resume=pending/agent not-before=2099-01-01T00:00Z -->", user:{login:"loop-bot"}, author_association:"COLLABORATOR", created_at:"2026-01-03T00:00:00Z"}]'"'"' $GD/comments.json > $GD/x && mv $GD/x $GD/comments.json'
    NOW=$((T0 + 700)) tick
    chk "改了时间 → 本轮不写" "$(writes)" 0
    chk "到达性 · 第二次判定确实发生（钩子跑了）" "$(yes_if_pos "$(cat "$GD/count_issues_10_comments" 2>/dev/null)")" yes
    NOW=$((T0 + 1001)) tick
    chk "新时间（2099 年）没到 → 仍不写" "$(writes)" 0
    fi

    # ── 【6】判定之后、写之前的变化（受控交错）──
    if want race; then
    section "【6】第一次判定后、写之前：变化了就本轮不写"
    race_case() {   # <路径 key> <第几次 GET> <说明> <钩子里跑的 shell>
        on; waiting; mkissue 11 "" closed completed; mkissue 12 ""
        hook "$1" "$2" "$4"
        NOW=$T0 tick
        chk "$3 → 本轮不写" "$(writes)" 0
        chk "到达性 · $3：第二次判定确实发生（钩子跑了）" "$(yes_if_pos "$(cat "$GD/count_$1" 2>/dev/null)")" yes
    }
    race_case issues_10 2 "人加了 pending/human" \
        'jq '"'"'.["10"] += ["pending/human"]'"'"' $GD/labels.json > $GD/x && mv $GD/x $GD/labels.json'
    race_case issues_10_comments 2 "新增一个没完成的前置（新标记）" \
        'jq '"'"'.["10"] += [{id:999, body:"<!-- agent-blocked-by: #11 #12 -->", user:{login:"loop-bot"}, author_association:"COLLABORATOR", created_at:"2026-01-03T00:00:00Z"}]'"'"' $GD/comments.json > $GD/x && mv $GD/x $GD/comments.json'
    race_case issues_10_dependencies_blocked_by 2 "原生关系新增一个没完成的前置" \
        'jq '"'"'.["10"] = [12]'"'"' $GD/blocked_by.json > $GD/x && mv $GD/x $GD/blocked_by.json'
    race_case issues_10_events 2 "等前置标签摘了又挂" \
        'jq '"'"'.["10"] += [{id:900, event:"unlabeled", label:{name:"pending/blocked"}, created_at:"2026-01-01T00:00:01Z"}, {id:901, event:"labeled", label:{name:"pending/blocked"}, created_at:"2026-01-01T00:00:02Z"}]'"'"' $GD/events.json > $GD/x && mv $GD/x $GD/events.json'
    race_case issues_11 2 "前置被重开" \
        'jq '"'"'.["11"].state = "open" | del(.["11"].state_reason)'"'"' $GD/items.json > $GD/x && mv $GD/x $GD/items.json'
    race_case issues_10 2 "条目被关" \
        'jq '"'"'.["10"].state = "closed"'"'"' $GD/items.json > $GD/x && mv $GD/x $GD/items.json'
    # 对照：同样的布置、没有钩子 → 写了（上面的「不写」不是因为根本没判到第二次）
    on; waiting; mkissue 11 "" closed completed
    NOW=$T0 tick
    chk "对照 · 没有变化 → 写了" "$(labels_of 10)" "pending/agent"
    chk "对照 · 判了三次：第一次、留言之前、加标签之前" "$(read_deps 10)" 3
    fi

    # ── 【7】人叫停 / 在别的流程里 → 不动 ──
    if want stop; then
    section "【7】同时挂着 pending/human（人叫停）等 → 前置完成也不动"
    local L
    for L in pending/human pending/PR Done; do
        on; waiting; mkissue 11 "" closed completed
        jset labels.json '.["10"] += [$l]' --arg l "$L"
        NOW=$T0 tick
        chk "挂着 $L → 不写" "$(writes)" 0
        chk "挂着 $L → 一次细查都没有" "$(read_deps 10)" 0
        chk "到达性 · 挂着 $L 那一轮在轮询" "$(yes_if_pos "$(n_calls "issues -f state=open")")" yes
    done
    fi

    # ── 【8】写到一半失败 → 只补没做完的；到上限放弃 ──
    if want retry; then
    section "【8】评论成功、翻标签失败 → 下一轮只翻标签不重复评论；一直失败到上限就放弃"
    on; waiting; mkissue 11 "" closed completed
    : > "$GD/F_post_labels"
    NOW=$T0 tick
    chk "评论发了" "$(comments_with 10 'v=resume')" 1
    chk "标签没翻成" "$(labels_of 10)" "pending/blocked"
    chk "进度记下「已评论」" "$(jq -r '.blocked_resume["10"].commented' "$STATE")" true
    rm -f "$GD/F_post_labels"
    NOW=$((T0 + 60)) tick
    chk "恢复后翻成" "$(labels_of 10)" "pending/agent"
    chk "没有重复评论" "$(comments_with 10 'v=resume')" 1

    on 'BLOCKED_MAX_TRIES=2'; waiting; mkissue 11 "" closed completed
    : > "$GD/F_post_comment"
    NOW=$T0 tick; NOW=$((T0 + 60)) tick
    chk "到上限放弃并记日志" "$(yes_if_pos "$(log_has '连续 2 次失败 → 放弃')")" yes
    chk "放弃后留在等前置标签上" "$(labels_of 10)" "pending/blocked"
    rm -f "$GD/F_post_comment"
    NOW=$((T0 + 120)) tick
    chk "放弃后不再自动写" "$(writes)" 0
    fi

    # ── 【9】谁写的标记才算 ──
    if want trust; then
    section "【9】外部用户伪造的标记、本轮等待之前的旧标记 → 不认"
    on; mkissue 10 "pending/blocked"; ev 10 labeled pending/blocked
    mark 10 "#11" "" evil NONE; mkissue 11 "" closed completed
    NOW=$T0 tick
    chk "外部用户的标记不认 → 当作没有前置，交人" "$(labels_of 10)" "pending/human"
    chk "外部用户的标记不认 → 没翻回派工标签" "$(comments_with 10 'v=resume')" 0

    on; mkissue 10 "pending/blocked"
    mark 10 "#11" "" loop-bot COLLABORATOR "2026-01-01T00:00:30Z"
    ev 10 labeled pending/blocked; ev 10 unlabeled pending/blocked; ev 10 labeled pending/blocked
    mkissue 11 "" closed completed
    NOW=$T0 tick
    chk "上一轮等待留下的旧标记不认 → 交人" "$(labels_of 10)" "pending/human"

    on; mkissue 10 "pending/blocked"; ev 10 labeled pending/blocked
    mark 10 "#11" "" maint MEMBER; mkissue 11 "" closed completed
    NOW=$T0 tick
    chk "维护者（MEMBER）写的标记认" "$(labels_of 10)" "pending/agent"

    # 代码复审第 1 轮：GitHub 的时间只到秒。旧登记和摘标签同一秒 → 分不出先后，不能当本轮前置
    # （ev 按调用次序编时间：第 N 个事件是 00:0N:00，所以摘标签那条是 00:02:00）
    on; mkissue 10 "pending/blocked"; mkissue 11 "" closed completed
    ev 10 labeled pending/blocked
    mark 10 "#11" "" loop-bot COLLABORATOR "2026-01-01T00:02:00Z"
    ev 10 unlabeled pending/blocked; ev 10 labeled pending/blocked
    NOW=$T0 tick
    chk "和摘标签同一秒的旧登记不认 → 不自动开工" "$(has_label 10 pending/agent)" no
    chk "和摘标签同一秒的旧登记不认 → 没有接力评论" "$(comments_with 10 'v=resume')" 0
    chk "和摘标签同一秒的旧登记不认 → 交人说明找不到前置" "$(comments_with 10 'v=none')" 1
    # 对照：同样的布置，登记晚摘标签一秒 → 是本轮的，接力
    on; mkissue 10 "pending/blocked"; mkissue 11 "" closed completed
    ev 10 labeled pending/blocked; ev 10 unlabeled pending/blocked; ev 10 labeled pending/blocked
    mark 10 "#11" "" loop-bot COLLABORATOR "2026-01-01T00:02:01Z"
    NOW=$T0 tick
    chk "对照 · 晚摘标签一秒的登记认 → 接力" "$(labels_of 10)" "pending/agent"
    fi

    # ── 【9b】交人之后，人照评论里的步骤恢复等待：整个生命周期走一遍 ──
    if want recover; then
    section "【9b】失败收场 / 找不到前置交人后，照 daemon 评论的步骤重新等别的前置 → 先等着，完成后接力"
    # 人在 GitHub 上动手：都走假 GitHub 的接口（时间是现在，和真接口一样晚于 daemon 的写入）
    as_human() { echo maint > "$GD/me"; env FAKE_GH_DIR="$GD" "$SANDBOX/bin/gh" "$@" >/dev/null 2>&1; echo loop-bot > "$GD/me"; }
    local entry kind nxt
    for entry in failed-marker failed-native none failed-foreign; do
        if [ "$entry" = failed-foreign ]; then on 'TRUSTED_REPOS="other/repo"'; else on; fi
        mkissue 12 ""; nxt="#12"
        case "$entry" in
            failed-foreign) waiting "other/repo#5"; mkforeign other/repo 5 issue closed not_planned
                            mkforeign other/repo 7 issue open; nxt="other/repo#7" ;;
            failed-marker) waiting "#11"; mkissue 11 "" closed not_planned ;;
            failed-native) mkissue 10 "pending/blocked"; ev 10 labeled pending/blocked maint
                           mkissue 11 "" closed not_planned; jset blocked_by.json '.["10"] = [11]' ;;
            none) mkissue 10 "pending/blocked"; ev 10 labeled pending/blocked ;;
        esac
        NOW=$T0 tick
        chk "$entry：先交人" "$(labels_of 10)" "pending/human"
        local body; body=$(jq -r '.["10"][-1].body' "$GD/comments.json")
        # 评论里的步骤（人只看这条评论）：改前置、摘 pending/human、重新挂 pending/blocked、成功的样子
        chk "$entry：步骤里有「Blocked by」怎么改" "$(printf '%s' "$body" | grep -c 'Add blocked by')" 1
        chk "$entry：步骤里有等 PR 时的登记写法" "$(printf '%s' "$body" | grep -c '<!-- agent-blocked-by: #编号 -->')" 1
        chk "$entry：步骤里有别的仓库的登记写法" "$(printf '%s' "$body" | grep -c '别的仓库的写成 `OWNER/REPO#编号`，那个仓库要在本项目的互通名单里')" 1
        chk "$entry：步骤里有「摘掉 pending/human」" "$(printf '%s' "$body" | grep -c '摘掉本条的 `pending/human` 标签')" 1
        chk "$entry：步骤里有「重新挂 pending/blocked」" "$(printf '%s' "$body" | grep -c '重新挂\*\* `pending/blocked`')" 1
        chk "$entry：步骤里写了成功的样子" "$(printf '%s' "$body" | grep -c '成功的样子')" 1
        # daemon 写给人看的评论（GitHub#237）：写明「人」「daemon」，不用「你」「我」
        chk "$entry：交人评论不用「你」「我」" "$(printf '%s' "$body" | grep -cE '[你我]')" 0
        case "$entry" in failed-*) chk "$entry：标题写「交给人决定」" "$(printf '%s' "$body" | grep -c '^## 前置没有完成，交给人决定$')" 1 ;; esac
        sleep 1.2   # 和 daemon 摘标签不在同一秒（GitHub 的时间只到秒）
        # 照做：第 1 步（失败的那个原生关系去掉、改等 #12；或发登记评论）
        case "$entry" in
            failed-native) jset blocked_by.json '.["10"] = [12]' ;;
            *) as_human api -X POST "repos/example/ap/issues/10/comments" -f "body=改等 $nxt
<!-- agent-blocked-by: $nxt -->" ;;
        esac
        as_human api -X DELETE "repos/example/ap/issues/10/labels/pending%2Fhuman"   # 第 2 步
        as_human api -X POST "repos/example/ap/issues/10/labels" -f "labels[]=pending/blocked"   # 第 3 步
        NOW=$((T0 + 400)) tick
        chk "$entry：照做后、$nxt 还开着 → 只挂着等前置标签" "$(labels_of 10)" "pending/blocked"
        chk "$entry：照做后、$nxt 还开着 → daemon 不留言" "$(writes)" 0
        chk "到达性 · $entry：照做后那一轮确实细查了它" "$(yes_if_pos "$(read_deps 10)")" yes
        if [ "$nxt" = "#12" ]; then set_state 12 closed completed; else mkforeign other/repo 7 issue closed completed; fi
        NOW=$((T0 + 800)) tick
        chk "$entry：$nxt 完成 → 接力" "$(labels_of 10)" "pending/agent"
        chk "$entry：$nxt 完成 → 留「前置已完成」" "$(comments_with 10 'v=resume')" 1
        body=$(jq -r '.["10"][-1].body' "$GD/comments.json")
        chk "$entry：「前置已完成」写明本条不需要人做任何事" "$(printf '%s' "$body" | grep -c '本条不需要人做任何事')" 1
        chk "$entry：「前置已完成」不用「你」「我」" "$(printf '%s' "$body" | grep -cE '[你我]')" 0
    done
    fi

    # ── 【9c】别的仓库的前置（GitHub#243）──
    if want cross; then
    section "【9c】别的仓库的前置：带仓库名的登记、侧栏跨仓库 issue、读不到、同号陷阱、旧写法不变"
    local FR="repos/other/repo/issues" OD="$W/gh/repos/other__repo"
    onx() { on 'TRUSTED_REPOS="other/repo"' "$@"; }
    # 带仓库名的登记，前置是别的仓库的 PR；本仓库同号 #5 是已合并的 PR（等错对象就会误开工）
    onx; waiting "other/repo#5"; mkpr 5 "" merged; mkforeign other/repo 5 pr open
    NOW=$T0 tick
    chk "跨仓库 PR 还开着 → 不写" "$(writes)" 0
    chk "跨仓库 PR 还开着 → 标签不动" "$(labels_of 10)" "pending/blocked"
    chk "到达性 · 读的是 other/repo 的 #5" "$(yes_if_pos "$(n_calls "^gh api $FR/5\$")")" yes
    chk "同号陷阱 · 没去读本仓库的 #5" "$(n_calls "^gh api $R/issues/5\$")" 0
    mkforeign other/repo 5 pr merged
    NOW=$((T0 + 301)) tick
    chk "跨仓库 PR 合并 → 翻回 pending/agent" "$(labels_of 10)" "pending/agent"
    chk "跨仓库 PR 合并 → 评论清单带仓库名" "$(comments_with 10 '- other/repo#5：已合并')" 1
    chk "跨仓库 PR 合并 → 留一条接力评论" "$(comments_with 10 'v=resume')" 1

    # 侧栏「Blocked by」填别的仓库的 issue（没有标记）
    onx; mkissue 10 "pending/blocked"; ev 10 labeled pending/blocked maint
    jset blocked_by.json '.["10"] = ["Other/Repo#6"]'; mkforeign other/repo 6 issue open
    NOW=$T0 tick
    chk "侧栏跨仓库 issue 还开着 → 不交人、不写" "$(writes)" 0
    chk "到达性 · 侧栏跨仓库 issue 确实读了" "$(yes_if_pos "$(n_calls "^gh api $FR/6\$")")" yes
    mkforeign other/repo 6 issue closed completed
    NOW=$((T0 + 301)) tick
    chk "侧栏跨仓库 issue 以「已完成」关闭 → 接力" "$(labels_of 10)" "pending/agent"
    chk "侧栏跨仓库 issue → 评论清单带仓库名" "$(comments_with 10 '- other/repo#6：已完成并关闭')" 1
    # 侧栏跨仓库 issue 关成「不做」→ 交人
    onx; mkissue 10 "pending/blocked"; ev 10 labeled pending/blocked maint
    jset blocked_by.json '.["10"] = ["other/repo#6"]'; mkforeign other/repo 6 issue closed not_planned
    NOW=$T0 tick
    chk "侧栏跨仓库 issue 关成「不做」→ 交人" "$(labels_of 10)" "pending/human"
    chk "侧栏跨仓库 issue 关成「不做」→ 评论写明" "$(comments_with 10 '- other/repo#6：关闭为「不做」')" 1

    # 同号陷阱（反过来）：本仓库 #5 还开着、别的仓库 #5 已合并，登记 #5（不带仓库名）→ 仍等本仓库的
    onx; waiting "#5"; mkpr 5 ""; mkforeign other/repo 5 pr merged
    NOW=$T0 tick
    chk "不带仓库名的 #5 仍按本仓库判 → 继续等" "$(writes)" 0
    chk "不带仓库名的 #5 → 没去读别的仓库" "$(grep -c "repos/other/" "$CALLS" || true)" 0

    # 读不到：404 / 无权限 403 → 交人写明原因；限流 403 / 502 → 不写，恢复后接力
    local fc
    for fc in "404:读不到（不存在、已删除，或轮询用的令牌无权读这个仓库）" "403:读不到（轮询用的令牌无权读这个仓库）"; do
        onx; waiting "other/repo#9"; mkissue 9 "" closed completed; odir other/repo >/dev/null
        [ "${fc%%:*}" = 403 ] && { mkforeign other/repo 9 issue closed completed; : > "$OD/F403_issues_9"; }
        NOW=$T0 tick
        chk "跨仓库 ${fc%%:*} → 交人" "$(labels_of 10)" "pending/human"
        chk "跨仓库 ${fc%%:*} → 没翻回派工标签" "$(has_label 10 pending/agent)" no
        chk "跨仓库 ${fc%%:*} → 评论写明读不到的原因" "$(comments_with 10 "- other/repo#9：${fc#*:}")" 1
        chk "跨仓库 ${fc%%:*} → 评论写明怎么给令牌加读权限" "$(comments_with 10 '令牌加上那个仓库的读权限')" 1
    done
    local ff   # F403rl = 限流的 403，F = 502
    for ff in F403rl F; do
        onx; waiting "other/repo#9"; mkforeign other/repo 9 issue closed completed
        : > "$OD/${ff}_issues_9"
        NOW=$T0 tick
        chk "跨仓库 $ff → 不写" "$(writes)" 0
        chk "跨仓库 $ff → 标签不动" "$(labels_of 10)" "pending/blocked"
        chk "到达性 · 跨仓库 $ff 那一轮确实读了 other/repo#9" "$(yes_if_pos "$(n_calls "^gh api $FR/9\$")")" yes
        rm -f "$OD/${ff}_issues_9"
        NOW=$((T0 + 301)) tick
        chk "跨仓库 $ff 恢复后 → 接力" "$(labels_of 10)" "pending/agent"
    done
    # 本仓库自己的全名（大小写不论）等同 #N，不重复
    onx; waiting "Example/AP#11 #11"; mkissue 11 "" closed completed
    NOW=$T0 tick
    chk "本仓库全名 → 接力" "$(labels_of 10)" "pending/agent"
    chk "本仓库全名 → 清单只列一次 #11" "$(jq -r '.["10"][-1].body' "$GD/comments.json" | grep -c '^- ')" 1
    chk "本仓库全名 → 清单写成 #11（不带仓库名）" "$(comments_with 10 '- #11：已完成并关闭')" 1
    chk "本仓库全名 → 没按原样大小写当成别的仓库去读" "$(grep -c "Example/AP" "$CALLS" || true)" 0

    # 本仓库 + 别的仓库混在一起：都完成才接力
    onx; waiting "#11 other/repo#5"; mkissue 11 "" closed completed; mkforeign other/repo 5 pr open
    NOW=$T0 tick
    chk "混合：别的仓库没完成 → 不写" "$(writes)" 0
    mkforeign other/repo 5 pr merged
    NOW=$((T0 + 301)) tick
    chk "混合：都完成 → 接力" "$(labels_of 10)" "pending/agent"
    chk "混合：清单两条都在" "$(jq -r '.["10"][-1].body' "$GD/comments.json" | grep -cE '^- (#11|other/repo#5)：')" 2

    # 旧写法（只有本仓库的前置）：评论正文、标签和改动前的脚本逐字节一致
    local side oc
    for oc in completed not_planned; do
        for side in old new; do
            on; waiting "#11 #12"; mkissue 11 "" closed completed; mkissue 12 "" closed "$oc"
            : > "$CALLS"; env POLL_FAKE_NOW=$T0 CODING_AGENT_CONFIG="$CONF" \
                bash "$( [ "$side" = old ] && echo "$SANDBOX/old" || echo "$ROOT")/scripts/agent-poll.sh" >/dev/null 2>&1
            # 恢复步骤里新加的那一句（别的仓库的登记写法）是本次有意加的，去掉后其余必须一字不差
            jq -r '.["10"][-1].body' "$GD/comments.json" | sed 's/别的仓库的写成 `OWNER\/REPO#编号`，那个仓库要在本项目的互通名单里；//' > "$SANDBOX/legacy-$oc-$side.body"
            labels_of 10 > "$SANDBOX/legacy-$oc-$side.labels"
        done
        chk "旧写法（#12 $oc）：daemon 评论和改动前逐字节一致（除恢复步骤新加的一句）" \
            "$(cmp -s "$SANDBOX/legacy-$oc-old.body" "$SANDBOX/legacy-$oc-new.body" && echo same || echo diff)" same
        chk "旧写法（#12 $oc）：标签结果和改动前一致" \
            "$(cmp -s "$SANDBOX/legacy-$oc-old.labels" "$SANDBOX/legacy-$oc-new.labels" && echo same || echo diff)" same
        chk "到达性 · 旧写法（#12 $oc）：确实留了评论" "$(grep -c 'agent-blocked-resolved' "$SANDBOX/legacy-$oc-new.body")" 1
    done

    # 互通名单（GitHub#233）：名单外的仓库不读、交人；名单为空时同样交人，不再丢掉仓库名按本仓库同号去判
    local tl
    for tl in empty other; do
        if [ "$tl" = empty ]; then on; else on 'TRUSTED_REPOS="x/y"'; fi
        waiting "other/repo#5"; mkissue 5 "" closed completed; mkforeign other/repo 5 pr open
        NOW=$T0 tick
        chk "名单 $tl：名单外的 other/repo#5 → 交人" "$(labels_of 10)" "pending/human"
        chk "名单 $tl：没按本仓库已完成的 #5 开工" "$(comments_with 10 'v=resume')" 0
        chk "名单 $tl：评论写明怎么加进名单" "$(comments_with 10 'TRUSTED_REPOS')" 1
        chk "名单 $tl：daemon 的评论点名 other/repo#5" "$(jq -r '.["10"][-1].body' "$GD/comments.json" | grep -c '（other/repo#5）')" 1
        chk "名单 $tl：不去读名单外的仓库" "$(grep -c "repos/other/" "$CALLS" || true)" 0
        chk "到达性 · 名单 $tl：这一轮读了 #10 的评论" "$(yes_if_pos "$(n_calls "^gh api --paginate --slurp $R/issues/10/comments")")" yes
    done
    # 侧栏里名单外的别的仓库 → 交人（名单为空）
    on; mkissue 10 "pending/blocked"; ev 10 labeled pending/blocked maint
    jset blocked_by.json '.["10"] = ["other/repo#6"]'; mkforeign other/repo 6 issue closed completed
    NOW=$T0 tick
    chk "名单为空：侧栏里别的仓库的 issue → 交人" "$(labels_of 10)" "pending/human"
    chk "名单为空：侧栏里别的仓库的 issue → 评论写明" "$(comments_with 10 '## 前置在互通名单以外的仓库')" 1

    # 写之前重读：别的仓库的前置被重开 → 本轮不写
    onx; waiting "other/repo#5"; mkforeign other/repo 5 issue closed completed
    printf '#!/usr/bin/env bash\nD=%q\njq %q "$D/items.json" > "$D/x" && mv "$D/x" "$D/items.json"\n' "$OD" '.["5"].state = "open" | del(.["5"].state_reason)' > "$OD/hook_issues_5_2"
    NOW=$T0 tick
    chk "写前重读时别的仓库的前置被重开 → 不写" "$(writes)" 0
    chk "到达性 · 别的仓库的前置读了两次" "$(cat "$OD/count_issues_5" 2>/dev/null)" 2
    fi

    # ── 【10】轮询节奏 ──
    if want pace; then
    section "【10】轮询节奏：首次发现按原退避；发现后最长 5 分钟一查；不在等时回到原阶梯"
    # 这一组测的是等前置的封顶和原阶梯本身；空闲轻量检查（GitHub#252）会让「首次发现」提前到
    # 下一个 tick、并把 30 分钟档封到 10 分钟，那一套由 tests/poll-probe.test.sh 测，这里关掉。
    on 'POLL_BACKOFF_LADDER="86400:300,259200:600,604800:1800"' 'POLL_IDLE_PROBE=false'
    mkissue 10 ""; mkissue 11 ""
    NOW=$T0 tick
    local fp; fp=$(jq -r .fingerprint "$W/state/poll-pace.json")
    # 已经安静 8 天、退避到 30 分钟一轮
    jq -n --argjson nd $((T0 + 1800)) --argjson lp $T0 --argjson la $((T0 - 8 * 86400)) --arg fp "$fp" \
        '{next_due:$nd, last_poll:$lp, last_active:$la, fail_streak:0, fingerprint:$fp}' > "$W/state/poll-pace.json"
    # 这时有人挂上等前置标签（前置 11 还开着）
    jset labels.json '.["10"] = ["pending/blocked"]'; ev 10 labeled pending/blocked maint; mark 10 "#11" "" maint MEMBER
    NOW=$((T0 + 60)) tick
    chk "11a 首次发现：60 秒时仍按原档位跳过（不打 GitHub）" "$(wc -l < "$CALLS" | tr -d ' ')" 0
    NOW=$((T0 + 360)) tick
    chk "11a 首次发现：6 分钟时仍跳过" "$(wc -l < "$CALLS" | tr -d ' ')" 0
    NOW=$((T0 + 1800)) tick
    chk "11a 首次发现：到原档位（30 分钟）才读到它" "$(yes_if_pos "$(read_deps 10)")" yes
    chk "11b 发现之后：下一轮间隔封顶 5 分钟" "$(jq '.next_due - .last_poll' "$W/state/poll-pace.json")" 300
    set_state 11 closed completed
    NOW=$((T0 + 1800 + 250)) tick
    chk "11b 封顶后 4 分多钟仍不跑（没到期）" "$(wc -l < "$CALLS" | tr -d ' ')" 0
    NOW=$((T0 + 1800 + 300)) tick
    chk "11b 前置完成后 5 分钟这一轮接力（距完成 ≤ 6 分钟）" "$(labels_of 10)" "pending/agent"

    # 11c：没有在等的条目时节奏和原阶梯一样；挂着 pending/human 的等前置条目不加快
    local case_
    for case_ in none stopped; do
        on 'POLL_BACKOFF_LADDER="86400:300,259200:600,604800:1800"' 'POLL_IDLE_PROBE=false'
        mkissue 10 ""
        [ "$case_" = stopped ] && { jset labels.json '.["10"] = ["pending/blocked","pending/human"]'; ev 10 labeled pending/blocked; }
        NOW=$T0 tick
        fp=$(jq -r .fingerprint "$W/state/poll-pace.json")
        jq -n --argjson nd $((T0 + 1800)) --argjson lp $T0 --argjson la $((T0 - 8 * 86400)) --arg fp "$fp" \
            '{next_due:$nd, last_poll:$lp, last_active:$la, fail_streak:0, fingerprint:$fp}' > "$W/state/poll-pace.json"
        NOW=$((T0 + 1800)) tick
        chk "11c $case_：下一轮仍按原阶梯 30 分钟" "$(jq '.next_due - .last_poll' "$W/state/poll-pace.json")" 1800
    done
    fi

    # ── 【11】greedy / 自愈 / 手动接着干 / 托管 ──
    if want flow; then
    section "【11】greedy 兜底不收它；自愈不翻它；手动打 pending/agent 照常派；托管不收它"
    on 'DISPATCH_MODE="greedy"'
    mkissue 10 "pending/blocked"; mkissue 40 ""
    NOW=$T0 tick
    chk "greedy：只挂等前置标签 → 不进派工队列" "$(queued 10)" 0
    chk "到达性 · greedy 这一轮确实收了别的条目" "$(queued 40)" 1

    on; mkissue 21 "doing/agent,pending/blocked"; mkissue 22 "doing/agent"
    NOW=$T0 tick
    chk "自愈：挂着等前置标签的 doing/agent 不翻回触发标签" "$(labels_of 21)" "doing/agent,pending/blocked"
    chk "到达性 · 自愈确实翻了没挂等前置标签的那条" "$(labels_of 22)" "pending/agent"

    on; mkissue 10 "pending/agent,pending/blocked"
    NOW=$T0 tick
    chk "手动打了 pending/agent → 进派工队列" "$(queued 10)" 1
    chk "手动打了 pending/agent → 等前置检查不碰它" "$(read_deps 10)" 0
    # 派工翻 doing/agent 时一并摘掉等前置标签（三个派工脚本共用的那一步）
    env FAKE_GH_DIR="$GD" CODING_AGENT_CONFIG="$CONF" bash -c 'source "$1/scripts/_lib.sh" 2>/dev/null; flip_to_doing 10 test' _ "$ROOT" >/dev/null 2>&1
    chk "派工翻 doing/agent 时摘掉等前置标签" "$(labels_of 10)" "doing/agent"

    on 'LABEL_PENDING_REVIEW="pending/review"' 'LABEL_AUTOPILOT="autopilot"'
    echo '{"maint":"admin"}' > "$GD/perms.json"
    mkissue 10 "autopilot,pending/blocked"; ev 10 labeled autopilot maint
    mkissue 41 "autopilot"; ev 41 labeled autopilot maint
    NOW=$T0 tick
    chk "托管：挂着等前置标签的托管 issue 不当作派工" "$(queued 10)" 0
    chk "到达性 · 托管这一轮确实收了只挂托管标签的 issue" "$(queued 41)" 1
    fi
}

# ─────────────────────────────────────────────────────────────────────────
# 提示词：真实的派工脚本写出的那份
# ─────────────────────────────────────────────────────────────────────────
# 假 gh：issue 标题；拆分子项三项核对（父子关系 / 正文标记 / 作者是写入账号）
cat > "$SANDBOX/bin/gh-prompt" <<'SH'
#!/usr/bin/env bash
args="$*"; jqx=""
while [ $# -gt 0 ]; do [ "$1" = --jq ] && jqx="$2"; shift; done
out='{}'
case "$args" in
    *"api user"*) out='{"login":"loop-bot"}' ;;
    *issues/987822/parent*) out='{"number":987800,"repository_url":"https://api.github.com/repos/example/none"}' ;;
    *issues/*/parent*) echo "gh: Not Found (HTTP 404)" >&2; exit 1 ;;
    *issues/987822*) out='{"number":987822,"title":"测试标题","user":{"login":"loop-bot"},"body":"子项\n\n<!-- agent-split-from: #987800 -->"}' ;;
    *issues/*) out='{"number":1,"title":"测试标题","user":{"login":"maint"},"body":"x"}' ;;
esac
if [ -n "$jqx" ]; then printf '%s' "$out" | jq -r "$jqx"; else printf '%s\n' "$out"; fi
SH
chmod +x "$SANDBOX/bin/gh-prompt"
mkdir -p "$SANDBOX/pbin"; cp "$SANDBOX/bin/tmux" "$SANDBOX/pbin/tmux"; cp "$SANDBOX/bin/gh-prompt" "$SANDBOX/pbin/gh"

PROJ="$SANDBOX/proj"
git init -q --bare "$PROJ/upstream.git"
git clone -q "$PROJ/upstream.git" "$PROJ/seed" 2>/dev/null
( cd "$PROJ/seed" && git config user.email t@example.invalid && git config user.name t && echo x > f \
  && git add -A && git commit -qm init && git push -q origin HEAD:main ) >/dev/null 2>&1

N_NEW=987811; N_CMT=987812; N_SUB=987822
render() {   # <根目录> <开关：on|off> <输出目录>
    local root="$1" sw="$2" out="$3" w kind f
    w="$out.work"; rm -rf "$w" "$out"; mkdir -p "$w/state" "$w/wt" "$out"
    git clone -q "$PROJ/upstream.git" "$w/project" 2>/dev/null
    {
        cat <<CONF
REPO="example/none"
PROJECT_ROOT="$w/project"
WORKTREE_BASE="$w/wt"
STATE_DIR="$w/state"
TMUX_PREFIX="blp"
BRANCH_PREFIX="feature/issue-"
SESSION_NAME_PREFIX="issue"
LABEL_PENDING_AGENT="pending/agent"
LABEL_PENDING_HUMAN="pending/human"
LABEL_AGENT_DOING="doing/agent"
WORKER_AGENT_DEFAULT="claude"
PATH="$SANDBOX/pbin:\$PATH"
GH_TOKEN="fake-token-for-test"
# 往返记录 GitHub#669 起没写就开；这里比的是它关着时拼出的提示词
ENABLE_ROUND_LOG=""
CONF
        # on = 写了标签名；off = 写成空值（GitHub#551 起，空值才是「关」）；missing = 没写这一行（默认开）
        case "$sw" in on) echo 'LABEL_PENDING_BLOCKED="pending/blocked"' ;; off) echo 'LABEL_PENDING_BLOCKED=""' ;; esac
    } > "$w/config"
    prompt_files_clear "$root" "$w/state"
    local e=(env -u CODING_AGENT_RELEASE_ROOT -u LABEL_PENDING_BLOCKED HOME="$SANDBOX/home" CODING_AGENT_CONFIG="$w/config")
    (cd "$w/project" && "${e[@]}" bash "$root/scripts/dispatch-new-issue.sh" "$N_NEW") >/dev/null 2>&1
    (cd "$w/project" && "${e[@]}" bash "$root/scripts/dispatch-new-issue.sh" "$N_SUB") >/dev/null 2>&1
    (cd "$w/project" && "${e[@]}" bash "$root/scripts/dispatch-issue-comment.sh" "$N_CMT" 0) >/dev/null 2>&1
    for kind in new-issue:"$(prompt_file_of "$root" "$w/state" new "$N_NEW")" sub-issue:"$(prompt_file_of "$root" "$w/state" new "$N_SUB")" \
                issue-comment:"$(prompt_file_of "$root" "$w/state" cmt "$N_CMT" 0)"; do
        f="${kind#*:}"; kind="${kind%%:*}"
        if [ -s "$f" ]; then
            # GitHub#614 加了 ${FEEDBACK_FP_CMD}：改动前的派工脚本不认识它，按它在当前脚本里的值对齐
            sed -e "s|$root|<ROOT>|g" -e "s|\\\${FEEDBACK_FP_CMD}|bash '<ROOT>/scripts/feedback-fingerprint.sh' --config '<W>/config'|g" -e "s|$w|<W>|g" -e 's/20[0-9][0-9]-[0-9][0-9]-[0-9][0-9] [0-9][0-9]:[0-9][0-9]:[0-9][0-9]/<TS>/g' "$f" | strip_review_converge > "$out/$kind.md"   # GitHub#941 的总在段不归这里的对拍管
        fi
        rm -f "$f"
    done
}
compose_out() {   # <根目录> <开关> <kind>：拼装结果（review / pr-comment 这两类不走上面的派工脚本）
    local c="$SANDBOX/compose-$2.config"
    {
        cat <<CONF
REPO="example/none"
PROJECT_ROOT="$PROJ/seed"
STATE_DIR="$SANDBOX/cstate-$2"
WORKTREE_BASE="$SANDBOX/cwt"
TMUX_PREFIX="blc"
BRANCH_PREFIX="feature/issue-"
SESSION_NAME_PREFIX="issue"
LABEL_PENDING_AGENT="pending/agent"
LABEL_PENDING_HUMAN="pending/human"
LABEL_AGENT_DOING="doing/agent"
WORKER_AGENT_DEFAULT="claude"
PATH="$SANDBOX/pbin:\$PATH"
GH_TOKEN="fake-token-for-test"
# 往返记录 GitHub#669 起没写就开；这里比的是它关着时拼出的提示词
ENABLE_ROUND_LOG=""
CONF
        case "$2" in on) echo 'LABEL_PENDING_BLOCKED="pending/blocked"' ;; off) echo 'LABEL_PENDING_BLOCKED=""' ;; esac
    } > "$c"
    mkdir -p "$SANDBOX/cstate-$2"
    env -u CODING_AGENT_RELEASE_ROOT -u LABEL_PENDING_BLOCKED HOME="$SANDBOX/home" CODING_AGENT_CONFIG="$c" \
        bash -c 'source "$1/scripts/_lib.sh" 2>/dev/null; f=$(compose_prompt_template "$2"); cat "$f"' _ "$1" "$3" \
        | strip_review_converge   # GitHub#621 起复审 prompt 总多一段收敛规则，不归这里的对拍管
}

# 一组提示词检查。$1 = 根目录。打印每条检查的结果（chk）
run_prompt_checks() {
    local R="$1" O="$SANDBOX/pout" k csame=0
    mkdir -p "$O"
    compat_skip "提示词 · 功能关着时五类提示词与改动前的派工脚本" "$SANDBOX/old" "$R" scripts prompts && csame=1
    [ "$csame" = 1 ] || [ -d "$O/old-off" ] || render "$SANDBOX/old" off "$O/old-off"
    render "$R" off "$O/off"; render "$R" on "$O/on"; render "$R" missing "$O/missing"
    for k in new-issue sub-issue issue-comment; do
        [ "$csame" = 0 ] || continue
        chk "提示词 · 关闭：$k 和改动前的派工脚本逐字节一致" \
            "$( [ -s "$O/off/$k.md" ] && cmp -s "$O/off/$k.md" "$O/old-off/$k.md" && echo same || echo diff)" same
    done
    for k in pr-comment review; do
        compose_out "$R" off "$k" > "$O/off-$k.md"
        [ "$csame" = 0 ] || continue
        compose_out "$SANDBOX/old" off "$k" > "$O/old-off-$k.md"
        chk "提示词 · 关闭：$k 拼装和改动前逐字节一致" \
            "$( [ -s "$O/off-$k.md" ] && cmp -s "$O/off-$k.md" "$O/old-off-$k.md" && echo same || echo diff)" same
    done
    chk "提示词 · 到达性：子项那份真的走了子项路径（含子项说明）" "$(grep -c '只做本子项正文写明的那一块' "$O/off/sub-issue.md" || true)" 1
    chk "提示词 · 关闭：拆分仍是「有前置 → 等人点」" "$(grep -c '有前置 → `flip_label $SUB --add pending/human`' "$O/off/issue-comment.md" || true)" 1

    for k in new-issue sub-issue issue-comment; do
        chk "提示词 · 开启：$k 带等前置规则" "$(grep -c '^# 等前置规则（本项目开启了等前置标签 `pending/blocked`）' "$O/on/$k.md" || true)" 1
        chk "提示词 · 开启：$k 没有没换掉的占位" "$(grep -cE '@@[A-Z_]+@@|\$\{LABEL_PENDING_AGENT\}' "$O/on/$k.md" || true)" 0
    done
    chk "提示词 · 开启：没配互通名单时写明别的仓库照常交人（GitHub#243）" "$(grep -c '本项目没有配互通名单，daemon 不查任何别的仓库' "$O/on/issue-comment.md" || true)" 1
    chk "提示词 · 开启：带仓库名的登记写法" "$(grep -c 'agent-blocked-by: #12 GigleAI/cavil-loop#238 resume=pending/agent -->' "$O/on/issue-comment.md" || true)" 1
    chk "提示词 · 开启：标记里的恢复标签渲染成派你来的标签" "$(grep -c 'agent-blocked-by: #12 #34 resume=pending/agent -->' "$O/on/issue-comment.md" || true)" 1
    chk "提示词 · 开启：拆分改成「有前置 → 挂等前置标签」" "$(grep -c '再挂 `pending/blocked`；前置合并后 daemon 会自动' "$O/on/issue-comment.md" || true)" 1
    # 子项那份：覆盖「前置还没合并 → 交人」的那一段必须排在子项说明之后（后文覆盖前文）
    local a b
    a=$(grep -n '只做本子项正文写明的那一块' "$O/on/sub-issue.md" | head -1 | cut -d: -f1)
    b=$(grep -n '那条改成：照「等前置规则」登记前置' "$O/on/sub-issue.md" | head -1 | cut -d: -f1)
    chk "提示词 · 开启：子项那份的「前置没合并」改成挂等前置标签，且排在子项说明之后" \
        "$( [ -n "$a" ] && [ -n "$b" ] && [ "$b" -gt "$a" ] && echo after || echo "no(${a:-?}/${b:-?})")" after
    compose_out "$R" on pr-comment > "$O/on-pr-comment.md"
    chk "提示词 · 开启：pr-comment 拼装也带等前置规则" "$(grep -c '^# 等前置规则' "$O/on-pr-comment.md" || true)" 1

    # GitHub#551：配置里没写这一行 = 开，和写了 pending/blocked 逐字节相同
    for k in new-issue sub-issue issue-comment; do
        chk "提示词 · 没写这一行：$k 和写了 pending/blocked 逐字节相同" \
            "$( [ -s "$O/missing/$k.md" ] && cmp -s "$O/missing/$k.md" "$O/on/$k.md" && echo same || echo diff)" same
    done
    for k in pr-comment review; do
        compose_out "$R" on "$k" > "$O/on2-$k.md"; compose_out "$R" missing "$k" > "$O/missing-$k.md"
        chk "提示词 · 没写这一行：$k 拼装和写了 pending/blocked 逐字节相同" \
            "$( [ -s "$O/missing-$k.md" ] && cmp -s "$O/missing-$k.md" "$O/on2-$k.md" && echo same || echo diff)" same
    done
    chk "提示词 · 到达性：没写这一行时确实带等前置规则" "$(grep -c '^# 等前置规则（本项目开启了等前置标签 `pending/blocked`）' "$O/missing/issue-comment.md" || true)" 1
}

# ─────────────────────────────────────────────────────────────────────────
echo "── 提示词 ──"
run_prompt_checks "$SANDBOX/new"
echo "── 轮询 ──"
run_poll_scenarios "$SANDBOX/new"

echo
echo "通过 $pass，失败 $fail"
compat_summary
report_counts "$pass" "$fail"
[ "$fail" = 0 ]

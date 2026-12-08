#!/usr/bin/env bash
# kind: e2e
# 等人审的 PR 与目标分支冲突的守卫 —— GitHub#86。
#
# 跑法：bash tests/pending-human-conflict.test.sh
# 依赖：git（≥ 2.38，merge-tree --write-tree）、jq、tmux。不碰网络（假 gh + 本地 bare
# 仓库当 origin，PR 提交按 GitHub 的形状挂在 refs/pull/N/head）、HOME 指向 temp。
#
# 冲突是真冲突：主干和 PR 改同一个文件的真实提交。每一轮都**真的**起 agent-poll.sh
# 子进程，假 gh / git 包装器把每一次调用记下来，
# 所以「这一轮到底多问了 GitHub 几次」是数出来的，不是推出来的。
#
# 这块错了的方向都不报错，只会悄悄变成别的样子：
#   · 把「判不了」（拉不到、出错）当成「没冲突」→ 冲突永远发现不了；
#   · 不去重 → 每次目标分支一动，同一个 PR 就收一条评论、被送回 worker 一次；
#   · 每轮都问 → 调用量随轮数线性涨（bot 号被封过一次，这是最怕的那种）；
#   · 拿本机过期的目标分支去判 → 主干新进的冲突看不见；
#   · 两种评论共用标记 → 旧版只提醒过的 PR 在状态丢失后被静默升级成自动改代码；
#   · 现读的 PR 读不全（缺字段、标签缺名称、更新时间坏）当成确定结论 → 写错或永久跳过；
#   · 发评论和改标签之间有人改了标签，仍按旧状态改 → 维护者的安排被覆盖。
# 不交回的 PR（天数为 0、太久没动、外部仓库）不写 GitHub：PR 页面自己就显示冲突（GitHub#857）。
# 「对拍」一节拿同一批 PR 让 worker 交 PR 前那段冲突检查命令和 daemon 各判一遍，结论必须一致。
set -uo pipefail
# shellcheck source=lib/report.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/report.sh"
# 本次运行独用一个 tmux 服务，跑完收掉（GitHub#647）。必须在建任何东西之前载入。
# shellcheck source=lib/tmux-sandbox.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/tmux-sandbox.sh"
tmux_sandbox_start

TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(dirname "$TEST_DIR")"

SANDBOX=$(mktemp -d) || exit 1
if [ -n "${KEEP_SANDBOX:-}" ]; then echo "SANDBOX=$SANDBOX"; else tmux_sandbox_own_dir "$SANDBOX"; fi
mkdir -p "$SANDBOX/bin" "$SANDBOX/home"
REAL_GIT=$(command -v git)
export HOME="$SANDBOX/home"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1

# ── 假 gh ──
# 路由按真实调用的形状写（agent-poll.sh / _lib.sh 里实际发出的那几种），--jq 用真 jq 执行。
# 每次调用往 $CALLS 追一行。F_* 文件存在 = 对应调用失败。
cat > "$SANDBOX/bin/gh" <<'GHEOF'
#!/usr/bin/env bash
D="$FAKE_GH_DIR"
echo "gh $*" >> "$D/calls.log"
jqexpr=""; method=GET; body=""; labels=(); path=""
args=("$@")
for ((i=0; i<${#args[@]}; i++)); do
    a="${args[$i]}"
    case "$a" in
        --jq) jqexpr="${args[$((i+1))]}"; i=$((i+1)) ;;
        -X|--method) method="${args[$((i+1))]}"; i=$((i+1)) ;;
        -f|-F)
            kv="${args[$((i+1))]}"; i=$((i+1))
            case "$kv" in body=*) body="${kv#body=}" ;; "labels[]="*) labels+=("${kv#labels[]=}") ;; esac ;;
        repos/*) path="$a" ;;
    esac
done
emit() {   # json → stdout（有 --jq 就过 jq）
    if [ -n "$jqexpr" ]; then printf '%s' "$1" | jq -r "$jqexpr"; else printf '%s\n' "$1"; fi
}
R="repos/example/cf"
# LIVE_LABELS 存在时，标签写入真的落到这个 PR 的现读结果和下一轮快照里（测「改标签做了一半」）
live_label() {   # <pr> add|del <label>
    local f="$D/pr-$1.json" e
    [ "$2" = add ] && e='.labels = ((.labels // []) + [{name:$l}] | unique_by(.name))' \
                   || e='.labels = [(.labels // [])[] | select(.name != $l)]'
    [ -f "$f" ] && jq --arg l "$3" "$e" "$f" > "$f.tmp" && mv "$f.tmp" "$f"
    jq --argjson n "$1" --arg l "$3" "(.[][] | select(.number == \$n)) |= ($e)" "$D/pulls.json" > "$D/pulls.json.tmp" \
        && mv "$D/pulls.json.tmp" "$D/pulls.json"
}
case "$1 ${2:-}" in
    "pr view") emit "$(cat "$D/prview-$3.json")"; exit 0 ;;   # worker 那段冲突检查命令用它
esac
case "$1" in
    pr|issue) echo '[]'; exit 0 ;;
esac
case "$method $path" in
    "GET $R/issues") cat "$D/issues.json"; exit 0 ;;
    "GET $R/pulls")  cat "$D/pulls.json";  exit 0 ;;
    "GET $R/pulls/"*)
        n="${path##*/}"
        [ -f "$D/F_pull_$n" ] && { echo "HTTP 502" >&2; exit 1; }
        [ -f "$D/pr-$n.json" ] || { echo "HTTP 404" >&2; exit 1; }
        emit "$(cat "$D/pr-$n.json")"; exit 0 ;;
    "GET $R/issues/"*/comments)
        n="${path#$R/issues/}"; n="${n%/comments}"
        [ -f "$D/F_read_comments" ] && { echo "HTTP 502" >&2; exit 1; }
        f="$D/comments-$n.json"; [ -f "$f" ] || echo '[]' > "$f"
        emit "$(cat "$f")"; exit 0 ;;
    "POST $R/issues/"*/comments)
        n="${path#$R/issues/}"; n="${n%/comments}"
        [ -f "$D/F_comment" ] && { echo "HTTP 500 comment" >&2; exit 1; }
        f="$D/comments-$n.json"; [ -f "$f" ] || echo '[]' > "$f"
        jq --arg b "$body" '. + [{body: $b}]' "$f" > "$f.tmp" && mv "$f.tmp" "$f"
        # 评论写入的那一刻有人改了 PR（测「两次写之间」）：换上预备好的那份现读结果
        [ -f "$D/after-comment-$n.json" ] && mv "$D/after-comment-$n.json" "$D/pr-$n.json"
        echo '{}'; exit 0 ;;
    "POST $R/issues/"*/labels)
        [ -f "$D/F_labels" ] && { echo "HTTP 500 labels" >&2; exit 1; }
        n="${path#$R/issues/}"; n="${n%/labels}"
        [ -f "$D/LIVE_LABELS" ] && live_label "$n" add "${labels[0]}"
        echo '[]'; exit 0 ;;
    "DELETE $R/issues/"*/labels/*)
        [ -f "$D/F_delete" ] && { echo "HTTP 500 delete" >&2; exit 1; }
        n="${path#$R/issues/}"; n="${n%%/*}"; l="${path##*/labels/}"; l=$(printf '%b' "${l//%/\\x}")
        # 发请求那一刻 daemon 的本机状态（测「摘完就被杀」：拿这份当重启后的状态）
        [ -f "$D/SNAP_STATE_AT_DELETE" ] && cp "$FAKE_STATE" "$D/state-at-delete.json"
        [ -f "$D/LIVE_LABELS" ] && live_label "$n" del "$l"
        # 摘完之后人立刻加上等复审
        [ -f "$D/ON_DELETE_ADD_REVIEW" ] && live_label "$n" add pending/review
        # 服务端已经摘了，调用方却收到失败（响应丢了）
        [ -f "$D/F_delete_lost" ] && { echo "HTTP 502 (applied)" >&2; exit 1; }
        exit 0 ;;
    "DELETE $R/issues/"*) exit 0 ;;
esac
# 其余（gh_last_id 之类）：空列表
emit '[]'
exit 0
GHEOF

# ── git 包装器：只为数 ls-remote / fetch 次数，其余原样交给真 git ──
cat > "$SANDBOX/bin/git" <<GITEOF
#!/usr/bin/env bash
for a in "\$@"; do case "\$a" in ls-remote|fetch) echo "git \$*" >> "\$FAKE_GH_DIR/calls.log"; break ;; esac; done
exec "$REAL_GIT" "\$@"
GITEOF
chmod +x "$SANDBOX/bin/gh" "$SANDBOX/bin/git"

pass=0; fail=0; QUIET=0
chk() {
    if [ "$2" = "$3" ]; then
        [ "$QUIET" = 1 ] || echo "  ✅ $1"; pass=$((pass+1))
    else
        [ "$QUIET" = 1 ] || echo "  ❌ $1 (期望 [$3]，实得 [$2])"; fail=$((fail+1))
    fi
}

iso_ago() { date -u -d "@$(( $(date +%s) - $1 ))" +%Y-%m-%dT%H:%M:%SZ; }
DAY=86400

# ─────────────────────────────────────────────────────────────────────────
# 一整套场景。$1 = 被测的 scripts 目录。
# 返回前 $fail 里是失败条数。
# ─────────────────────────────────────────────────────────────────────────
run_scenarios() {
    local SCRIPTS="$1" W="$SANDBOX/run"
    rm -rf "$W"; mkdir -p "$W/state" "$W/wt" "$W/gh"
    export FAKE_GH_DIR="$W/gh"
    local CONF="$W/cavil-loop.config"
    cat > "$CONF" <<CONF
REPO="example/cf"
PROJECT_ROOT="$W/project"
WORKTREE_BASE="$W/wt"
STATE_DIR="$W/state"
TMUX_PREFIX="cftest"
BRANCH_PREFIX="feature/issue-"
SESSION_NAME_PREFIX="issue"
LABEL_PENDING_AGENT="pending/agent"
LABEL_PENDING_HUMAN="pending/human"
LABEL_AGENT_DOING="doing/agent"
LABEL_PENDING_REVIEW="pending/review"
POST_MERGE_RETROSPECTIVE=false
AUTO_CLEANUP_ON_MERGE=false
POLL_BACKOFF_LADDER=""
PRICE_AUTO_FETCH=0
PENDING_HUMAN_CONFLICT_MAX_TRIES=3
# 默认是 0（不交回、整段不查，GitHub#837 / #857）；下面多数场景测「明写了天数」的自动交回，【12】删掉这一行测默认
PENDING_HUMAN_CONFLICT_AUTOFIX_DAYS=2
PATH="$SANDBOX/bin:\$PATH"
CONF
    local STATE="$W/state/state.json" CALLS="$W/gh/calls.log" GD="$W/gh" SEED="$W/seed"

    # ── 真 git：bare origin（GitHub 的形状：PR 提交挂在 refs/pull/N/head）+ 主 checkout ──
    g() { "$REAL_GIT" -C "$SEED" -c user.email=t@x -c user.name=t "$@"; }
    "$REAL_GIT" init -q --bare "$W/origin.git"
    "$REAL_GIT" init -q -b main "$SEED"
    local n
    for n in $(seq 10 59); do echo base > "$SEED/p$n.txt"; done
    g add . && g commit -qm base && g push -q "$W/origin.git" main 2>/dev/null
    local T0; T0=$(g rev-parse HEAD)
    "$REAL_GIT" clone -q "$W/origin.git" "$W/project" 2>/dev/null
    # 每个 PR：从 T0 改自己那个文件。主干之后也改同一个文件 = 真冲突；不改 = 干净。
    mkpr() {   # num [content] [parent] → 打印提交号，并推到 refs/pull/N/head（push=0 时不推）
        g checkout -q --detach "${3:-$T0}"
        echo "${2:-pr}" > "$SEED/p$1.txt"; g commit -qam "pr $1"
        [ "${PUSH:-1}" = 1 ] && g push -q -f "$W/origin.git" "HEAD:refs/pull/$1/head" 2>/dev/null
        g rev-parse HEAD
    }
    main_touch() {   # 主干改这些 PR 的文件 → 与它们冲突
        g checkout -q main; local x
        for x in "$@"; do echo "main" > "$SEED/p$x.txt"; done
        g commit -qam "main touches $*"; g push -q "$W/origin.git" main 2>/dev/null
    }

    tick() { : > "$CALLS"; env CODING_AGENT_CONFIG="$CONF" FAKE_STATE="$STATE" bash "$SCRIPTS/agent-poll.sh" >/dev/null 2>&1; }
    n_calls() { grep -cE -- "$1" "$CALLS" 2>/dev/null || true; }
    judged() { n_calls "^git .*fetch.* refs/pull/$1/head\$"; }        # 这一轮判了它几次
    got_pull() { n_calls "^gh api repos/example/cf/pulls/$1\$"; }
    posted() { n_calls "^gh api -X POST repos/example/cf/issues/$1/comments "; }
    flipped() { n_calls "^gh api -X POST repos/example/cf/issues/$1/labels -f labels\\[\\]=$2\$"; }
    marker_count() { jq -r '.[].body' "$GD/comments-$1.json" 2>/dev/null | grep -c "pending-human-conflict head=$2 mode=$3" || true; }
    st() { jq -r --arg p "$1" ".pr_conflict[\$p].$2 // \"\"" "$STATE"; }

    snap() {   # num head base labels_csv [fork]
        local repo="example/cf"; [ "${5:-}" = fork ] && repo="someone/cf"
        jq -cn --argjson n "$1" --arg h "$2" --arg b "$3" --arg l "$4" --arg r "$repo" \
            '{number:$n, head:{sha:$h, ref:("feature/issue-"+($n|tostring)), repo:{full_name:$r}}, base:{ref:$b},
              labels:($l | split(",") | map(select(. != "")) | map({name:.})), updated_at:"2026-01-01T00:00:00Z", title:"t", body:""}'
    }
    prj() {   # num head updated_iso labels_csv [base] [state] [fork] —— 冲突时 daemon 现读的那份 PR
        # 字段照真实 GET /pulls/N 的形状给全（state / merged / base.ref / head.repo）：
        # 缺字段的夹具会让「缺字段当成有效」的实现蒙混过关
        local repo="example/cf"; [ "${7:-}" = fork ] && repo="someone/cf"
        local st="${6:-open}" merged=false
        [ "$st" = merged ] && { st=closed; merged=true; }
        jq -cn --argjson n "$1" --arg h "$2" --arg u "$3" --arg l "$4" --arg b "${5:-main}" \
               --arg st "$st" --argjson m "$merged" --arg r "$repo" \
            '{number:$n, state:$st, merged:$m,
              head:{sha:$h, ref:("feature/issue-"+($n|tostring)), repo:{full_name:$r}}, base:{ref:$b},
              updated_at:$u, labels:($l | split(",") | map({name:.}))}' > "$GD/pr-$1.json"
    }
    set_pulls() { printf '%s\n' "$@" | jq -cs '[.]' > "$GD/pulls.json"; }

    echo '[[]]' > "$GD/issues.json"
    local PH="pending/human"

    [ "$QUIET" = 1 ] || echo "【0】没有等人审的 PR → 一次都不多问"
    echo '[[]]' > "$GD/pulls.json"
    tick
    chk "不取目标分支提交" "$(n_calls '^git .*ls-remote')" 0
    chk "不拉任何 PR" "$(n_calls '^git .*fetch.*refs/pull/')" 0
    # 到达性：上面两个 0 在「轮询一开头就退出」时也成立，确认这一轮真的读过 PR 列表
    chk "到达性 · 这一轮确实读了 PR 列表" "$([ "$(n_calls '^gh api .*repos/example/cf/pulls')" -gt 0 ] && echo yes || echo no)" yes

    [ "$QUIET" = 1 ] || echo "【1】第一次看到：各类 PR 各走各的路"
    local H10 H11 H12 H13 H14 H15 H16
    H10=$(mkpr 10); H11=$(mkpr 11); H12=$(mkpr 12); H13=$(mkpr 13); H14=$(mkpr 14); H15=$(mkpr 15)
    H16=$(PUSH=0 mkpr 16)          # 远端还拉不到它 → 判不了
    main_touch 10 11 12 13 14 16
    set_pulls \
        "$(snap 10 "$H10" main "$PH")" \
        "$(snap 11 "$H11" main "$PH")" \
        "$(snap 12 "$H12" main "doing/agent")" \
        "$(snap 13 "$H13" main "pending/review,$PH")" \
        "$(snap 14 "$H14" main "$PH" fork)" \
        "$(snap 15 "$H15" main "$PH")" \
        "$(snap 16 "$H16" main "$PH")"
    prj 10 "$H10" "$(iso_ago $DAY)" "$PH"
    prj 11 "$H11" "$(iso_ago $((5 * DAY)))" "$PH"
    prj 14 "$H14" "$(iso_ago 600)" "$PH" main open fork
    prj 15 "$H15" "$(iso_ago 600)" "$PH"
    prj 16 "$H16" "$(iso_ago 600)" "$PH"
    tick
    chk "目标分支提交只取一次" "$(n_calls '^git .*ls-remote')" 1
    chk "#10（1 天前更新）发「交回 worker」评论" "$(marker_count 10 "$H10" worker)" 1
    chk "#10 翻成 pending/agent" "$(flipped 10 pending/agent)" 1
    chk "#11（5 天没动）不发评论" "$(posted 11)" 0
    chk "#11 标签不动" "$(n_calls '^gh api -X POST repos/example/cf/issues/11/labels')" 0
    chk "#11 记为已处理（下轮不再判）" "$(st 11 acted_head)" "$H11"
    chk "到达性 · #11 确实现读过" "$(got_pull 11)" 1
    chk "#12（worker 正在干）不判" "$(judged 12)" 0
    chk "#13（复审轮次用尽、等人拍板）不判" "$(judged 13)" 0
    chk "#14（外部仓库）不发评论" "$(posted 14)" 0
    chk "#14 标签不动" "$(n_calls '^gh api -X POST repos/example/cf/issues/14/labels')" 0
    chk "#14 记为已处理" "$(st 14 acted_head)" "$H14"
    chk "#15 干净 → 不发评论" "$(posted 15)" 0
    chk "#15 干净 → 连 PR 都不现读（不占接口额度）" "$(got_pull 15)" 0
    chk "#15 记为干净" "$(st 15 done)" clean
    chk "#16 拉不到 → 不发评论" "$(posted 16)" 0
    chk "#16 不当成干净" "$(st 16 done)" ""

    [ "$QUIET" = 1 ] || echo "【2】什么都没变的下一轮：只重判还没结论的那一个"
    tick
    chk "只拉 #16" "$(n_calls '^git .*fetch.*refs/pull/')" 1
    chk "#16 被重判" "$(judged 16)" 1
    chk "没有任何新评论" "$(n_calls '^gh api -X POST .*/comments ')" 0

    [ "$QUIET" = 1 ] || echo "【3】#16 拉得到了、是冲突 → 这一轮处理"
    g checkout -q --detach "$H16"; g push -q "$W/origin.git" "HEAD:refs/pull/16/head" 2>/dev/null
    tick
    chk "#16 交回 worker" "$(flipped 16 pending/agent)" 1
    chk "#16 评论一条" "$(marker_count 16 "$H16" worker)" 1

    [ "$QUIET" = 1 ] || echo "【4】全都有结论之后：目标分支没动 → 一个 PR 都不拉、不问"
    tick
    chk "拉取 0 次" "$(n_calls '^git .*fetch.*refs/pull/')" 0
    chk "到达性 · 这一轮确实走到了冲突检查（取了目标分支提交）" "$(n_calls '^git .*ls-remote')" 1
    chk "GitHub 调用里没有单个 PR" "$(n_calls '^gh api repos/example/cf/pulls/[0-9]')" 0
    tick
    chk "再一轮仍是 0 次" "$(n_calls '^git .*fetch.*refs/pull/')" 0

    [ "$QUIET" = 1 ] || echo "【5】目标分支进了跟 #15 冲突的新提交：按**远端最新**提交判，只重判没处理过的"
    main_touch 15
    tick
    chk "#15 被重判" "$(judged 15)" 1
    chk "已处理过的 #10 #11 #16 不重判" "$(( $(judged 10) + $(judged 11) + $(judged 16) ))" 0
    chk "#15 现在冲突 → 交回 worker" "$(flipped 15 pending/agent)" 1

    [ "$QUIET" = 1 ] || echo "【6】worker 推了新提交又交回来、仍冲突 → 再处理一次（只一次）"
    local H10b; H10b=$(mkpr 10 pr2 "$H10")
    set_pulls \
        "$(snap 10 "$H10b" main "$PH")" "$(snap 11 "$H11" main "$PH")" \
        "$(snap 14 "$H14" main "$PH" fork)" "$(snap 15 "$H15" main "$PH")" "$(snap 16 "$H16" main "$PH")"
    prj 10 "$H10b" "$(iso_ago 60)" "$PH"
    tick
    chk "#10 新提交上发一条" "$(marker_count 10 "$H10b" worker)" 1
    chk "#10 再次交回 worker" "$(flipped 10 pending/agent)" 1
    tick
    chk "下一轮不重复" "$(marker_count 10 "$H10b" worker)" 1
    chk "关掉的 #12 #13 记录被清掉" "$(jq -r '.pr_conflict | has("12") or has("13")' "$STATE")" false

    [ "$QUIET" = 1 ] || echo "【7】故障：取不到目标分支提交 → 本轮什么都不写"
    local H17; H17=$(mkpr 17); main_touch 17
    set_pulls "$(snap 17 "$H17" main "$PH")"
    prj 17 "$H17" "$(iso_ago 60)" "$PH"
    "$REAL_GIT" -C "$W/project" remote set-url origin "$W/nowhere.git"
    tick
    chk "不拉 PR" "$(judged 17)" 0
    chk "不发评论" "$(posted 17)" 0
    chk "不记状态" "$(st 17 key)" ""
    "$REAL_GIT" -C "$W/project" remote set-url origin "$W/origin.git"

    [ "$QUIET" = 1 ] || echo "【8】故障：评论发不出去 → 不翻标签；恢复后评论只发一次"
    touch "$GD/F_comment"; tick; rm -f "$GD/F_comment"
    chk "评论失败时不翻标签" "$(flipped 17 pending/agent)" 0
    tick
    chk "恢复后评论一条" "$(marker_count 17 "$H17" worker)" 1
    chk "恢复后翻标签" "$(flipped 17 pending/agent)" 1

    [ "$QUIET" = 1 ] || echo "【9】故障：评论发了但翻标签失败 → 下轮只补翻标签"
    local H18; H18=$(mkpr 18); main_touch 18
    set_pulls "$(snap 18 "$H18" main "$PH")"
    prj 18 "$H18" "$(iso_ago 60)" "$PH"
    touch "$GD/F_labels"; tick; rm -f "$GD/F_labels"
    chk "第一轮评论已发" "$(marker_count 18 "$H18" worker)" 1
    # 补翻那一轮现读不到更新时间：补改标签不看更新时间，照样补上
    jq 'del(.updated_at)' "$GD/pr-18.json" > "$GD/x" && mv "$GD/x" "$GD/pr-18.json"
    tick
    chk "补翻标签" "$(flipped 18 pending/agent)" 1
    chk "评论没重发" "$(marker_count 18 "$H18" worker)" 1

    [ "$QUIET" = 1 ] || echo "【10】另一台机器已处理过 / 本机状态丢了 → 不重复、不升级"
    local H19 H20; H19=$(mkpr 19); H20=$(mkpr 20); main_touch 19 20
    set_pulls "$(snap 19 "$H19" main "$PH")" "$(snap 20 "$H20" main "$PH")"
    prj 19 "$H19" "$(iso_ago 60)" "$PH"
    prj 20 "$H20" "$(iso_ago 60)" "$PH"
    # #19：别的机器交回过 worker，worker 没解开又交人了（提交没变）
    jq -cn --arg m "<!-- cavil-loop:pending-human-conflict head=$H19 mode=worker -->" '[{body:$m}]' > "$GD/comments-19.json"
    # #20：以前只提醒过；提醒那条评论把「最近更新」刷新成了刚才
    jq -cn --arg m "<!-- cavil-loop:pending-human-conflict head=$H20 mode=remind -->" '[{body:$m}]' > "$GD/comments-20.json"
    tick
    chk "到达性 · #19 #20 这一轮确实判过" "$(judged 19)$(judged 20)" 11
    chk "#19 不再塞回 worker" "$(flipped 19 pending/agent)" 0
    chk "#19 不再发评论" "$(posted 19)" 0
    chk "#20 旧版提醒过的不升级成自动解" "$(flipped 20 pending/agent)" 0
    chk "#20 不再发评论" "$(posted 20)" 0

    [ "$QUIET" = 1 ] || echo "【11】故障：现读 PR 失败 / 人刚改了标签 / 一直拉不到"
    local H21 H22 H23; H21=$(mkpr 21); H22=$(mkpr 22); H23=$(PUSH=0 mkpr 23); main_touch 21 22 23
    set_pulls "$(snap 21 "$H21" main "$PH")" "$(snap 22 "$H22" main "$PH")" "$(snap 23 "$H23" main "$PH")"
    prj 21 "$H21" "$(iso_ago 60)" "$PH"; touch "$GD/F_pull_21"
    prj 22 "$H22" "$(iso_ago 60)" "pending/agent"     # 快照之后人改了标签
    prj 23 "$H23" "$(iso_ago 60)" "$PH"
    tick
    chk "到达性 · #21 #22 确实走到了写前现读" "$(got_pull 21)$(got_pull 22)" 11
    chk "#21 现读失败 → 不写" "$(posted 21)" 0
    chk "#22 现读标签已不是等人 → 不写" "$(posted 22)" 0
    chk "#22 不翻标签" "$(n_calls '^gh api -X POST repos/example/cf/issues/22/labels')" 0
    tick; tick
    chk "#23 判满 3 次后放弃这一版" "$(st 23 done)" gaveup
    tick
    chk "#23 放弃后不再拉" "$(judged 23)" 0
    chk "#21 同样到上限后不再拉" "$(judged 21)" 0
    rm -f "$GD/F_pull_21"

    [ "$QUIET" = 1 ] || echo "【12】配置：不写天数（默认 0）→ 整段不查、什么都不写；同一个冲突写上天数 → 确实交回；整段关掉 → 一次都不问"
    local H24; H24=$(mkpr 24); main_touch 24
    set_pulls "$(snap 24 "$H24" main "$PH")"
    prj 24 "$H24" "$(iso_ago 60)" "$PH"
    sed -i '/^PENDING_HUMAN_CONFLICT_AUTOFIX_DAYS=2$/d' "$CONF"
    tick
    chk "不写天数（默认 0）：不取目标分支提交" "$(n_calls '^git .*ls-remote')" 0
    chk "不写天数（默认 0）：不拉 PR" "$(n_calls '^git .*fetch.*refs/pull/')" 0
    chk "不写天数（默认 0）：不现读 PR" "$(got_pull 24)" 0
    chk "不写天数（默认 0）：不发评论、不翻标签" "$(posted 24)/$(flipped 24 pending/agent)" "0/0"
    chk "到达性 · 这一轮确实读了 PR 列表" "$([ "$(n_calls '^gh api .*repos/example/cf/pulls')" -gt 0 ] && echo yes || echo no)" yes
    tick
    chk "不写天数（默认 0）：再跑一轮仍什么都不写" "$(posted 24)/$(flipped 24 pending/agent)/$(n_calls '^git .*ls-remote')" "0/0/0"
    echo 'PENDING_HUMAN_CONFLICT_AUTOFIX_DAYS=2' >> "$CONF"
    tick
    chk "对照 · 同一个冲突写上天数：确实判过" "$(judged 24)" 1
    chk "对照 · 同一个冲突写上天数：发交回评论并翻 pending/agent" "$(marker_count 24 "$H24" worker)/$(flipped 24 pending/agent)" "1/1"
    local H25; H25=$(mkpr 25); main_touch 25
    set_pulls "$(snap 25 "$H25" main "$PH")"
    prj 25 "$H25" "$(iso_ago 60)" "$PH"
    echo 'PENDING_HUMAN_CONFLICT_CHECK=false' >> "$CONF"
    tick
    chk "关掉：不取目标分支提交" "$(n_calls '^git .*ls-remote')" 0
    chk "关掉：不拉 PR" "$(judged 25)" 0

    [ "$QUIET" = 1 ] || echo "【14】判定之后、写之前 PR 变了：改投别的分支 / 已关闭合并 / 现读缺状态字段 → 不写，下轮按现状判"
    sed -i '/^PENDING_HUMAN_CONFLICT_CHECK=false$/d' "$CONF"
    g push -q "$W/origin.git" "$T0:refs/heads/release" 2>/dev/null     # release = 没被主干改过的 T0
    local H27 H28 H29; H27=$(mkpr 27); H28=$(mkpr 28); H29=$(mkpr 29); main_touch 27 28 29
    set_pulls "$(snap 27 "$H27" main "$PH")" "$(snap 28 "$H28" main "$PH")" "$(snap 29 "$H29" main "$PH")"
    prj 27 "$H27" "$(iso_ago 60)" "$PH" release              # 快照之后改投 release
    prj 28 "$H28" "$(iso_ago 60)" "$PH" main merged          # 快照之后已合并关闭，标签还留着
    prj 29 "$H29" "$(iso_ago 60)" "$PH"; jq 'del(.state, .merged)' "$GD/pr-29.json" > "$GD/x" && mv "$GD/x" "$GD/pr-29.json"
    tick
    chk "到达性 · #27 #28 #29 确实走到了写前现读" "$(got_pull 27)$(got_pull 28)$(got_pull 29)" 111
    chk "#27 改投后不按旧 main 发评论" "$(posted 27)" 0
    chk "#27 不交回 worker" "$(flipped 27 pending/agent)" 0
    chk "#27 不记为已处理" "$(st 27 acted_head)" ""
    chk "#28 已合并的不发评论" "$(posted 28)" 0
    chk "#28 不交回 worker" "$(flipped 28 pending/agent)" 0
    chk "#29 现读缺状态字段 → 不写" "$(( $(posted 29) + $(flipped 29 pending/agent) ))" 0
    # 下一轮快照也看到了新目标分支：按 release 重判 → 干净，全程不写
    set_pulls "$(snap 27 "$H27" release "$PH")"
    tick
    chk "#27 按新目标 release 重判" "$(judged 27)" 1
    chk "#27 与 release 干净" "$(st 27 done)" clean
    chk "#27 全程没评论" "$(posted 27)" 0

    [ "$QUIET" = 1 ] || echo "【15】现读的更新时间缺失 / 格式不对 → 不写、不记已处理；恢复后同一个提交确实交回"
    local H30 H31; H30=$(mkpr 30); H31=$(mkpr 31); main_touch 30 31
    set_pulls "$(snap 30 "$H30" main "$PH")" "$(snap 31 "$H31" main "$PH")"
    prj 30 "$H30" "$(iso_ago 60)" "$PH"; jq 'del(.updated_at)' "$GD/pr-30.json" > "$GD/x" && mv "$GD/x" "$GD/pr-30.json"
    prj 31 "$H31" "not-a-date" "$PH"
    tick
    chk "到达性 · #30 #31 确实现读过" "$(got_pull 30)$(got_pull 31)" 11
    chk "#30 #31 不发评论、不翻标签" "$(( $(posted 30) + $(posted 31) + $(flipped 30 pending/agent) + $(flipped 31 pending/agent) ))" 0
    chk "#30 #31 不记为已处理" "$(st 30 acted_head)$(st 31 acted_head)" ""
    chk "#30 #31 不当成放弃" "$(st 30 done)$(st 31 done)" ""
    prj 30 "$H30" "$(iso_ago 60)" "$PH"; prj 31 "$H31" "$(iso_ago 60)" "$PH"
    tick
    chk "恢复后 #30 #31 确实交回" "$(flipped 30 pending/agent)$(flipped 31 pending/agent)" 11
    chk "恢复后 #30 #31 各一条交回评论" "$(marker_count 30 "$H30" worker)$(marker_count 31 "$H31" worker)" 11

    [ "$QUIET" = 1 ] || echo "【16】读不全过了上限 → 改为每 3 轮重读一次、永不放弃；只把字段补回 → 确实交回"
    local H32 pat=""; H32=$(mkpr 32); main_touch 32
    set_pulls "$(snap 32 "$H32" main "$PH")"
    prj 32 "$H32" "$(iso_ago 60)" "$PH"; jq 'del(.updated_at)' "$GD/pr-32.json" > "$GD/x" && mv "$GD/x" "$GD/pr-32.json"
    local i; for i in 1 2 3 4 5 6; do tick; pat+="$(got_pull 32)"; done
    chk "前 3 轮每轮重读，之后每 3 轮一次" "$pat" 111001
    chk "从未标成放弃" "$(st 32 done)" ""
    chk "仍没写任何东西" "$(( $(posted 32) + $(flipped 32 pending/agent) ))" 0
    prj 32 "$H32" "$(iso_ago 60)" "$PH"
    pat=""; for i in 1 2 3; do tick; pat+="$(got_pull 32)$(flipped 32 pending/agent)/"; done
    chk "补回字段后，到了重读那一轮确实交回（发评论前、摘标签前、加标签前各现读一次）" "$pat" "00/00/31/"

    [ "$QUIET" = 1 ] || echo "【17】写前现读只缺一项（状态 / 合并 / 提交 / 目标分支 / 来源仓库 / 标签 / 某个标签的名称）→ 都不写；补齐后按真实情况走"
    local -A HF=(); local n2 f
    local -a FIELDS=(".state" ".merged" ".head.sha" ".base.ref" ".head.repo.full_name" ".labels")
    for i in 0 1 2 3 4 5 6; do n2=$((33 + i)); HF[$n2]=$(mkpr "$n2"); done
    main_touch 33 34 35 36 37 38 39
    local snaps=(); for i in 0 1 2 3 4 5 6; do n2=$((33 + i)); snaps+=("$(snap "$n2" "${HF[$n2]}" main "$PH")"); done
    set_pulls "${snaps[@]}"
    for i in 0 1 2 3 4 5; do
        n2=$((33 + i)); f="${FIELDS[$i]}"
        prj "$n2" "${HF[$n2]}" "$(iso_ago 60)" "$PH"
        jq "del($f)" "$GD/pr-$n2.json" > "$GD/x" && mv "$GD/x" "$GD/pr-$n2.json"
    done
    prj 39 "${HF[39]}" "$(iso_ago 60)" "$PH"; jq '.labels += [{}]' "$GD/pr-39.json" > "$GD/x" && mv "$GD/x" "$GD/pr-39.json"
    tick
    local reached="" wrote=0 acted=""
    for i in 0 1 2 3 4 5 6; do n2=$((33 + i)); reached+="$(got_pull "$n2")"; wrote=$((wrote + $(posted "$n2") + $(flipped "$n2" pending/agent))); acted+="$(st "$n2" acted_head)"; done
    chk "到达性 · 7 个 PR 都确实现读过" "$reached" 1111111
    chk "7 个 PR 都不发评论、不翻标签" "$wrote" 0
    chk "7 个 PR 都不记为已处理" "$acted" ""
    for i in 0 1 2 3 4 5; do n2=$((33 + i)); prj "$n2" "${HF[$n2]}" "$(iso_ago 60)" "$PH"; done
    prj 39 "${HF[39]}" "$(iso_ago 60)" "$PH,pending/review"     # 缺名称的那一项原来是忙碌标签
    tick
    local flips=""; for i in 0 1 2 3 4 5; do n2=$((33 + i)); flips+="$(flipped "$n2" pending/agent)"; done
    chk "补齐后 6 个 PR 确实交回" "$flips" 111111
    chk "#39 补回的是忙碌标签 → 不发评论、不交回" "$(posted 39)/$(flipped 39 pending/agent)" "0/0"
    prj 39 "${HF[39]}" "$(iso_ago 60)" "$PH,bug"                # 补回的是无关标签
    tick
    chk "#39 补回的是无关标签 → 交回" "$(flipped 39 pending/agent)" 1

    [ "$QUIET" = 1 ] || echo "【18】交回评论刚写入、改标签之前维护者把它改成等复审 → 不改标签、不记已处理；恢复后补改、评论不重发"
    local H40; H40=$(mkpr 40); main_touch 40
    set_pulls "$(snap 40 "$H40" main "$PH")"
    prj 40 "$H40" "$(iso_ago 60)" "$PH,pending/review"; mv "$GD/pr-40.json" "$GD/after-comment-40.json"
    prj 40 "$H40" "$(iso_ago 60)" "$PH"
    tick
    chk "交回评论已发" "$(marker_count 40 "$H40" worker)" 1
    chk "到达性 · 发评论后又现读了一次" "$(got_pull 40)" 2
    chk "改标签前核对没过 → 不翻标签" "$(flipped 40 pending/agent)" 0
    chk "不记为已处理、留着「标签待补」" "$(st 40 acted_head)/$(st 40 flip_pending)" "/$H40"
    set_pulls "$(snap 40 "$H40" main "$PH,pending/review")"
    tick; tick
    chk "一直挂着等复审 → 一直不补、不再判" "$(flipped 40 pending/agent)/$(judged 40)" "0/0"
    set_pulls "$(snap 40 "$H40" main "$PH")"
    prj 40 "$H40" "$(iso_ago 60)" "$PH"
    tick
    chk "恢复成只挂 pending/human → 补改标签" "$(flipped 40 pending/agent)" 1
    chk "评论没重发" "$(marker_count 40 "$H40" worker)" 1

    [ "$QUIET" = 1 ] || echo "【19】改标签做了一半：摘掉 pending/human 后加派工标签失败 / 摘不掉 → 下轮从断点接着做，评论不重发"
    touch "$GD/LIVE_LABELS"
    local H41 H42; H41=$(mkpr 41); H42=$(mkpr 42); main_touch 41 42
    set_pulls "$(snap 41 "$H41" main "$PH")" "$(snap 42 "$H42" main "$PH")"
    prj 41 "$H41" "$(iso_ago 60)" "$PH"; prj 42 "$H42" "$(iso_ago 60)" "$PH"
    labels_now() { jq -r '[.labels[].name] | join(",")' "$GD/pr-$1.json"; }
    snap_labels() { jq -r --argjson n "$1" '[.[][] | select(.number == $n) | .labels[].name] | join(",")' "$GD/pulls.json"; }
    touch "$GD/F_labels"; tick; rm -f "$GD/F_labels"
    chk "#41 交回评论已发、pending/human 已摘、派工标签没加上（现读和下轮快照都看得到）" \
        "$(marker_count 41 "$H41" worker)/$(labels_now 41)/$(snap_labels 41)" "1//"
    chk "#41 记下「是 daemon 摘的」、没记已处理" "$(st 41 ph_removed)/$(st 41 acted_head)" "$H41/"
    tick
    chk "#41 下轮：不再重判，只补加派工标签" "$(judged 41)/$(labels_now 41)/$(snap_labels 41)" "0/pending/agent/pending/agent"
    chk "#41 评论没重发、记为已处理" "$(marker_count 41 "$H41" worker)/$(st 41 acted_head)" "1/$H41"
    chk "#42 同一轮也交回了（对照）" "$(labels_now 42)" "pending/agent"
    local H43; H43=$(mkpr 43); main_touch 43
    set_pulls "$(snap 43 "$H43" main "$PH")"; prj 43 "$H43" "$(iso_ago 60)" "$PH"
    touch "$GD/F_delete"; tick; rm -f "$GD/F_delete"
    chk "#43 pending/human 摘不掉 → 不加派工标签（不会两个标签同时在）" \
        "$(marker_count 43 "$H43" worker)/$(flipped 43 pending/agent)/$(labels_now 43)" "1/0/$PH"
    tick
    chk "#43 下轮补上：只剩派工标签，评论仍一条" "$(labels_now 43)/$(marker_count 43 "$H43" worker)" "pending/agent/1"
    rm -f "$GD/LIVE_LABELS"

    [ "$QUIET" = 1 ] || echo "【20】PR 上已有处理过的标记，但现读改投了别的分支 / 读不全 → 不记已处理；恢复后才记"
    local H44 H45; H44=$(mkpr 44); H45=$(mkpr 45); main_touch 44 45
    set_pulls "$(snap 44 "$H44" main "$PH")" "$(snap 45 "$H45" main "$PH")"
    jq -cn --arg m "<!-- cavil-loop:pending-human-conflict head=$H44 mode=remind -->" '[{body:$m}]' > "$GD/comments-44.json"
    jq -cn --arg m "<!-- cavil-loop:pending-human-conflict head=$H45 mode=worker -->" '[{body:$m}]' > "$GD/comments-45.json"
    prj 44 "$H44" "$(iso_ago 60)" "$PH" release
    prj 45 "$H45" "$(iso_ago 60)" "$PH"; jq '.labels += [{}]' "$GD/pr-45.json" > "$GD/x" && mv "$GD/x" "$GD/pr-45.json"
    tick
    chk "到达性 · #44 #45 确实现读过" "$(got_pull 44)$(got_pull 45)" 11
    chk "#44（改投）#45（读不全）都不记已处理" "$(st 44 acted_head)/$(st 45 acted_head)" "/"
    chk "#44 #45 都不写" "$(( $(posted 44) + $(posted 45) + $(flipped 44 pending/agent) + $(flipped 45 pending/agent) ))" 0
    prj 44 "$H44" "$(iso_ago 60)" "$PH"; prj 45 "$H45" "$(iso_ago 60)" "$PH"
    tick
    chk "恢复后 #44 #45 记为已处理、仍不写" "$(st 44 acted_head)/$(st 45 acted_head)/$(( $(posted 44) + $(posted 45) + $(flipped 44 pending/agent) + $(flipped 45 pending/agent) ))" "$H44/$H45/0"

    [ "$QUIET" = 1 ] || echo "【21】分支名里没有 issue 编号：派工标签只用核对过的那次现读（正文）定，核对到写入之间不再读 GitHub"
    local H46; H46=$(mkpr 46); main_touch 46
    set_pulls "$(snap 46 "$H46" main "$PH")"
    prj 46 "$H46" "$(iso_ago 60)" "$PH"; jq '.head.ref = "topic/x" | .body = "Closes #7"' "$GD/pr-46.json" > "$GD/x" && mv "$GD/x" "$GD/pr-46.json"
    touch "$GD/F_labels"; tick; rm -f "$GD/F_labels"
    chk "首次发评论这一轮：没有去 GitHub 读正文" "$(marker_count 46 "$H46" worker)/$(n_calls '^gh pr view')" "1/0"
    tick
    chk "跨轮补改这一轮：没有去 GitHub 读正文，标签补上" "$(flipped 46 pending/agent)/$(n_calls '^gh pr view')" "1/0"

    [ "$QUIET" = 1 ] || echo "【22】读不全过了上限后读全了、但发评论失败 → 计数清零；再读不全时从头数（下一轮照常重读）"
    local H47; H47=$(mkpr 47); main_touch 47
    set_pulls "$(snap 47 "$H47" main "$PH")"
    prj 47 "$H47" "$(iso_ago 60)" "$PH"; jq 'del(.updated_at)' "$GD/pr-47.json" > "$GD/x" && mv "$GD/x" "$GD/pr-47.json"
    tick; tick; tick
    chk "连续 3 轮读不全 → 进入每 3 轮一次" "$(st 47 miss)/$(st 47 wait)" "3/2"
    tick; tick
    prj 47 "$H47" "$(iso_ago 60)" "$PH"; touch "$GD/F_comment"; tick; rm -f "$GD/F_comment"
    chk "读全了、发评论失败：确实现读过、没发出去、计数清零" "$(got_pull 47)/$(marker_count 47 "$H47" worker)/$(st 47 miss)/$(st 47 wait)" "1/0/0/0"
    jq 'del(.updated_at)' "$GD/pr-47.json" > "$GD/x" && mv "$GD/x" "$GD/pr-47.json"
    tick
    chk "再读不全：下一轮照常重读，从 1 数起" "$(got_pull 47)/$(st 47 miss)/$(st 47 wait)" "1/1/0"

    [ "$QUIET" = 1 ] || echo "【23】摘 pending/human：服务端摘了但响应丢了 / 摘完进程就被杀 → 下轮仍认得这个 PR，接着加派工标签"
    touch "$GD/LIVE_LABELS"
    local H50 H51; H50=$(mkpr 50); H51=$(mkpr 51); main_touch 50 51
    set_pulls "$(snap 50 "$H50" main "$PH")"; prj 50 "$H50" "$(iso_ago 60)" "$PH"
    touch "$GD/F_delete_lost"; tick; rm -f "$GD/F_delete_lost"
    chk "#50 响应丢了：标签实际已摘、没加派工标签、记录还在" "$(labels_now 50)/$(flipped 50 pending/agent)/$(st 50 ph_removed)" "/0/$H50"
    tick
    chk "#50 下轮：不重判、补加派工标签、评论仍一条" "$(judged 50)/$(labels_now 50)/$(marker_count 50 "$H50" worker)" "0/pending/agent/1"
    set_pulls "$(snap 51 "$H51" main "$PH")"; prj 51 "$H51" "$(iso_ago 60)" "$PH"
    touch "$GD/SNAP_STATE_AT_DELETE"; tick; rm -f "$GD/SNAP_STATE_AT_DELETE"
    chk "#51 发摘标签请求那一刻，本机已记下「daemon 要摘它」" "$(jq -r '.pr_conflict["51"].ph_removed // ""' "$GD/state-at-delete.json")" "$H51"
    # 模拟摘完就被杀：标签已摘，状态停在发请求那一刻
    jq '.labels = []' "$GD/pr-51.json" > "$GD/x" && mv "$GD/x" "$GD/pr-51.json"
    set_pulls "$(snap 51 "$H51" main "")"; cp "$GD/state-at-delete.json" "$STATE"
    tick
    chk "#51 重启后：补加派工标签、评论仍一条" "$(labels_now 51)/$(marker_count 51 "$H51" worker)/$(st 51 acted_head)" "pending/agent/1/$H51"

    [ "$QUIET" = 1 ] || echo "【24】摘掉 pending/human 之后、加派工标签之前，维护者加上等复审 → 不加、不记、之后也不补"
    local H52; H52=$(mkpr 52); main_touch 52
    set_pulls "$(snap 52 "$H52" main "$PH")"; prj 52 "$H52" "$(iso_ago 60)" "$PH"
    touch "$GD/ON_DELETE_ADD_REVIEW"; tick; rm -f "$GD/ON_DELETE_ADD_REVIEW"
    chk "#52 确实摘过 pending/human（到达性）" "$(n_calls '^gh api -X DELETE repos/example/cf/issues/52/labels/')" 1
    chk "#52 不加派工标签、不记已处理、只剩等复审" "$(flipped 52 pending/agent)/$(st 52 acted_head)/$(labels_now 52)" "0//pending/review"
    # 下轮人把 pending/human 也加回来、等复审还在（复审轮次用尽的样子：真实轮询不会再派复审，免得派工去拉主干）
    set_pulls "$(snap 52 "$H52" main "$PH,pending/review")"; prj 52 "$H52" "$(iso_ago 60)" "$PH,pending/review"
    tick
    chk "#52 下轮挂着等复审：不判、不补" "$(judged 52)/$(flipped 52 pending/agent)" "0/0"

    [ "$QUIET" = 1 ] || echo "【25】决定交回、标签没改完，之后改投了干净的分支 → 不交回，把 pending/human 放回；主干动了仍冲突 → 重判后照常补"
    local H53 H54; H53=$(mkpr 53); H54=$(mkpr 54); main_touch 53 54
    set_pulls "$(snap 53 "$H53" main "$PH")" "$(snap 54 "$H54" main "$PH")"
    prj 53 "$H53" "$(iso_ago 60)" "$PH"; prj 54 "$H54" "$(iso_ago 60)" "$PH"
    touch "$GD/F_labels"; tick; rm -f "$GD/F_labels"
    chk "#53 #54 交回评论已发、pending/human 已摘、派工标签没加上" \
        "$(marker_count 53 "$H53" worker)$(marker_count 54 "$H54" worker)/$(labels_now 53)/$(labels_now 54)" "11//"
    set_pulls "$(snap 53 "$H53" release "")" "$(snap 54 "$H54" main "")"
    prj 53 "$H53" "$(iso_ago 60)" "" release; prj 54 "$H54" "$(iso_ago 60)" ""
    main_touch 49     # 主干又进了一个不相干的提交：#54 的目标分支提交变了
    tick
    chk "#53 按新目标 release 重判过" "$(judged 53)" 1
    chk "#53 不交回、pending/human 放回、记为干净" "$(flipped 53 pending/agent)/$(labels_now 53)/$(st 53 done)/$(st 53 ph_removed)" "0/$PH/clean/"
    chk "#54 主干动了：重判过、仍冲突、补加派工标签" "$(judged 54)/$(labels_now 54)/$(marker_count 54 "$H54" worker)" "1/pending/agent/1"
    rm -f "$GD/LIVE_LABELS"

    [ "$QUIET" = 1 ] || echo "【13】主 checkout 不受影响：工作区、分支、引用都没动"
    chk "工作区干净" "$("$REAL_GIT" -C "$W/project" status --porcelain | wc -l)" 0
    chk "没写任何 PR 引用" "$("$REAL_GIT" -C "$W/project" for-each-ref | grep -c pull || true)" 0
    chk "origin/main 没被挪动" "$("$REAL_GIT" -C "$W/project" rev-parse origin/main)" "$T0"
}

# ── 真会话建在本次运行的专用服务上（GitHub#647）──
# 本文件现有的场景都不建真会话（它和 tmux 的关系只有按前缀清会话、被测代码读会话列表），
# 所以单独建一个：会话名用被测代码自己的命名函数，再用被测代码自己的列表函数读回来。
# 当场关掉，免得后面的轮询把它当成 worker 去回收、打乱调用计数。
echo "【沙盒】真会话建在本次运行的专用 tmux 服务上"
if command -v tmux >/dev/null 2>&1; then
    mkdir -p "$SANDBOX/sbprobe/state"
    cat > "$SANDBOX/sbprobe/conf" <<CONF
REPO="example/none"
PROJECT_ROOT="$SANDBOX/sbprobe"
WORKTREE_BASE="$SANDBOX/sbprobe/wt"
STATE_DIR="$SANDBOX/sbprobe/state"
TMUX_PREFIX="cftest"
BRANCH_PREFIX="feature/issue-"
SESSION_NAME_PREFIX="issue"
LABEL_PENDING_AGENT="pending/agent"
LABEL_PENDING_HUMAN="pending/human"
CONF
    sb_lib() { env CODING_AGENT_CONFIG="$SANDBOX/sbprobe/conf" bash -c 'source "$1/scripts/_lib.sh" 2>/dev/null; eval "$2"' _ "$REPO_DIR" "$1"; }
    sb_name=$(sb_lib 'tmux_session_name 990')
    tmux new-session -d -s "$sb_name" 'sleep 300'
    chk "$sb_name 建在本次运行的专用服务上" \
        "$(tmux -S "$(tmux_sandbox_socket)" has-session -t "=$sb_name" 2>/dev/null && echo yes || echo no)" "yes"
    chk "被测代码列出的 worker 会话来自专用服务" "$(sb_lib list_worker_sessions | grep -cx "$sb_name")" "1"
    tmux kill-session -t "=$sb_name" 2>/dev/null
else
    echo "  ⏭  跳过（本机没有 tmux）"
fi

echo "═══ 正式版 ═══"
run_scenarios "$REPO_DIR/scripts"

# ─────────────────────────────────────────────────────────────────────────
# 对拍：同一条「有没有冲突」的规则有两份实现 —— worker 交出 PR 前跑的冲突检查
# （scripts/conflict-check.sh，模板里经 cavil_step 调用，GitHub#82 / #599）和 daemon 这里的
# pr_conflict_verdict。拿上面场景跑完后的同一个 origin（有冲突的、干净的、拉不到的
# PR 都有），两边逐个 PR 判一遍，结论必须一致。
# ─────────────────────────────────────────────────────────────────────────
echo "【对拍】worker 的冲突检查脚本 vs daemon 的判定，同一批 PR 结论一致"
W="$SANDBOX/run"
"$REAL_GIT" -C "$W/seed" checkout -q --detach "$("$REAL_GIT" -C "$W/seed" rev-parse main)"
echo new > "$W/seed/p26.txt"; "$REAL_GIT" -C "$W/seed" add p26.txt
"$REAL_GIT" -C "$W/seed" -c user.email=t@x -c user.name=t commit -qm "pr 26 (clean)"
"$REAL_GIT" -C "$W/seed" push -q "$W/origin.git" "HEAD:refs/pull/26/head" 2>/dev/null
TIP=$("$REAL_GIT" --git-dir="$W/origin.git" rev-parse main)
"$REAL_GIT" clone -q "$W/origin.git" "$W/worker-wt" 2>/dev/null
agree=0; disagree=""; seen_kinds=""
for n in 10 11 15 17 23 26; do
    # PR 现在的提交：远端有 refs/pull/N/head 就用它；#23 从没推上去，用 daemon 看到的那个
    head=$("$REAL_GIT" --git-dir="$W/origin.git" rev-parse -q --verify "refs/pull/$n/head" 2>/dev/null) \
        || head=$(jq -r .head.sha "$W/gh/pr-$n.json")
    # worker 那边跑的是 scripts/conflict-check.sh（GitHub#599），它从 pulls/<n> 读目标分支和 PR 提交：
    # 给它一份只改这两项的副本，免得动到上面场景用过的状态
    rm -rf "$W/gh-x"; cp -r "$W/gh" "$W/gh-x"
    { cat "$W/gh/pr-$n.json" 2>/dev/null || echo '{}'; } | jq --arg h "$head" '.base.ref = "main" | .head.sha = $h' > "$W/gh-x/pr-$n.json"
    w=$(cd "$W/worker-wt" && PATH="$SANDBOX/bin:$PATH" FAKE_GH_DIR="$W/gh-x" CAVIL_STEP_RETRY_SLEEP=0 HOME="$SANDBOX" \
        bash "$REPO_DIR/scripts/conflict-check.sh" --result-fd 3 --repo example/cf "$n" 3>&1 >/dev/null 2>&1 \
        | sed -n 2p | jq -r .status 2>/dev/null)
    case "$w" in error) w=unknown ;; esac
    d=$(cd "$REPO_DIR" && FAKE_GH_DIR="$W/gh" CODING_AGENT_CONFIG="$W/cavil-loop.config" bash -c '
        exec 8>&2; source scripts/_lib.sh; exec 2>&8 8>&-; set +e
        pr_conflict_verdict "$1" main "$2" "$3"' _ "$n" "$TIP" "$head" 2>/dev/null)
    seen_kinds+=" $d"
    if [ -n "$w" ] && [ "$w" = "$d" ]; then agree=$((agree+1)); else disagree+=" #$n(worker=$w daemon=$d)"; fi
done
chk "6 个 PR 两边结论一致" "$agree${disagree}" 6
chk "这批里干净 / 冲突 / 判不了三种都有（否则对拍说明不了什么）" \
    "$(for k in clean conflict unknown; do case "$seen_kinds" in *" $k"*) printf '%s ' "$k" ;; esac; done)" "clean conflict unknown "

echo
echo "结果：$pass 通过 / $fail 失败"
report_counts "$pass" "$fail"
[ "$fail" -eq 0 ]

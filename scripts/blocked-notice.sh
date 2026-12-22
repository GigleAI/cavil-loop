#!/usr/bin/env bash
# 等前置、同时有事告知人（GitHub#904）：挂两个标签 + 发登记评论，一次做完。worker 只在本项目声明了
# 「写入账号只有 loop 在用」（LOOP_ACCOUNT_DEDICATED=true）时用它，派工说明（prompts/blocked-handoff.md）里会写。
# 不并进 flip-label.sh：那个脚本只管标签、不知道配置，也不发评论；这里要在固定顺序里同时做标签、核对记录和评论。
#
#   bash blocked-notice.sh --config <项目配置> <编号> --body <文件>
#
# <文件> 是整条告知评论（带用量 footer），里面恰好有一个登记标记 <!-- agent-blocked-by: … -->，不写 notice=，由这里填。
#
# 要证明的只有一件事：等人标签这一次是 agent 打的。GitHub 的记录只有操作账号和时间（到秒），请求的返回不说标签是不是
# 这次才加上的，给已有的标签再加一次也不留记录。所以：
#   1. 开始前读条目（打开、挂着正在处理标签、两个等待标签都不在）和标签记录
#   2. 一次请求同时加两个标签
#   3. 重读记录：和开始前相比，两个标签都恰好多出一次「打上」、没有「摘掉」、操作者都是写入账号
#      → 等人标签那条事件的全局编号就是「告知编号」。任何一项不符、读不到 → 没有编号
#   4. 发登记评论：有编号就写进标记（notice=<编号>）；没有就原样发，daemon 把两个标签都在当成叫停
#   5. 摘正在处理标签，读回
# 第 2、4、5 步的每一次写（重试也算）之前都重新核对归属（permit）：条目关了、交接了、流程标签变了、PR 有了新提交或
# 换了目标分支 / 来源 → 停止后续写入，不替人改回去。
# 操作者相同不等于操作的是 agent，所以前提是人声明过账号专用；没声明、值不是 true、查不到写入账号是谁：
# 只挂等前置标签、发不带编号的登记，照常自动继续。第 2～5 步期间正在处理标签一直在，daemon 不会动这条等待。
# daemon 怎么用这个编号：scripts/_lib.sh blocked_human_verdict 上方。
#
# 结果在最后一行 RESULT=…（退出码一一对应），上一行可能有一句 WHY=：
#   0 RESULT=noticed   两个标签都挂上、登记写了告知编号：条件满足后照常自动继续
#   0 RESULT=waiting   只挂了等前置标签（没声明专用），登记已发：照常自动继续，告知只在评论里
#   5 RESULT=stopped   登记已发，但没能证明等人标签是 agent 打的：条目停住等人，不会自动继续
#   3 RESULT=refused   条目已关闭、不在这次派工手里，或已经挂着等待标签 → 什么都没写
#   4 RESULT=unknown   开始前读不到条目或标签记录 → 什么都没写
#   6 RESULT=failed    写到一半没写成（WHY 说停在哪）→ 不要再写任何标签
#  64 RESULT=usage     参数或正文里的登记不对 → 什么都没写
set -uo pipefail

usage() { [ -z "${1:-}" ] || echo "WHY=$1"; echo "RESULT=usage"; exit 64; }

[ "${1:-}" = --config ] && [ -n "${2:-}" ] || usage "缺 --config"
export CODING_AGENT_CONFIG="$2"; shift 2
NUM="${1:-}"; shift || usage "缺编号"
case "$NUM" in ''|*[!0-9]*) usage "编号不对" ;; esac
[ "${1:-}" = --body ] && [ -f "${2:-}" ] && [ $# = 2 ] || usage "缺 --body 文件"
BODY_F="$2"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=_lib.sh
source "$SCRIPT_DIR/_lib.sh"
set +e

TMPD="$(mktemp -d)" || { echo "RESULT=unknown"; exit 4; }
trap 'rm -rf "$TMPD"' EXIT
TRIES=3
NAP="${CAVIL_STEP_RETRY_SLEEP:-2}"
case "$NAP" in ''|*[!0-9]*) NAP=2 ;; esac

finish() {   # <退出码> <RESULT> [说明]
    [ -z "${3:-}" ] || echo "WHY=$3"
    echo "RESULT=$2"
    log "blocked-notice #${NUM}：$2${3:+（$3）}" 2>/dev/null || true
    exit "$1"
}
blocked_enabled || usage "本项目没开等前置标签"

# ── 正文里的登记：用 daemon 自己那一份解析，写错了现在就说，不等它交人 ──
marks=$(grep -o "${BLOCKED_MARK}[^>]*-->" "$BODY_F" | wc -l | tr -d ' ')
[ "$marks" = 1 ] || usage "正文里要恰好有一个登记标记，现在有 $marks 个"
if grep -q 'agent-blocked-resolved' "$BODY_F"; then usage "正文里有 daemon 自己用的结论标记"; fi
SELF=$(printf '%s' "$REPO" | tr '[:upper:]' '[:lower:]')
parsed=$(jq -Rs '[[{id: 1, body: ., user: {login: "x"}, author_association: "", created_at: "x"}]]' < "$BODY_F" | blocked_mark_pick x "$SELF" "") \
    && [ -n "$parsed" ] || usage "登记标记读不懂"
printf '%s' "$parsed" | jq -e '.notices == []' >/dev/null || usage "登记里不要自己写 notice="
printf '%s' "$parsed" | jq -e '.nb.bad == null' >/dev/null || usage "登记里的 not-before= 时间读不懂"
printf '%s' "$parsed" | jq -e '(.set | length > 0) or .nb != null' >/dev/null || usage "登记里既没有前置编号也没有时间"

# ── 1. 开始前的条目和标签记录 ──
# 条目只比和流程有关的：状态、PR 的合并 / 提交 / 目标分支 / 来源、流程标签和挡工标签。优先级之类的标签期间有人加，
# 不影响这次登记（daemon 那边比全部标签，因为它下一轮可以重来，这里不能）。
FLOW=$({ greedy_skip_label_list; trigger_labels_array; printf '%s\n' "${TRIGGER_LABELS_ALL[@]}"; } | jq -R . | jq -cs 'map(select(. != "")) | unique')
read_doc() {   # → DOC；return 1 = 读不到
    DOC=$(dispatch_item_doc "$NUM" | jq -c --argjson f "$FLOW" '.labels |= map(select(. as $l | $f | index($l)))' 2>/dev/null) && [ -n "$DOC" ]
}
has() { printf '%s' "$DOC" | jq -e --arg l "$1" '.labels | index($l) != null' >/dev/null; }
with() { printf '%s' "$1" | jq -c --argjson a "$2" --argjson r "$3" '.labels = ((.labels + $a - $r) | unique)'; }   # <条目> <加的> <摘的>
retry() { local i; for ((i = 1; i <= TRIES; i++)); do "$@" && return 0; [ "$i" = "$TRIES" ] || sleep "$NAP"; done; return 1; }
read_events() { item_events "$REPO" "$NUM" labeled unlabeled > "$1" 2>/dev/null && [ -s "$1" ]; }   # <文件>

retry read_doc || finish 4 unknown "读不到条目"
printf '%s' "$DOC" | jq -e '.state == "open" and (.merged | not)' >/dev/null || finish 3 refused "条目已关闭"
has "$LABEL_AGENT_DOING" || finish 3 refused "条目上没有 ${LABEL_AGENT_DOING}，已不在这次派工手里"
for l in "$LABEL_PENDING_BLOCKED" "$LABEL_PENDING_HUMAN"; do
    if has "$l"; then finish 3 refused "条目上已经挂着 $l"; fi
done
BASE="$DOC"
me=$(write_identity_login)
if loop_account_dedicated && [ -n "$me" ]; then NOTIFY=1; else NOTIFY=0; fi
retry read_events "$TMPD/before" || finish 4 unknown "读不到标签记录"

# ── 写入许可：每一次写（重试也算）之前都过这一道（PR #906 复审）──
# 先看标签记录：正在处理标签从开始到现在没被动过（摘了又打 = 换了一次派工，只看标签看不出来）；最后才读条目，
# 必须和期望的一样，读完立刻写，中间不再有别的查询。变了 → 停止后续写入；读不到 → 可以再试。
WROTE=0
stop_changed() { if [ "$WROTE" = 0 ]; then finish 3 refused "$1"; else finish 6 failed "$1"; fi; }
stop_unread() { if [ "$WROTE" = 0 ]; then finish 4 unknown "$1"; else finish 6 failed "$1"; fi; }
doing_untouched() {   # 0 没动过 / 1 动过 / 2 读不到
    local n
    read_events "$TMPD/now" || return 2
    n=$(jq -n --slurpfile a "$TMPD/before" --slurpfile b "$TMPD/now" --arg D "$LABEL_AGENT_DOING" '
        ($a[0] | map({key: (.id | tostring), value: 1}) | from_entries) as $old
        | [ $b[0][] | select(($old[.id | tostring] | not) and (.label.name // "") == $D) ] | length' 2>/dev/null) || return 2
    [ "$n" = 0 ]
}
permit() {   # <期望的条目> [已经写成的样子] → 0 可以写 / 1 读不到 / 3 已经是写成的样子；变了直接结束
    local rc=0
    doing_untouched || rc=$?
    # 已经写成的那一步（摘正在处理标签）自己就会留下记录，所以先看是不是已经写成
    read_doc || return 1
    if [ -n "${2:-}" ] && dispatch_doc_eq "$DOC" "$2"; then return 3; fi
    dispatch_doc_eq "$DOC" "$1" || stop_changed "期间条目被改过（关闭、交接、标签或 PR 变了）"
    [ "$rc" != 1 ] || stop_changed "期间 $LABEL_AGENT_DOING 被动过，已不在这次派工手里"
    [ "$rc" = 0 ]
}
# 改一步标签：写完读回，恰好是期望的样子才算成。响应丢了也可能已经生效，所以成没成只看读回
label_step() {   # <写之前的样子> <写成的样子> <说明> <命令…>
    local from="$1" to="" done_doc="$2" what="$3" i rc; shift 3   # to：发过请求之后才认「已经写成」，之前就是那样 = 别人改的
    for ((i = 0; i <= TRIES; i++)); do
        rc=0; permit "$from" "$to" || rc=$?
        [ "$rc" != 3 ] || return 0
        [ "$i" -lt "$TRIES" ] || break   # 最后一圈只读回
        if [ "$rc" = 0 ]; then
            WROTE=1; to="$done_doc"
            if run_gh "告知登记：#$NUM $what" "$@" >/dev/null; then continue; fi
        fi
        sleep "$NAP"
    done
    [ "$rc" = 0 ] || stop_unread "${what}：核对不了条目"
    finish 6 failed "$what 没有生效"
}

# ── 2. 加标签 ──
if [ "$NOTIFY" = 0 ]; then want=("$LABEL_PENDING_BLOCKED"); else want=("$LABEL_PENDING_BLOCKED" "$LABEL_PENDING_HUMAN"); fi
args=(); for l in "${want[@]}"; do args+=(-f "labels[]=$l"); done
HELD=$(with "$BASE" "$(printf '%s\n' "${want[@]}" | jq -R . | jq -cs .)" '[]')
label_step "$BASE" "$HELD" "加 ${want[*]}" gh_write api -X POST "repos/$REPO/issues/$NUM/labels" "${args[@]}"

# ── 3. 这一次是不是 agent 打的 ──
ID=""; WHY=""
prove() {   # → ID；return 1 = 还看不出来（读不到、记录还没更新），可以再读
    local out
    read_events "$TMPD/after" || { WHY="标签记录读不到"; return 1; }
    out=$(jq -nr --slurpfile a "$TMPD/before" --slurpfile b "$TMPD/after" --arg me "$me" \
        --arg B "$LABEL_PENDING_BLOCKED" --arg H "$LABEL_PENDING_HUMAN" '
        ($a[0] | map({key: (.id | tostring), value: 1}) | from_entries) as $old
        | [ $b[0][] | select($old[.id | tostring] | not) ] as $new
        | def of($l): [ $new[] | select((.label.name // "") == $l) ];
          def mine: length == 1 and .[0].event == "labeled" and ((.[0].actor.login // "") | ascii_downcase) == ($me | ascii_downcase);
          if (of($B) | length) == 0 or (of($H) | length) == 0 then "wait 标签记录里还没有这次加标签"
          elif (of($B) | mine | not) or (of($H) | mine | not) then "no 期间有别人动过这两个标签"
          elif (of($H)[0].node_id // "") == "" then "no 标签记录缺编号"
          else "id " + of($H)[0].node_id end' 2>/dev/null) || { WHY="标签记录读不懂"; return 1; }
    WHY="${out#* }"
    case "$out" in
        "id "*) ID="${out#id }"; WHY="" ;;
        "no "*) ;;
        *) return 1 ;;
    esac
}
if [ "$NOTIFY" = 1 ]; then retry prove; fi

# ── 4. 登记评论。每次先看是不是已经发上去了（上一次的回音可能丢了），正文一字不差才算 ──
if [ -n "$ID" ]; then
    # 正文里只有这一个标记；编号是 GitHub 的全局编号（字母、数字、_ - = + /）
    [[ "$ID" =~ ^[A-Za-z0-9_=+/-]+$ ]] || finish 6 failed "告知编号的写法不认识"
    sed -E "s|(${BLOCKED_MARK}[^>]*[^ >]) *-->|\\1 notice=${ID} -->|" "$BODY_F" > "$TMPD/body"
    grep -q " notice=${ID} -->" "$TMPD/body" || finish 6 failed "告知编号没能写进登记"
else
    cat "$BODY_F" > "$TMPD/body"
fi
find_comment() {   # → 0 已有 / 1 没有 / 2 读不到
    local n
    n=$(gh api --paginate --slurp "repos/$REPO/issues/$NUM/comments" 2>/dev/null | jq --arg me "$me" --rawfile b "$1" '
        def norm: gsub("\r"; "") | sub("[ \n\t]+$"; "");
        ($b | norm) as $want
        | [ .[][]? | select(($me == "" or ((.user.login // "") | ascii_downcase) == ($me | ascii_downcase)) and ((.body // "") | norm) == $want) ] | length' 2>/dev/null) || return 2
    [[ "$n" =~ ^[0-9]+$ ]] || return 2
    [ "$n" -gt 0 ]
}
post_comment() {   # <文件>
    local rc=0
    find_comment "$1" || rc=$?
    [ "$rc" != 0 ] || return 0
    [ "$rc" = 1 ] || return 1
    permit "$HELD" || return 1   # 查完评论之后才核对，核对完立刻发
    run_gh "告知登记：#$NUM 发登记评论" gh_write api -X POST "repos/$REPO/issues/$NUM/comments" -F "body=@$1" >/dev/null && return 0
    find_comment "$1"
}
retry post_comment "$TMPD/body" || finish 6 failed "登记评论没有发上去"

# ── 5. 交出 ──
label_step "$HELD" "$(with "$HELD" '[]' "$(jq -cn --arg l "$LABEL_AGENT_DOING" '[$l]')")" "摘 $LABEL_AGENT_DOING" \
    gh_write api -X DELETE "repos/$REPO/issues/$NUM/labels/$(printf '%s' "$LABEL_AGENT_DOING" | jq -sRr @uri)"
if [ "$NOTIFY" = 0 ]; then finish 0 waiting "没有声明写入账号专用（或查不到写入账号），只挂了 $LABEL_PENDING_BLOCKED"; fi
[ -n "$ID" ] || finish 5 stopped "$WHY"
finish 0 noticed

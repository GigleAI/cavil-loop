#!/usr/bin/env bash
# 两段，各有开关：
#   新建段（AUTO_ASSIGN_REQUESTER）：新建的 issue / PR 没有 assignee 时，把「提出这个需求的人」设为 assignee（GitHub#690）。
#   等人段（AUTO_ASSIGN_PENDING_HUMAN）：条目挂上等人标签时，把这次要处理的人加进 assignee（GitHub#839，规则见下面「等人段」）。
#
# 由 agent-poll.sh 每轮末尾调一次（auto_assign_tick，_lib.sh），**独立子进程**：这里任何失败——
# 读不到、写不进、脚本自己出错——都不碰这一轮的派工、清理和退出码。
# Why a script of its own and not part of project-auto-add.sh: that one syncs board cards from an
# updated-time stream; this one walks issue numbers once each and writes assignees — different
# progress, different writes.
#
# ── 提出者怎么认（只在这里认，worker 提示词和客户端都不另写一套）──
#   只认真人账号：账号类型 User，且不是外部需求机器人（REQUESTER_BOT_ACCOUNT，GitHub#97 起不指派它）。
#   issue / PR 作者是真人、不是 loop 的写入账号 → 作者本人。
#   作者是写入账号：
#     PR    来源仓库是本仓库，对应 issue 用派工现成的前两步（分支名 branch_to_issue_num → 正文
#           pr_body_linked_issue）；**不用**第三步「当成 PR 自己的编号」的兜底。对上的是 PR、或就是它自己 → 没有。
#           对应 issue 的提出者按本表接着找。
#     issue 拆出的子项（split_parent_check：写入账号建的 + 有父 issue + 拆分标记指向它）→ 父 issue 的提出者。
#           不是子项 → 没有（daemon 的失败报告、agent 代开的 issue）。
#   往上最多找 3 层；超过 = 没有。
#   写入账号建的条目刚建好时还没挂父 issue / 正文还没写关联：建好不满 AA_YOUNG_SECS 时找不到来源算
#   「判不了」，过了才算「没有」。
#
# ── 三种结果分开（L36）──
#   找到 / 确定没有 / 判不了。判不了 = 任何一次读取失败、字段缺失：这一轮不写、不记，下一轮重来。
#   条目本身读回 404 / 410 而同一时刻仓库本身读得到 = 已不在（被删 / 转走）；其他错误都是判不了。
#   读到了也要认得：读进来的每一样东西都先过下表的校验（列表页 AA_LIST_OK、条目 AA_ISSUE_OK、PR 详情
#   AA_PULL_OK、写后读回 AA_BACK_OK、状态文件 AA_STATE_OK），初判和写前重算走同一份。缺字段、空串、
#   不认识的值 = 判不了，不当成「已关闭」「不是真人」「没有来源」。只有表里标「可为空」的才允许空：
#
#     来源          字段                     要求                                  可为空 / null 的含义
#     列表页        number                   正整数                                —
#                   created_at               能解析的时间                          —
#     条目          number                   等于所读的编号                        —
#                   state                    open / closed                         —
#                   user.login               非空                                  —
#                   user.type                User / Bot / Organization / Mannequin —
#                   assignees[].login        数组，每个非空                        空数组 = 没人
#                   created_at               能解析的时间                          —
#                   body                     键必须在，字符串或 null               null / "" = 空正文
#                   parent_issue_url         不在 / null / 非空字符串              不在或 null = 没有父 issue
#                   pull_request             不在 / null / 对象                    不在或 null = 是 issue
#     PR 详情       number                   等于所读的编号                        —
#                   state / merged           open|closed / true|false              —
#                   head.ref / base.ref      非空                                  —
#                   head.sha                 非空                                  —
#                   head.repo                键必须在；null 或带非空 full_name     null = 来源仓库已删
#                   body                     键必须在，字符串或 null               null / "" = 空正文
#     写后读回      assignees[].login        数组，每个非空                        —
#     仓库本身      full_name                非空（判「已不在」时用）              —
#     状态文件      cursor / pending 值      非负整数                              —
#                   done 值                  已知的几种结果                        —
#   PR 的开关以 PR 详情为准：详情里 closed 或 merged 也算已关闭。
#
# ── 按编号续读（issue 与 PR 共用一套递增编号）──
#   $STATE_DIR/auto-assign.json：{"cursor": N, "done": {"<n>": "<结果>"}, "pending": {"<n>": 连续判不了的轮数}}
#   · 第一次运行：cursor = 当前最大编号，只记不处理（不回头补历史条目）
#   · 每轮按新建时间倒序分页读到编号 ≤ cursor 为止；任何一页失败 = 本轮什么都不处理、不推进
#   · 从小到大处理；有结果的记进 done，判不了的记进 pending（永不放弃，见下）
#   · cursor 只推进到「从 cursor 往上连续都有结果、而且建好已满 AA_SETTLE_SECS」的最后一个编号：
#     第一个判不了的挡在那里；刚建好的也先不越过（列表接口偶尔慢几秒才列出刚建的条目，越过去它的
#     编号就再也不会被读到）。读到的编号之间的空缺（被删 / 转走）不挡
#   · done / pending 只存 cursor 之后的编号；cursor 以前的永远不会再读，人删掉的指派也就不会被加回
#   · 一直判不了的永不放弃：满 AA_SLOW_AFTER 轮后改为每 AA_SLOW_EVERY 轮重试一次，日志只提醒一次
#
# ── 写前整条重算（L41）──
#   判定得出「找到」后，把整条判定重新读、重新算一遍，判定依据（条目编号 / 类型 / 开关状态 / 作者及类型 /
#   assignee 列表；PR 加最新提交 / 目标分支 / 来源仓库 / 分支名 / 正文关联编号；往上每一层的编号、作者、
#   父 issue 地址、拆分核对结果）两次逐字相同才写；不同、缺字段、读失败 → 不写、不记，下一轮从头判。
#   写用 gh_write（写入身份），读用轮询身份；写完读回：有这个人 = 已指派；读回成功没有这个人 = GitHub
#   不接受（例如没有仓库权限的外部账号），记「不可指派」写一行日志；读回失败 = 不记（下一轮会看到已有人）。
#
# ════ 等人段（AUTO_ASSIGN_PENDING_HUMAN，GitHub#839）════
# 条目挂上等人标签（LABEL_PENDING_HUMAN，或它的点名变体 <等人标签>/<GitHub 账号>）时，把这次要处理的人
# 加进 assignee。只加不摘；打开、已合并 / 已关闭但还挂着等人标签的都处理。
# Why in this script and not a script of its own: it is the same write (an assignee) and reuses the
# requester chain above (aa_resolve); a second copy of that chain would drift (L3).
#
# ── 一次等人 ──
#   条目 N 当前挂着等人标签 L；完整读回的事件里 L 最后一次「加上 / 摘掉」必须是「加上」，它的事件编号 E
#   就是这次等人的起点。最后一次是摘掉、或找不到 → 判不了（列表比事件先看到标签时会这样）。
#   键 = N + L + E；摘了再挂 = 新的 E = 新的一次等人。
#
# ── 要处理的人 H ──
#   点名标签 → 被点名的账号（users/<名字> 读到类型 User；名字不像账号、404、认识但不是 User → 这次不加人；
#   读失败或回答读不懂（缺字段、不认识的类型）→ 判不了，不记，下一轮再读）。
#   普通标签：条目上还挂着任何点名标签 → 暂缓（不是最终结果，条目一变就重判：点名撤下后按下面找人）。
#   否则在本条目事件里找最近一次「加上派工标签（含 fable / 追加的 / <派工标签>/<后缀>）或托管标签」的
#   真人（User，不是 loop 写入 / 轮询账号，不是外部需求机器人）；没有 → 往上一层每层照找（ah_up：PR → 对应 issue，
#   不管 PR 是谁开的；拆出的子 issue → 父 issue；最多 AA_MAX_DEPTH 层）；整条链都没有 → 提出者（aa_resolve）；也没有 → 不加。
#   事件的操作人字段必须在：null（账号已删）= 不是能交接的人；对象就必须有非空账号名和认识的类型（User / Bot /
#   Organization / Mannequin）；字段缺失、空账号名、不认识的类型 = 判不了。PR 的关联 issue 两段共用 aa_pr_link。
#
# ── 每一次等人最多发一次指派请求（本机记录完好时）──
#   H 已在 assignee 里 → 不发（记 present）；E 之后事件里已有对 H 的指派 / 取消指派 → 不发（touched）。
#   要发时：先把「已发、人选、时间」写进记录文件并落盘（写不进去 → 不发），再发。之后不管成功、失败、
#   没回话、读回失败、进程被杀，这次等人都不再发：
#     成功 + 读回有 H → assigned；成功 + 读回没有 H → unaccepted（GitHub 不接受）；成功 + 读回失败 → sent_ok；
#     失败 / 没回话 → sent_unknown（日志「可能漏指派」）；记录停在 sent（发请求前后被杀）→ 下一轮记一行日志、改 sent_unknown。
#   sent / sent_unknown 之后看到 H 已在名单 → present（req=unknown：只说明不用再发，不认定那次请求成功）。
#   能再发的只有「这次记录没写进去（没发过）」和「新的一次等人」。
#   每轮每个条目最多发一次请求：发完条目已经变了，剩下的标签下一轮按新情况重判。
#   条目上任何一个等人标签判不了（找不到挂标签事件、点名账号读不到……）→ 整条这一轮都不写不记，别的标签也不写。记录文件被删：只能看 GitHub 现状
#   （present / touched 照样不发），两样都看不到时同一次等人可能再发一次——文档里写明，停手 = 关开关。
#
# ── 写前整条重判（L41）──
#   发请求前把整条判定做两次：条目编号、类型、开关、全部标签、完整 assignee 名单、每个等人标签的 E、
#   H 与 E 之后和 H 有关的指派事件、PR 详情（开关、合并、来源仓库、分支、最新提交、目标分支——不管谁开的）、
#   往上每一层的身份和状态（作者账号、开关、是否 PR、父 issue）以及「交给 agent」的事件编号、操作人账号和类型。
#   往上的每一层同样过 AA_ISSUE_OK。两次逐字相同才发；不同或读不到 → 不写不记，下一轮重判。
#
# ── 读不到 ≠ 没有（L36）──
#   仓库标签列表、任何一个条目列表任何一页读失败 → 本轮整段不动。事件、详情、点名账号、链上任何一层读不到 →
#   这一条不写不记、判不了次数加一（同上面的降频，不放弃）。只有标签和条目列表全部完整读到时，才删掉已不再
#   等人的记录。列表里更新时间没变、记录里这些标签都有了、上次核对不满 AH_RECHECK_SECS（600 秒）→ 不读它（省请求）。
#   更新时间只精确到秒，同一秒里摘了又挂看不出来，所以满 600 秒后的下一次完整检查一定重读（不是「最长 600 秒」：
#   完整检查本身的间隔、降频重试都会再往后推）。更新时间只决定读不读，不决定人选。
#   记录：$STATE_DIR/auto-assign-human.json
#     {"items": {"<N>": {"updated_at": …, "checked_at": <秒>, "labels": {"<L>": {"event": E, "who": H, "state": …}}}}, "pending": {"<N>": 轮数}}
#   读不懂 → 本轮跳过、不覆盖。
#
# ── 两段同时开（L3：同一个等人标签判断 aa_waiting_labels_of）──
#   新建段处理某个新条目时，条目已挂着任何等人标签 → 记 waiting、不加提出者（交给等人段）；初判没有、写前复判
#   有了 → 两次依据不同，本轮不写不记。只开新建段时它的行为、请求和以前一样（不看标签）。
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=_lib.sh
source "$SCRIPT_DIR/_lib.sh"

auto_assign_enabled || auto_assign_human_enabled || exit 0

AA_STATE="$STATE_DIR/auto-assign.json"
AA_PAGE=100
AA_MAX_PAGES=200          # 防御：分页死循环时当失败处理
AA_MAX_DEPTH=3
AA_YOUNG_SECS=600      # 写入账号建的条目，找不到来源先等这么久
AA_SETTLE_SECS=300    # 建好满这么久才让 cursor 越过它
AA_SLOW_AFTER=30
AA_SLOW_EVERY=10

# 读进来的每一样东西的校验（字段表见文件头；L36：缺、空、不认识 ≠ 否）
AA_TIME='(type == "string" and ((fromdateiso8601?) != null))'
AA_NONEMPTY='(type == "string" and length > 0)'
# 一个账号（对象：login + type）读得懂吗：非空账号名、GitHub 认识的账号类型。三处账号输入都用它（L3）：
# 条目作者（AA_ISSUE_OK）、交接事件的操作人（AH_ACTOR_OK）、点名标签查到的账号（ah_named_user）。
# 读不懂 = 判不了、下一轮再看，不当成「不是真人」记成最终结果（L36）。是 User 才算个人账号
AA_ACCOUNT_OK="((.login | $AA_NONEMPTY) and (.type == \"User\" or .type == \"Bot\" or .type == \"Organization\" or .type == \"Mannequin\"))"
AA_LIST_OK="type == \"array\" and all(.[]; (.number | type) == \"number\" and .number > 0 and .number == (.number | floor)
    and (.created_at | $AA_TIME))"
AA_ISSUE_OK="(.number == \$n) and (.state == \"open\" or .state == \"closed\")
    and (.user.login | $AA_NONEMPTY)
    and (.user | (type == \"object\") and $AA_ACCOUNT_OK)
    and (.assignees | type) == \"array\" and all(.assignees[]; .login | $AA_NONEMPTY)
    and (.created_at | $AA_TIME)
    and has(\"body\") and ((.body | type) == \"string\" or .body == null)
    and (.parent_issue_url == null or (.parent_issue_url | $AA_NONEMPTY))
    and (.pull_request == null or (.pull_request | type) == \"object\")"
AA_PULL_OK="(.number == \$n) and (.state == \"open\" or .state == \"closed\") and (.merged == true or .merged == false)
    and (.head.ref | $AA_NONEMPTY) and (.head.sha | $AA_NONEMPTY) and (.base.ref | $AA_NONEMPTY)
    and (.head | has(\"repo\")) and (.head.repo == null or (.head.repo.full_name | $AA_NONEMPTY))
    and has(\"body\") and ((.body | type) == \"string\" or .body == null)"
# 等人标签：项目的等人标签本身，或它后面再接一段「/<账号>」的点名变体（GitHub#839）。两段共用这一个判断
AA_WAIT_DEF='def waiting($h): type == "string" and length > 0 and (. == $h or startswith($h + "/"));'
AA_LABELS_OK='((.labels | type) == "array" and all(.labels[]; (.name | type) == "string" and (.name | length) > 0))'
AA_BACK_OK="(.assignees | type) == \"array\" and all(.assignees[]; .login | $AA_NONEMPTY)"
AA_STATE_OK='type == "object" and (.cursor | type) == "number" and .cursor >= 0 and .cursor == (.cursor | floor)
    and (.done | type) == "object" and all(.done[]; . == "assigned" or . == "none" or . == "unassignable"
        or . == "closed" or . == "gone" or . == "assigned_already" or . == "waiting")
    and (.pending | type) == "object" and all(.pending[]; type == "number" and . >= 0 and . == floor)'

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

aa_log() { log "自动指派：$*"; }
NOW=$(date +%s)



ME=$(write_identity_login)
if [ -z "$ME" ]; then
    aa_log "读不到 loop 的写入账号，分不清哪些条目是 agent 开的，本轮跳过"
    exit 0
fi
ME_LC=$(requester_bot_lc "$ME")
BOT_LC=$(requester_bot_lc "${REQUESTER_BOT_ACCOUNT:-}")

# ── 读一个条目：0 = 读到（stdout JSON），1 = 判不了，2 = 已不在 ──
aa_get() {   # <仓库> <路径>
    local err="$WORK/err" out
    if out=$(gh api "repos/$1/$2" 2>"$err") && [ -n "$out" ] && printf '%s' "$out" | jq -e 'type == "object"' >/dev/null 2>&1; then
        printf '%s' "$out"; return 0
    fi
    if grep -qE 'HTTP (404|410)' "$err" 2>/dev/null && [ -n "$(gh api "repos/$1" --jq '.full_name // ""' 2>/dev/null)" ]; then
        return 2
    fi
    return 1
}

age_of() { jq -rn --arg t "$1" '($t | fromdateiso8601) as $c | (now | floor) - $c' 2>/dev/null || echo 0; }

# PR 对应的 issue 编号（两段共用这一个，L3）：来源分支在本仓库时先看分支名（branch_to_issue_num），找不到
# 或来源是 fork 时再看正文的 Closes / Fixes / Resolves / Refs（pr_body_linked_issue）；都没有 = 空。
# 不用派工第三步「当成 PR 自己的编号」的兜底。新建段对 fork 来的 PR 直接不找（它自己先判掉），等人段按正文找。
aa_pr_link() {   # <仓库> <PR 详情 JSON>
    local linked=""
    if [ "$(printf '%s' "$2" | jq -r '.head.repo.full_name // "" | ascii_downcase')" = "$(requester_bot_lc "$1")" ]; then
        linked="$(branch_to_issue_num "$(printf '%s' "$2" | jq -r '.head.ref')")"
    fi
    [ -n "$linked" ] || linked=$(printf '%s' "$2" | jq -r '.body // ""' | pr_body_linked_issue)
    printf '%s' "$linked"
}

# 条目当前挂着的等人标签（排好序的 JSON 数组）；标签字段缺失或认不出 → 失败（判不了）
aa_waiting_labels_of() {   # <条目 JSON>
    printf '%s' "$1" | jq -ce --arg h "$LABEL_PENDING_HUMAN" "$AA_WAIT_DEF"'
        if '"$AA_LABELS_OK"' then [.labels[].name | select(waiting($h))] | sort else error("labels") end' 2>/dev/null
}

# ── 判定：AA_RES = found|none|unknown|gone|closed|assigned_already|waiting；AA_WHO；AA_DOC = 判定依据 ──
# aa_resolve <仓库> <编号> <层数>：层数 0 = 要指派的条目本身。
# AA_MODE = new（新建段，默认）| human（等人段找不到交接人时退回提出者：第 0 层不因已关闭 / 已有人停下）。
aa_resolve() {
    local repo="$1" num="$2" depth="$3" ij rc=0 author atype isPR state created pj linked ref sha hrepo base \
          url prc=0
    if [ "$depth" -gt "$AA_MAX_DEPTH" ]; then AA_RES=none; AA_DOC+=$'\n'"depth>$AA_MAX_DEPTH"; return; fi
    ij=$(aa_get "$repo" "issues/$num") || rc=$?
    if [ "$rc" = 2 ]; then
        if [ "$depth" = 0 ]; then AA_RES=gone; else AA_RES=none; fi
        AA_DOC+=$'\n'"$repo#$num gone"; return
    fi
    [ "$rc" = 0 ] || { AA_RES=unknown; return; }
    if ! printf '%s' "$ij" | jq -e --argjson n "$num" "$AA_ISSUE_OK" >/dev/null 2>&1; then AA_RES=unknown; return; fi
    author=$(printf '%s' "$ij" | jq -r '.user.login'); atype=$(printf '%s' "$ij" | jq -r '.user.type')
    isPR=$(printf '%s' "$ij" | jq -r 'if .pull_request != null then "pr" else "issue" end')
    state=$(printf '%s' "$ij" | jq -r '.state'); created=$(printf '%s' "$ij" | jq -r '.created_at')
    url=$(printf '%s' "$ij" | jq -r '.parent_issue_url // ""')
    AA_DOC+=$'\n'"$repo#$num $isPR state=$state author=$author/$atype parent=$url"
    if [ "$depth" = 0 ] && [ "${AA_MODE:-new}" = new ]; then
        AA_DOC+=" assignees=$(printf '%s' "$ij" | jq -c '[.assignees[].login] | sort')"
        [ "$state" = open ] || { AA_RES=closed; return; }
        # 两段都开时：已挂着等人标签的新条目交给等人段决定，这里不加提出者（GitHub#839）。
        # 标签也进判定依据：初判没有、写前复判有了 → 两次不一致，本轮不写不记
        if auto_assign_human_enabled; then
            local wl
            wl=$(aa_waiting_labels_of "$ij") || { AA_RES=unknown; return; }
            AA_DOC+=" waiting=$wl"
            [ "$wl" = "[]" ] || { AA_RES=waiting; return; }
        fi
        if [ "$(printf '%s' "$ij" | jq '.assignees | length')" != 0 ]; then AA_RES=assigned_already; return; fi
    fi
    if [ "$atype" != User ] || { [ -n "$BOT_LC" ] && [ "$(requester_bot_lc "$author")" = "$BOT_LC" ]; }; then
        AA_RES=none; return
    fi
    if [ "$(requester_bot_lc "$author")" != "$ME_LC" ]; then AA_RES=found; AA_WHO="$author"; return; fi

    # 作者是写入账号：往上找来源
    if [ "$isPR" = pr ]; then
        if [ "$repo" != "$REPO" ]; then AA_RES=none; return; fi
        rc=0; pj=$(aa_get "$repo" "pulls/$num") || rc=$?
        [ "$rc" = 0 ] || { AA_RES=unknown; return; }
        printf '%s' "$pj" | jq -e --argjson n "$num" "$AA_PULL_OK" >/dev/null 2>&1 || { AA_RES=unknown; return; }
        AA_DOC+=" pr_state=$(printf '%s' "$pj" | jq -r '"\(.state)/merged=\(.merged)"')"
        if [ "$depth" = 0 ] && [ "${AA_MODE:-new}" = new ] && ! printf '%s' "$pj" | jq -e '.state == "open" and .merged == false' >/dev/null; then
            AA_RES=closed; return
        fi
        ref=$(printf '%s' "$pj" | jq -r '.head.ref'); sha=$(printf '%s' "$pj" | jq -r '.head.sha')
        hrepo=$(printf '%s' "$pj" | jq -r '.head.repo.full_name // ""'); base=$(printf '%s' "$pj" | jq -r '.base.ref')
        linked=$(aa_pr_link "$repo" "$pj")
        AA_DOC+=" head=$sha ref=$ref from=$hrepo base=$base linked=$linked"
        if [ "$(requester_bot_lc "$hrepo")" != "$(requester_bot_lc "$REPO")" ]; then AA_RES=none; return; fi
        if [ -z "$linked" ] || [ "$linked" = "$num" ]; then
            if [ "$(age_of "$created")" -lt "$AA_YOUNG_SECS" ]; then AA_RES=unknown; else AA_RES=none; fi
            return
        fi
        aa_resolve_source "$repo" "$linked" "$((depth + 1))"
        return
    fi
    split_parent_check "$num" "$ij" || prc=$?
    AA_DOC+=" split=$prc:$SPLIT_PARENT_REPO#$SPLIT_PARENT_NUM"
    case "$prc" in
        0) aa_resolve_source "$SPLIT_PARENT_REPO" "$SPLIT_PARENT_NUM" "$((depth + 1))" ;;
        2) AA_RES=unknown ;;
        *) if [ "$(age_of "$created")" -lt "$AA_YOUNG_SECS" ]; then AA_RES=unknown; else AA_RES=none; fi ;;
    esac
}
# 来源必须是 issue：对上的是 PR → 没有
aa_resolve_source() {   # <仓库> <编号> <层数>
    local rc=0 ij
    ij=$(aa_get "$1" "issues/$2") || rc=$?
    if [ "$rc" = 1 ]; then AA_RES=unknown; return; fi
    if [ "$rc" = 0 ] && ! printf '%s' "$ij" | jq -e --argjson n "$2" "$AA_ISSUE_OK" >/dev/null 2>&1; then AA_RES=unknown; return; fi
    if [ "$rc" = 0 ] && printf '%s' "$ij" | jq -e '.pull_request != null' >/dev/null 2>&1; then
        AA_DOC+=$'\n'"$1#$2 is-pr"; AA_RES=none; return
    fi
    aa_resolve "$1" "$2" "$3"
}

judge() {   # <编号> → AA_RES / AA_WHO / AA_DOC
    AA_RES=unknown; AA_WHO=""; AA_DOC=""; AA_MODE=new
    aa_resolve "$REPO" "$1" 0
}


# ════ 第一段：新建的条目指派提出者（AUTO_ASSIGN_REQUESTER）════
aa_new_items() {
# ── 状态文件 ──
if [ -f "$AA_STATE" ]; then
    if ! jq -e "$AA_STATE_OK" "$AA_STATE" >/dev/null 2>&1; then
        # 不覆盖：覆盖就等于把进度改成「现在」，停机期间新建的条目再也补不上。要人看一眼再删
        aa_log "⚠️ 状态文件 $AA_STATE 读不懂，本轮跳过；确认无用后删掉它，会从当前最大编号重新起算"
        return 0
    fi
    cp "$AA_STATE" "$WORK/state.json"
else
    # 第一次：当前最大编号就是起点，这一轮不处理任何条目
    if ! top=$(gh api "repos/$REPO/issues?state=all&sort=created&direction=desc&per_page=1" --jq '[.[].number] | max // 0' 2>/dev/null) \
       || ! [[ "$top" =~ ^[0-9]+$ ]]; then
        aa_log "读不到本仓库最新的条目编号，下一轮再起算"
        return 0
    fi
    jq -n --argjson c "$top" '{cursor: $c, done: {}, pending: {}}' > "$WORK/state.json"
    mv "$WORK/state.json" "$AA_STATE"
    aa_log "开始生效：编号 #$top 之后新建的 issue / PR 会自动指派提出者"
    return 0
fi
CURSOR=$(jq -r '.cursor' "$WORK/state.json")

# ── 分页读到 cursor 为止 ──
: > "$WORK/list.jsonl"
page=1
while :; do
    if [ "$page" -gt "$AA_MAX_PAGES" ]; then aa_log "列表超过 $AA_MAX_PAGES 页还没读到上次的进度 #${CURSOR}，本轮跳过"; return 0; fi
    if ! gh api "repos/$REPO/issues?state=all&sort=created&direction=desc&per_page=$AA_PAGE&page=$page" > "$WORK/page.json" 2>/dev/null \
       || ! jq -e "$AA_LIST_OK" "$WORK/page.json" >/dev/null 2>&1; then
        aa_log "读条目列表第 $page 页失败，本轮不处理，下一轮重读"
        return 0
    fi
    jq -c --argjson c "$CURSOR" '.[] | select(.number > $c) | {number, created_at}' "$WORK/page.json" >> "$WORK/list.jsonl"
    n=$(jq 'length' "$WORK/page.json"); low=$(jq '[.[].number] | min // 0' "$WORK/page.json")
    if [ "$n" -lt "$AA_PAGE" ] || [ "$low" -le "$CURSOR" ]; then break; fi
    page=$((page + 1))
done
jq -s 'unique_by(.number) | sort_by(.number)' "$WORK/list.jsonl" > "$WORK/list.json"


# ── 逐条处理 ──
set_done()    { jq --arg n "$1" --arg v "$2" '.done[$n] = $v | del(.pending[$n])' "$WORK/state.json" > "$WORK/s.tmp" && mv "$WORK/s.tmp" "$WORK/state.json"; }
bump_pending() {   # <编号> → 新的连续轮数
    jq --arg n "$1" '.pending[$n] = ((.pending[$n] // 0) + 1)' "$WORK/state.json" > "$WORK/s.tmp" && mv "$WORK/s.tmp" "$WORK/state.json"
    jq -r --arg n "$1" '.pending[$n]' "$WORK/state.json"
}

while read -r num; do
    [ -n "$num" ] || continue
    jq -e --arg n "$num" '.done | has($n)' "$WORK/state.json" >/dev/null && continue
    tries=$(jq -r --arg n "$num" '.pending[$n] // 0' "$WORK/state.json")
    if [ "$tries" -ge "$AA_SLOW_AFTER" ] && [ $(( (tries - AA_SLOW_AFTER + 1) % AA_SLOW_EVERY )) != 0 ]; then
        bump_pending "$num" >/dev/null; continue   # 降频：这一轮不读
    fi
    judge "$num"
    if [ "$AA_RES" = found ]; then
        first_doc="$AA_DOC"; who="$AA_WHO"
        judge "$num"
        if [ "$AA_RES" != found ] || [ "$AA_WHO" != "$who" ] || [ "$AA_DOC" != "$first_doc" ]; then
            [ "$AA_RES" = unknown ] && t=$(bump_pending "$num") || t=""
            aa_log "#$num 写之前重读，判定依据变了或读不到，本轮不写"
            continue
        fi
        if ! gh_write api -X POST "repos/$REPO/issues/$num/assignees" -f "assignees[]=$who" >/dev/null 2>&1; then
            t=$(bump_pending "$num")
            aa_log "#$num 指派 @$who 的请求失败，下一轮重试"
            continue
        fi
        if ! back=$(gh api "repos/$REPO/issues/$num" 2>/dev/null) || ! printf '%s' "$back" | jq -e "$AA_BACK_OK" >/dev/null 2>&1; then
            aa_log "#$num 已发出指派 @${who}，读回失败，下一轮再看"
            continue
        fi
        if printf '%s' "$back" | jq -e --arg w "$(requester_bot_lc "$who")" '[.assignees[].login | ascii_downcase] | index($w) != null' >/dev/null 2>&1; then
            set_done "$num" assigned; aa_log "#$num 已指派给提出者 @$who"
        else
            set_done "$num" unassignable; aa_log "#$num 的提出者 @$who 不能被指派（GitHub 没有接受，可能没有仓库权限），不再重试"
        fi
        continue
    fi
    case "$AA_RES" in
        unknown)
            t=$(bump_pending "$num")
            [ "$t" != "$AA_SLOW_AFTER" ] || aa_log "⚠️ #$num 已连续 $t 轮判不了提出者（读取失败或来源还没写好），改为每 $AA_SLOW_EVERY 轮重试一次；不会放弃"
            ;;
        *) set_done "$num" "$AA_RES" ;;
    esac
done < <(jq -r '.[].number' "$WORK/list.json")

# ── 推进 cursor、清理记录 ──
jq --slurpfile list "$WORK/list.json" --argjson now "$NOW" --argjson settle "$AA_SETTLE_SECS" '
    . as $s
    | reduce $list[0][] as $it ({c: $s.cursor, stop: false};
        if .stop then .
        elif ($s.done | has($it.number | tostring)) and ($now - ($it.created_at | fromdateiso8601) >= $settle)
        then .c = $it.number
        else .stop = true end)
    | .c as $c
    | $s | .cursor = $c
    | .done |= with_entries(select((.key | tonumber) > $c))
    | .pending |= with_entries(select((.key | tonumber) > $c))
' "$WORK/state.json" > "$WORK/s.tmp"
mv "$WORK/s.tmp" "$WORK/state.json"
cp "$WORK/state.json" "$AA_STATE.tmp" && mv "$AA_STATE.tmp" "$AA_STATE"
}

# ════ 第二段：条目挂上等人标签时，把这次要处理的人加进 assignee（AUTO_ASSIGN_PENDING_HUMAN，GitHub#839）════
# 规则写在文件头「等人段」；这里只按那几条做。
AH_STATE="$STATE_DIR/auto-assign-human.json"
# 更新时间没变也要隔这么久重新核对一次：GitHub 的更新时间只精确到秒，同一秒里摘了又挂看不出来
AH_RECHECK_SECS=600
AH_FINAL='["present","touched","assigned","unaccepted","sent","sent_unknown","sent_ok","no_person","not_account"]'
AH_STATE_OK='type == "object" and (.items | type) == "object" and (.pending | type) == "object"
    and all(.pending[]; type == "number" and . >= 0 and . == floor)
    and all(.items[]; type == "object" and (.updated_at | type) == "string" and (.labels | type) == "object"
        and (.checked_at == null or ((.checked_at | type) == "number" and .checked_at >= 0))
        and all(.labels[]; type == "object" and (.event | type) == "number" and (.who | type) == "string"
            and ((.state as $s | $final | index($s)) != null or .state == "deferred")))'
AH_LIST_OK="type == \"array\" and all(.[]; (.number | type) == \"number\" and .number > 0 and .number == (.number | floor)
    and (.updated_at | $AA_TIME))"
AH_REPO_LABELS_OK="type == \"array\" and all(.[]; (.name | $AA_NONEMPTY))"
# 操作人：字段必须在；值为 null = 账号已删（明确不是能交接的人）；是对象就必须有非空账号名和认识的账号类型。
# 字段缺失、空账号名、不认识的类型 = 判不了（不当成「没人交接」去退回提出者，L36）
AH_ACTOR_OK="(has(\"actor\") and (.actor == null or (.actor | (type == \"object\") and $AA_ACCOUNT_OK)))"
AH_EVENTS_OK="type == \"array\" and all(.[]; (.id | type) == \"number\" and (.event | type) == \"string\" and $AH_ACTOR_OK
    and (if .event == \"labeled\" or .event == \"unlabeled\" then (.label.name | $AA_NONEMPTY)
         elif .event == \"assigned\" or .event == \"unassigned\" then (.assignee.login | $AA_NONEMPTY)
         else true end))"
# 交给 agent 的标签：派工标签（含 fable / 追加的那几个、以及 <派工标签>/<后缀> 变体）和托管标签
AH_HANDOFF="$( { printf '%s\n' "$LABEL_PENDING_AGENT_DEFAULT" "${LABEL_PENDING_AGENT_FABLE:-}" "${LABEL_AUTOPILOT:-}"
    [ -z "${LABEL_PENDING_AGENT_EXTRA:-}" ] || printf '%s\n' "$LABEL_PENDING_AGENT_EXTRA" | tr ',' '\n'; } \
    | awk 'NF && !seen[$0]++' | jq -Rsc 'split("\n") | map(select(length > 0))')"

ah_save() {   # 原子替换；失败返回非 0（目标是目录时 mv 会挪进去而不报错，所以最后再核对一次）
    cp "$WORK/h.json" "$AH_STATE.tmp" 2>/dev/null && mv "$AH_STATE.tmp" "$AH_STATE" 2>/dev/null \
        && [ -f "$AH_STATE" ] && cmp -s "$WORK/h.json" "$AH_STATE"
}
ah_set() {   # <jq 过滤器> [jq 参数...]：改内存里的记录
    local f="$1"; shift
    jq "$@" "$f" "$WORK/h.json" > "$WORK/h.tmp" && mv "$WORK/h.tmp" "$WORK/h.json"
}

# 分页读完一个列表：0 = 全部读到（stdout 是合并后的 JSON 数组），1 = 任何一页失败或认不出
ah_pages() {   # <不带分页参数的路径（可以已有查询串）> <校验 jq>
    local base="$1" ok="$2" page=1 sep out="$WORK/pages.jsonl"
    case "$base" in *\?*) sep='&' ;; *) sep='?' ;; esac
    : > "$out"
    while :; do
        [ "$page" -le "$AA_MAX_PAGES" ] || return 1
        gh api "${base}${sep}per_page=$AA_PAGE&page=$page" > "$WORK/page.json" 2>/dev/null || return 1
        jq -e "$ok" "$WORK/page.json" >/dev/null 2>&1 || return 1
        jq -c '.[]' "$WORK/page.json" >> "$out"
        [ "$(jq 'length' "$WORK/page.json")" -ge "$AA_PAGE" ] || break
        page=$((page + 1))
    done
    jq -sc '.' "$out"
}

ah_events_of() {   # <仓库> <编号> → stdout 事件数组（按编号排好）；1 = 判不了（读法见 _lib.sh 的 item_events）
    local ev
    ev=$(item_events "$1" "$2" labeled unlabeled assigned unassigned) || return 1
    printf '%s' "$ev" | jq -e "$AH_EVENTS_OK" >/dev/null 2>&1 || return 1
    printf '%s' "$ev" | jq -c 'sort_by(.id)'
}

# 一组事件里，最近一次「把条目交给 agent」的真人（stdout「事件编号 账号 账号类型」，没有 = 空；三样都进判定依据）
ah_handoff_in() {   # <事件数组 JSON>
    printf '%s' "$1" | jq -r --argjson labs "$AH_HANDOFF" --arg agent "$LABEL_PENDING_AGENT_DEFAULT" \
        --arg me "$ME_LC" --arg poll "$POLL_LC" --arg bot "$BOT_LC" '
        [.[] | select(.event == "labeled" and .actor != null and .actor.type == "User")
             | select((.label.name as $l | $labs | index($l)) != null or (.label.name | startswith($agent + "/")))
             | select((.actor.login | ascii_downcase) as $a | $a != $me and $a != $poll and ($bot == "" or $a != $bot))]
        | last | if . == null then "" else "\(.id) \(.actor.login) \(.actor.type)" end'
}

# 点名标签里的账号：0 = 真人账号（stdout 账号名），1 = 判不了，2 = 不是账号 / 不是真人
#   名字不像账号名、明确 404、读得懂但不是个人账号（Bot / Organization / Mannequin）→ 2（这次等人不加人，最终）；
#   读失败、回答读不懂（缺字段、空账号名、不认识的类型）→ 1（判不了，不记，下一轮再读）
ah_named_user() {   # <名字>
    local name="$1" err="$WORK/uerr" out
    [[ "$name" =~ ^[A-Za-z0-9][A-Za-z0-9-]{0,38}$ ]] || return 2
    if out=$(gh api "users/$name" 2>"$err"); then
        printf '%s' "$out" | jq -e "type == \"object\" and $AA_ACCOUNT_OK" >/dev/null 2>&1 || return 1
        [ "$(printf '%s' "$out" | jq -r .type)" = User ] || return 2
        printf '%s' "$out" | jq -r .login
        return 0
    fi
    grep -qE 'HTTP 404' "$err" 2>/dev/null && return 2
    return 1
}

# 往上一层，找「交给 agent 的人」时用（不看作者：人开的 PR 也顺着关联找，GitHub#839 代码复审第 1 轮问题 1）：
#   PR → 它对应的 issue（来源分支在本仓库时先看分支名，再看正文的 Closes / Fixes / Resolves / Refs）；
#   拆出的子 issue（split_parent_check 认的）→ 父 issue。
# 结果放在 AH_UP（「仓库 编号」，没有上一层 = 空）、AH_UP_JSON（那一层的条目 JSON）；返回 1 = 判不了
ah_up() {   # <仓库> <编号> <条目 JSON> <PR 详情 JSON（不是 PR = 空）>
    local repo="$1" num="$2" ij="$3" pj="$4" linked="" rc=0 lj prc=0
    AH_UP=""; AH_UP_JSON=""
    if [ -n "$pj" ]; then
        linked=$(aa_pr_link "$repo" "$pj")
        { [ -n "$linked" ] && [ "$linked" != "$num" ]; } || return 0
        lj=$(aa_get "$repo" "issues/$linked") || rc=$?
        [ "$rc" != 2 ] || return 0
        [ "$rc" = 0 ] || return 1
        printf '%s' "$lj" | jq -e --argjson n "$linked" "$AA_ISSUE_OK" >/dev/null 2>&1 || return 1
        printf '%s' "$lj" | jq -e '.pull_request == null' >/dev/null 2>&1 || return 0   # 对上的是 PR → 不往上
        AH_UP="$repo $linked"; AH_UP_JSON="$lj"
        return 0
    fi
    split_parent_check "$num" "$ij" || prc=$?
    case "$prc" in
        0)  # 父 issue 也过同一张条目字段表（作者账号、状态……），读不懂 = 判不了（代码复审第 4 轮问题 9）
            printf '%s' "$SPLIT_PARENT_JSON" | jq -e --argjson n "$SPLIT_PARENT_NUM" "$AA_ISSUE_OK" >/dev/null 2>&1 || return 1
            AH_UP="$SPLIT_PARENT_REPO $SPLIT_PARENT_NUM"; AH_UP_JSON="$SPLIT_PARENT_JSON" ;;
        2) return 1 ;;
    esac
    return 0
}

# 一次完整判定：读条目、PR 详情、事件、往上的链，对每个当前挂着的等人标签给出一行
#   <标签>␟<结果>␟<人选>␟<挂标签事件编号>␟<依据>（␟ = \037：人选可以是空的，制表符会被 read 合并掉）
# 结果：write | present | touched | deferred | no_person | not_account | unknown
# 返回 1 = 条目本身判不了（这一轮整条不动）
ah_judge() {   # <编号>
    local n="$1" ij pj="" ev wl isPR base L E res who doc hand lev
    ij=$(aa_get "$REPO" "issues/$n") || return 1
    printf '%s' "$ij" | jq -e --argjson n "$n" "$AA_ISSUE_OK" >/dev/null 2>&1 || return 1
    wl=$(aa_waiting_labels_of "$ij") || return 1
    isPR=$(printf '%s' "$ij" | jq -r 'if .pull_request != null then "pr" else "issue" end')
    base="#$n $isPR $(printf '%s' "$ij" | jq -c '{state, author: .user.login, atype: .user.type,
        labels: ([.labels[].name] | sort), assignees: ([.assignees[].login | ascii_downcase] | sort)}')"
    if [ "$isPR" = pr ]; then   # 不管谁开的 PR，都比对 PR 详情（L41）
        pj=$(aa_get "$REPO" "pulls/$n") || return 1
        printf '%s' "$pj" | jq -e --argjson n "$n" "$AA_PULL_OK" >/dev/null 2>&1 || return 1
        base+=" $(printf '%s' "$pj" | jq -c '{state, merged, from: .head.repo.full_name, ref: .head.ref, sha: .head.sha, base: .base.ref}')"
    fi
    ev=$(ah_events_of "$REPO" "$n") || return 1
    # 普通等人标签的人选整条只算一次（条目上只会有一个普通等人标签）
    local gen_res="" gen_who="" gen_doc=""
    while read -r L; do
        [ -n "$L" ] || continue
        # 这次等人的起点：这个标签最后一次「加上 / 摘掉」，必须是「加上」
        E=$(printf '%s' "$ev" | jq -r --arg l "$L" '[.[] | select((.event == "labeled" or .event == "unlabeled") and .label.name == $l)]
            | last | if . == null then "" elif .event == "labeled" then (.id | tostring) else "" end')
        if [ -z "$E" ]; then printf '%s\037unknown\037\0370\037%s\n' "$L" "$base no-label-event"; continue; fi
        res=""; who=""; doc="$base L=$L E=$E"
        if [ "$L" != "$LABEL_PENDING_HUMAN" ]; then
            local name="${L#"$LABEL_PENDING_HUMAN"/}" urc=0
            who=$(ah_named_user "$name") || urc=$?
            case "$urc" in
                0) doc+=" named=$who" ;;
                2) res=not_account; who=""; doc+=" named=$name:not-account" ;;
                *) res=unknown ;;
            esac
        elif [ "$wl" != "[\"$LABEL_PENDING_HUMAN\"]" ]; then
            res=deferred; doc+=" has-named"
        else
            if [ -z "$gen_res" ]; then
                hand=$(ah_handoff_in "$ev")
                gen_doc=" hand0=$hand"
                # 本条目上没有 → 顺着关联往上找（PR → issue → 父 issue），最多 AA_MAX_DEPTH 层
                local cur_repo="$REPO" cur_num="$n" cur_ij="$ij" cur_pj="$pj" depth=0
                while [ -z "$hand" ] && [ "$depth" -lt "$AA_MAX_DEPTH" ]; do
                    ah_up "$cur_repo" "$cur_num" "$cur_ij" "$cur_pj" || { gen_res=unknown; break; }
                    [ -n "$AH_UP" ] || break
                    depth=$((depth + 1))
                    cur_repo="${AH_UP% *}"; cur_num="${AH_UP#* }"; cur_ij="$AH_UP_JSON"; cur_pj=""
                    lev=$(ah_events_of "$cur_repo" "$cur_num") || { gen_res=unknown; break; }
                    hand=$(ah_handoff_in "$lev")
                    # 每一层的身份和状态都进判定依据：两次之间上游改了作者、关了、换了父 → 不写（代码复审第 4 轮问题 10）
                    gen_doc+=" up$depth=$cur_repo#$cur_num:$(printf '%s' "$cur_ij" | jq -c '{state, author: .user.login, atype: .user.type,
                        pr: (.pull_request != null), parent: .parent_issue_url}'):$hand"
                done
                if [ "$gen_res" = unknown ]; then
                    :
                elif [ -n "$hand" ]; then
                    gen_res=found; gen_who=$(printf '%s' "$hand" | awk '{ print $2 }')
                else
                    # 整条链都没人交给过 agent → 提出者（和新建段同一个判定）
                    AA_RES=unknown; AA_WHO=""; AA_DOC=""; AA_MODE=human
                    aa_resolve "$REPO" "$n" 0
                    gen_doc+=" chain:$(printf '%s' "$AA_DOC" | tr '\n' '|')"
                    case "$AA_RES" in
                        found) gen_res=found; gen_who="$AA_WHO" ;;
                        unknown|gone) gen_res=unknown ;;
                        *) gen_res=no_person ;;
                    esac
                fi
            fi
            doc+="$gen_doc"
            case "$gen_res" in found) who="$gen_who" ;; *) res="$gen_res" ;; esac
        fi
        if [ -z "$res" ]; then
            # 人选已定：已在名单 / 这次等人里已经有人指派或取消指派过 → 不写
            local touched
            touched=$(printf '%s' "$ev" | jq -c --argjson e "$E" --arg w "$(requester_bot_lc "$who")" \
                '[.[] | select(.id > $e and (.event == "assigned" or .event == "unassigned") and (.assignee.login | ascii_downcase) == $w) | .id]')
            doc+=" who=$who touched=$touched"
            if printf '%s' "$ij" | jq -e --arg w "$(requester_bot_lc "$who")" '[.assignees[].login | ascii_downcase] | index($w) != null' >/dev/null; then
                res=present
            elif [ "$touched" != "[]" ]; then
                res=touched
            else
                res=write
            fi
        fi
        printf '%s\037%s\037%s\037%s\037%s\n' "$L" "$res" "$who" "$E" "$doc"
    done < <(printf '%s' "$wl" | jq -r '.[]')
}

ah_bump() {   # <编号> → 新的连续轮数
    ah_set '.pending[$n] = ((.pending[$n] // 0) + 1)' --arg n "$1"
    jq -r --arg n "$1" '.pending[$n]' "$WORK/h.json"
}

# 处理一个条目；返回 0 = 有结论（可以记更新时间），1 = 判不了，2 = 这一轮发过一次请求、其余标签下一轮再判
# 每轮每个条目最多发一次请求：发完以后条目已经变了，剩下的标签要按新情况重判（L41）
ah_item() {   # <编号>
    local n="$1" first second L res who E doc st back unk=0 rc sent=0
    first=$(ah_judge "$n") || return 1
    second=$(ah_judge "$n") || return 1
    if [ "$first" != "$second" ]; then
        aa_log "等人 #$n 写之前重读，判定依据变了或读不到，本轮不写"
        return 1
    fi
    # 任何一个等人标签判不了 → 整条这一轮都不动（不写别的人，也不记）
    if printf '%s\n' "$first" | awk -F'\037' '$2 == "unknown" { bad = 1 } END { exit !bad }'; then
        return 1
    fi
    # 这次详情里已不挂的等人标签：那次等人已结束，记录删掉
    ah_set '.items[$n] //= {updated_at: "", labels: {}}
        | .items[$n].labels |= with_entries(select(.key as $k | $cur | index($k) != null))' \
        --arg n "$n" --argjson cur "$(printf '%s\n' "$first" | cut -d $'\037' -f1 | jq -Rsc 'split("\n") | map(select(length > 0))')"
    while IFS=$'\037' read -r L res who E doc; do
        [ -n "$L" ] || continue
        st=$(jq -r --arg n "$n" --arg l "$L" --argjson e "$E" '.items[$n].labels[$l] | if . != null and .event == $e then .state else "" end' "$WORK/h.json")
        case "$st" in
            sent|sent_unknown)
                # 发过请求、不知道成没成：只看人在不在名单，在 = 不用再发（不据此认定那次请求成功）
                if [ "$st" = sent ]; then aa_log "⚠️ 等人 #${n}（${L}）上次发指派 @$who 后没记下结果，不再重发；可能漏指派"; fi
                if [ "$res" = present ]; then
                    ah_set '.items[$n].labels[$l] += {state: "present", req: "unknown"}' --arg n "$n" --arg l "$L"
                else
                    ah_set '.items[$n].labels[$l].state = "sent_unknown"' --arg n "$n" --arg l "$L"
                fi
                continue ;;
            "") ;;
            deferred) ;;
            *) continue ;;   # 这次等人已有最终结果
        esac
        if [ "$res" != write ]; then
            ah_set '.items[$n].labels[$l] = {event: $e, who: $w, state: $s}' --arg n "$n" --arg l "$L" --argjson e "$E" --arg w "$who" --arg s "$res"
            continue
        fi
        # 先记「已发」并落盘，再发；记不下来就不发（这时还没发过）
        ah_set '.items[$n].labels[$l] = {event: $e, who: $w, state: "sent", at: $t}' --arg n "$n" --arg l "$L" --argjson e "$E" --arg w "$who" --arg t "$(date -u +%FT%TZ)"
        if ! ah_save; then
            aa_log "⚠️ 等人：记录文件 $AH_STATE 写不进去，#$n 本轮不发指派"
            ah_set 'del(.items[$n].labels[$l])' --arg n "$n" --arg l "$L"
            unk=1; break
        fi
        sent=1
        rc=0
        gh_write api -X POST "repos/$REPO/issues/$n/assignees" -f "assignees[]=$who" >/dev/null 2>&1 || rc=$?
        if [ "$rc" != 0 ]; then
            ah_set '.items[$n].labels[$l].state = "sent_unknown"' --arg n "$n" --arg l "$L"
            aa_log "⚠️ 等人 #${n}（${L}）指派 @$who 的请求失败或没有回话，这次等人不再重发；可能漏指派"
            break
        fi
        if back=$(gh api "repos/$REPO/issues/$n" 2>/dev/null) && printf '%s' "$back" | jq -e "$AA_BACK_OK" >/dev/null 2>&1; then
            if printf '%s' "$back" | jq -e --arg w "$(requester_bot_lc "$who")" '[.assignees[].login | ascii_downcase] | index($w) != null' >/dev/null; then
                ah_set '.items[$n].labels[$l].state = "assigned"' --arg n "$n" --arg l "$L"
                aa_log "等人 #${n}（${L}）已指派给 @$who"
            else
                ah_set '.items[$n].labels[$l].state = "unaccepted"' --arg n "$n" --arg l "$L"
                aa_log "等人 #${n}（${L}）要处理的人 @$who 不能被指派（GitHub 没有接受，可能没有仓库权限），这次等人不再重试"
            fi
        else
            ah_set '.items[$n].labels[$l].state = "sent_ok"' --arg n "$n" --arg l "$L"
            aa_log "等人 #${n}（${L}）已发出指派 @${who}，读回失败；这次等人不再重发"
        fi
        break
    done <<< "$first"
    ah_save || true
    [ "$unk" = 0 ] || return 1
    # 发过一次：排在它后面的标签还没看，下一轮重判
    if [ "$sent" = 1 ] && [ "$(printf '%s\n' "$first" | awk -F'\037' -v l="$L" 'found { n++ } $1 == l { found = 1 } END { print n + 0 }')" != 0 ]; then
        return 2
    fi
    return 0
}

aa_waiting() {
    local labels L enc rows items n upd keys tries t rc complete=1
    if [ -f "$AH_STATE" ]; then
        if ! jq -e --argjson final "$AH_FINAL" "$AH_STATE_OK" "$AH_STATE" >/dev/null 2>&1; then
            aa_log "⚠️ 等人：记录文件 $AH_STATE 读不懂，本轮跳过；确认无用后删掉它（删掉后已在等人的条目会按 GitHub 上的现状重新判一次）"
            return 0
        fi
        cp "$AH_STATE" "$WORK/h.json"
    else
        echo '{"items": {}, "pending": {}}' > "$WORK/h.json"
    fi
    POLL_LC=$(requester_bot_lc "$(gh api user --jq .login 2>/dev/null || true)")
    if [ -z "$POLL_LC" ]; then aa_log "等人：读不到轮询账号，本轮跳过"; return 0; fi

    # 仓库里的等人标签（本身 + 点名变体）
    labels=$(ah_pages "repos/$REPO/labels" "$AH_REPO_LABELS_OK") || { aa_log "等人：读仓库标签列表失败，本轮跳过"; return 0; }
    : > "$WORK/hl.jsonl"
    while read -r L; do
        [ -n "$L" ] || continue
        case "$L" in *,*) aa_log "等人：标签「${L}」含逗号，GitHub 按标签筛条目时没法单独查它，跳过"; complete=0; continue ;; esac
        enc=$(jq -rn --arg s "$L" '$s | @uri')
        rows=$(ah_pages "repos/$REPO/issues?state=all&labels=$enc" "$AH_LIST_OK") || { aa_log "等人：读挂着「${L}」的条目列表失败，本轮跳过"; return 0; }
        printf '%s' "$rows" | jq -c --arg l "$L" '.[] | {number, updated_at, label: $l}' >> "$WORK/hl.jsonl"
    done < <(printf '%s' "$labels" | jq -r --arg h "$LABEL_PENDING_HUMAN" "$AA_WAIT_DEF"' .[].name | select(waiting($h))')
    items=$(jq -sc 'group_by(.number) | map({number: .[0].number, updated_at: .[0].updated_at, labels: (map(.label) | sort)})' "$WORK/hl.jsonl")

    while IFS=$'\037' read -r n upd keys; do
        [ -n "$n" ] || continue
        # 更新时间没变、记录里这些标签都有了、上次核对不满 AH_RECHECK_SECS → 没有新情况，不读
        if jq -e --arg n "$n" --arg u "$upd" --argjson k "$keys" --argjson now "$NOW" --argjson gap "$AH_RECHECK_SECS" \
            '.items[$n] as $i | $i != null and $i.updated_at == $u and ($i.labels | keys) == $k
             and (($i.checked_at // 0) | . <= $now and $now - . < $gap)' "$WORK/h.json" >/dev/null; then
            continue
        fi
        tries=$(jq -r --arg n "$n" '.pending[$n] // 0' "$WORK/h.json")
        if [ "$tries" -ge "$AA_SLOW_AFTER" ] && [ $(( (tries - AA_SLOW_AFTER + 1) % AA_SLOW_EVERY )) != 0 ]; then
            ah_bump "$n" >/dev/null; continue
        fi
        rc=0; ah_item "$n" || rc=$?
        if [ "$rc" = 0 ]; then
            ah_set '.items[$n].updated_at = $u | .items[$n].checked_at = $now | del(.pending[$n])' --arg n "$n" --arg u "$upd" --argjson now "$NOW"
        elif [ "$rc" = 2 ]; then
            :   # 这一轮发过一次请求，别的标签留到下一轮按新情况判（不记更新时间，下一轮必读）
        else
            t=$(ah_bump "$n")
            [ "$t" != "$AA_SLOW_AFTER" ] || aa_log "⚠️ 等人 #$n 已连续 $t 轮判不了要处理的人，改为每 $AA_SLOW_EVERY 轮重试一次；不会放弃"
        fi
    done < <(printf '%s' "$items" | jq -r '.[] | "\(.number)\u001f\(.updated_at)\u001f\(.labels | tojson)"')

    # 不再等人的条目：只有每个列表都完整读到时才删
    if [ "$complete" = 1 ]; then
        ah_set '($items | map(.number | tostring)) as $live
            | .items |= with_entries(select(.key as $k | $live | index($k) != null))
            | .pending |= with_entries(select(.key as $k | $live | index($k) != null))' --argjson items "$items"
    fi
    ah_save || aa_log "⚠️ 等人：记录文件 $AH_STATE 写不进去"
}

auto_assign_enabled && aa_new_items
auto_assign_human_enabled && aa_waiting
exit 0

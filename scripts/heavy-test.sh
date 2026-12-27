#!/usr/bin/env bash
# 重测试排队（GitHub#343）：同一个系统账号下，同一时间只放行有限的几套「重测试」，默认一套
# （项目配置 HEAVY_TEST_SLOTS，GitHub#931；派工时经环境变量 CAVIL_HEAVY_SLOTS 传进来）。
#
# 用法：
#   bash scripts/heavy-test.sh -- <命令…>     排队 → 轮到了再跑 → 原样返回命令的退出码
#        前面可加 --id-file <文件>：登记后把本次运行的编号写进去（拿去 --stop，不用从列表里猜）
#   bash scripts/heavy-test.sh --list         列出登记着的运行（谁在排队、谁在跑）
#   bash scripts/heavy-test.sh --stop <编号>  停掉一套（--list 第一列的编号）
#
# 怎么保证不超过上限（Linux + cgroup v2 + systemd 用户实例）：
#   1. 外层先用 systemd-run --user --scope 给这次运行建一个进程分组，自己的内层进到分组里；
#   2. 内层确认自己在分组里之后才登记（排队中），所以「有记录」一定意味着「分组存在过」；
#   3. 拿到排队锁后，数「运行中」、分组还没确认消失的有几套；比上限少才把自己改成「运行中」，
#      然后就放掉排队锁，让下一个排队的来数。数和改在同一把锁里，两套不会同时看上同一个空位。
#      上限取自己和每套在跑的里最小的那个：填 1 的项目在跑时谁都进不来，它自己也等到机器空出来；
#   4. 测试结束后内层把自己的分组整个停掉——留下的后台子进程一起结束。
# 谁先轮到（GitHub#947）：优先级高的先，同一档先登记的先；只有排第一的才去数空位，它放不进时后面的都等。
# 登记时发号，排队时每秒读一次最新优先级（daemon 写在项目状态目录）。规则和实现都在 _heavy.sh。
#
# 放行依据是「分组空了」，不是「谁还拿着锁」：包装命令被强杀、被测程序关掉继承来的文件、
# 子进程脱离进程组，都逃不出分组，分组不空就不放行。
#
# 条目归属：worker 的环境里带着 CAVIL_HEAVY_ITEM / _GEN / _LAUNCH / _STATE_DIR（派工时给的）。
# 登记和启动前各核对一次「条目的代数没变、起我的那个 worker 还在」，核对和写记录在条目锁里做，
# 和 cleanup-issue.sh 的「代数加一 + 停本条目的分组 + 删工作树」互斥。人手动跑（没有这些变量）
# 跳过条目核对，只排队。
#
# 其余环境（macOS、没有 systemd 用户实例）：只排队包装命令本身，不建分组、不清理，始终一次一套；先后规则相同，
# 排队期间的记录放在单独的目录（heavy-test/waiting/）。
# 「不支持」必须是当场看得见的事实；用户实例在、只是这一次没问到，算「不知道」——不跑，不降级。
set -euo pipefail

SELF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")"
SCRIPT_DIR="$(dirname "$SELF")"
# shellcheck source=_names.sh
source "$SCRIPT_DIR/_names.sh"
# shellcheck source=_heavy.sh
source "$SCRIPT_DIR/_heavy.sh"

RUNS="$CAVIL_HEAVY_TEST_RUNS"
WAITING="$CAVIL_HEAVY_TEST_WAITING"
QUEUE_LOCK="$CAVIL_HEAVY_TEST_LOCK"
SCOPED=1            # 0 = 这台机器没有进程分组
REC_DIR="$RUNS"     # 本次运行的记录放哪个目录；没有进程分组时改成 WAITING
RC_DIR="$CAVIL_STATE_HOME/heavy-test/rc"
WAIT_LIMIT="${CAVIL_HEAVY_LOCK_WAIT:-0}"
[[ "$WAIT_LIMIT" =~ ^[0-9]+$ ]] || WAIT_LIMIT=0
PRINT_EVERY="${CAVIL_HEAVY_PRINT_SECS:-30}"
[[ "$PRINT_EVERY" =~ ^[1-9][0-9]*$ ]] || PRINT_EVERY=30

# 本次运行的上限。不合规按 1，并说一声（只在外层说一次）
SLOTS="${CAVIL_HEAVY_SLOTS:-1}"; SLOTS_BAD=""
heavy_slots_valid "$SLOTS" || { SLOTS_BAD="$SLOTS"; SLOTS=1; }

say() { printf '[heavy-test] %s\n' "$*" >&2; }

usage() {
    cat >&2 <<'EOF'
用法：
  heavy-test.sh [--id-file <文件>] -- <命令…>
                                排队跑一套重测试；--id-file：登记后把本次运行的编号写进这个文件
  heavy-test.sh --list          列出登记着的运行
  heavy-test.sh --stop <编号>   停掉一套
EOF
    exit 2
}

fmt_age() {   # <开始的秒数>
    local s=$(( $(date +%s) - $1 ))
    [ "$s" -ge 0 ] || s=0
    if [ "$s" -ge 60 ]; then printf '%d 分 %d 秒' $((s / 60)) $((s % 60)); else printf '%d 秒' "$s"; fi
}

describe_run() {   # 刚用 heavy_run_load 读过的那条记录 → 「项目 #条目（命令）」
    printf '%s%s（%s）' "${HR_PROJECT:-手动运行}" "${HR_ITEM:+ #$HR_ITEM}" "$HR_CMD"
}

# ── 查看 / 手动停 ──
list_row() {   # <目录> <编号> <状态词> <分组状态> [顺位说明]：打印一条读得到的记录
    local rc=0 prio
    heavy_run_load "$1/$2" || rc=$?
    [ "$rc" = 0 ] || return 0             # 排好序之后刚结束 / 刚被改坏：这一次不列
    heavy_run_priority; prio="$(heavy_priority_text "$HP_PRIORITY")"
    printf '%s  %s  分组:%s  %s  已 %s  %s%s%s\n' "$2" "$3" "$4" "$(describe_run)" "$(fmt_age "$HR_SINCE")" \
        "$prio" "${5:+  $5}" "$([ "$HR_SLOTS" = 1 ] || printf '  上限 %s 套' "$HR_SLOTS")"
}

# 在跑的在前，排队的按顺位
cmd_list() {
    local dir id n=0 pos scope known note
    for dir in "$RUNS" "$WAITING"; do
        known=1; heavy_queue_scan "$dir" || known=0
        if [ "$known" = 0 ]; then
            echo "列不出 $dir 或 ${CAVIL_HEAVY_TEST_ORDER}：现在不知道谁排在前面，也不会放行任何一套"
            n=$((n + 1)); continue
        fi
        scope_of() { if [ "$dir" = "$RUNS" ]; then heavy_scope_state "$(heavy_unit_name "$1")"; else printf '无'; fi; }
        for id in "${HQ_RUNNING[@]}"; do list_row "$dir" "$id" running "$(scope_of "$id")"; n=$((n + 1)); done
        pos=0
        for id in "${HQ_IDS[@]}"; do
            pos=$((pos + 1)); note="排第 $pos"
            [ "${HQ_PRIO[$id]}" != unknown ] || note="${note}，读到之前它不开跑，后面的都在等它"
            list_row "$dir" "$id" queued "$(scope_of "$id")" "$note"; n=$((n + 1))
        done
        for id in "${HQ_STOPPED[@]}"; do list_row "$dir" "$id" queued "$(scope_of "$id")" "已暂停，暂不参与排队"; n=$((n + 1)); done
        for id in "${HQ_DEAD[@]}"; do list_row "$dir" "$id" queued "$(scope_of "$id")" "等待进程已不在，不参与排队"; n=$((n + 1)); done
        for id in "${HQ_BAD[@]}"; do
            printf '%s  读不到  分组:%s  这条运行记录读不出来或内容不认识：%s\n' "$id" "$(scope_of "$id")" "$dir/$id"
            n=$((n + 1))
        done
    done
    [ "$n" -gt 0 ] || echo "没有登记着的重测试"
}

# 停掉没有进程分组的机器上的一个排队者：结束它的等待进程，确认不在了才删记录。
# 已经开跑的不在这个目录里（开跑时就删了记录），所以这里碰不到正在跑的测试。
stop_waiting() {   # <编号>
    local f="$WAITING/$1" pid start i rc=0
    heavy_run_load "$f" || rc=$?
    [ "$rc" != 1 ] || { say "没有这条运行记录：$1"; exit 1; }
    [ "$rc" = 0 ] || { say "这条记录读不出来或内容不认识，不知道该停哪个进程：${f}（确认那套已经不在排队后，删掉这个文件）"; exit 1; }
    pid="$HR_PID"; start="$HR_PSTART"
    for ((i = 0; i < 50; i++)); do
        heavy_procs_scan "$pid" || { say "没能查到进程 $pid 还在不在，什么都没停，记录保留"; exit 1; }
        heavy_proc_judge "$pid" "$start"
        if [ "$HP_RES" = gone ]; then rm -f "$f"; echo "已停：$1"; return 0; fi
        if [ "$i" = 0 ]; then
            # 先冻住再看记录还在不在：刚好轮到它开跑时，它自己已经删了记录，那就放开它、不停
            kill -STOP "$pid" 2>/dev/null || true
            if [ ! -e "$f" ]; then
                kill -CONT "$pid" 2>/dev/null || true
                if heavy_absent "$f"; then say "它刚刚轮到、已经开跑：$1"
                else say "读不到它的记录，没法确认它是不是已经开跑，没有停：$f"; fi
                exit 1
            fi
            kill -TERM "$pid" 2>/dev/null || true; kill -CONT "$pid" 2>/dev/null || true
        fi
        sleep 0.2
    done
    say "进程 $pid 还没结束，记录保留"
    exit 1
}

cmd_stop() {
    local id="${1:-}" f unit
    heavy_is_run_id "$id" || { say "编号不对：要 --list 第一列那串 32 位字符"; exit 2; }
    f="$RUNS/$id"
    if heavy_absent "$f"; then stop_waiting "$id"; return 0; fi
    # 分组名由编号决定，不从记录里读：记录读不出来时也照样能按编号停
    unit="$(heavy_unit_name "$id")"
    if heavy_stop_unit "$unit" 30; then
        rm -f "$f"
        echo "已停：$id"
    else
        say "没能确认 $unit 已停（现在：$(heavy_scope_state "$unit")），记录保留"
        exit 1
    fi
}

# ── 条目归属 ──
ITEM="${CAVIL_HEAVY_ITEM:-}"; GEN="${CAVIL_HEAVY_GEN:-}"
LAUNCH="${CAVIL_HEAVY_LAUNCH:-}"; SDIR="${CAVIL_HEAVY_STATE_DIR:-}"
# 归属要么完整、要么完全没有。四个变量一个都没给 = 人手动跑；给了就必须都合规——只给了一部分、
# 或者值不对，不能悄悄当成手动运行（那等于把一套有主的测试变成没人管的），直接不跑。
OWNER_BAD=0
if [ -n "$ITEM$GEN$LAUNCH$SDIR" ]; then
    [[ "$ITEM" =~ ^[0-9]+$ && "$GEN" =~ ^[0-9]+$ && "$SDIR" == /* ]] || OWNER_BAD=1
    [[ -z "$LAUNCH" || "$LAUNCH" =~ ^[0-9a-f]{32}$ ]] || OWNER_BAD=1
fi

# 这次运行还能不能继续。返回 0 = 可以；1 = 不行（原因已打印）。必须在条目锁里调。
item_check() {
    local g ls
    if ! g="$(heavy_gen_read "$SDIR" "$ITEM")"; then
        say "读不到条目 #$ITEM 的清理记录（${SDIR}），不启动"
        return 1
    fi
    if [ "$g" != "$GEN" ]; then
        say "条目 #$ITEM 在这个 worker 启动之后已被清理过（第 $GEN 代 → 现在第 $g 代），不启动"
        return 1
    fi
    [ -n "$LAUNCH" ] || return 0
    ls="$(heavy_launch_state "$SDIR" "$LAUNCH")"
    case "$ls" in
        alive|unidentified) return 0 ;;
        ended) say "起这套测试的 worker 已经结束，不启动"; return 1 ;;
        none) say "找不到起这套测试的那次 worker 启动的记录，不启动"; return 1 ;;
        *) say "读不到起这套测试的 worker 是否还在，不启动"; return 1 ;;
    esac
}

# 在条目锁（共享）里跑一个函数；手动运行没有条目，直接跑。
with_item_lock() {
    local fd rc=0
    if [ -z "$ITEM" ]; then "$@"; return $?; fi
    mkdir -p "$SDIR/item-locks"
    exec {fd}<>"$(heavy_item_lock_path "$SDIR" "$ITEM")"
    if ! flock -s -w 60 "$fd"; then
        exec {fd}>&-
        say "等条目 #$ITEM 的锁超过 60 秒（正在派工或清理），不启动"
        return 1
    fi
    "$@" || rc=$?
    exec {fd}>&-
    return "$rc"
}

# ── 登记 ──
RUN_ID=""; REC=""; TICKET=""; PRIO=unknown; QUEUED_AT=""; PSTART=""

# 本次运行的记录里固定不变的那些内容
init_record() {   # <命令…>
    UNIT="$(heavy_unit_name "$RUN_ID")"; REC="$REC_DIR/$RUN_ID"
    SINCE="$(date +%s)"; CMD_TEXT="$*"; CMD_TEXT="${CMD_TEXT//$'\n'/ }"
    PROJECT_TEXT="${CAVIL_HEAVY_PROJECT:-}"; PROJECT_TEXT="${PROJECT_TEXT//$'\n'/ }"
    if heavy_procs_scan; then PSTART="${HP_STARTS[$$]:-}"; fi      # 读不到就不写这一行：只按进程号判断
}

owner_ok() {
    [ "$OWNER_BAD" = 1 ] || return 0
    say "环境里的条目归属不完整或不合规（条目号、代数、项目状态目录、启动编号要么都不给，要么都对），不跑"
    return 1
}

write_record() {   # <状态>。写不进 → 非 0，原来的记录不动
    local tmp="$REC.tmp.$$" text
    printf -v text '%s\n' "state=$1" "unit=$UNIT" "statedir=$SDIR" "project=$PROJECT_TEXT" "item=$ITEM" "gen=$GEN" \
        "launch=$LAUNCH" "pid=$$" "since=$SINCE" "cmd=$CMD_TEXT" "slots=$SLOTS" "queued_at=$QUEUED_AT" "priority=$PRIO"
    [ -z "$PSTART" ] || text="${text}pstart=$PSTART"$'\n'
    if { printf '%s' "$text" > "$tmp"; } 2>/dev/null && mv -f "$tmp" "$REC" 2>/dev/null; then return 0; fi
    rm -f "$tmp" 2>/dev/null || true
    return 1
}
# 写完用读的那一方的规则读一遍：写出去的记录必须是别人认得的，否则它会被当成「读不到」挡住所有人
write_record_checked() {   # <状态>
    if write_record "$1" && heavy_run_load "$REC"; then return 0; fi
    say "写不进运行记录，或写出的记录没通过自己的核对，不跑：$REC"
    return 1
}
# 不排了 / 跑不成了：记录和号一起拿掉（号拿不掉也没关系，下一套登记时会清）
drop_record() { rm -f "$REC" "$CAVIL_HEAVY_TEST_ORDER/$TICKET.$RUN_ID" 2>/dev/null || true; }

# 最新的优先级 → PRIO。读不到就沿用已有的，不当成「没标」
read_priority() {
    if [ -z "$ITEM" ]; then PRIO=none
    elif heavy_priority_lookup "$SDIR" "$ITEM"; then PRIO="$HP_PRIORITY"
    fi
}

# 登记成排队中：在登记锁里发号、写记录。返回 70 = 没能登记（没入队，不占次序）
register() {
    local fd rc=0
    PRIO="${CAVIL_HEAVY_PRIORITY:-unknown}"      # 派工时的值，只在读不到最新值时用
    heavy_priority_valid "$PRIO" || PRIO=unknown
    read_priority
    if ! { mkdir -p "$REC_DIR" "${CAVIL_HEAVY_TEST_REGISTER_LOCK%/*}" && exec {fd}<>"$CAVIL_HEAVY_TEST_REGISTER_LOCK"; } 2>/dev/null; then
        say "打不开登记锁 ${CAVIL_HEAVY_TEST_REGISTER_LOCK}，没有登记，不跑"
        return 70
    fi
    if ! flock -w 60 "$fd"; then
        say "等登记锁超过 60 秒，没有登记，不跑"; rc=70
    elif ! heavy_ticket_take "$RUN_ID"; then
        say "列不出或写不进排队目录（${CAVIL_HEAVY_TEST_ORDER%/*} 下的 order、runs、waiting），定不了先后：没有登记，不跑"
        TICKET="$HEAVY_TICKET"; rc=70
    else
        TICKET="$HEAVY_TICKET"; QUEUED_AT="$(date +%s)"
        write_record_checked queued || { drop_record; rc=70; }
    fi
    exec {fd}>&-
    [ "$rc" = 0 ] || return "$rc"
    # 调用方要的话，把本次运行的编号写给它（之后可以拿去 --stop，不用从全账号的列表里猜）
    [ -z "${ID_FILE:-}" ] || printf '%s\n' "$RUN_ID" > "$ID_FILE" 2>/dev/null || true
}

register_queued() { item_check_if_item || return 1; register; }
mark_running() { item_check_if_item && write_record_checked running; }
item_check_if_item() { [ -z "$ITEM" ] || item_check; }

# ── 排队 ──
# 每秒一次：优先级变了就改自己的记录（别人按记录排），号被人删了就按原号补回
keep_place() {
    local old="$PRIO" t="$CAVIL_HEAVY_TEST_ORDER/$TICKET.$RUN_ID"
    read_priority
    # 写不进就先不换，下一秒再试：自己心里的档位必须和别人在记录里看到的一样
    [ "$PRIO" = "$old" ] || write_record queued || PRIO="$old"
    [ -e "$t" ] || { mkdir -p "$CAVIL_HEAVY_TEST_ORDER" && heavy_ticket_write "$TICKET" "$RUN_ID"; } 2>/dev/null || true
}

scan() { heavy_queue_scan "$REC_DIR" "$RUN_ID" "$PRIO" "$TICKET"; }

# 轮到自己了吗：排第一，而且知道自己是第几档
my_turn() { scan && [ "${HQ_IDS[0]}" = "$RUN_ID" ] && [ "$PRIO" != unknown ]; }

# 有没有空位（接在 my_turn / scan 后面用）
has_room() {
    local id
    if [ "$SCOPED" = 1 ]; then others_running; [ "${#BLOCKERS[@]}" -lt "$LIMIT" ]; return; fi
    # 没有进程分组：在跑的那一套一直拿着排队锁，拿得到锁就是空位。读不到的记录说不清是谁，不放行
    for id in "${HQ_DEAD[@]}"; do rm -f "$REC_DIR/$id"; done
    [ "${#HQ_BAD[@]}" = 0 ]
}

# 还在跑的别的运行（接在 scan 后面用）：分组确认消失的顺手删记录，其余的列进 BLOCKERS；
# LIMIT = 此刻的上限（自己和它们里最小的）。
others_running() {
    local id
    BLOCKERS=(); LIMIT="$SLOTS"
    # 明确写着「排队中」的不挡人；它的等待进程已经不在时查一下分组，只为了删记录
    for id in "${HQ_DEAD[@]}"; do
        [ "$(heavy_scope_state "$(heavy_unit_name "$id")")" != gone ] || rm -f "$RUNS/$id"
    done
    # 读不到 / 不认识的也挡——不知道它是不是在跑、它的上限是几，按在跑、上限 1 算。
    # 不管记录读没读到，分组名都由文件名决定；分组确认消失 = 这条运行了结了
    for id in "${HQ_BAD[@]}"; do
        if [ "$(heavy_scope_state "$(heavy_unit_name "$id")")" = gone ]; then rm -f "$RUNS/$id"
        else BLOCKERS+=("$RUNS/$id"); LIMIT=1; fi
    done
    for id in "${HQ_RUNNING[@]}"; do
        if [ "$(heavy_scope_state "$(heavy_unit_name "$id")")" = gone ]; then rm -f "$RUNS/$id"; continue; fi
        BLOCKERS+=("$RUNS/$id")
        [ "${HQ_SLOTS[$id]}" -ge "$LIMIT" ] || LIMIT="${HQ_SLOTS[$id]}"
    done
}

# 自己排第几、排在最前面的是谁（接在 scan 后面用）
print_place() {
    local pos=1 id first="${HQ_IDS[0]}" rc=0
    for id in "${HQ_IDS[@]}"; do [ "$id" != "$RUN_ID" ] || break; pos=$((pos + 1)); done
    if [ "$first" != "$RUN_ID" ]; then heavy_run_load "$REC_DIR/$first" || rc=$?; fi
    if [ "$first" = "$RUN_ID" ] || [ "$rc" != 0 ]; then say "  自己是 $(heavy_priority_text "$PRIO")，排第 $pos"
    else
        say "  自己是 $(heavy_priority_text "$PRIO")，排第 ${pos}；最前面是 $(describe_run)（$(heavy_priority_text "${HQ_PRIO[$first]}")）"
        if [ "${HQ_PRIO[$first]}" = unknown ]; then
            say "  ⚠️ 最前面那套的优先级读不到，读到之前它不开跑，后面的都在等它：$(heavy_priority_file "$HR_STATEDIR")"
            say "  daemon 下一次完整检查会重写这个文件；不想等就用 --stop $first 停掉它"
        fi
    fi
    [ "$PRIO" != unknown ] || say "  ⚠️ 自己的优先级读不到，读到之前不开跑，排在后面的也在等：$(heavy_priority_file "$SDIR")（daemon 下一次完整检查会重写它；不想等就 --stop ${RUN_ID}）"
}

print_waiting() {
    local f any=0 rc id
    if ! scan; then
        say "排队中：列不出 $REC_DIR 或 ${CAVIL_HEAVY_TEST_ORDER}，不知道谁排在前面，谁都不放行"
        return 0
    fi
    if [ "$SCOPED" = 0 ]; then
        for id in "${HQ_BAD[@]}"; do say "排队中：有一条排队记录读不出来或内容不认识，谁都不放行：$REC_DIR/${id}（确认那套已经不在排队后，删掉这个文件）"; done
        say "排队中：另一套重测试正在运行"
        print_place
        return 0
    fi
    others_running
    for f in "${BLOCKERS[@]}"; do
        rc=0; heavy_run_load "$f" || rc=$?
        if [ "$rc" = 0 ]; then
            say "排队中：上一套重测试 $(describe_run) 还有进程在运行，已 $(fmt_age "$HR_SINCE")"
        elif [ "$rc" = 2 ]; then
            say "排队中：有一条运行记录读不出来或内容不认识，它的进程分组还在（或查不清），没法确认它没在跑：$f"
            say "  确认那套测试的去向后用 --stop ${f##*/} 停掉它；它的分组消失后这里会自动放行"
        fi
        any=1
    done
    [ "$any" = 1 ] || say "排队中：还没轮到，或另一套重测试正在检查、收尾"
    if [ "$any" = 1 ] && [ "$SLOTS" -gt 1 ]; then
        if [ "${#BLOCKERS[@]}" -lt "$LIMIT" ]; then say "  在跑 ${#BLOCKERS[@]} 套，没到上限 $LIMIT 套：前面还有别的重测试在等"
        else say "  在跑 ${#BLOCKERS[@]} 套，此刻的上限是 $LIMIT 套（自己填的是 ${SLOTS}，取各套里最小的）"; fi
    fi
    print_place
}

give_up_waiting() {
    say "排队超过 ${WAIT_LIMIT} 秒，放弃"
    print_waiting
    drop_record
    finish 75
}

finish() {   # <退出码>：把退出码留给外层（没有进程分组时没有外层），然后退出
    [ "$SCOPED" = 0 ] || printf '%s' "$1" > "$RC_DIR/$RUN_ID.rc" 2>/dev/null || true
    exit "$1"
}

tick_wait() {   # 排队的每一秒：到上限就放弃，到点就打印在等谁
    if [ "$WAIT_LIMIT" -gt 0 ] && [ "$WAITED" -ge "$WAIT_LIMIT" ]; then give_up_waiting; fi
    if [ $((WAITED % PRINT_EVERY)) -eq 0 ]; then print_waiting; fi
    WAITED=$((WAITED + 1))
}

# 等到轮到自己、也有空位，拿着排队锁返回（描述符在 QFD）。
# 先不拿锁看一遍，像是能开始了才去拿：等空位的时候不拿着锁，被冻住也不会把锁一起带走；拿到后全部重算。
wait_for_turn() {
    exec {QFD}<>"$QUEUE_LOCK"
    WAITED=0; WAITED_PART=10
    while :; do
        keep_place
        if my_turn && has_room; then
            # 只试一下，不停在 flock 里等：停在里面时被冻住，那个 flock 子进程仍会替它拿到锁，所有人都被挡住
            if flock -n "$QFD"; then
                if my_turn && has_room; then return 0; fi
                flock -u "$QFD"
            fi
        fi
        # 凑满一秒才算一次：到上限、到点打印都按秒数
        if [ "$WAITED_PART" -ge 10 ]; then WAITED_PART=0; tick_wait; fi
        # 排第二的看得勤些：前面那套一开跑，它马上接上（还有空位时），不白等一秒。它不查 systemd，多看几眼不贵
        if [ "${HQ_IDS[1]:-}" = "$RUN_ID" ]; then sleep 0.3; WAITED_PART=$((WAITED_PART + 3))
        else sleep 1; WAITED_PART=10; fi
    done
}

# ── 内层：已经在自己的分组里 ──
run_inner() {
    local cg cur rc=0
    mkdir -p "$RUNS" "$RC_DIR"
    : > "$RC_DIR/$RUN_ID.entered"
    init_record "$@"
    owner_ok || finish 76

    # 1. 不在预期的分组里就不登记：记录只能由分组里的进程写
    cg="${CAVIL_HEAVY_CGROUP_OVERRIDE:-$(cat /proc/self/cgroup 2>/dev/null || true)}"
    cg="${cg%%$'\n'*}"; cur="${cg##*/}"
    if [ "$cur" != "$UNIT" ]; then
        say "不在预期的进程分组里（期望 ${UNIT}，实际 ${cur:-读不到}），不登记、不跑"
        finish 70
    fi

    # 2. 登记成排队中（条目锁里核对代数，再在登记锁里发号）
    with_item_lock register_queued || rc=$?
    case "$rc" in 0) ;; 70) finish 70 ;; *) finish 76 ;; esac

    # 3. 排到第一、在跑的又比上限少（上限 1 = 前面的分组全部确认消失）才往下
    wait_for_turn

    # 4. 再核对一次，改成运行中；记录已经占住名额，排队锁就放掉，让下一个来数
    if ! with_item_lock mark_running; then drop_record; finish 76; fi
    exec {QFD}>&-

    # 5. 跑。版本租约的描述符不传给被测命令：放行只看分组，不看谁拿着锁
    (
        if [[ "${CODING_AGENT_RELEASE_LEASE_FD:-}" =~ ^[0-9]+$ ]]; then
            eval "exec ${CODING_AGENT_RELEASE_LEASE_FD}>&-" 2>/dev/null || true
        fi
        exec "$@"
    ) || rc=$?

    # 6. 收尾：先留下退出码，再把自己的分组整个停掉（连同留下的后台子进程）。
    #    记录不在这里删——分组没空之前它得挡着下一套；分组空了谁看到谁删。
    printf '%s' "$rc" > "$RC_DIR/$RUN_ID.rc"
    systemctl --user stop --no-block "$UNIT" >/dev/null 2>&1 || exit "$rc"
    sleep 30 || true
    exit "$rc"
}

# ── 外层 ──
# 这台机器能不能用进程分组：
#   full        能（Linux + cgroup v2 + systemd 用户实例应答了）
#   unsupported 明确不能：不是 Linux / 不是 cgroup v2 / 没装 systemd-run 或 systemctl / 这个账号
#               根本没有 systemd 用户实例（它的 socket 不存在）——这些都是当场看得见的事实
#   unknown     看起来应该能，但这一次问用户实例没问到。**不能**当成 unsupported：那会跳过对
#               已有分组的检查，上一套还在跑也照样开始
heavy_platform() {
    case "${CAVIL_HEAVY_MODE:-}" in full) echo full; return 0 ;; degraded) echo unsupported; return 0 ;; esac
    if [ "${CAVIL_HEAVY_MODE:-}" != probe ]; then      # probe：测试用，跳过下面这些看机器的判断，只做最后那次询问
        [ "$(uname -s)" = Linux ] && [ -f /sys/fs/cgroup/cgroup.controllers ] || { echo unsupported; return 0; }
        command -v systemd-run >/dev/null 2>&1 && command -v systemctl >/dev/null 2>&1 || { echo unsupported; return 0; }
        [ -S "${XDG_RUNTIME_DIR:-/run/user/$(id -u)}/systemd/private" ] || { echo unsupported; return 0; }
    fi
    if systemctl --user show-environment >/dev/null 2>&1; then echo full; else echo unknown; fi
}

# 登记着的运行有没有（不管状态）。有 = 这台机器上有人在用进程分组跑测试。列不出 = 不能当没有。
any_run_records() {
    local f
    heavy_dir_listable "$RUNS" || return 0
    for f in "$RUNS"/*; do
        [ -f "$f" ] && heavy_is_run_id "${f##*/}" && return 0
    done
    return 1
}

# 降级模式看不了分组。只要还有登记着的运行，就没法确认它们已经结束——不跑，而不是当它们不存在
refuse_if_records() {
    any_run_records || return 0
    say "这台机器上还有登记着的重测试（或列不出登记目录，${RUNS}），而现在用不了进程分组，没法确认它们已经结束：不跑"
    say "确认它们都已结束后删掉那些记录，再重试"
    exit 70
}

new_run_id() {
    local id
    id="$(tr -d '-' < /proc/sys/kernel/random/uuid 2>/dev/null)" || id=""
    [ -n "$id" ] || id="$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"      # macOS 没有 /proc
    heavy_is_run_id "$id" || { say "生成不了运行编号，不跑"; exit 70; }
    printf '%s' "$id"
}

run_degraded() {
    local rc=0
    refuse_if_records
    say "这台机器没有可用的 systemd 用户实例（或不是 Linux / cgroup v2）：只排队这条命令本身，不管它留下的后台进程"
    [ "$SLOTS" = 1 ] || say "没有进程分组就数不清有几套在跑：同时跑 $SLOTS 套的设置在这里不起作用，仍然一次一套"
    SCOPED=0; REC_DIR="$WAITING"
    RUN_ID="$(new_run_id)"
    init_record "$@"
    owner_ok || exit 76
    register || exit 70
    wait_for_turn
    drop_record          # 不排了；从这里起由排队锁表示「有一套在跑」，整个测试期间都拿着
    # 拿到锁不等于没人在跑：用进程分组的运行开跑后就放锁，等锁期间可能有一套登记进来了
    refuse_if_records
    "$@" {QFD}>&- || rc=$?
    exit "$rc"
}

run_outer() {
    local props=(-p TimeoutStopSec=10s) p child rc=0 i
    RUN_ID="$(new_run_id)"
    UNIT="$(heavy_unit_name "$RUN_ID")"
    mkdir -p "$RUNS" "$RC_DIR"
    for p in ${CAVIL_HEAVY_SCOPE_PROPERTIES:-}; do props+=(-p "$p"); done

    # 被叫停（worker 的命令超时、人按 Ctrl-C）：把整个分组停掉，不留孤儿
    trap 'systemctl --user stop "$UNIT" >/dev/null 2>&1 || true; wait "$child" 2>/dev/null || true; rm -f "$RC_DIR/$RUN_ID".*; exit 143' TERM INT HUP

    systemd-run --user --scope --quiet --collect --unit="$UNIT" "${props[@]}" -- \
        env ID_FILE="${ID_FILE:-}" bash "$SELF" --inner "$RUN_ID" -- "$@" <&0 &
    child=$!
    wait "$child" || rc=$?
    trap - TERM INT HUP

    if [ ! -e "$RC_DIR/$RUN_ID.entered" ]; then
        say "建不出这次运行的进程分组（systemd-run 退出码 ${rc}），没有跑命令"
        exit 70
    fi
    if [ -s "$RC_DIR/$RUN_ID.rc" ]; then rc="$(cat "$RC_DIR/$RUN_ID.rc")"; fi
    # 分组确认消失了就把记录删掉；没消失（还有进程 / 查不清）就留着，让它继续挡着下一套
    for ((i = 0; i < 100; i++)); do
        if [ "$(heavy_scope_state "$UNIT")" = gone ]; then rm -f "$RUNS/$RUN_ID"; break; fi
        sleep 0.2
    done
    rm -f "$RC_DIR/$RUN_ID".*
    exit "$rc"
}

INNER=0
case "${1:-}" in
    --list) cmd_list; exit 0 ;;
    --stop) cmd_stop "${2:-}"; exit 0 ;;
    --inner) INNER=1; RUN_ID="${2:-}"; shift 2; heavy_is_run_id "$RUN_ID" || usage ;;
    --id-file) ID_FILE="${2:-}"; [ -n "$ID_FILE" ] || usage; shift 2 ;;
    --) ;;
    *) usage ;;
esac
[ "${1:-}" = "--" ] || usage
shift
[ $# -gt 0 ] || usage

if [ "$INNER" = 1 ]; then run_inner "$@"; fi
[ -z "$SLOTS_BAD" ] || say "同时跑几套的设置要写 1 到 99 的整数，现在是「${SLOTS_BAD}」：按 1 套算"
case "$(heavy_platform)" in
    full) run_outer "$@" ;;
    unsupported) run_degraded "$@" ;;
    *)
        say "这一次没能问到 systemd 用户实例，没法确认上一套重测试是否已经结束：不跑（稍后重试）"
        exit 70 ;;
esac

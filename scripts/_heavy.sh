#!/usr/bin/env bash
# 重测试排队与遗留测试清理的公共判断（GitHub#343）。
#
# scripts/heavy-test.sh（worker 在会话里跑，不加载项目配置）和 _lib.sh（daemon 的派工、清理、
# 每轮检查）都 source 这一份：分组状态怎么读、条目代数怎么读、「起这套测试的 worker 还在不在」
# 怎么判，只写在这里。只定义函数，不做任何 I/O。
#
# 三条规则贯穿所有函数：
#   - 只认明确的状态词。查询失败、空输出、不认识的词一律是「不知道」（unknown），
#     调用方拿到 unknown 时不删记录、不放行、不停进程、不删工作树。
#   - 「分组不存在」才算这次运行结束：运行记录只能由已经在自己分组里的进程写，所以有记录
#     就一定有过分组；分组没了 = 这次运行一个进程都不剩，也不会再启动。
#   - 进程身份 = 进程号 + 启动时间。只比进程号会把复用了同一个号的别的进程当成原来那个。

# ── Heavy tests one at a time, and stopping an item's tests when it ends: rules moved from the root AGENTS.md (GitHub#658); read before changing ──
# Heavy tests one at a time, and stopping an item's tests when it ends (GitHub#343:
# `HEAVY_TEST_COMMANDS`; `scripts/heavy-test.sh` — the queue wrapper a worker runs in its session;
# `scripts/_heavy.sh` — the one implementation of "scope state", "item generation" and "is the worker
# that started this test still there", sourced by both the wrapper and `_lib.sh`; `heavy_*` /
# `item_lock_reexec` in `_lib.sh`; the item lock at the top of the three dispatch scripts and
# `cleanup-issue.sh`; step 0c in `agent-poll.sh`; `prompts/heavy-test.md`; the commands in
# `docs/operations{,.zh}.md` behind `<!-- heavy-test-ops:begin -->`) → `tests/heavy-test.test.sh`
# (~2.5 min; the real wrapper, the real dispatch / cleanup scripts, real tmux on a private socket, a
# stand-in for systemd) plus `tests/heavy-test-systemd.test.sh` (~20 s; real `systemd-run --user
# --scope`, not in CI). The next run is let through when the previous run's scope is empty, not by who
# holds a lock (since GitHub#931 the queue lock is held only while counting and marking the own record
# "running", never while the test runs; how many may run is the smallest `slots` among the run that asks
# and the runs in progress, default 1): a run record can only be written by a process already inside its own scope, so "scope
# not found" proves that run will never start; the command under test inherits no lock descriptor.
# Scope state is read from explicit words only — a failed query, empty output or an unknown word
# counts as still running (no record removed, nothing let through, nothing stopped, no worktree
# removed). Dispatch and cleanup each re-run themselves under the item lock (`flock -o`: the flock
# process holds the lock and does not pass the descriptor on — otherwise it leaks through a freshly
# started tmux server into the worker, and the lock is held for as long as the worker lives); cleanup
# bumps the item's generation as soon as it holds the lock, and the wrapper checks the generation and
# writes its record under the same lock (shared), so the two cannot interleave. Lock order is fixed:
# poll lock → item lock, queue lock → item lock; dispatch and cleanup never take the queue lock. The
# stand-in only checks decisions; "a process cannot leave its scope, the whole scope is stopped,
# nothing outside it is touched" is checked only in the real-systemd file; both files run the doc
# commands verbatim (including with another item already holding the queue: a run to stop is always
# named by its id, `--id-file` hands a run its own id, never pick one out of the account-wide list),
# and the two doc copies must be identical. "This machine cannot use scopes" must be a fact visible on
# the spot (not Linux / not cgroup v2 / no binaries / no user-manager socket); a user manager that
# exists but did not answer this time is "unknown" — exit 70, no degrading (the degraded mode cannot
# see existing scopes). Scopes are stopped only through `heavy_stop_unit`, which re-reads the state
# itself right before stopping and sends nothing when that read fails. Run records are read only
# through `heavy_run_load` (read / file already gone / unreadable or unrecognised — three outcomes;
# each of the ten fields is checked for "is this line there", and a missing line is not an empty value
# — the ownership fields statedir / item / gen are either all present, or all explicitly empty for a
# hand-run; the field table sits above that function in `_heavy.sh`; the wrapper reads its own record
# back through the same function after writing it, and refuses to run when the environment carries
# only part of an ownership): an unreadable record must never be filtered out as "queued" or "not this
# project's" — the scope name follows from the file name, the record is removed only once that scope
# is confirmed gone, and until then it blocks the queue and worktree removal and is not stopped; never
# judge a run record from `heavy_field`'s empty string again. A launch record is written before the
# worker starts (pid pending), only marked — never deleted — once the launch is confirmed ended, and
# removed at item cleanup: the wrapper lets nothing through for a launch id with no record, so
# deleting the record would let a late request from an ended worker start again. With
# `HEAVY_TEST_COMMANDS` unset the prompts, the GitHub calls and the files in the state directory equal
# the merge-base scripts' (the test diffs them) — as long as cleanup can confirm that the item has no
# run record and was never cleaned up under this feature. When it cannot (the records directory, a record
# or the generation file is unreadable), cleanup takes the careful path even with the feature off: item
# lock, generation + 1, worktree kept and exit non-zero until it can tell. That is intended; keep it
#
# ── Who goes next (GitHub#947) ──
# Order = (priority, ticket, run id); strict head of the line: when the first one does not fit (it wants the
# machine alone), everybody behind it waits. Running tests are never interrupted. One implementation for
# machines with and without scopes: `heavy_queue_scan`. Rules to keep:
#   · First come is decided by a ticket handed out under the register lock ("largest number + 1", the number
#     is in a file name), never by comparing times and never by reading another record's content. Three review
#     rounds each found a clock / unreadable-record case that broke a time comparison. Whatever is already in
#     the directory while the lock is held came earlier. `queued_at=` is for people only.
#   · A record's `priority=` is kept up to date by its own process (once a second, from the file the daemon
#     writes: `$STATE_DIR/heavy-priority`), so every waiter sorts the same facts.
#   · "Not marked" (`none`, last, whatever the number of levels of that project) and "could not be read"
#     (`unknown`) are different. `unknown` sorts in the first level with its own ticket and does not start:
#     nobody whose order depends on the missing value may pass it. A value read once is kept.
#   · Only a waiter known to be gone, or stopped (SIGSTOP), gives up its place; a failed process query
#     counts as "still there".
#   · Lock order: item lock → register lock; the register lock is held only while registering.
#   · Records and waiters of the version before this one: no ticket → they get one at the next registration;
#     they do not look at the order themselves.
#

# 测试用这个变量把 /proc 指到不存在的地方，在 Linux 上走 macOS 那条「没有 /proc，用 ps」的路
HEAVY_PROC="${CAVIL_HEAVY_PROC_ROOT:-/proc}"

# 运行记录里取一个字段。记录是「键=值」逐行，值不换行。文件不在 / 读不到 → 空。
heavy_field() {   # <记录文件> <键>
    local line
    while IFS= read -r line; do
        case "$line" in "$2="*) printf '%s' "${line#"$2="}"; return 0 ;; esac
    done 2>/dev/null < "$1" || true
    return 0
}

heavy_priority_valid() { [[ "$1" =~ ^(0|[1-9][0-9]{0,2}|none|unknown)$ ]]; }
heavy_slots_valid() { [[ "$1" =~ ^[1-9][0-9]?$ ]]; }     # 「同时最多几套」合规吗：1–99

# 读一条运行记录。运行记录的每一个消费者（排队、列表、清理、每轮检查）都只通过它读，不各自拿
# heavy_field 的空字符串去猜——空字符串分不出「这个字段写的就是空」和「文件读不到 / 这一行没有」。
#
#   返回 0  读到了，而且十个字段一个不缺、各自的值都合规（最后四个可以没有，见字段表）：HR_STATE、HR_UNIT、HR_STATEDIR、HR_PROJECT、
#           HR_ITEM、HR_GEN、HR_LAUNCH、HR_PID、HR_SINCE、HR_CMD、HR_SLOTS、HR_QUEUED_AT、HR_PRIORITY、HR_PSTART 已填好
#   返回 1  文件已经不在了（别人刚删掉）——这条运行已经了结，跳过即可
#   返回 2  文件在，但读不到、缺字段、字段重复、或值不合规。**不能**当成「不在跑」「不是我的」「手动
#           运行」：调用方按文件名推出分组名（heavy_unit_name）去查分组，只有分组确认消失才能删这条
#           记录；分组还在或查不清时，它挡着排队、挡着删工作树，也不会被停。
#
# 字段表（写的一方是 heavy-test.sh 的 write_record，每次都写全；这里逐行核对「这一行在不在」）：
#
#   字段      谁靠它做什么                           允许写成空吗
#   state     排队：只有 running 挡人                不允许；只认 queued / running
#   unit      所有人：停 / 查的是哪个分组            不允许；必须等于按文件名推出的分组名
#   statedir  清理、每轮检查：是不是本项目的         只有「手动运行」可以空（见下）；否则必须是绝对路径
#   item      清理：是不是这个条目的                 只有「手动运行」可以空；否则是数字
#   gen       （排队命令自己核对代数，记录里留底）   只有「手动运行」可以空；否则是数字
#   launch    每轮检查：起它的 worker 结束没有       可以空（派工时没拿到启动编号）；否则 32 位十六进制，
#                                                    而且只能出现在有条目归属的记录里
#   project   只用于显示                             可以空
#   pid       只用于测试和排查                       不允许；数字
#   since     只用于显示                             不允许；数字
#   cmd       只用于显示                             可以空，但这一行必须在
#   slots     排队：它在跑时整机最多几套（GitHub#931） 这一行可以没有（旧版写的记录）= 1；在就必须合规
#   priority  排队：第几档（GitHub#947）             可以没有（旧版写的）= 由读的一方去查；在就必须是
#                                                    0–999 / none（没标）/ unknown（没读到）
#   pstart    排队：进程号是不是被别的进程复用了     可以没有 = 只按进程号判断；在就必须合规
#   queued_at 只用于显示；有它 = 新版写的记录        可以没有；在就必须是数字
#
# 「手动运行」= statedir、item、gen、launch 四行都在、而且都**明确写成空**。归属三项（statedir、item、gen）
# 要么全有要么全空：只有一部分、或者哪一行干脆没有，都是返回 2——缺了归属的记录不能被推断成手动运行，
# 也不能被推断成别的项目的。
# 每个等待者每秒把全部记录读一遍，所以这里不起子进程。
heavy_run_load() {   # <记录文件>
    local f="$1" content="" line k v seen=" " opened=0
    HR_QUEUED_AT=""; HR_PRIORITY=""; HR_PSTART=""
    HR_STATE=""; HR_UNIT=""; HR_STATEDIR=""; HR_PROJECT=""; HR_ITEM=""; HR_GEN=""
    HR_LAUNCH=""; HR_PID=""; HR_SINCE=""; HR_CMD=""; HR_SLOTS=1
    { opened=1; IFS= read -r -d '' content || true; } 2>/dev/null < "$f" || true
    if [ "$opened" = 0 ]; then
        if heavy_absent "$f"; then return 1; fi
        return 2
    fi
    while IFS= read -r line; do
        case "$line" in *=*) ;; *) [ -z "$line" ] && continue; return 2 ;; esac
        k="${line%%=*}"; v="${line#*=}"
        case "$k" in
            state|unit|statedir|project|item|gen|launch|pid|since|cmd|slots|queued_at|priority|pstart) ;;
            *) continue ;;      # 以后新加的字段：不认识的行不算错
        esac
        case "$seen" in *" $k "*) return 2 ;; esac      # 同一个字段出现两次：不知道该信哪个
        seen="$seen$k "
        case "$k" in
            state) HR_STATE="$v" ;;
            unit) HR_UNIT="$v" ;;
            statedir) HR_STATEDIR="$v" ;;
            project) HR_PROJECT="$v" ;;
            item) HR_ITEM="$v" ;;
            gen) HR_GEN="$v" ;;
            launch) HR_LAUNCH="$v" ;;
            pid) HR_PID="$v" ;;
            since) HR_SINCE="$v" ;;
            cmd) HR_CMD="$v" ;;
            slots) HR_SLOTS="$v" ;;
            queued_at) HR_QUEUED_AT="$v" ;;
            priority) HR_PRIORITY="$v" ;;
            pstart) HR_PSTART="$v" ;;
        esac
    done <<<"$content"
    for k in state unit statedir project item gen launch pid since cmd; do
        case "$seen" in *" $k "*) ;; *) return 2 ;; esac     # 这一行没有：不是「空」，是「不知道」
    done
    case "$HR_STATE" in queued|running) ;; *) return 2 ;; esac
    [ "$HR_UNIT" = "cavil-heavy-${f##*/}.scope" ] || return 2      # 同 heavy_unit_name，不起子进程
    heavy_slots_valid "$HR_SLOTS" || return 2
    case "$seen" in *" priority "*) heavy_priority_valid "$HR_PRIORITY" || return 2 ;; esac
    case "$seen" in *" queued_at "*) [[ "$HR_QUEUED_AT" =~ ^[0-9]+$ ]] || return 2 ;; esac
    case "$seen" in *" pstart "*) [[ "$HR_PSTART" =~ ^[0-9A-Za-z:\ ]+$ ]] || return 2 ;; esac
    [[ "$HR_PID" =~ ^[0-9]+$ && "$HR_SINCE" =~ ^[0-9]+$ ]] || return 2
    if [ -z "$HR_STATEDIR" ] && [ -z "$HR_ITEM" ] && [ -z "$HR_GEN" ]; then
        [ -z "$HR_LAUNCH" ] || return 2                      # 手动运行不会有 worker 启动编号
    else
        [[ "$HR_STATEDIR" == /* && "$HR_ITEM" =~ ^[0-9]+$ && "$HR_GEN" =~ ^[0-9]+$ ]] || return 2
        [[ -z "$HR_LAUNCH" || "$HR_LAUNCH" =~ ^[0-9a-f]{32}$ ]] || return 2
    fi
    return 0
}

# 「不在」一律问 heavy_absent，不直接用 [ ! -e ]：任何一层上级目录进不去时，-e 对存在的文件也答「没有」。
# 确认不在才返回 0：从它往上找到第一个看得见的上级，那是个目录、而且进得去。
heavy_absent() {   # <绝对路径>
    local p="$1"
    [ ! -e "$p" ] && [ ! -L "$p" ] && [[ "$p" == /* ]] || return 1
    while :; do
        p="${p%/*}"
        if [ -e "${p:-/}" ]; then [ -d "${p:-/}" ] && [ -x "${p:-/}" ] || return 1; return 0; fi
        [ -n "$p" ] && [ ! -L "$p" ] || return 1
    done
}

# 运行记录文件名就是运行编号：32 位十六进制。目录里别的东西（写到一半的临时文件）不算记录。
heavy_is_run_id() { [[ "$1" =~ ^[0-9a-f]{32}$ ]]; }

heavy_unit_name() { printf 'cavil-heavy-%s.scope' "$1"; }

# 分组现在的状态：gone（不存在 / 已停止）｜active（还有进程）｜unknown。
heavy_scope_state() {   # <分组名>
    local out load="" active="" line
    if ! out="$(systemctl --user show "$1" -p LoadState -p ActiveState 2>/dev/null)"; then
        echo unknown; return 0
    fi
    while IFS= read -r line; do
        case "$line" in
            LoadState=*) load="${line#LoadState=}" ;;
            ActiveState=*) active="${line#ActiveState=}" ;;
        esac
    done <<<"$out"
    case "$load" in
        not-found) echo gone; return 0 ;;
        loaded) ;;
        *) echo unknown; return 0 ;;
    esac
    case "$active" in
        inactive|failed) echo gone ;;
        active|activating|deactivating|reloading) echo active ;;
        *) echo unknown ;;
    esac
}

# 停一个分组并确认它消失。返回 0 = 已确认消失；非 0 = 没停掉或查不清（调用方按「还在跑」处理）。
# 停之前在这里再读一次状态，只有读到明确的「运行中」才发停止请求：调用方先前读到过什么不算数，
# 这一次读不出来（unknown）就什么都不发、直接返回非 0。所有要停分组的地方都走这一个函数。
heavy_stop_unit() {   # <分组名> [最多等几秒，默认 30]
    local unit="$1" wait_secs="${2:-30}" i st
    st="$(heavy_scope_state "$unit")"
    case "$st" in
        gone) return 0 ;;
        active) ;;
        *) return 1 ;;
    esac
    systemctl --user stop "$unit" >/dev/null 2>&1 || true
    for ((i = 0; i < wait_secs * 5; i++)); do
        st="$(heavy_scope_state "$unit")"
        [ "$st" != gone ] || return 0
        sleep 0.2
    done
    return 1
}

# 进程的状态字母和启动时间（/proc/<pid>/stat 第 3、22 项，后者是开机以来的时钟滴答数）→ HP_STAT、HP_START。
# 读不到 → 非 0。不起子进程（排队时每秒对每个等待者调一次）。
heavy_proc_read() {   # <pid>
    local stat=""
    HP_STAT=""; HP_START=""
    { IFS= read -r -d '' stat || true; } 2>/dev/null < "$HEAVY_PROC/$1/stat" || return 1
    stat="${stat##*) }"            # 进程名可以含空格和括号，从最后一个 ") " 之后数
    # shellcheck disable=SC2086
    set -- $stat
    [[ "${20:-}" =~ ^[0-9]+$ ]] || return 1
    HP_STAT="$1"; HP_START="${20}"
}
heavy_proc_start() {   # <pid>
    heavy_proc_read "$1" || return 1
    printf '%s' "$HP_START"
}

heavy_launch_file() { printf '%s/worker-launch/%s' "$1" "$2"; }

# 起这套测试的那次 worker 启动现在怎样：
#   alive        启动记录里的进程还在，而且还是同一个进程
#   ended        那个进程号已不存在，或现在是启动时间不同的另一个进程，或记录上已经盖了「已结束」
#   unidentified 派工登记了这次启动，但没读到 worker 的进程号（刚起、或读窗格失败）——无从判断它
#                在不在：它的测试可以跑，但不会被「worker 已结束」这条规则停掉
#   none         没有这次启动的记录。派工在起 worker **之前**就写下记录，已结束的记录也只盖章不删，
#                所以正常情况下不会出现；出现了就是来历不明，调用方不放行
#   unknown      记录读不出来 / 格式不对 / 读不到进程信息
# 「已结束」是不可逆的：一旦确认过，heavy_launch_mark_ended 在记录上盖章，之后不再看进程号——
# 进程号被复用、记录被整理，都不会让一次已经结束的启动重新变回「还在」或「没记录」。
heavy_launch_state() {   # <项目状态目录> <启动编号>
    local sdir="$1" id="$2" f pid start cur
    [[ "$id" =~ ^[0-9a-f]{32}$ ]] || { echo unknown; return 0; }
    [ -d "$sdir" ] && [ -r /proc/self/stat ] || { echo unknown; return 0; }
    f="$(heavy_launch_file "$sdir" "$id")"
    if heavy_absent "$f"; then echo none; return 0; fi
    [ -r "$f" ] || { echo unknown; return 0; }
    if [ "$(heavy_field "$f" ended)" = 1 ]; then echo ended; return 0; fi
    pid="$(heavy_field "$f" pid)"; start="$(heavy_field "$f" start)"
    if [ "$pid" = pending ]; then echo unidentified; return 0; fi
    [[ "$pid" =~ ^[0-9]+$ && "$start" =~ ^[0-9]+$ ]] || { echo unknown; return 0; }
    if [ ! -d "/proc/$pid" ]; then echo ended; return 0; fi
    if ! cur="$(heavy_proc_start "$pid")"; then
        # 读的那一瞬间它退出了：再看一次目录，没了才算结束
        if [ ! -d "/proc/$pid" ]; then echo ended; else echo unknown; fi
        return 0
    fi
    if [ "$cur" = "$start" ]; then echo alive; else echo ended; fi
}

# 在一份启动记录上盖「已结束」。只在 heavy_launch_state 刚返回 ended 之后调。
heavy_launch_mark_ended() {   # <项目状态目录> <启动编号>
    local f
    f="$(heavy_launch_file "$1" "$2")"
    [ -f "$f" ] || return 0
    [ "$(heavy_field "$f" ended)" = 1 ] || printf 'ended=1\n' >> "$f" 2>/dev/null || true
}

heavy_item_lock_path() { printf '%s/item-locks/%s.lock' "$1" "$2"; }
heavy_gen_file() { printf '%s/item-gen/%s' "$1" "$2"; }

# 条目现在是第几代：每清理一次加一，没清理过 = 0。读不出来 → 返回 2、不输出。
heavy_gen_read() {   # <项目状态目录> <条目号>
    local f g
    [ -d "$1" ] || return 2
    f="$(heavy_gen_file "$1" "$2")"
    if heavy_absent "$f"; then printf '0'; return 0; fi
    g="$(cat "$f" 2>/dev/null)" || return 2
    [[ "$g" =~ ^[0-9]+$ ]] || return 2
    printf '%s' "$g"
}

# ════════════════ 排队的先后（GitHub#947，规则见文件头「Who goes next」）════════════════

# ── 条目的优先级 ──
# daemon 每轮写 <项目状态目录>/heavy-priority：首行 v=1，之后每行「工作编号 档位」，只列标了优先级的；
# 从没成功读到过优先级时，第二行是 unknown。写的一方是 _lib.sh 的 heavy_priority_publish。
heavy_priority_file() { printf '%s/heavy-priority' "$1"; }

# 查一个条目 → HP_PRIORITY（档位数字 / none = 明确没标），返回 0。
# 文件不在、读不了、任何一行不合规、标着 unknown → 返回 1（不知道），不能当成没标。
heavy_priority_lookup() {   # <项目状态目录> <条目号>
    local content="" opened=0 line n=0 found=none
    HP_PRIORITY=""
    { opened=1; IFS= read -r -d '' content || true; } 2>/dev/null < "$1/heavy-priority" || true
    [ "$opened" = 1 ] || return 1
    case "$content" in *$'\n') ;; *) return 1 ;; esac         # 空的，或最后一行没写完
    while IFS= read -r line; do
        n=$((n + 1))
        if [ "$n" = 1 ]; then [ "$line" = v=1 ] || return 1; continue; fi
        [[ "$line" =~ ^([0-9]+)\ (0|[1-9][0-9]{0,2})$ ]] || return 1
        [ "${BASH_REMATCH[1]}" != "$2" ] || found="${BASH_REMATCH[2]}"
    done <<<"${content%$'\n'}"
    HP_PRIORITY="$found"
}

# 刚用 heavy_run_load 读过的那条记录排第几档 → HP_PRIORITY。旧版写的记录没有这一行，替它去查。
heavy_run_priority() {
    if [ -n "$HR_PRIORITY" ]; then HP_PRIORITY="$HR_PRIORITY"
    elif [ -z "$HR_ITEM" ]; then HP_PRIORITY=none
    else heavy_priority_lookup "$HR_STATEDIR" "$HR_ITEM" || HP_PRIORITY=unknown
    fi
}

heavy_priority_text() {   # <档位>
    case "$1" in
        none) printf '无优先级' ;;
        unknown) printf '优先级读不到' ;;
        *) printf 'P%s' "$1" ;;
    esac
}

# ── 等待者的进程还在不在 ──
# 有 /proc 就直接读（每秒一次、每个等待者都做，起一次 ps 要贵得多）；没有（macOS）用一次 ps 查全部。
# ps 的启动时间固定按 UTC、C 语言环境打印，各个等待者读到的才是同一串字。
heavy_procs_scan() {   # <pid…> → HP_STATS[pid]、HP_STARTS[pid]。返回非 0 = 这一次没查到，不是「都不在」
    local p st rest out list="$$"
    declare -gA HP_STATS=() HP_STARTS=()
    if [ -r "$HEAVY_PROC/self/stat" ]; then
        for p in "$$" "$@"; do
            if heavy_proc_read "$p"; then HP_STATS[$p]="$HP_STAT"; HP_STARTS[$p]="$HP_START"
            elif [ -e "$HEAVY_PROC/$p" ]; then HP_STATS[$p]="?"; fi       # 在，但没读出来
        done
    else
        for p in "$@"; do list="$list,$p"; done
        # 退出码非 0、有一行认不出 = 这次没查成，整份不用：输出可能只有一部分，缺的那行不等于进程不在。
        # 查的进程有的已经不在、不算出错：列表里总有自己，ps 只在一个都没找到时才返回非 0
        out="$(LC_ALL=C TZ=UTC0 ps -o pid= -o stat= -o lstart= -p "$list" 2>/dev/null)" || return 1
        while read -r p st rest; do
            [[ "$p" =~ ^[0-9]+$ && -n "$st" && -n "$rest" ]] || return 1
            HP_STATS[$p]="$st"; HP_STARTS[$p]="$rest"
        done <<<"$out"
    fi
    [ -n "${HP_STATS[$$]:-}" ]          # 连自己都没查到 = 没查成
}
# 上面那次查询里，这个进程现在怎样 → HP_RES：present（在，或说不准）｜ stopped（被冻住，跑不了）｜ gone
heavy_proc_judge() {   # <pid> <记录里的启动时间，可空>
    local st="${HP_STATS[$1]:-}" start="${HP_STARTS[$1]:-}"
    case "$st" in
        ""|Z*|X*) HP_RES=gone; return 0 ;;
        T*) HP_RES=stopped ;;
        *) HP_RES=present ;;
    esac
    if [ -n "$2" ] && [ -n "$start" ] && [ "$2" != "$start" ]; then HP_RES=gone; fi    # 进程号被别人复用了
}

# ── 号 ──
# 目录在不在、列不列得出。没有这个目录 = 确实是空的；列不出不等于空。
heavy_dir_listable() { heavy_absent "$1" || { [ -d "$1" ] && [ -r "$1" ] && [ -x "$1" ]; }; }

# 把发出去的号读进来 → HT_NUM[运行编号]、HT_MAX、HT_FILES。只看文件名。列不出 → 非 0。
heavy_tickets_load() {
    local f name id n
    declare -gA HT_NUM=(); HT_FILES=(); HT_MAX=0
    heavy_dir_listable "$CAVIL_HEAVY_TEST_ORDER" || return 1
    for f in "$CAVIL_HEAVY_TEST_ORDER"/*; do
        name="${f##*/}"; n="${name%%.*}"; id="${name#*.}"
        [[ "$n" =~ ^[1-9][0-9]{0,14}$ ]] && heavy_is_run_id "$id" || continue
        HT_FILES+=("$f")
        [ "$n" -le "$HT_MAX" ] || HT_MAX="$n"
        # 一套有两个号（号被删后又补过）时认小的：那是它登记时拿到的
        if [ -z "${HT_NUM[$id]:-}" ] || [ "$n" -lt "${HT_NUM[$id]}" ]; then HT_NUM[$id]="$n"; fi
    done
}

heavy_ticket_write() {   # <号> <运行编号>
    { : > "$CAVIL_HEAVY_TEST_ORDER/$1.$2"; } 2>/dev/null
}

heavy_insert_sorted() {   # <字符串>：按字典序插进 HS_SORTED
    local i=${#HS_SORTED[@]}
    while [ "$i" -gt 0 ] && [[ "${HS_SORTED[i-1]}" > "$1" ]]; do HS_SORTED[i]="${HS_SORTED[i-1]}"; i=$((i - 1)); done
    HS_SORTED[i]="$1"
}

# 登记时发号 → HEAVY_TICKET。必须拿着登记锁调，随后在同一把锁里写自己的记录。
# 任何一步列不出 / 写不进 → 非 0，调用方不登记（没入队，就没有次序可错）。
heavy_ticket_take() {   # <自己的运行编号>
    local d f id rc key n
    HEAVY_TICKET=""
    mkdir -p "$CAVIL_HEAVY_TEST_ORDER" 2>/dev/null || return 1
    for d in "$CAVIL_HEAVY_TEST_RUNS" "$CAVIL_HEAVY_TEST_WAITING"; do heavy_dir_listable "$d" || return 1; done
    heavy_tickets_load || return 1
    # 记录已经不在的号：那一套结束了，或者发了号没写成记录就被杀了
    for f in "${HT_FILES[@]}"; do
        id="${f##*.}"
        heavy_absent "$CAVIL_HEAVY_TEST_RUNS/$id" && heavy_absent "$CAVIL_HEAVY_TEST_WAITING/$id" || continue
        rm -f "$f" 2>/dev/null || true
    done
    heavy_tickets_load || return 1
    # 已经登记着、却没有号的（旧版脚本写的）：都比自己先来，先给它们补。彼此按登记时间，读不出的放后面
    HS_SORTED=()
    for f in "$CAVIL_HEAVY_TEST_RUNS"/* "$CAVIL_HEAVY_TEST_WAITING"/*; do
        [ -e "$f" ] || [ -L "$f" ] || continue
        id="${f##*/}"; heavy_is_run_id "$id" && [ "$id" != "$1" ] && [ -z "${HT_NUM[$id]:-}" ] || continue
        rc=0; heavy_run_load "$f" || rc=$?
        [ "$rc" != 1 ] || continue
        if [ "$rc" = 0 ] && [ "${#HR_SINCE}" -le 18 ]; then printf -v key '0.%018d.%s' "$((10#$HR_SINCE))" "$id"
        else printf -v key '1.%018d.%s' 0 "$id"; fi
        heavy_insert_sorted "$key"
    done
    n="$HT_MAX"
    for key in "${HS_SORTED[@]}"; do
        n=$((n + 1)); heavy_ticket_write "$n" "${key##*.}" || return 1
    done
    n=$((n + 1)); heavy_ticket_write "$n" "$1" || return 1
    HEAVY_TICKET="$n"
}

# ── 排队 ──
# 把一个目录里的运行记录排一遍。结果：
#   HQ_IDS      排队中、参与排名的，按顺位（第 1 个 = 下一个该开跑的）
#   HQ_STOPPED  排队中、进程被冻住的（暂不参与；恢复后凭原来的号回到原位）
#   HQ_DEAD     排队中、进程已经不在的
#   HQ_RUNNING  运行中的；HQ_BAD  读不到 / 不认识的
#   HQ_PRIO[编号]  档位；HQ_SLOTS[编号]  上限
# 返回非 0 = 号目录或记录目录列不出，次序不知道：谁都不能放行。
# 给了自己的编号时，自己的档位和号用传进来的，不看文件（自己的记录被弄坏了也知道自己是谁）。
heavy_queue_scan() {   # <记录目录> [自己的运行编号 自己的档位 自己的号]
    local dir="$1" me="${2:-}" f id rc key n tier pids=() queued=()
    local -A pid=() start=() num=()
    HQ_IDS=(); HQ_STOPPED=(); HQ_DEAD=(); HQ_RUNNING=(); HQ_BAD=()
    declare -gA HQ_PRIO=() HQ_SLOTS=()
    heavy_dir_listable "$dir" && heavy_tickets_load || return 1
    for f in "$dir"/*; do
        [ -f "$f" ] || [ -L "$f" ] || continue
        id="${f##*/}"; heavy_is_run_id "$id" || continue
        [ "$id" != "$me" ] || continue
        rc=0; heavy_run_load "$f" || rc=$?
        case "$rc" in 1) continue ;; 2) HQ_BAD+=("$id"); continue ;; esac
        HQ_SLOTS[$id]="$HR_SLOTS"
        if [ "$HR_STATE" = running ]; then HQ_RUNNING+=("$id"); continue; fi
        heavy_run_priority; HQ_PRIO[$id]="$HP_PRIORITY"
        n="${HT_NUM[$id]:-}"
        # 没有号：旧版脚本在它之后没人登记过 → 排在同档所有有号的后面。新版写的记录一定先有号，
        # 现在没有 = 被人删了，它自己一秒内会补回；这期间按最前面算，不越过它
        if [ -z "$n" ]; then if [ -n "$HR_QUEUED_AT" ]; then n=0; else n=999999999999999; fi; fi
        queued+=("$id"); pids+=("$HR_PID")
        pid[$id]="$HR_PID"; start[$id]="$HR_PSTART"; num[$id]="$n"
    done
    if [ -n "$me" ]; then queued+=("$me"); HQ_PRIO[$me]="$3"; num[$me]="$4"; fi
    rc=0
    if [ "${#pids[@]}" -gt 0 ]; then heavy_procs_scan "${pids[@]}" || rc=1; fi
    HS_SORTED=()
    for id in "${queued[@]}"; do
        if [ "$id" != "$me" ] && [ "$rc" = 0 ]; then
            heavy_proc_judge "${pid[$id]}" "${start[$id]}"
            case "$HP_RES" in gone) HQ_DEAD+=("$id"); continue ;; stopped) HQ_STOPPED+=("$id"); continue ;; esac
        fi
        case "${HQ_PRIO[$id]}" in unknown) tier=0 ;; none) tier=999 ;; *) tier="${HQ_PRIO[$id]}" ;; esac
        printf -v key '%03d.%015d.%s' "$tier" "${num[$id]}" "$id"
        heavy_insert_sorted "$key"
    done
    for key in "${HS_SORTED[@]}"; do HQ_IDS+=("${key##*.}"); done
}

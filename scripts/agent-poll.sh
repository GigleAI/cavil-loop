#!/usr/bin/env bash
# 主轮询：systemd user timer / cron 定时调起。one-shot 风格。
# 行为：
#   1. 看 GitHub 上有没有普通或模型专用 pending label 的 issue → 派工
#   2. 看这些 label 的 PR → 检查新 comment ID → 派工
#   3. 派工时立刻把触发 label 翻成 doing/agent，防止 daemon 自己 re-dispatch
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# 这一轮是不是调度器经 poll-entry.sh 起的（GitHub#289）。收进不导出的变量后立刻 unset：
# 派出去的 worker（tmux server）会继承环境，留着它，worker 里手动跑一次轮询也会被当成调度器。
POLL_SCHEDULED="${CAVIL_SCHEDULED_POLL:-}"
unset CAVIL_SCHEDULED_POLL
# 运行记录（GitHub#344）：加载配置**之前**就挂好退出钩子——找不到配置这类「连 _lib.sh 都没过」
# 的退出也要留一行。只记不判：下面所有 runlog_* 都永远返回 0，记录文件没有任何判断会读。
# 文件不在（部署残缺）时退成空函数，轮询照常。
# shellcheck source=_runlog.sh
source "$SCRIPT_DIR/_runlog.sh" 2>/dev/null || true
if declare -F runlog_early >/dev/null; then
    runlog_early
else
    runlog_begin() { :; }; runlog_step() { :; }; runlog_locked() { :; }; runlog_outcome() { :; }
    runlog_dispatch() { :; }; runlog_candidates() { :; }
fi
# shellcheck source=_lib.sh
source "$SCRIPT_DIR/_lib.sh"
# 配置已加载：开始记这一轮（开关关着时这里删掉入口记录，之后什么都不做）。放在拿锁之前——
# 「上一轮没跑完、这一轮跳过」也是一轮，也要有记录。
runlog_begin

STATE_FILE="$STATE_DIR/state.json"
LOCK_FILE="$STATE_DIR/poll.lock"

# flock 防多个 tick 撞车（万一某次跑慢了 > POLL_INTERVAL_SECS）
exec 9>"$LOCK_FILE"
if ! flock -n 9; then
    log "上一轮还没跑完，跳过"
    runlog_outcome lock-busy
    exit 0
fi
runlog_locked
# poll-entry.sh 为旧安装迁移持着的共享锁（见那边的注释）：本项目的轮询锁已经拿到，迁移
# 动不了本项目了，立刻放掉——不然它会被派工继承进 tmux server，迁移永远拿不到排他锁。
if [ -n "${CAVIL_MIGRATE_GATE_FD:-}" ]; then
    eval "exec ${CAVIL_MIGRATE_GATE_FD}>&-" 2>/dev/null || true
    unset CAVIL_MIGRATE_GATE_FD
fi

# ── 流程标签改名的闸门（GitHub#569）──
# 配置是拿锁之前读的：锁里先确认它还是读的那一版、也没有改名在进行，否则整轮什么都不做，下一轮用新配置。
# 改名中途有过没回音的 GitHub 请求时，闸门还按标签固定编号核对名字（label_watch_check），对不上同样整轮不做。
# 都放在任何会写 GitHub 的步骤（CI 失败报告、节奏闸门后的一切）之前。
if ! label_rename_gate; then
    log "$LABEL_GATE_WHY"
    if [ "$LABEL_GATE_KIND" = watch ]; then runlog_outcome label-watch; else runlog_outcome label-rename; fi
    exit 0
fi
# 由本轮拉起的派工 / 清理脚本在锁里：告诉它们不用再拿锁（只认本进程是它们祖先时）
export CAVIL_POLL_LOCK_HELD="$STATE_DIR|$$"

# ── 定期跑项目自己的检查命令（GitHub#919）──
# 放在节奏闸门**之前**：被闸门跳过的轮次走不到末尾，而项目安静时也要按时查。放在下面那份报告之前：那一步最长
# 要等几分钟，这一步只起一个后台进程就返回。放在改名闸门之后：命令可能开带流程标签的 issue，改名中途会用错名字。
project_patrol_tick

# ── base 分支测试工作流失败报告（GitHub#345）──
# 故意放在节奏闸门**之前**：它是闸门之外的一个独立定时项，有自己的 5 分钟间隔和失败退避，项目空闲、
# 主轮询退避时也要按时查。它不读也不写 state.json、不碰快照目录；CI_FAILURE_REPORT_WORKFLOWS 留空时
# 这里什么都不做。放在 flock 之后：它改报告的标签，和派工不能同时进行。
ci_failure_report_tick

# ── 轮询节奏闸门（issue #35）──
# 长期没动静的项目渐进退避：闹钟照旧每分钟把这个脚本叫醒，这里决定被叫醒之后要不要
# 真的去打 GitHub。判定和状态都在 _lib.sh 的 pace_* 那一段。
#
# 位置有两个硬要求：
#   · 必须在 flock **之后** —— 节奏状态是读-改-写，锁保证同一时刻只有一轮在动它；
#   · 必须在下面任何一句「干活」**之前** —— 跳过的这一轮不该碰 state.json、不该清
#     快照目录、不该留下除了那一行日志以外的任何痕迹。
if pace_gate_says_skip; then
    log "$PACE_SKIP_MSG"
    runlog_outcome pace-skip
    exit 0
fi

# 本轮做没做事。指纹只能看出「GitHub 那边变没变」，看不出「daemon 自己动没动手」——
# 派工失败、self-heal 翻标签、回收 session 这些都得显式标一下，否则刚干完活的下一轮
# 会被判成安静。
PACE_ACTED=0
pace_mark_acted() { PACE_ACTED=1; }

[ -f "$STATE_FILE" ] || echo '{"seen_comments":{},"seen_issue_comments":{},"seen_review_comments":{},"seen_reviews":{},"worker_models":{},"worker_trigger_labels":{},"worker_hosts":{},"split_rollups":{},"split_rollup_commented":{},"split_rollup_queue":{},"merged_label_queue":{},"pr_conflict":{}}' > "$STATE_FILE"
# 老 state.json 缺新字段时补上（无破坏迁移；缺字段初始化为 {}）
for field in seen_issue_comments seen_review_comments seen_reviews worker_models worker_trigger_labels worker_hosts split_rollups split_rollup_commented split_rollup_queue merged_label_queue pr_conflict; do
    if [ "$(jq -r "has(\"$field\")" "$STATE_FILE")" != "true" ]; then
        tmp=$(mktemp)
        jq ".$field = {}" "$STATE_FILE" > "$tmp" && mv "$tmp" "$STATE_FILE"
    fi
done
# requester_bot_done_queue（GitHub#97）故意不进上面的补字段循环：功能关闭时 state.json 要和以前
# 逐字节一样；读处一律 `// {}` 兜底。
[ -z "$REQUESTER_BOT_NAME_CONFLICTS" ] \
    || log "⚠️ 外部需求机器人配置新旧名字同时填了且不一样：$REQUESTER_BOT_NAME_CONFLICTS"

# 本轮 open 快照目录：开头清一次，保证绝不会拿上一轮的数据做判断。
# 放在 flock 之后——锁保证同一时刻只有一轮在跑，这里删目录不会踩到别人。
rm -rf "$TICK_DIR"

log "===== poll start ====="

pending_label_for_model() {
    case "$1" in
        # claude-fable-*：FABLE_MODEL 默认值从 claude-fable-5 改成别名 fable 之前
        # 记进 state 的老条目，self-heal 时仍要回 fable 队列（#56）
        "$FABLE_MODEL"|fable|claude-fable-*) echo "$LABEL_PENDING_AGENT_FABLE" ;;
        *) echo "$LABEL_PENDING_AGENT_DEFAULT" ;;
    esac
}

# worker 没干完、要送回队列时该翻回哪个标签：优先用派工时记下的触发 label（review 关卡靠它
# 才能送回 review 队列而不是打回 claude）；老条目没有这个字段时回落到按 model 反推。
# self-heal 和卡住检测（stuck_*，GitHub#339）用的是这一份。
worker_requeue_label() {   # <工作编号>
    local label
    label=$(jq -r --arg key "$1" '.worker_trigger_labels[$key] // ""' "$STATE_FILE")
    [ -n "$label" ] || label="$(pending_label_for_model "$(jq -r --arg key "$1" '.worker_models[$key] // ""' "$STATE_FILE")")"
    printf '%s\n' "$label"
}

remember_worker_model() {
    local issue_n="$1"
    local model="$2"
    local tmp
    tmp=$(mktemp)
    if [ -n "$model" ]; then
        jq --arg key "$issue_n" --arg model "$model" \
            '.worker_models[$key] = $model' "$STATE_FILE" > "$tmp"
    else
        jq --arg key "$issue_n" \
            'del(.worker_models[$key])' "$STATE_FILE" > "$tmp"
    fi
    mv "$tmp" "$STATE_FILE"
}

# 记住这次派工是被**哪个** pending label 触发的。self-heal 要靠它把死掉的 worker
# 送回原来那条队列——只按 model 反推是不够的：review 关卡用的是另一个 agent 而不是
# 另一个 model，光看 model 会把 review 阶段的活错误地打回 pending/agent 让 claude 重做。
# 记住这次派工是**哪台机器**做的。多机盯同一个仓库时 self-heal 全靠它区分
# 「我的 worker 死了」和「别人家的 worker 正跑着」—— 这两种情况在 GitHub 上长得
# 一模一样（都是 doing/agent），而 tmux session 名两边同名，本机查不到就误判成僵尸。
# 无条件写：只有写全了，SELFHEAL_ONLY_OWN_WORKERS 打开时「没记录 = 不是我的」才成立。
remember_worker_host() {
    local issue_n="$1" tmp
    tmp=$(mktemp)
    jq --arg k "$issue_n" --arg v "$SELFHEAL_HOST_ID" '.worker_hosts[$k] = $v' "$STATE_FILE" > "$tmp"
    mv "$tmp" "$STATE_FILE"
}

remember_trigger_label() {
    local issue_n="$1" label="$2" tmp
    tmp=$(mktemp)
    if [ -n "$label" ]; then
        jq --arg k "$issue_n" --arg v "$label" '.worker_trigger_labels[$k] = $v' "$STATE_FILE" > "$tmp"
    else
        jq --arg k "$issue_n" 'del(.worker_trigger_labels[$k])' "$STATE_FILE" > "$tmp"
    fi
    mv "$tmp" "$STATE_FILE"
}

runlog_step self-heal
# ── 0. Zombie label self-heal ──
# label=doing/agent 但对应 tmux session 不存在 = 假阳性 active：worker 进程死掉时
# 没机会自己翻 label 回 pending/human（worker crash / tmux server 重启 / 手动 kill
# 等），daemon 后续看 label 仍当 active worker、撑满 max_concurrent。
# 这里在算 active 之前先扫一遍 doing/agent label 项，把 session 不存在的翻回
# 原触发模型的 pending label 并记录警告，让下一轮自动 fallback resume。
# 两趟都从本轮快照里筛，不再各发一次 gh list（快照还没拉过的话这里触发第一次拉取）。
# 失败仍然降级成空串：读不到就本轮不 self-heal，和原来一样，绝不瞎翻 label。
# 第 4 列（labels_csv）一并带上：挂着外部需求机器人等待标签（GitHub#95）的不翻回触发标签。
zombie_pr_data=$(snapshot_rows pr "$LABEL_AGENT_DOING" 2>/dev/null | cut -f1,2,4 || true)
zombie_issue_nums=$(snapshot_rows issue "$LABEL_AGENT_DOING" 2>/dev/null | cut -f1,4 || true)

self_heal_one() {
    local kind="$1"   # "PR" / "issue"
    local n="$2"      # 真编号（PR 编号 or issue 编号）
    local issue_n="$3"   # 用来推 session name（PR 走 pr_to_issue_num 链；issue 自己）
    local labels_csv="${4:-}"
    local sess
    sess="$(tmux_session_name "$issue_n")"
    if session_alive "$sess"; then
        # 续接的旧对话已经坏了、程序停在输入框没退出（GitHub#969）：停用那条、结束会话、送回派工标签
        if broken_resume_heal "$kind" "$n" "$issue_n" "$labels_csv"; then
            [ "$BROKEN_RESUME_ACTED" = 0 ] || pace_mark_acted
            return 0
        fi
        selfheal_alive "$issue_n" "$sess"   # 活着、且本次启动确实开工了 → 清连续失败计数（GitHub#744）
        return 0                    # session 真活着，不是 zombie
    fi
    # 卡住检测停住的条目（GitHub#339）：会话不在也不翻标签，等人恢复。功能关着时恒为否。
    if stuck_frozen "$n"; then
        SELFHEAL_STUCK+=" ${kind}#${n}"
        return 0
    fi
    # 等外部需求机器人带回答复中（叫醒脚本摘 doing/agent 没摘成，或人手动挂上）：翻回触发标签会立刻
    # 按「有人又打了触发标签」重新派工并摘掉等待标签，等于 daemon 自己替人说了「接着干」。
    # 不动它：等机器人带回答复 / 人来处理。
    if labels_have_requester_bot_wait "$labels_csv"; then
        SELFHEAL_REQUESTER_BOT+=" ${kind}#${n}"
        return 0
    fi
    # 同理：挂着等前置标签（GitHub#157）= worker 已经说了「等别的条目完成」，翻回触发标签就是
    # daemon 替前置做了决定。前置完成后由 blocked_tick 接力，或人来处理。
    if labels_have_blocked "$labels_csv"; then
        SELFHEAL_BLOCKED+=" ${kind}#${n}"
        return 0
    fi
    # 多机分工：session 不存在**不等于**worker 死了 —— 也可能是另一台机器正在跑它。
    # 两边 session 命名规则相同，本机 has-session 查不到是必然的，不能据此判僵尸。
    # 只认 state.json 里记着归属本机的那些；没记录 = 不是我派的 = 不碰。
    if ! worker_is_ours "$issue_n"; then
        local owner
        owner=$(jq -r --arg key "$issue_n" '.worker_hosts[$key] // ""' "$STATE_FILE" 2>/dev/null || echo "")
        SELFHEAL_FOREIGN+=" ${kind}#${n}(${owner:-无记录})"
        return 0
    fi
    # session 死了：优先自动重新派工（翻回 pending/agent，下面的派工路径会 resume/fresh），
    # 只有连续自愈 SELFHEAL_MAX_RETRIES 次仍立刻死（多半是损坏会话）才转人工，避免无限重启烧 API。
    local tries cap=${SELFHEAL_MAX_RETRIES:-3}
    # 上面那种情况做到一半（会话已结束、标签没换）：由同一个函数核对完接着做。
    # 不走下面的路：那条路不看关联条目，人在关联条目上的暂停会被绕过去
    if broken_resume_heal "$kind" "$n" "$issue_n" "$labels_csv"; then
        [ "$BROKEN_RESUME_ACTED" = 0 ] || pace_mark_acted
        return 0
    fi
    local model pending_label
    model=$(jq -r --arg key "$issue_n" '.worker_models[$key] // ""' "$STATE_FILE")
    pending_label="$(worker_requeue_label "$issue_n")"
    tries=$(selfheal_bump "$issue_n")
    # 程序最后一次退出时记下的退出码（GitHub#731）：127 = 命令不存在，不再一律说「会话损坏」
    local exit_note heal_note=""
    exit_note="$(agent_exit_explain "$(agent_exit_read "$sess")")"
    # 续接的对话本身续不上（GitHub#738）：认出来就退役那条，下一次派工开新对话，不再续同一条
    agent_exit_resume_heal "$sess"
    if [ -n "$RESUME_FAIL_REASON" ]; then
        heal_note="；认出的原因：${RESUME_FAIL_REASON}"
        [ "$RESUME_FAIL_RETIRED" = 1 ] && heal_note+="，已退役这条对话，下一次派工开新对话"
    fi
    if [ "$tries" -le "$cap" ]; then
        log "🔄 self-heal: $kind #$n session=$sess 不存在（${exit_note}${heal_note}）→ 自动重新派工（第 $tries/$cap 次，model=${model:-default}，翻 $LABEL_AGENT_DOING → ${pending_label}）"
        pace_mark_acted
        run_gh "label 翻转 (self-heal $kind #$n doing/agent → pending/agent)" \
            gh_label_flip "$n" \
            --add "$pending_label" \
            --remove "$LABEL_AGENT_DOING" || true
    else
        log "⚠️ self-heal: $kind #$n 自动恢复 $((tries - 1)) 次仍死（${exit_note}${heal_note}）→ 转人工 $LABEL_PENDING_HUMAN"
        pace_mark_acted
        notify_bounced_to_human "$n" \
            "worker 会话在工作中途消失，daemon 自动重新派工 $((tries - 1)) 次仍然立刻退出。${exit_note}。$(agent_exit_detail "$sess" "$issue_n")。" \
            "在 daemon 机器上看 poll.log 里这一条的启动记录，并用 \`session-log.sh $issue_n\` 看 pane 历史；退出码 127 时先确认这个条目用的 agent 命令在 daemon 交给 worker 的 PATH 里（\`~/.config/cavil-loop/<项目>.conf\`）。处理后把标签改回 \`${pending_label}\` 继续。" || true
        run_gh "label 翻转 (self-heal $kind #$n doing/agent → pending/human)" \
            gh_label_flip "$n" \
            --add "$LABEL_PENDING_HUMAN" \
            --remove "$LABEL_AGENT_DOING" || true
        selfheal_reset "$issue_n"   # 重置，人工重标 pending/agent 后重新计数
    fi
}

# 本轮因「不是本机的活」而跳过的条目，攒起来最后一行汇总 —— 每条每轮各打一行的话，
# 对面满载时这里每 30 秒就刷 4-5 行噪音，把真正的 self-heal 淹掉。
SELFHEAL_FOREIGN=""
SELFHEAL_REQUESTER_BOT=""
SELFHEAL_BLOCKED=""
SELFHEAL_STUCK=""

if [ -n "$zombie_pr_data" ]; then
    while IFS=$'\t' read -r pr branch zlabels; do
        n=$(pr_to_issue_num "$pr" "$branch")
        self_heal_one "PR" "$pr" "$n" "$zlabels"
    done <<< "$zombie_pr_data"
fi
if [ -n "$zombie_issue_nums" ]; then
    while IFS=$'\t' read -r issue_n zlabels; do
        [ -z "$issue_n" ] && continue
        # 跳过被 PR 关联过的（上面 PR pass 已处理同 session_name）
        # 简单做法：让 self_heal_one 内部用 has-session 兜底——已 self-heal 过的 session
        # 不存在但 label 已翻、issue 没在 zombie_issue_nums 里出现，这里只处理纯 issue 的
        self_heal_one "issue" "$issue_n" "$issue_n" "$zlabels"
    done <<< "$zombie_issue_nums"
fi
if [ -n "$SELFHEAL_REQUESTER_BOT" ]; then
    log "self-heal 跳过（挂着外部需求机器人等待标签 ${LABEL_PENDING_REQUESTER_BOT}，等机器人带回答复）:$SELFHEAL_REQUESTER_BOT"
fi
if [ -n "$SELFHEAL_BLOCKED" ]; then
    log "self-heal 跳过（挂着等前置标签 ${LABEL_PENDING_BLOCKED}，等前置完成后自动接力）:$SELFHEAL_BLOCKED"
fi
if [ -n "$SELFHEAL_STUCK" ]; then
    log "self-heal 跳过（卡住检测已对它停手，等人恢复）:$SELFHEAL_STUCK"
fi
if [ -n "$SELFHEAL_FOREIGN" ]; then
    log "self-heal 跳过（不是本机 $SELFHEAL_HOST_ID 派的，括号里是记录的归属）:$SELFHEAL_FOREIGN"
fi

# 计活的 worker：用 GitHub 上 doing/agent label 作真值（label 由 daemon dispatch 时贴、
# worker 完工时翻 pending/human；期间在 label 上就算 active）。busy 时把具体 issue/PR
# 编号也带在 log 里，方便看 max=1 撑住的是谁。
if ! active_list=$(list_active_workers); then
    log "⚠️ 无法确认活跃 worker：本轮停止回收和派工，保留现有 session"
    # 故障单独一套节奏，且**不碰安静计时**：读不到 GitHub 不等于「没活干」。
    # 把它算成空闲会越错越慢，恢复也越拖越久（issue #35 §4）。
    pace_record_fail
    runlog_outcome github-unreadable
    exit 0
fi
# 真·全局并发上限：active_keys 收所有在跑 worker 的 issue_n（每行第一个数字就是 key——
# "PR #123 ..."→123、"issue #45 (PR #46) ..."→45、"issue #45 ..."→45）。下面所有派工路径
# 都过 reserve_slot：同一 worker（key 已在集合）复用 slot 防自死锁；新 worker 满了排队。
declare -A active_keys=()
while IFS= read -r _aw_line; do
    [ -z "$_aw_line" ] && continue
    _aw_key=$(printf '%s' "$_aw_line" | grep -oE '[0-9]+' | head -1)
    if [ -n "$_aw_key" ]; then active_keys[$_aw_key]=1; fi
done <<< "$active_list"
active_workers=${#active_keys[@]}

# 返回 0=可派工（slot 已占或复用），1=已满需排队。用 if/fi 不用 `[ ] && return`
# 短路（避免 set -e 下 cond 为假把 status 1 漏给 caller）。
reserve_slot() {
    local key="$1"
    if [ -n "${active_keys[$key]:-}" ]; then
        return 0
    fi
    if [ "${#active_keys[@]}" -ge "${MAX_CONCURRENT_WORKERS:-1}" ]; then
        return 1
    fi
    active_keys[$key]=1
    return 0
}
if [ "$active_workers" -gt 0 ]; then
    active_summary=$(printf '%s' "$active_list" | paste -sd ',' - | sed 's/,/, /g')
    log "active workers (doing/agent): $active_workers (max=${MAX_CONCURRENT_WORKERS:-1}) — $active_summary"
else
    log "active workers (doing/agent): 0 (max=${MAX_CONCURRENT_WORKERS:-1})"
fi

# ── 0a. 用量上限（GitHub#341，ENABLE_USAGE_LIMIT_PAUSE 不开时第一行就返回）──
# 放在派工之前：这一轮认出来的上限，这一轮的派工就不再往那个 agent 上派。
# 认上限、记暂停都在本机；只有「被打断的条目留言并转人工」写 GitHub，写之前逐步重读（见 _lib.sh）。
usage_limit_tick || true
if [ "$USAGE_LIMIT_ACTED" = 1 ]; then pace_mark_acted; fi

runlog_step reap
# ── 0b. 完工 worker 回收 ──
# 上面 §0 管「label 在但 session 没了」；这里管反方向的「session 还在但 label 没了」。
# 放在 active_keys 算完之后，直接复用同一份 label 真值——口径跟并发闸门一致，也不多
# 打 gh API。被回收的 session 本来就不在 active_keys 里，所以不影响本轮并发计数。
reap_finished_workers active_keys

# ── 0c. 遗留的重测试（GitHub#343）──
# worker 已经结束（被上面回收、自己退出、会话没了都算）而它通过排队命令起的测试还在排队或还在跑：
# 整组停掉。不依赖 tmux 会话还在；没有登记着的运行时只是两次目录读。
heavy_sweep_tick

# ── 0d. 卡在 doing/agent 没人管的 worker（GitHub#339）──
# §0 管「label 在、session 没了」，§0b 管「session 在、label 没了」；这里管剩下的那种：
# label 和 session 都在，agent 却空手停着。不配置 STUCK_WORKER_QUIET_SECS 时第一行就返回。
# 这一轮翻回触发标签的条目下一轮才重派（本轮的派工队列读的是轮询开头的快照）。
runlog_step stuck
stuck_tick || true
if [ "${STUCK_ACTED:-0}" = 1 ]; then pace_mark_acted; fi

runlog_step queue
# ── 1 & 2. 派工队列（issue + PR 合成一个池，排序后统一取工）──
# 待派工的条目常多于 MAX_CONCURRENT_WORKERS。以前是「按 label 分六趟扫，每趟内按
# GitHub 列表默认序（创建时间倒序）」——谁先被扫到谁抢到 slot，实际效果是**新建的活
# 优先**，那是列表顺序的副产品，不是设计。现在先把所有队列合成一个候选池，按三个键
# 排完再依次取工：
#
#   ① 优先级 label：PRIORITY_LABELS 里越靠前越优先；没打标签的等同**最后一档**
#      （所以平时什么都不用打，只在真着急时挂一个 priority/p0 插队）
#   ② 阶段：review 打回(0) < 续作(1) < 全新 issue(2)
#      在飞的活已经烧过 token、上下文还热，先收尾能更快腾出 slot；全新 issue 还没
#      开始，晚一轮没有沉没成本
#   ③ 等待时长：updatedAt 早的先派（久等的先）
#
# 只改**取工顺序**，不改取工条件：busy 不打断、并发上限、label 语义全部照旧。
# 同一条目同时挂多个触发 label 时按 fable > 默认 > review 取第一个（与改版前一致）。

# 候选行用 \x1f(US) 分隔而不是 TAB：TAB 属于 IFS whitespace，`read` 会把连续两个
# 折成一个，model / prompt_kind 这类**允许为空**的字段会整体错位。
US=$'\x1f'
QUEUE_ROWS=""
REVIEW_CAPPED=""
GREEDY_SKIPPED=""
declare -A queued_keys=()

# ── Project 优先级：每轮拉一次，失败就回落到 label ──
# 为什么要能回落而不是报错退出：Projects v2 只有 GraphQL，token 缺 read:project、
# Project 换了名字、字段被删——任何一样都会让这一趟拿不到数据。派工是主线，
# 优先级只是取工顺序，不该因为读不到看板就整轮停摆。所以这里只警告 + 降级。
# PROJECT_PRIO / _prio_rank_unset 在 _lib.sh 里声明（priority_rank 跟它们同住）。
if [ "${PRIORITY_SOURCE:-label}" != "label" ]; then
    _pp_out=$(mktemp); _pp_err=$(mktemp)
    _pp_rc=0; priority_pairs > "$_pp_out" 2> "$_pp_err" || _pp_rc=$?
    # 3 = 读成功了、只是哪儿都没设值：派工照样回落到 label，重测试排队当「明确没标」（GitHub#947）
    if [ "$_pp_rc" != 0 ] && [ "$_pp_rc" != 3 ]; then PROJECT_PRIO_OK=0; fi
    if [ "$_pp_rc" = 0 ]; then
        _proj_desc=""
        while IFS=$'\t' read -r _pn _pr; do
            [ -n "${_pn:-}" ] || continue
            case "$_pn" in
                '#partial') PROJECT_PRIO_OK=0 ;;   # 只读到一半：重测试排队不能拿它当「都读到了」
                '#project') _proj_desc="$_pr" ;;   # 用了哪个看板，记进日志好排查
                # 档位数 N → 下标 0..N-1；「没标」要排在它们之后，所以取 N。
                # 跟 label 侧的档位数比大小取最大：两边混用时才不会出现「没标的插到 Low 前面」。
                '#options') [ "${_pr:-0}" -gt "$_prio_rank_unset" ] 2>/dev/null && _prio_rank_unset="$_pr" ;;
                *) PROJECT_PRIO[$_pn]=$_pr ;;
            esac
        done < "$_pp_out"
        log_debug "Project 优先级：读到 ${#PROJECT_PRIO[@]} 条（看板 ${_proj_desc:-?}，字段 ${PROJECT_PRIORITY_FIELD:-Priority}，source=${PRIORITY_SOURCE}）"
    else
        # 只取第一行错误：GraphQL 的 scope 报错会把同一句话重复三遍
        log "⚠️ Project 优先级读取失败，本轮回落到 label 排序：$(head -1 "$_pp_err" | cut -c1-160)"
    fi
    rm -f "$_pp_out" "$_pp_err"
fi
# 重测试排队用的优先级文件：放在派工之前，这一轮起的 worker 就能带上（没开这项功能时不写）
heavy_priority_publish

stage_rank() {
    local kind="$1" trigger_label="$2" num="$3" sess wt
    if [ -n "${LABEL_PENDING_REVIEW:-}" ] && [ "$trigger_label" = "$LABEL_PENDING_REVIEW" ]; then
        echo 0; return   # review 打回：离完工最近
    fi
    if [ "$kind" = "pr" ]; then
        echo 1; return   # PR 一定有分支/worktree，天然是续作
    fi
    sess="$(tmux_session_name "$num")"
    wt="$(worktree_path "$num")"
    if session_alive "$sess" || [ -d "$wt" ]; then echo 1; else echo 2; fi
}

# 结果直接追加到全局 QUEUE_ROWS（不走 $(...)——命令替换会开子 shell，queued_keys 去重表就丢了）
STUCK_HELD=""
RECOVER_HELD=""
collect_queue_rows() {
    local kind="$1" trigger_label="$2" model="$3" worker_agent="$4" prompt_kind="$5"
    [ -n "$trigger_label" ] || return 0
    local raw num branch updated labels_csv title prio stage key why
    raw=$(snapshot_rows "$kind" "$trigger_label" 2>/dev/null || true)
    [ -n "$raw" ] || return 0
    while IFS=$'\t' read -r num branch updated labels_csv title; do
        [ -n "$num" ] || continue
        key="$kind:$num"
        [ -z "${queued_keys[$key]:-}" ] || continue
        # CI 失败报告（GitHub#345）：交人没做完 / 本机记录丢失期间的报告不派，不管它挂着什么标签
        if [ "$kind" = issue ] && ci_report_dispatch_hold "$num"; then
            ci_report_hold_note "$num"
            continue
        fi
        queued_keys[$key]=1
        # review 轮次烧光的条目会**同时**挂着 pending/review + pending/human：留着
        # pending/review 是为了在看板上区分「审过了等人拍板」（只有 pending/human）和
        # 「轮次用尽等人介入」（两个都在）。后者不该再被派工——两个 agent 已经互相
        # 打回到上限了，daemon 再送进去就是继续烧 API。人手动摘掉 pending/human
        # （= 明确说「继续」）才重新入队。
        if [ "$trigger_label" = "${LABEL_PENDING_REVIEW:-}" ]; then
            case ",$labels_csv," in
                *",$LABEL_PENDING_HUMAN,"*)
                    REVIEW_CAPPED+=" ${kind}#${num}"
                    continue ;;
            esac
        fi
        # 卡住检测停住的条目（GitHub#339）不派工；唯一的例外是人在停住说明之后打上的那一枚派工
        # 标签（这里只挑候选，放不放行由派工脚本里的最后一次现读决定）。不配置卡住检测时这个
        # 函数第一行就返回，不读任何东西。
        if stuck_dispatch_hold "$kind" "$num" "$trigger_label"; then
            STUCK_HELD+=" ${kind}#${num}($trigger_label)"
            continue
        fi
        # 正在换新对话的条目（GitHub#969）：条目或关联条目被人暂停着就先不派
        if why="$(broken_resume_hold "$kind" "$num" "$labels_csv")"; then
            RECOVER_HELD+=" ${kind}#${num}（${why}）"
            continue
        fi
        # 等外部需求机器人期间有人又打了触发标签（GitHub#95）：按这个标签原流程派，派工翻
        # doing/agent 时一并摘掉等待标签（_lib.sh dispatch_clear_labels 里的 REQUESTER_BOT_DISPATCH_CLEAR）。
        if labels_have_requester_bot_wait "$labels_csv"; then
            log "${kind} #${num} 挂着外部需求机器人等待标签 ${LABEL_PENDING_REQUESTER_BOT}，但又被打了触发标签 $trigger_label → 按原流程派工，派工时摘掉等待标签"
        fi
        # 等前置期间有人打了触发标签（GitHub#157）：同上，按触发标签派，派工时一并摘掉等前置标签
        if labels_have_blocked "$labels_csv"; then
            log "${kind} #${num} 挂着等前置标签 ${LABEL_PENDING_BLOCKED}，但又被打了触发标签 $trigger_label → 按原流程派工，派工时摘掉等前置标签"
        fi
        prio=$(priority_rank "$labels_csv" "$num")
        stage=$(stage_rank "$kind" "$trigger_label" "$num")
        QUEUE_ROWS+="${prio}${US}${stage}${US}${updated}${US}${kind}${US}${num}${US}${branch}${US}${trigger_label}${US}${model}${US}${worker_agent}${US}${prompt_kind}${US}label${US}${title}"$'\n'
    done <<< "$raw"
}

# ── 派工失败的退避与升级 ──
# 旧逻辑：失败 → 只 log 一句 → 什么状态都不改 → 下一轮原样再来，无上限。
# 现在：连续失败计数，没到上限照常重试（网络抖动这类瞬时失败该允许重试），
# 到上限就摘掉**全部**触发 label、转人工，停止重试。
#
# 摘全部触发 label 而不是只摘 LABEL_PENDING_AGENT：多机分工的 pending/agent/05、
# fable 标签、review 关卡标签各有自己的名字，漏掉任何一个，下一轮还会被重新捡起来。
# greedy 模式下条目本来就没有触发 label（靠「open 且没被挡住」被捡），贴上
# LABEL_PENDING_HUMAN 就够——它在 greedy_skip_label_list 的默认挡工清单里。
trigger_labels_array

# dispatch 子进程漏在 stdout 上的输出，压成一行跟着失败一起进 poll.log。
# 只收 stdout、不收 stderr：这段摘录会进转人工留言（发在 GitHub 上），而 stderr 里是子程序的
# 原始报错，可能带本机路径甚至令牌片段；要进留言的原因由派工脚本自己往 stdout 写一行确定不含
# 敏感内容的话（例：require_secret_env 的「拒绝派工：…」，GitHub#739）。子进程自己 log()
# 出来的行已经由 tee 写进同一个 poll.log；stderr 照常去 journal（先过脱敏，见 _lib.sh 顶部）。
dispatch_fail_excerpt() {
    local t
    t=$(printf '%s\n' "$1" | sed '/^[[:space:]]*$/d' | tail -3 | tr '\n' ' ' | sed 's/[[:space:]]*$//') || true
    [ -n "$t" ] || t="原因见上方 dispatch 日志"
    printf '%s' "$t"
}

dispatch_failed() {
    local kind="$1" num="$2" reason="$3"
    local key="${kind}-${num}" tries cap="${DISPATCH_MAX_RETRIES:-3}"
    tries=$(dispatch_fail_bump "$key")
    if [ "$tries" -lt "$cap" ]; then
        log "${kind} #${num} 派工失败（第 $tries/$cap 次，下轮重试）：$reason"
        return 0
    fi
    # 转人工之前核对条目仍是这次该派的（GitHub#700）：人已撤回 / 条目变了 → 不写；读不到 → 不写、计数留着下轮再判
    local rc=0
    dispatch_precheck "$num" "$DQ_SRC" "$DQ_TRIGGER" "$DQ_PR_BASE" "$DQ_PR_HEAD" "$DQ_PR_SRC" || rc=$?
    if [ "$rc" = "$DISPATCH_RC_WITHDRAWN" ]; then
        log "${kind} #${num} 连续 $tries 次派工失败，但条目已不是这次该派的（${DISPATCH_PRECHECK_WHY}）→ 不转人工、不写"
        dispatch_fail_reset "$key"
        return 0
    elif [ "$rc" != 0 ]; then
        log "${kind} #${num} 连续 $tries 次派工失败，转人工前读不到条目（${DISPATCH_PRECHECK_WHY}）→ 本轮不写，下轮再判"
        return 0
    fi
    log "⚠️ ${kind} #${num} 连续 $tries 次派工失败 → 摘掉触发 label 转人工 ${LABEL_PENDING_HUMAN}（停止重试）：$reason"
    # 留言、再核对、再一步一步翻标签（每一步写完读回，人在中间改了就停）
    rc=0
    dispatch_human_steps "$num" "$DISPATCH_PRE_DOC" \
        "daemon 连续 $tries 次没能把这条活派出去，为防止空转已停止重试。最后一次的错误：\`$(printf '%s' "$reason" | tr '`' "'")\`" \
        "按上面的错误排除问题（完整上下文在 daemon 机器的 poll.log），然后把标签改回 \`$LABEL_PENDING_AGENT\`，重试次数会重新计。" || rc=$?
    # 清零：人工重标 pending/agent 后重新计数，而不是第一次失败就立刻又升级。读不到 / 没写全时计数留着，下轮再判
    case "$rc" in
        0|"$DISPATCH_RC_WITHDRAWN") dispatch_fail_reset "$key" ;;
        *) log "${kind} #${num} 转人工没写全（停在某一步），计数留着，下轮再判" ;;
    esac
}

# 派工脚本的结果（GitHub#700，表在 _lib.sh 的 dispatch_claim 上方）。三条派工路径共用这一个。
# 0 = 已送出（调用方接着前进评论读取位置）；1 = 其余（调用方什么都不再做）。
#   0  失败次数清零、记用量上限计时       77 结果不明：不计失败、不写
#   78 已撤回：不计失败、不写            其它 失败：计一次，满次转人工（转之前核对）
# 派工前设好：DQ_SRC（label / autopilot / free）、DQ_TRIGGER、PR 的 DQ_PR_BASE / DQ_PR_HEAD / DQ_PR_SRC
DQ_SRC=""; DQ_TRIGGER=""; DQ_PR_BASE=""; DQ_PR_HEAD=""; DQ_PR_SRC=""
dispatch_outcome() {   # <issue|pr> <编号> <退出码> <子进程 stdout> <用量上限用的工作编号> <开始时间>
    local kind="$1" num="$2" rc="$3" out="$4" work="$5" t0="$6"
    case "$rc" in
        0)
            dispatch_fail_reset "${kind}-${num}"
            usage_limit_note_dispatch "$work" "$t0"
            return 0 ;;
        "$DISPATCH_RC_UNKNOWN")
            log "${kind} #${num} 派工结果不明（读不到条目，或任务可能已交出却确认不了）→ 不计失败、不写，留给下一轮和自愈 / 卡住检测" ;;
        "$DISPATCH_RC_WITHDRAWN")
            log "${kind} #${num} 派工期间条目被人改过（撤回 / 关闭 / PR 变了）→ 不计失败、不写" ;;
        *)
            dispatch_failed "$kind" "$num" "$(dispatch_fail_excerpt "$out")" ;;
    esac
    return 1
}
# PR 派工时快照里的目标分支 / 最新提交 / 来源仓库（派工脚本拿它核对 PR 有没有变）。读不出就留空
dispatch_pr_identity() {   # <PR 编号>
    DQ_PR_BASE=""; DQ_PR_HEAD=""; DQ_PR_SRC=""
    local row
    row=$(open_snapshot pulls 2>/dev/null | jq -r --argjson n "$1" \
        'first(.[][] | select(.number == $n)) | [.base.ref // "", .head.sha // "", .head.repo.full_name // ""] | @tsv' 2>/dev/null) || row=""
    [ -n "$row" ] || return 0
    IFS=$'\t' read -r DQ_PR_BASE DQ_PR_HEAD DQ_PR_SRC <<< "$row"
}

# 这次派工是不是托管条目（GitHub#114）：设 AP_FLAG / AP_ISSUE 给 dispatch 脚本（拼托管规则段用）。
# 托管关闭时两个都是空串，autopilot_for_item 第一行就返回，不碰 GitHub。
# 派复审到 PR 时顺带记下复审的提交：daemon 只合这一个提交。
# 没绑 issue 的 PR（GitHub#142）：AP_ISSUE 为空，AP_PR = PR 编号
AP_FLAG=""; AP_ISSUE=""; AP_PR=""; AP_WHERE=""; AP_OT=""; AP_ON=""
autopilot_dispatch_flags() {   # <issue|pr> <编号> <prompt_kind>
    AP_FLAG=""; AP_ISSUE=""; AP_PR=""; AP_WHERE=""; AP_OT=""; AP_ON=""
    local rc=0
    autopilot_for_item "$STATE_FILE" "$1" "$2" || rc=$?
    # 2 = 托管的拆分子项判不了（GitHub#233）：本轮不派，触发标签留着下轮再判
    [ "$rc" != 2 ] || return 1
    if [ "$rc" = 0 ]; then
        AP_FLAG=1; AP_ISSUE="$AUTOPILOT_ISSUE"; AP_PR="$AUTOPILOT_PR"; AP_WHERE="$(autopilot_auth_where)"
        log "托管：$1 #$2 是托管条目（授权在 ${AP_WHERE}，$AUTOPILOT_ACTOR 打的），拼入托管规则"
        if [ "$1" = pr ] && [ "$3" = review ]; then
            autopilot_remember_review "$STATE_FILE" "$2" || true
        fi
        # 外部账号的内容（GitHub#391）：派工前查一次、记下、补筛；记录写不进就本轮不派（记录是删评论之后还能拦合并的
        # 唯一依据）。关着时一次调用都没有
        if outsider_guard_on; then
            outsider_before_dispatch "$2" || return 1
            AP_OT="$2"; AP_ON="$OS_DISPATCH_NOTE"
        fi
    fi
    return 0
}

dispatch_one_issue() {
    local num="$1" title="$2" trigger_label="$3" model="$4" worker_agent="$5" prompt_kind="$6" src="${7:-label}"
    local sess wt latest_id tmp
    local d_rc d_out ul_t0 rel
    # 这次要用的 agent 撞了用量上限、还没到解除时间：这一条本轮不碰（GitHub#341）
    if usage_limit_gate "$worker_agent" "issue #$num"; then return 0; fi
    sess="$(tmux_session_name "$num")"
    wt="$(worktree_path "$num")"

    # 启动前再问一次（GitHub#345）：收集候选之后才进不派工名单的，也不能派
    if ci_report_dispatch_hold "$num"; then
        log "issue #$num 不派工：${CI_REPORT_HOLD_REASON}（CI 失败报告）"
        return 0
    fi

    # 已有 session → 用户确认方案后标 pending/agent，走 issue-comment 派工。
    # pending/agent 是用户明确意图信号（包括勾选 checkbox、编辑 comment 等不产生新 comment ID 的操作），
    # 所以不依赖 comment ID 变化，只要 agent 不在忙就派工。
    if session_alive "$sess" || [ -d "$wt" ]; then
        latest_id=$(gh_last_id "repos/$REPO/issues/$num/comments")
        log "issue #$num 已有 worktree/session (latest_id=$latest_id, agent=${worker_agent:-default}, model=${model:-default})"
        if session_alive "$sess" && agent_is_busy "$sess"; then
            log "issue #$num: agent 正在忙，跳过本轮"
            return 0
        fi
        if ! reserve_slot "$num"; then
            log "issue #$num: 已达并发上限 max=${MAX_CONCURRENT_WORKERS:-1}，重派工排队等下一轮"
            return 0
        fi
        log "dispatch issue-comment for #$num (agent=${worker_agent:-default}, model=${model:-default})"
        autopilot_dispatch_flags issue "$num" "$prompt_kind" || return 0
        remember_worker_model "$num" "$model"
        remember_trigger_label "$num" "$trigger_label"
        remember_worker_host "$num"
        d_rc=0; rel=0; printf -v ul_t0 '%(%s)T' -1
        stuck_release_begin issue "$num" "$trigger_label" || rel=$?
        [ "$rel" != 2 ] || return 0
        DQ_SRC="$src"; DQ_TRIGGER="$trigger_label"; DQ_PR_BASE=""; DQ_PR_HEAD=""; DQ_PR_SRC=""
        d_out=$(DISPATCH_STUCK_RELEASE="$STUCK_REL" DISPATCH_CLAIM_SOURCE="$src" DISPATCH_AUTOPILOT="$AP_FLAG" DISPATCH_AUTOPILOT_ISSUE="$AP_ISSUE" DISPATCH_AUTOPILOT_WHERE="$AP_WHERE" DISPATCH_OUTSIDER_TARGET="$AP_OT" DISPATCH_OUTSIDER_NOTE="$AP_ON" DISPATCH_PENDING_AGENT_LABEL="$trigger_label" DISPATCH_WORKER_AGENT="$worker_agent" DISPATCH_WORKER_MODEL="$model" DISPATCH_WORKER_MODEL_SET=1 DISPATCH_PROMPT_KIND="$prompt_kind" \
            bash "$SCRIPT_DIR/dispatch-issue-comment.sh" "$num" "$latest_id") || d_rc=$?
        [ -n "$d_out" ] && printf '%s\n' "$d_out"
        runlog_dispatch "$d_rc"
        # 动用人的恢复指令的派工（GitHub#339）：结果只由 stuck_release_finish 收尾；确认成功才接着
        # 走下面普通派工的成功分支，其余什么都不再做（不计失败、不留言、不翻标签、不前进读取位置）
        if [ "$rel" = 0 ]; then stuck_release_finish "$d_rc" || return 0; fi
        if dispatch_outcome issue "$num" "$d_rc" "$d_out" "$num" "$ul_t0"; then
            tmp=$(mktemp)
            jq ".seen_issue_comments[\"$num\"] = $latest_id" "$STATE_FILE" > "$tmp" && mv "$tmp" "$STATE_FILE"
        fi
        return 0
    fi

    # 没 worktree / session → 全新 issue 第一次派工（走设计分析阶段）
    if ! reserve_slot "$num"; then
        log "已达并发上限 max=${MAX_CONCURRENT_WORKERS:-1}，issue #$num 排队等下一轮"
        return 0
    fi
    log "dispatch new issue #$num: $title (agent=${worker_agent:-default}, model=${model:-default})"
    autopilot_dispatch_flags issue "$num" "$prompt_kind" || return 0
    remember_worker_model "$num" "$model"
    remember_trigger_label "$num" "$trigger_label"
    remember_worker_host "$num"
    d_rc=0; rel=0; printf -v ul_t0 '%(%s)T' -1
    stuck_release_begin issue "$num" "$trigger_label" || rel=$?
    [ "$rel" != 2 ] || return 0
    DQ_SRC="$src"; DQ_TRIGGER="$trigger_label"; DQ_PR_BASE=""; DQ_PR_HEAD=""; DQ_PR_SRC=""
    d_out=$(DISPATCH_STUCK_RELEASE="$STUCK_REL" DISPATCH_CLAIM_SOURCE="$src" DISPATCH_AUTOPILOT="$AP_FLAG" DISPATCH_AUTOPILOT_ISSUE="$AP_ISSUE" DISPATCH_AUTOPILOT_WHERE="$AP_WHERE" DISPATCH_OUTSIDER_TARGET="$AP_OT" DISPATCH_OUTSIDER_NOTE="$AP_ON" DISPATCH_PENDING_AGENT_LABEL="$trigger_label" DISPATCH_WORKER_AGENT="$worker_agent" DISPATCH_WORKER_MODEL="$model" DISPATCH_WORKER_MODEL_SET=1 DISPATCH_PROMPT_KIND="$prompt_kind" \
        bash "$SCRIPT_DIR/dispatch-new-issue.sh" "$num") || d_rc=$?
    [ -n "$d_out" ] && printf '%s\n' "$d_out"
    runlog_dispatch "$d_rc"
    # 动用人的恢复指令的派工（GitHub#339）：结果只由 stuck_release_finish 收尾；确认成功才接着
    # 走下面普通派工的成功分支，其余什么都不再做（不计失败、不留言、不翻标签、不前进读取位置）
    if [ "$rel" = 0 ]; then stuck_release_finish "$d_rc" || return 0; fi
    dispatch_outcome issue "$num" "$d_rc" "$d_out" "$num" "$ul_t0" || true
}

# PR 上的「评论」其实有三种，存三个不同 endpoint，ID 序列也是独立的：
#   - /issues/N/comments  ← Conversation tab 的对话评论
#   - /pulls/N/comments   ← Files Changed 上 inline 的 review comments
#   - /pulls/N/reviews    ← 整次 review 提交（Approve/Request changes/Comment 的整体 body）
# state.json 里分三个字段各存最新 ID。
dispatch_one_pr() {
    local prnum="$1" branch="$2" trigger_label="$3" model="$4" worker_agent="$5" prompt_kind="$6" src="${7:-label}"
    local issue_n sess latest_conv latest_inline latest_review
    local seen_conv seen_inline seen_review kick_id tmp
    local d_rc d_out ul_t0 rel
    # 这次要用的 agent 撞了用量上限、还没到解除时间：这一条本轮不碰（GitHub#341）
    if usage_limit_gate "$worker_agent" "PR #$prnum"; then return 0; fi
    issue_n=$(pr_to_issue_num "$prnum" "$branch")
    sess="$(tmux_session_name "$issue_n")"

    # --paginate：gh api 默认只返第一页（per_page=30）。PR 评论 / inline review
    # 多到 30+ 时 .[-1] 就拿不到真正最新的，少 paginate daemon 看不见后面 7 条。
    # 实测 PR #105 撞过：37 条评论，第 31-37 漏掉 → seen 永远 == 老 latest。
    latest_conv=$(gh_last_id "repos/$REPO/issues/$prnum/comments")
    latest_inline=$(gh_last_id "repos/$REPO/pulls/$prnum/comments")
    latest_review=$(gh_last_id "repos/$REPO/pulls/$prnum/reviews")
    seen_conv=$(jq -r ".seen_comments[\"$prnum\"] // 0" "$STATE_FILE")
    seen_inline=$(jq -r ".seen_review_comments[\"$prnum\"] // 0" "$STATE_FILE")
    seen_review=$(jq -r ".seen_reviews[\"$prnum\"] // 0" "$STATE_FILE")
    log "PR #$prnum: conv=$latest_conv/$seen_conv inline=$latest_inline/$seen_inline review=$latest_review/$seen_review agent=${worker_agent:-default} model=${model:-default}"

    # busy 时不打断（保护正在干活的 worker；新评论 / 重标 都等下一轮 idle）
    if session_alive "$sess" && agent_is_busy "$sess"; then
        log "PR #$prnum: agent 正在忙，跳过本轮"
        return 0
    fi
    if ! reserve_slot "$issue_n"; then
        log "PR #$prnum: 已达并发上限 max=${MAX_CONCURRENT_WORKERS:-1}，排队等下一轮"
        return 0
    fi

    # Dispatch 触发条件：label=pending/agent（已过滤）+ 不忙。
    # **不**依赖 comment id 变化——label 翻 pending/agent 本身就是 user 明确意图
    # 信号（可能是新评论 + 重标、可能是没新评论纯重派工恢复死掉的 worker）。
    # dispatch 后 daemon 在 § Case A/B 翻 label 到 doing/agent，下轮 daemon 不会
    # 再 trigger 同 PR（label 不是 pending/agent 了），不会死循环。
    log "dispatch PR #$prnum comment (agent=${worker_agent:-default}, model=${model:-default})"
    # 透传最大的 ID 给 dispatch（仅用于 prompt 文件命名去重，不参与语义）
    kick_id=$(printf '%s\n%s\n%s\n' "$latest_conv" "$latest_inline" "$latest_review" | sort -rn | head -1)
    autopilot_dispatch_flags pr "$prnum" "$prompt_kind" || return 0
    remember_worker_model "$issue_n" "$model"
    remember_trigger_label "$issue_n" "$trigger_label"
    remember_worker_host "$issue_n"
    d_rc=0; rel=0; printf -v ul_t0 '%(%s)T' -1
    stuck_release_begin pr "$prnum" "$trigger_label" || rel=$?
    [ "$rel" != 2 ] || return 0
    DQ_SRC="$src"; DQ_TRIGGER="$trigger_label"; dispatch_pr_identity "$prnum"
    d_out=$(DISPATCH_STUCK_RELEASE="$STUCK_REL" DISPATCH_CLAIM_SOURCE="$src" DISPATCH_PR_BASE="$DQ_PR_BASE" DISPATCH_PR_HEAD="$DQ_PR_HEAD" DISPATCH_PR_SOURCE="$DQ_PR_SRC" DISPATCH_AUTOPILOT="$AP_FLAG" DISPATCH_AUTOPILOT_ISSUE="$AP_ISSUE" DISPATCH_AUTOPILOT_PR="$AP_PR" DISPATCH_AUTOPILOT_WHERE="$AP_WHERE" DISPATCH_OUTSIDER_TARGET="$AP_OT" DISPATCH_OUTSIDER_NOTE="$AP_ON" DISPATCH_PENDING_AGENT_LABEL="$trigger_label" DISPATCH_WORKER_AGENT="$worker_agent" DISPATCH_WORKER_MODEL="$model" DISPATCH_WORKER_MODEL_SET=1 DISPATCH_PROMPT_KIND="$prompt_kind" \
        bash "$SCRIPT_DIR/dispatch-pr-comment.sh" "$prnum" "$branch" "$kick_id") || d_rc=$?
    [ -n "$d_out" ] && printf '%s\n' "$d_out"
    runlog_dispatch "$d_rc"
    # 动用人的恢复指令的派工（GitHub#339）：结果只由 stuck_release_finish 收尾；确认成功才接着
    # 走下面普通派工的成功分支，其余什么都不再做（不计失败、不留言、不翻标签、不前进读取位置）
    if [ "$rel" = 0 ]; then stuck_release_finish "$d_rc" || return 0; fi
    if dispatch_outcome pr "$prnum" "$d_rc" "$d_out" "$issue_n" "$ul_t0"; then
        tmp=$(mktemp)
        jq ".seen_comments[\"$prnum\"] = $latest_conv | .seen_review_comments[\"$prnum\"] = $latest_inline | .seen_reviews[\"$prnum\"] = $latest_review" \
            "$STATE_FILE" > "$tmp" && mv "$tmp" "$STATE_FILE"
    fi
}

# ── greedy 模式的兜底趟 ──
# 不按触发 label 查，直接把**所有开着的** issue / PR 拉下来，逐条问 greedy_skip_reason
# 该不该派。放在 label 那几趟**之后**跑：queued_keys 已经把带 label 的条目占住了，
# 所以 fable / review 的模型和 agent 选择不会被这一趟用默认值盖掉。
# 入队时 trigger_label / model / worker_agent / prompt_kind 全留空 —— 下游
# `${DISPATCH_PENDING_AGENT_LABEL:-...}` 会各自回落到默认值（空 = 用普通 pending/agent
# 那套 label 和模板），self-heal 也会因此把死掉的 worker 送回 pending/agent 队列。
collect_queue_rows_greedy() {
    local kind="$1"
    local raw num branch updated labels_csv title prio stage key blocked rc first
    # 快照已经是全量 open（分页拉完），这里只保留 GREEDY_SCAN_LIMIT 的语义：
    # 仍然只看前 N 条，配置含义不变。数值到了 10 亿（去掉前导 0 后十位数及以上）的不交给 head：
    # macOS 的 head 只收到 2^31-1（再大报错 → 一条都不看），GNU 的收到 2^64-1；任何快照都远不到
    # 10 亿行，这么大的上限就是「全看」，两个平台一样（GitHub#555）。按数值判断，不按写了几位：
    # 手写的 0000000001 仍是 1。其余写法原样交给 head，和以前逐字节一样。
    local lim="${GREEDY_SCAN_LIMIT:-100}" lim_val
    lim_val="${lim#"${lim%%[!0]*}"}"   # 去掉前导 0（全是 0 时为空）
    if [[ "$lim" =~ ^[0-9]+$ ]] && [ "${#lim_val}" -ge 10 ]; then
        raw=$(snapshot_rows "$kind" "" 2>/dev/null || true)
    else
        raw=$(snapshot_rows "$kind" "" 2>/dev/null | head -n "$lim" || true)
    fi
    [ -n "$raw" ] || return 0
    while IFS=$'\t' read -r num branch updated labels_csv title; do
        [ -n "$num" ] || continue
        key="$kind:$num"
        [ -z "${queued_keys[$key]:-}" ] || continue
        if blocked=$(greedy_skip_reason "$labels_csv"); then
            GREEDY_SKIPPED+=" ${kind}#${num}($blocked)"
            continue
        fi
        # 卡住检测停住的条目（GitHub#339）：没有触发标签的兜底续工一律不做
        if stuck_dispatch_hold "$kind" "$num" ""; then
            STUCK_HELD+=" ${kind}#${num}(greedy)"
            continue
        fi
        if [ "$kind" = issue ] && ci_report_dispatch_hold "$num"; then
            ci_report_hold_note "$num"
            GREEDY_SKIPPED+=" ${kind}#${num}(CI 失败报告不派工)"
            continue
        fi
        # 没有任何挡工标签 = 自动续工。等外部需求机器人期间等待标签被提前摘掉、之后没人打派工标签的
        # 不续工（GitHub#162，requester_bot_wait_hold）；判不了本轮也不续工
        rc=0; requester_bot_wait_hold "$num" || rc=$?
        case "$rc" in
            0) [ -n "$REQUESTER_BOT_WAIT_LOGGED" ] || log "greedy：${kind} #${num} 不续工——${REQUESTER_BOT_WAIT_REASON}，等有人打派工标签"
               GREEDY_SKIPPED+=" ${kind}#${num}(等待已摘、无派工标签)"
               continue ;;
            2) log "greedy：${kind} #${num} 本轮不续工（${REQUESTER_BOT_WAIT_REASON}），下轮再判"
               continue ;;
            # 机器人贴回了答复却没打派工标签（GitHub#619）：本轮不入队，替它补打派工标签，下一轮明确派工
            3) first=$(autopilot_snapshot_item "$([ "$kind" = issue ] && echo issues || echo pulls)" "$num" \
                       | requester_bot_first_key "$kind" greedy "$REQUESTER_BOT_WAIT_DOC") || first=""
               requester_bot_backfill "$kind" "$num" greedy "$first"
               continue ;;
        esac
        queued_keys[$key]=1
        prio=$(priority_rank "$labels_csv" "$num")
        stage=$(stage_rank "$kind" "" "$num")
        # ⚠️ 字段数必须跟 label 那趟**一模一样**（11 个）。这里少写一个 ${US} 的后果不是
        # 报错，而是整行往前错一位：title 落进 prompt_kind → dispatch 拿它去找
        # "知识地图里，有空白的知识点.template.md" → 找不到 → 悄悄回落到 8 行的内联兜底
        # prompt（"读 issue → 实现 → 开 PR → 翻 pending/human"），于是 worker 跳过设计
        # 阶段、跳过交叉 review、不贴测试输出，看日志却一切正常。2026-09-02 issue #833
        # 就是这么翻车的。改这行前先数一遍 US 的个数。
        QUEUE_ROWS+="${prio}${US}${stage}${US}${updated}${US}${kind}${US}${num}${US}${branch}${US}${US}${WORKER_MODEL}${US}${US}${US}free${US}${title}"$'\n'
    done <<< "$raw"
}

# 收集顺序 = 同条目挂多个触发 label 时的取舍顺序（fable > 默认 > 追加 > review），
# 与排序无关：排序只认上面那三个键。
collect_queue_rows issue "$LABEL_PENDING_AGENT_FABLE" "$FABLE_MODEL" "$FABLE_WORKER_AGENT" ""
collect_queue_rows issue "$LABEL_PENDING_AGENT_DEFAULT" "$WORKER_MODEL" "" ""
collect_queue_rows pr "$LABEL_PENDING_AGENT_FABLE" "$FABLE_MODEL" "$FABLE_WORKER_AGENT" ""
collect_queue_rows pr "$LABEL_PENDING_AGENT_DEFAULT" "$WORKER_MODEL" "" ""
# 追加触发 label（LABEL_PENDING_AGENT_EXTRA，多机分工用）：参数跟 DEFAULT 那趟完全一致，
# 只是标签名不同 —— 同一套模板、同一个 worker、同一个模型。
#
# 必须排在 greedy 兜底趟**之前**：greedy 入队时 trigger_label 留空，下游会回落成
# LABEL_PENDING_AGENT_DEFAULT，于是派工后摘掉的是 pending/agent 而不是 pending/agent/05，
# 那个 /05 标签就永远留在条目上，下一轮又被捡起来。走这一趟才会带对触发 label。
if [ -n "${LABEL_PENDING_AGENT_EXTRA:-}" ]; then
    while IFS= read -r _extra_label; do
        [ -n "$_extra_label" ] || continue
        collect_queue_rows issue "$_extra_label" "$WORKER_MODEL" "" ""
        collect_queue_rows pr    "$_extra_label" "$WORKER_MODEL" "" ""
    done < <(printf '%s\n' "$LABEL_PENDING_AGENT_EXTRA" | tr ',' '\n')
fi
# 托管（GitHub#114）：只挂托管标签、没有任何状态 / 触发标签的 issue，当作普通派工标签收进来。
# 挂着别的标签的托管 issue 已经在某个流程里（上面几趟或复审那趟会收，或在等人 / 等 PR），不在这里收。
# 授权不成立（标签不是维护者打的）不派：只打托管标签不等于有人说了开工。
# 外部需求机器人期间等待标签被提前摘掉的，也不派（GitHub#162，同 greedy 兜底趟）。
# 被拒的结果按 issue 的更新时间记下，issue 没动过就不再每轮去查标签记录。
collect_autopilot_rows() {
    autopilot_configured || return 0
    local raw num branch updated labels_csv title key ij rc prio stage first
    raw=$(snapshot_rows issue "$LABEL_AUTOPILOT" 2>/dev/null || true)
    [ -n "$raw" ] || return 0
    while IFS=$'\t' read -r num branch updated labels_csv title; do
        [ -n "$num" ] || continue
        key="issue:$num"
        [ -z "${queued_keys[$key]:-}" ] || continue
        autopilot_labels_in_flow "$labels_csv" && continue
        # 卡住检测停住的条目（GitHub#339）：不自动开工，也不替它写标签
        if stuck_dispatch_hold issue "$num" ""; then
            STUCK_HELD+=" issue#${num}(托管)"
            continue
        fi
        if ci_report_dispatch_hold "$num"; then
            ci_report_hold_note "$num"
            continue
        fi
        if ! autopilot_enabled; then
            # 托管需要复审关卡把关；没配就不托管，说一次、交人
            if autopilot_notice_once "$STATE_FILE" "$num" no-review-gate "⚠️ **托管标签 \`$LABEL_AUTOPILOT\` 不生效：本项目没有开复审关卡**

托管靠独立复审把关、通过后自动合并；本项目没配复审标签，就没人把关，所以不托管。已转人工（\`$LABEL_PENDING_HUMAN\`）。要开工请打 \`$LABEL_PENDING_AGENT_DEFAULT\` 走普通流程。"; then
                run_gh "label 翻转 (托管 issue #$num 没有复审关卡 → $LABEL_PENDING_HUMAN)" \
                    gh_label_flip "$num" --add "$LABEL_PENDING_HUMAN" || true
                pace_mark_acted
            fi
            continue
        fi
        # 记录带判定规则版本（AUTOPILOT_JUDGE_REV）：旧版按旧规则记下的拒绝对不上，按新规则重判一次
        if [ "$(autopilot_state_get "$STATE_FILE" '.denied[$n]' --arg n "$num")" = "$AUTOPILOT_JUDGE_REV|$updated" ]; then
            continue
        fi
        ij=$(autopilot_snapshot_item issues "$num") || continue
        [ -n "$ij" ] || continue
        rc=0; autopilot_authorization "$num" "$ij" || rc=$?
        case "$rc" in
            0)
                # 只挂托管标签 = 自动开工。等待标签被提前摘掉、之后没人打派工标签的不开工（GitHub#162）
                rc=0; requester_bot_wait_hold "$num" || rc=$?
                case "$rc" in
                    0) [ -n "$REQUESTER_BOT_WAIT_LOGGED" ] || log "托管：issue #$num 不自动开工——${REQUESTER_BOT_WAIT_REASON}，等有人打派工标签"
                       continue ;;
                    2) log "托管：issue #$num 本轮不自动开工（${REQUESTER_BOT_WAIT_REASON}），下轮再判"
                       continue ;;
                    # 机器人贴回了答复却没打派工标签（GitHub#619）：替它补打，下一轮明确派工
                    3) first=$(ad=$(requester_bot_auth_doc) && [ -n "$ad" ] \
                               && printf '%s' "$ij" | requester_bot_first_key issue "$ad" "$REQUESTER_BOT_WAIT_DOC") || first=""
                       requester_bot_backfill issue "$num" autopilot-issue "$first"
                       continue ;;
                esac
                queued_keys[$key]=1
                prio=$(priority_rank "$labels_csv" "$num")
                stage=$(stage_rank issue "$LABEL_PENDING_AGENT_DEFAULT" "$num")
                log "托管：issue #$num 只挂着托管标签（$AUTOPILOT_ACTOR 打的）→ 当作 $LABEL_PENDING_AGENT_DEFAULT 派工"
                QUEUE_ROWS+="${prio}${US}${stage}${US}${updated}${US}issue${US}${num}${US}-${US}${LABEL_PENDING_AGENT_DEFAULT}${US}${WORKER_MODEL}${US}${US}${US}autopilot${US}${title}"$'\n'
                ;;
            1)
                log "托管：issue #$num 只挂着托管标签，但授权不成立（${AUTOPILOT_REASON}）→ 不派工"
                autopilot_note_denial "$STATE_FILE" "$num"
                autopilot_state_set "$STATE_FILE" '.denied[$n] = $u' --arg n "$num" --arg u "$AUTOPILOT_JUDGE_REV|$updated" || true
                ;;
            *)
                log "托管：issue #$num 的托管授权判不了（${AUTOPILOT_REASON}），下轮再看"
                ;;
        esac
    done <<< "$raw"
}
collect_autopilot_rows
if [ "$AUTOPILOT_ACTED" = 1 ]; then pace_mark_acted; fi

# 交叉 review 关卡：用另一个 agent（默认 codex）+ review 专用模板。留空则整段跳过。
if [ -n "${LABEL_PENDING_REVIEW:-}" ]; then
    collect_queue_rows issue "$LABEL_PENDING_REVIEW" "$REVIEW_MODEL" "$REVIEW_WORKER_AGENT" "review"
    collect_queue_rows pr "$LABEL_PENDING_REVIEW" "$REVIEW_MODEL" "$REVIEW_WORKER_AGENT" "review"
fi

# greedy：label 那几趟跑完之后兜底收剩下的（模式校验在 _lib.sh，这里只认最终值）
if [ "${DISPATCH_MODE:-label}" = "greedy" ]; then
    collect_queue_rows_greedy issue
    collect_queue_rows_greedy pr
    if [ -n "${GREEDY_SKIPPED:-}" ]; then
        log_debug "greedy 跳过（括号里是挡住它的 label）:$GREEDY_SKIPPED"
    fi
fi

if [ -n "$STUCK_HELD" ]; then
    log "卡住检测已停手、本轮不派工的条目（括号里是没被采用的触发来源；恢复办法见条目上的停住说明）:$STUCK_HELD"
fi
if [ -n "$RECOVER_HELD" ]; then
    log "正在换新对话、有人暂停着，本轮不派工（摘掉括号里的标签就继续）:$RECOVER_HELD"
fi
ci_report_hold_flush

if [ -n "$REVIEW_CAPPED" ]; then
    log_debug "review 轮次已用尽、挂着 $LABEL_PENDING_HUMAN 等人工（本轮不派工，摘掉该标签才恢复）:$REVIEW_CAPPED"
fi

QUEUE_SORTED=""
if [ -n "$QUEUE_ROWS" ]; then
    QUEUE_SORTED=$(printf '%s' "$QUEUE_ROWS" | sort -t"$US" -k1,1n -k2,2n -k3,3)
fi

runlog_candidates "$QUEUE_SORTED"
runlog_step dispatch
if [ -n "$QUEUE_SORTED" ]; then
    # 队列顺序整行打出来：并发满时到底谁插了谁的队，只看这一行就够
    queue_summary=$(printf '%s\n' "$QUEUE_SORTED" | awk -v FS="$US" '
        { stage = ($2 == 0 ? "review打回" : ($2 == 1 ? "续作" : "全新"));
          printf "%s%s#%s(p%s,%s)", (NR > 1 ? " " : ""), ($4 == "pr" ? "PR" : "issue"), $5, $1, stage }')
    log "派工队列 $(printf '%s\n' "$QUEUE_SORTED" | wc -l) 项（mode=${DISPATCH_MODE:-label}），按「优先级/阶段/等待」排：$queue_summary"

    while IFS="$US" read -r q_prio q_stage q_updated q_kind q_num q_branch q_label q_model q_agent q_kind_prompt q_src q_title; do
        [ -n "${q_num:-}" ] || continue
        if [ "$q_kind" = "issue" ]; then
            dispatch_one_issue "$q_num" "$q_title" "$q_label" "$q_model" "$q_agent" "$q_kind_prompt" "$q_src"
        else
            dispatch_one_pr "$q_num" "$q_branch" "$q_label" "$q_model" "$q_agent" "$q_kind_prompt" "$q_src"
        fi
    done < <(printf '%s\n' "$QUEUE_SORTED")
fi
usage_limit_skip_summary

runlog_step autopilot
# ── 2b. 托管自动合并（GitHub#114）──
# 放在派工之后、合并清理之前：这一轮合进去的 PR，这一轮的清理就能收尾（Done 标签、worktree）。
# 条件与「为什么这样判」都在 _lib.sh 的 autopilot_merge_one 上面。托管关闭时直接返回。
# 维护者在 PR 上打了托管标签：接手、翻回复审（GitHub#128）。放在合并之前：接手的 PR 先过复审，不会同一轮就合。
autopilot_takeover_tick "$STATE_FILE" || true
# 托管 PR 上补一份托管标签 / 授权没了收回（GitHub#190）。放在合并之前：合并前许可要求 PR 上挂着它
autopilot_mirror_tick "$STATE_FILE" || true
autopilot_merge_tick "$STATE_FILE" || true
# 托管关掉之后：本机托管过、还挂着等合并的 PR 交给人（GitHub#124）。从没开过托管的项目零调用。
autopilot_off_sweep "$STATE_FILE" || true
if [ "$AUTOPILOT_ACTED" = 1 ]; then pace_mark_acted; fi

runlog_step cleanup
# ── 3. 合并后的交接（GitHub#656）与本机清理 ──
# 合并发现和交接（清单评论、标签、机器人通知）每轮都做；AUTO_CLEANUP_ON_MERGE=false 只关掉本机清理那一步
# （清理状态记「已终止」，交接照常），以及 3 后面那几段（子项汇总、最新站、关闭未合并的收尾）
# Bootstrap：state.json 第一次出现这字段 = 把当前所有 merged PR 标已清，
# 避免历史 PR 被乱清
if [ "$(jq -r '.cleaned_prs // "MISSING"' "$STATE_FILE")" = "MISSING" ]; then
    initial=$(gh pr list --repo "$REPO" --state merged --limit 200 \
        --json number --jq '[.[].number]' 2>/dev/null || echo '[]')
    [ -z "$initial" ] && initial='[]'
    tmp=$(mktemp)
    jq ".cleaned_prs = $initial" "$STATE_FILE" > "$tmp" && mv "$tmp" "$STATE_FILE"
    log "auto-cleanup bootstrap: 标记 $(echo "$initial" | jq length) 个历史 merged PR 为已清"
fi

# 托管合并预存了依据、结果还没确认的 PR：先现读确认（方案 T3；确认已合并就是合并发现）
mf_ap_confirm_tick
# 合并发现（T4）：一次读最近 30 个已合并 PR（带正文、合并时间、合并提交、分支），新发现的一次落盘。
# 列表整个读失败 → 本轮不发现、不清理（现状）；落盘失败 → 整段停下，下轮重来
MF_LIST=$(mktemp); MF_DISCOVERED=0   # 机器人通知只认这一轮列表发现成功（上面托管确认用的同一个函数也会置 1）
if gh pr list --repo "$REPO" --state merged --limit 30 \
    --json number,headRefName,body,mergedAt,mergeCommit,baseRefName,headRefOid,headRepository,headRepositoryOwner,title > "$MF_LIST" 2>/dev/null \
   && jq -e 'type == "array"' "$MF_LIST" >/dev/null 2>&1 && mf_discover "$MF_LIST"; then
    if [ "${AUTO_CLEANUP_ON_MERGE:-true}" != "false" ]; then
        while IFS=$'\t' read -r prnum branch; do
            [[ "$prnum" =~ ^[0-9]+$ ]] || continue
            if jq -e ".cleaned_prs | index($prnum)" "$STATE_FILE" >/dev/null 2>&1; then
                continue
            fi
            # 逐条看合并发现已落盘、清理还在「待重试」的记录（列表发现的，和托管合并后现读确认的）；
            # 清理已终止的（归属未知、或被挤出窗口）、已清理的不在这里
            issue_n=$(mf_get '.prs[$p].work // .prs[$p].target // ""' --arg p "$prnum" | jq -r .)
            if [ -z "$issue_n" ]; then
                # 正文读不到、分支名也认不出属于哪个 issue（GitHub#656）：不回落到 PR 编号去清理，留给维护者
                log "auto-cleanup: PR #$prnum 认不出属于哪个 issue，不做本机清理（本机还剩什么由维护者确认）"
                mf_cleanup_mark "$prnum" ended skipped || true
                continue
            fi
            # 卡住检测停住的条目（GitHub#339）：这个 PR 自己（合并后下一轮清掉停住记录）或它背后的
            # issue 停住时，清理和收尾先不做、不记已清理，解除后的那一轮再做。
            if stuck_enabled; then
                if stuck_frozen "$prnum" || stuck_frozen "$issue_n"; then
                    stuck_skip_note "合并后的清理和收尾" "$prnum"
                    continue
                fi
            fi
            NEW_MERGE_SEEN=1
            pace_mark_acted
            log "auto-cleanup PR #$prnum (issue #$issue_n) → cleanup-issue.sh --force"
            # PR 已合并，worktree 残留文件（构建产物、QR 码等）不需要保留，--force 强删。
            # 默认不删本地分支（保留 commit 历史可 checkout / git log）；
            # 远端分支 daemon 从来不动（GitHub auto-delete-branch-on-merge 由仓库设置控制）。
            # 想顺手删本地，用户手动 `cleanup-issue.sh <N> --delete-branch`。
            # 清理不写任何 GitHub 标签（GitHub#656）：PR 的 Done、issue 的标签和评论都由合并后的交接做，
            # 交接等这里成功（或判定不再重试）之后才发
            if bash "$SCRIPT_DIR/cleanup-issue.sh" "$issue_n" --force 2>&1; then
                tmp=$(mktemp)
                jq ".cleaned_prs += [$prnum]" "$STATE_FILE" > "$tmp" && mv "$tmp" "$STATE_FILE"
                remember_worker_model "$issue_n" ""
                remember_trigger_label "$issue_n" ""
                mf_cleanup_mark "$prnum" done || true
                MF_CLEANED_THIS_ROUND="${MF_CLEANED_THIS_ROUND}${issue_n} "
                log "  auto-cleanup PR #$prnum done"
            else
                mf_cleanup_mark "$prnum" retry || true
                log "  auto-cleanup PR #$prnum 失败（busy/dirty/hook 报错），下轮重试"
            fi
        done < <(jq -r '(.merge_followup.prs // {}) | to_entries[] | select((.value.found // false) and .value.cleanup == "retry")
                         | "\(.key)\t\(.value.head_ref // "")"' "$STATE_FILE" 2>/dev/null)
        mf_cleanup_settle "$MF_LIST"
    fi
fi
rm -f "$MF_LIST"
# 合并清理关着：清理不做，「待重试」的一律记「已终止」，交接不等它
if [ "${AUTO_CLEANUP_ON_MERGE:-true}" = "false" ]; then mf_cleanup_off || true; fi
# 交接：每个目标一条清单评论 + 标签，机器人通知随后入队
mf_handover_tick || true

if [ "${AUTO_CLEANUP_ON_MERGE:-true}" != "false" ]; then
    # 重试队列：父 issue 汇总没做成的（#43）
    sub_issue_rollup_drain "$STATE_FILE" || true
    # 子项留给人关 / 子项在别的仓库时，由父 issue 这一侧发现「子项全部完成」（GitHub#233）
    sub_issue_rollup_discover "$STATE_FILE" || true

    # ── 3b. merge 钩子：新 merge → 刷新常驻「最新站」（GigleTutor-Web#516，Q1=A）──
    # 项目 config 里 LATEST_SITE_REFRESH=true 才启用；脚本自身幂等（HEAD 没变且
    # session 活着直接跳过），后台跑不阻塞轮询；build 失败保留旧 session。
    if [ -n "${NEW_MERGE_SEEN:-}" ] && [ "${LATEST_SITE_REFRESH:-false}" = "true" ]; then
        log "merge 钩子：检测到新 merged PR → 后台刷新最新站（log → $STATE_DIR/latest-site.log）"
        nohup bash "$SCRIPT_DIR/refresh-latest-site.sh" >> "$STATE_DIR/latest-site.log" 2>&1 &
    fi

    # ── 3c. PR closed 但没 merge → 摘掉 issue 上残留的 pending/PR ──
    # § 3 只走 merged 那条路。PR 被**关闭而非合并**（方案被推翻 / 拆成新 PR 重开 /
    # 作者放弃）时没有任何地方翻 label，issue 就一直挂着 pending/PR——列表上显示
    # 「工作已转 PR 跟踪」，而那个 PR 早就没了（GigleTutor-Web #64 / #274 / #336 即此）。
    #
    # 只动 label，不碰 worktree / 分支：PR 关掉不等于那些 commit 该删，很可能还要在
    # 新 PR 里捡回来。真正的清理仍归 § 4（issue 被 close 时）或用户手动 cleanup-issue.sh。
    #
    # 用 --search 而不是 --state closed：后者把 merged 也算作 closed，且按**创建**时间
    # 倒序——未合并的 PR 往往创建得早、关得晚，本机实测 5 个全排在第 141~180 名，
    # `--limit 30` 的窗口一个都扫不到，规则等于白写。is:unmerged + sort:updated-desc 才对。
    unmerged_prs=$(gh pr list --repo "$REPO" --search "is:closed is:unmerged sort:updated-desc" \
        --limit 30 --json number,headRefName --jq '.[] | "\(.number)\t\(.headRefName)"' 2>/dev/null || true)

    if [ -n "$unmerged_prs" ]; then
        # 还开着的 PR 各自对应的工作编号。懒加载：只有真有待处理项才多花这一次 API。
        open_worknums=""
        while IFS=$'\t' read -r prnum branch; do
            [ -z "$prnum" ] && continue
            if jq -e --argjson n "$prnum" '(.unmerged_prs_handled // []) | index($n)' "$STATE_FILE" >/dev/null 2>&1; then
                continue
            fi

            if [ -z "$open_worknums" ]; then
                while IFS=$'\t' read -r opr obr; do
                    [ -z "$opr" ] && continue
                    open_worknums="$open_worknums $(pr_to_issue_num "$opr" "$obr") "
                done < <(gh pr list --repo "$REPO" --state open --limit 100 \
                    --json number,headRefName --jq '.[] | "\(.number)\t\(.headRefName)"' 2>/dev/null || true)
                # 一个 open PR 都没有时也要置成非空，否则每轮循环都重新拉一次
                open_worknums="${open_worknums:- }"
            fi

            issue_n=$(pr_to_issue_num "$prnum" "$branch")
            # 卡住检测停住的条目（GitHub#339）：PR 自己（关了也仍然停住）或它背后的 issue 停住时，
            # 不替 issue 翻标签、不通知、不记已处理，解除后再判。功能关着时恒为否。
            if stuck_frozen "$prnum" || stuck_frozen "$issue_n"; then
                stuck_skip_note "PR 关闭未合并后的 issue 标签" "$prnum"
                continue
            fi
            # 走 /issues/N 而不是 gh issue view：这个 endpoint 同时覆盖 issue 和 PR，
            # standalone PR（pr_to_issue_num 兜底成 PR 编号自己）也查得到，不会 not found。
            issue_json=$(gh api "repos/$REPO/issues/$issue_n" --jq '{s: .state, l: [.labels[].name]}' 2>/dev/null || true)
            if [ -z "$issue_json" ]; then
                log "PR #$prnum (closed 未合并): 读 #$issue_n 失败，下轮重试"
                continue
            fi

            if printf '%s' "$issue_json" | jq -e --arg L "$LABEL_PENDING_PR" '.l | index($L)' >/dev/null 2>&1; then
                # 同一个 issue 完全可能「旧 PR 关了、新 PR 开着」，这时 pending/PR 属于
                # 新那个，摘了就把还在 review 的工作从看板上抹掉了。此处不标记已处理，
                # 等新 PR 有结果后的某一轮再重新判定。
                case "$open_worknums" in
                    *" $issue_n "*)
                        log "PR #$prnum closed 未合并，但 #$issue_n 还有别的 PR 开着 → 保留 $LABEL_PENDING_PR"
                        continue
                        ;;
                esac

                issue_state=$(printf '%s' "$issue_json" | jq -r '.s' | tr '[:upper:]' '[:lower:]')
                if [ "$issue_state" = "open" ]; then
                    # PR 没落地、issue 还开着 → 这事回到人手上决策
                    pace_mark_acted
                    run_gh "PR #$prnum closed 未合并 → issue #$issue_n $LABEL_PENDING_PR → $LABEL_PENDING_HUMAN" \
                        gh_label_flip "$issue_n" \
                        --add "$LABEL_PENDING_HUMAN" \
                        --remove "$LABEL_PENDING_PR" || true
                    log "PR #$prnum closed 未合并 → issue #$issue_n OPEN，$LABEL_PENDING_PR → $LABEL_PENDING_HUMAN"
                else
                    # issue 早已 close，人已经处理完 → 只摘残留标签，不加任何 pending 态
                    pace_mark_acted
                    run_gh "PR #$prnum closed 未合并 → issue #$issue_n 摘 $LABEL_PENDING_PR" \
                        gh_label_flip "$issue_n" \
                        --remove "$LABEL_PENDING_PR" || true
                    log "PR #$prnum closed 未合并 → issue #$issue_n 已 CLOSED，摘掉残留 $LABEL_PENDING_PR"
                fi
            fi

            # 可能来自外部需求机器人提的需求 → 入队，由清队时判断要不要告诉它「关闭未合并」
            # （GitHub#97；功能关闭时不入队）。是不是机器人的需求、这项需求还有没有别的 PR 开着，
            # 都在清队时每次现查，这里不判断。和 unmerged_prs_handled 同一时刻入队，不会重复。
            requester_bot_done_enqueue "$prnum" closed "$STATE_FILE"
            tmp=$(mktemp)
            jq --argjson n "$prnum" '.unmerged_prs_handled = ((.unmerged_prs_handled // []) + [$n])' \
                "$STATE_FILE" > "$tmp" && mv "$tmp" "$STATE_FILE"
        done <<< "$unmerged_prs"
    fi
    # 合并 / 关闭的结果通知外部需求机器人（GitHub#97）：放在 § 3 和 § 3c 都入过队之后清队。
    # 队列为空时只读一次本地 state.json，不碰 GitHub。
    requester_bot_done_drain "$STATE_FILE" || true

    # ── 4. 自动 cleanup 直接 close 的 issue（无关联 merged PR）──
    # § 3 通过 PR 反推 issue 清理；但有的 issue 不经 PR 直接被 close（duplicate / won't
    # fix / 决定不做了）—— § 3 看不到。这里扫最近 closed issue 兜底。
    # cleanup-issue.sh 是 idempotent（worktree / session 不存在就 skip），即便 § 3 已清
    # 过的 issue 这里再跑一次也无害。
    if [ "$(jq -r '.cleaned_issues // "MISSING"' "$STATE_FILE")" = "MISSING" ]; then
        initial=$(gh issue list --repo "$REPO" --state closed --limit 200 \
            --json number --jq '[.[].number]' 2>/dev/null || echo '[]')
        [ -z "$initial" ] && initial='[]'
        tmp=$(mktemp)
        jq ".cleaned_issues = $initial" "$STATE_FILE" > "$tmp" && mv "$tmp" "$STATE_FILE"
        log "auto-cleanup bootstrap (closed issues): 标记 $(echo "$initial" | jq length) 个历史 closed issue 为已清"
    fi

    recent_closed=$(gh issue list --repo "$REPO" --state closed --limit 30 \
        --json number --jq '.[].number' 2>/dev/null || true)

    if [ -n "$recent_closed" ]; then
        while read -r issnum; do
            [ -z "$issnum" ] && continue
            if jq -e ".cleaned_issues | index($issnum)" "$STATE_FILE" >/dev/null 2>&1; then
                continue
            fi
            pace_mark_acted
            # 人手动关闭的 issue 打 Done（GitHub#159）：先入队、和下面的清理互不牵连，见 _lib.sh closed_done_label
            closed_done_enqueue "$issnum" "$STATE_FILE"
            log "auto-cleanup closed issue #$issnum → cleanup-issue.sh --force"
            if bash "$SCRIPT_DIR/cleanup-issue.sh" "$issnum" --force 2>&1; then
                tmp=$(mktemp)
                jq ".cleaned_issues += [$issnum]" "$STATE_FILE" > "$tmp" && mv "$tmp" "$STATE_FILE"
                closed_done_forget "$issnum" "$STATE_FILE"
                remember_worker_model "$issnum" ""
                remember_trigger_label "$issnum" ""
                log "  auto-cleanup closed issue #$issnum done"
            else
                log "  auto-cleanup closed issue #$issnum 失败（busy/dirty），下轮重试"
            fi
        done <<< "$recent_closed"
    fi
    closed_done_drain "$STATE_FILE" || true
fi

runlog_step followups
# ── 3d. 等人审的 PR 与目标分支冲突（GitHub#86）──
# 放在合并清理之后：这一轮刚合进去的提交，这一轮就能查到。逻辑和「为什么只在目标分支
# 动了时才问」都在 _lib.sh 的 pending_human_conflict_tick 上面。
# 配 PENDING_HUMAN_CONFLICT_CHECK=false 关掉整段。
pending_human_conflict_tick "$STATE_FILE" || true
if [ "${PR_CONFLICT_ACTED:-0}" = 1 ]; then pace_mark_acted; fi

# ── 3f. 等前置的条目：前置全部完成 → 翻回触发标签接着干（GitHub#157）──
# 放在派工之后：这一轮翻回去的条目下一轮派工（翻标签算有动静，下一轮不会被退避推迟）。
# LABEL_PENDING_BLOCKED 留空时一次 GitHub 调用都不发、不碰 state.json。
blocked_tick "$STATE_FILE" || true
if [ "${BLOCKED_ACTED:-0}" = 1 ]; then pace_mark_acted; fi

# Durable merge review queue is independent of cleanup success and worker labels.
if [ "${POST_MERGE_RETROSPECTIVE:-true}" = true ]; then
    nohup bash "$SCRIPT_DIR/post-merge-retrospective.sh" >> "$STATE_DIR/retrospective.log" 2>&1 &
fi

# ── 3e. 把本仓库的 issue / PR 补进配置的 Project（GitHub#116）──
# 放在派工和清理全部做完之后；AUTO_ADD_PROJECTS 留空时一次 GitHub 调用都不发。
project_auto_add_tick

# ── 3e2. 新建的 issue / PR 自动把提出者设为 assignee（GitHub#690）──
# 同样放在派工和清理之后、独立子进程；AUTO_ASSIGN_REQUESTER 和 AUTO_ASSIGN_PENDING_HUMAN（GitHub#839，
# 等人时把要处理的人加进 assignee）都不是 true 时一次 GitHub 调用都不发。
auto_assign_tick

# ── 3g. 配置缺新功能的设置 → 提示维护者（GitHub#289）──
# 纯本地比对；缺项集合不变时一次 GitHub 调用都不发。只在调度器起的轮询里运行。
config_notice_tick || true

# ── 3h. 令牌脱敏的定期扫描（GitHub#342）──
# 只动本机文件、不碰 GitHub，所以不标 PACE_ACTED；没到间隔时就是读一个时间文件。
redact_scan_tick

# ── 4. 缺价自动抓价（GitHub#51）──
# 只动本机缓存、不碰 GitHub，所以不标 PACE_ACTED；没有缺价标记时就是一次 ls。
price_fetch_tick

runlog_step pace-record
# ── 5. 记录本轮节奏（issue #35）──
# 必须放在最后：上面任何一段做了事都已经把 PACE_ACTED 标上了。
#
# 「有动静」= 下面任意一条成立，成立就立刻回到不退避、安静计时归零：
#   · daemon 自己动了手（PACE_ACTED）
#   · GitHub 上还挂着 doing/agent（active_keys）或本机还有 worker session 活着
#     —— 有人在干活时回收和 self-heal 的响应速度不能被退避拖慢
#   · 队列里有待派工的活（哪怕这轮因为并发满没派出去）
#   · 仓库变了（指纹，在 pace_record_ok 里比）
pace_active=0
if [ "$PACE_ACTED" = 1 ]; then pace_active=1; fi
if [ "${#active_keys[@]}" -gt 0 ]; then pace_active=1; fi
if [ -n "${QUEUE_SORTED:-}" ]; then pace_active=1; fi
if [ -n "$(list_worker_sessions)" ]; then pace_active=1; fi
# 算不出指纹就传空串：pace_record_ok 会保守当作「有动静」，并保留上一轮的指纹不覆盖。
# 绝不能把「算不出来」写成空指纹存下去——下一轮会把它读成「所有条目都消失了」。
if [ -n "${POLL_BACKOFF_LADDER:-}" ]; then
    pace_fp=$(pace_fingerprint 2>/dev/null) || pace_fp=""
    # 有条目在等前置（GitHub#157）：下一轮最晚 BLOCKED_RECHECK_SECS 后，前置完成后才接得上。
    # 只管「下一轮跑不跑」；第一次发现新挂上的等待仍按原来的节奏（闸门在任何 GitHub 读取之前）。
    pace_cap=""
    if [ "${BLOCKED_WAITING:-0}" = 1 ]; then pace_cap="$BLOCKED_RECHECK_SECS"; fi
    # 有 agent 在等用量上限解除、或有条目转人工还没做完（GitHub#341）：到点后一两分钟内要能恢复
    if [ "${USAGE_LIMIT_WAITING:-0}" = 1 ] && { [ -z "$pace_cap" ] || [ "$pace_cap" -gt "$USAGE_LIMIT_PACE_SECS" ]; }; then
        pace_cap="$USAGE_LIMIT_PACE_SECS"
    fi
    pace_record_ok "$pace_active" "$pace_fp" "$pace_cap"
    if [ "${PACE_TIER_SECS:-0}" -eq 0 ]; then
        log_debug "本轮节奏：不退避（已安静 $(pace_human_secs "${PACE_QUIET_SECS:-0}")），下个 tick 照跑"
    else
        log "本轮节奏：已安静 $(pace_human_secs "${PACE_QUIET_SECS:-0}") → 下一轮 $(pace_human_secs "${PACE_TIER_SECS:-0}") 后"
    fi
fi

log "===== poll done ====="
runlog_outcome ok

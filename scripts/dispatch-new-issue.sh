#!/usr/bin/env bash
# 新 issue 派工：建 worktree、起 worker agent session、立刻把 label 翻回 agent/doing。
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=_lib.sh
source "$SCRIPT_DIR/_lib.sh"
# 人在终端直接跑时先在本项目的轮询锁里重新起自己，过流程标签改名的闸门（GitHub#569）；由轮询拉起时什么都不做
poll_lock_enter "${BASH_SOURCE[0]}" "$@"

# 重测试排队开着时（GitHub#343），整个派工在条目锁里跑：和 cleanup-issue.sh 一先一后，
# 清理不会删掉正在启动的 worker 的工作树。没开时这两行什么都不做。
if heavy_enabled; then item_lock_reexec "${1:?need issue number}" "${BASH_SOURCE[0]}" "$@"; fi

# 派工时要一并摘掉的全部触发 label（含 LABEL_PENDING_AGENT_EXTRA 里的多机标签）。
# 装配一次，下面五处 --remove 共用；漏掉任何一个都会让同一条活被反复重开。
trigger_labels_array

# 敏感 env（GH_TOKEN 等）不走 `-e VAR=值`——那会把值写进 tmux 的 argv，而
# /proc/<pid>/cmdline 全局可读。改成 0600 文件 + worker shell 内 $(cat) 读回。
# 校验放在**脚本顶部**而不是某条派工分支里：这个脚本有多条 spawn 路径
# （resume / fresh / 各种 worktree 状态），放分支里必然漏掉一条。
# 缺了就当场拒绝派工，而不是让 worker 起来之后撞 403 被 self-heal 反复重派。
require_secret_env || exit 1


# 派工前先把主 checkout 同步到 origin/<base>：模板 / 项目脚本防 stale（GigleTutor-Web#516）
sync_project_checkout

ISSUE="${1:?need issue number}"
# 派工认领（GitHub#700）：认领了没交出就意外退出 → 复原；交任务开始后意外退出 → 结果不明（77）
dispatch_trap_install "$ISSUE"

WORKTREE="$(worktree_path "$ISSUE")"
TMUX_SESSION="$(tmux_session_name "$ISSUE")"
WORKER_SESSION="$(worker_session_name "$ISSUE")"
BRANCH="$(branch_name "$ISSUE")"
PROMPT_FILE="$(prompt_file_path new "$ISSUE")"
prompt_dir_ensure || { log "派工 #${ISSUE}：建不出提示词目录 $(prompt_dir)，本轮不派工"; exit 1; }

# 0. 定下这次启动的条目代数和启动编号（重测试排队，功能关着什么都不做）
heavy_launch_prepare "$ISSUE" || exit 1

# 1. 建 worktree。开工前要先问远端有没有任务分支，问不清就暂停、等人确认后再继续（GitHub#938，维护者选的），不计
# 失败、不自动重试。暂停的记录要在问之前写好，规矩见 _lib.sh 的 DISPATCH_HOLD_FAST_TRIES 上方
if [ -z "${STUCK_REL_CTX:-}" ] && ! dispatch_hold_open "$ISSUE" \
    "开工前要先问远端有没有这个 issue 的任务分支 \`$BRANCH\`，这次没问清（git 报错，或问到一半进程停了；原文在 daemon 机器的 poll.log 里）。远端可能已有做了一半的工作，所以没有从 \`main\` 另起一份，也没有起会话。这种情况第一次就暂停，不自动重试。" \
    "1. 在 daemon 所在机器的项目目录里执行 \`git ls-remote origin refs/heads/$BRANCH\`。还报错就先修好网络、凭据或远端地址；不报错就是能查清了：有一行正好是 \`refs/heads/$BRANCH\` 说明远端已有这个分支，没有这一行说明没有。
2. 等 daemon 把派工标签换成 \`$LABEL_PENDING_HUMAN\`（一般一两分钟）。没换好之前重新挂的派工标签不算，会被换掉。
3. 摘掉 \`$LABEL_PENDING_HUMAN\`，挂上 \`$LABEL_PENDING_AGENT\`。daemon 会重新问一次：已有就从那份接着做，确定没有才从 \`main\` 开始；还是问不清会再暂停，并再留一条同样的说明。"
then
    log "派工 #${ISSUE}：写不进 $(dispatch_hold_file "$ISSUE")，没有问远端、没有建目录"
    echo "拒绝派工：本机写不了暂停记录（状态目录下的 dispatch-hold），没有问远端，也没有建工作目录"
    exit 1
fi
_wt=0; bash "$SCRIPT_DIR/create-worktree.sh" "$ISSUE" main || _wt=$?
# 大于 128 = 被信号杀掉：不知道问没问清，按问不清算
if [ "$_wt" = "$WORKTREE_RC_BRANCH_UNKNOWN" ] || [ "$_wt" -gt 128 ]; then
    _r="$DISPATCH_RC_UNKNOWN"
    if [ -z "${STUCK_REL_CTX:-}" ]; then _r=0; dispatch_hold_step "$ISSUE" || _r=$?; fi
    DISPATCH_PHASE=done; exit "$_r"
fi
dispatch_hold_drop "$ISSUE"
[ "$_wt" = 0 ] || exit "$_wt"

# 2. 拉 issue 信息
issue_title="$(github_issue_title "$ISSUE")"

# 3. 写 prompt（用模板 + 占位）
# DISPATCH_PROMPT_KIND 由 agent-poll 按触发 label 指定（如 review 关卡用 "review"）；
# 不设就是本路径的默认模板。
TEMPLATE="$(compose_prompt_template "${DISPATCH_PROMPT_KIND:-new-issue}" "$ISSUE")" || { printf '%s\n' "$TEMPLATE"; exit 1; }

# 3a. 本工具拆出来的 sub-issue（#43）：方案已在父 issue 上确认过，跳过设计轮直接开发。
# 用 issue-comment 模板（开发阶段 § A，连同项目自己的 issue-comment.extra.md）打底，
# 末尾追加 sub-issue.template.md 说明「这是哪个父 issue 的哪一块、直接开干」——追加在最后，
# 在 prompt 里覆盖前文的决策树。三项核对（真有父子关系 / 正文标记 / bot 建的）任一不过
# → split_parent_of 返回空，照常走设计轮。review 等显式指定的 kind 不受影响。
PARENT_ISSUE=""
PARENT_REPO="$REPO"
if [ -z "${DISPATCH_PROMPT_KIND:-}" ]; then
    PARENT_ISSUE="$(split_parent_of "$ISSUE")"
    # 父 issue 在互通名单里的别的仓库（GitHub#233）：同三项核对，只是父 issue 不在本仓库
    if [ -z "$PARENT_ISSUE" ] && [ -n "${TRUSTED_REPOS:-}" ] \
       && sub_ij=$(gh api "repos/$REPO/issues/$ISSUE" 2>/dev/null) && split_parent_check "$ISSUE" "$sub_ij" \
       && [ "$(requester_bot_lc "$SPLIT_PARENT_REPO")" != "$(requester_bot_lc "$REPO")" ]; then
        PARENT_ISSUE="$SPLIT_PARENT_NUM"; PARENT_REPO="$SPLIT_PARENT_REPO"
    fi
fi
if [ -n "$PARENT_ISSUE" ]; then
    sub_base="$(compose_prompt_template issue-comment "$ISSUE")" || { printf '%s\n' "$sub_base"; exit 1; }
    sub_overlay="$(find_prompt_template sub-issue)"
    if [ -n "$sub_base" ] && [ -n "$sub_overlay" ]; then
        TEMPLATE="$STATE_DIR/prompt-composed-sub-issue.md"
        { cat "$sub_base"; printf '\n\n---\n\n'; cat "$sub_overlay"
          # 等前置（GitHub#157）：子项说明里「前置还没合并 → 交人」要在它**之后**改掉，后文才覆盖得了
          if blocked_enabled; then printf '\n\n---\n\n'; blocked_handoff_section sub-issue; fi
          # 父 issue 在别的仓库（GitHub#233）：上文读父 issue 的命令要换仓库
          if [ "$PARENT_REPO" != "$REPO" ]; then
              printf '\n\n---\n\n# 父 issue 在另一个仓库\n\n父 issue #%s 在 **%s**（不是本仓库）。上文读父 issue、列兄弟子项的两条命令，把 `--repo %s` 换成 `--repo %s`、`repos/%s/issues/%s/sub_issues` 换成 `repos/%s/issues/%s/sub_issues`。本子项的 PR 照常开在本仓库。\n' \
                  "$PARENT_ISSUE" "$PARENT_REPO" "$REPO" "$PARENT_REPO" "$REPO" "$PARENT_ISSUE" "$PARENT_REPO" "$PARENT_ISSUE"
          fi
        } > "$TEMPLATE"
        log "issue #$ISSUE 是 $(split_parent_ref "$PARENT_REPO" "$PARENT_ISSUE") 拆出的子项 → 跳过设计轮，直接开发"
    else
        log "⚠️ issue #$ISSUE 是 #$PARENT_ISSUE 的子项，但缺 issue-comment / sub-issue 模板 → 照常走设计轮"
        PARENT_ISSUE=""
    fi
fi
if [ -n "$TEMPLATE" ]; then
    sed \
        -e "s|\${ISSUE}|$ISSUE|g" \
        -e "s|\${REPO}|$REPO|g" \
        -e "s|\${TITLE}|${issue_title//|/\\|}|g" \
        -e "s|\${WORKTREE}|$WORKTREE|g" \
        -e "s|\${BRANCH}|$BRANCH|g" \
        -e "s|\${LABEL_PENDING_AGENT}|$LABEL_PENDING_AGENT|g" \
        -e "s|\${LABEL_PENDING_HUMAN}|$LABEL_PENDING_HUMAN|g" \
        -e "s|\${LABEL_PENDING_AGENT_DEFAULT}|$LABEL_PENDING_AGENT_DEFAULT|g" \
        -e "s|\${LABEL_PENDING_REVIEW}|$LABEL_PENDING_REVIEW|g" \
        -e "s|\${LABEL_REVIEW_OR_HUMAN}|$LABEL_REVIEW_OR_HUMAN|g" \
        -e "s|\${LABEL_DESIGN_REVIEW_OR_HUMAN}|$LABEL_DESIGN_REVIEW_OR_HUMAN|g" \
        -e "s|\${DESIGN_REVIEW_NOTE}|$DESIGN_REVIEW_NOTE|g" \
        -e "s|\${REVIEW_MAX_ROUNDS}|$REVIEW_MAX_ROUNDS|g" \
        -e "s|\${LABEL_AGENT_DOING}|$LABEL_AGENT_DOING|g" \
        -e "s|\${LABEL_PENDING_PR}|$LABEL_PENDING_PR|g" \
        -e "s|\${OUTPUT_LANGUAGE}|$OUTPUT_LANGUAGE|g" \
        -e "s|\${PR_CREATED_HOOK}|${PR_CREATED_HOOK:-}|g" \
        -e "s|\${PARENT_ISSUE}|$PARENT_ISSUE|g" \
        -e "s|\${TMUX_SESSION}|$TMUX_SESSION|g" \
        -e "s|\${PREVIEW_URL_HOST}|${PREVIEW_URL_HOST:-}|g" \
        -e "s|\${REVIEW_ASSET_BASE_URL}|${WEEKLY_REPORT_ASSET_ROOT_URL:-}|g" \
        -e "s|\${TASK_START_TS}|$(date '+%Y-%m-%d %H:%M:%S')|g" \
        -e "s|\${COMMENT_FOOTER}|$COMMENT_FOOTER|g" \
        -e "s|\${AGENT_TOKEN_USAGE_SCRIPT}|$AGENT_TOKEN_USAGE_SCRIPT|g" \
        -e "s|\${COMMENT_FOOTER_CMD}|$COMMENT_FOOTER_CMD|g" \
        -e "s|\${CAVIL_STEP_DIR}|$CAVIL_STEP_DIR|g" \
        -e "s|\${FEEDBACK_FP_CMD}|$FEEDBACK_FP_CMD|g" \
        -e "s|\${WORKER_AGENT}|$WORKER_AGENT|g" \
        -e "s|\${WORK_NUM}|$ISSUE|g" \
        "$TEMPLATE" > "$PROMPT_FILE"
    # 同时在进行的其他工作（GitHub#340）：清单是多行的、含别人写的标题，放在 sed 之后单独填
    concurrent_work_fill "$PROMPT_FILE" "$BRANCH" "$ISSUE" || true
    # 评论配图（GitHub#613）：配了出图地址时把讲出图的两条换成发布命令的说法；没配什么都不动
    asset_publish_fill "$PROMPT_FILE" "$ISSUE" || true
else
    # 兜底：内联 minimal prompt
    cat > "$PROMPT_FILE" <<EOF
你正在处理 GitHub issue #${ISSUE}（仓库 ${REPO}，标题：${issue_title}）。
工作目录 $WORKTREE  分支 ${BRANCH}。
读 issue → 实现 → 测试通过 → commit + push → gh pr create --base main (body 含 "Closes #$ISSUE")
拿到 PR 编号 <P> 后翻 label（走 REST 避免 bot PAT 缺 read:org 的 GraphQL 调用挂）：
  gh api -X POST "repos/$REPO/issues/<P>/labels" -f "labels[]=$LABEL_PENDING_HUMAN"
  gh api -X POST "repos/$REPO/issues/$ISSUE/labels" -f "labels[]=$LABEL_PENDING_HUMAN"
  gh api -X DELETE "repos/$REPO/issues/$ISSUE/labels/\$(printf '%s' "$LABEL_PENDING_AGENT" | jq -sRr @uri)" || true
最后回一句 "PR #<P> 已开" 停 idle。
EOF
fi

# 4. 起 tmux + worker agent（用 -e 显式传 GH_TOKEN 等 env，因为 tmux 默认不继承）
#    新 issue 一律起全新会话（worktree 刚建）；仍走这条路径是为了让本次
#    会话的 id 登记到注册表里，后面同角色再派工才认得回来。
#    agent_session_plan 要在当前 shell 里调（它设的全局在 $( ) 子 shell 里会丢）。
tmux_env=()
while IFS= read -r -d '' _tmux_e; do
    tmux_env+=("$_tmux_e")
done < <(tmux_env_args)
# 起会话之前，用 worker 实际会拿到的环境查一下 agent 命令在不在（GitHub#731）：
# 明确找不到就不起会话、直接转人工并退出；查不清照常往下走
agent_bin_gate "$ISSUE" "$ISSUE" "$TMUX_SESSION" new "$WORKTREE" "${tmux_env[@]}"
agent_session_plan "$ISSUE" "$WORKTREE" "$PROMPT_FILE" 1
log "spawn $TMUX_SESSION in $WORKTREE (agent=$WORKER_AGENT, 角色=$WORKER_SESSION_ROLE, $AGENT_LAUNCH_KIND)"
CMD="$(secret_env_prefix)$(agent_launch_command "$WORKTREE" "$WORKER_SESSION" "$PROMPT_FILE")" \
    || dispatch_refused_exit "$ISSUE"
agent_exit_wrap_into "$TMUX_SESSION"   # 程序退出时记下退出码（GitHub#731）
# 先认领（doing/agent 打上、触发标签摘掉、读回确认），再起会话交任务（GitHub#700）
dispatch_claim "$ISSUE"
# remain-on-exit 用 `\;` 链在同一次 tmux 调用里设上：worker 秒退时 pane 留尸，
# verify_fresh_session 才 capture 得到死因。隔语句再设会被亚毫秒级秒退抢跑（race）。
# 动用人的恢复指令的派工（GitHub#339）：启动会话之前的最后一次核对，起来之后把本次派工的记号
# 写在会话上。平时两句都什么都不做。
stuck_release_gate
dispatch_handing
tmux new-session -d -s "$TMUX_SESSION" "${tmux_env[@]}" -c "$WORKTREE" "$CMD" \
    \; set-option -w -t "$TMUX_SESSION" remain-on-exit on
stuck_release_mark_session

# 4.3 记下这次启动的 worker 进程（重测试排队：之后据此判断「起测试的 worker 还在不在」）
heavy_launch_record "$TMUX_SESSION"

# 4.4 给 tmux session 写入 GitHub issue 标题，并让 prefix+s 列表显示它
configure_tmux_session_display "$TMUX_SESSION" "$issue_title"

# 4.5 pane 输出旁路到日志文件，session 退出后仍可回看
start_session_logging "$TMUX_SESSION"

# 4.6 探活：fresh 路径没有 has-session-based fallback，worker 偶发秒退时
#     必须就地 capture 死因（否则 pipe-pane 一挂日志全空），并保持 label 干净
#     —— 起会话前已经认领（doing/agent）；没活起来就转人工（转之前先核对条目没被别人改过）。
if ! verify_fresh_session "$TMUX_SESSION"; then
    _exit_note="$(agent_exit_explain "$(agent_exit_read "$TMUX_SESSION" "$AGENT_EXIT_TOKEN")")"
    log "dispatch-new-issue: #$ISSUE worker 秒退（${_exit_note}）→ 翻 $LABEL_PENDING_AGENT 回 ${LABEL_PENDING_HUMAN}（死因见上方 capture，偶发的话重标 pending/agent 即可重试）"
    _r=0; dispatch_to_human "$ISSUE" \
        "worker 启动后立刻退出了（${_exit_note}）。死因已截在 daemon 机器的 poll.log 里。" \
        "偶发的话直接把标签改回 \`$LABEL_PENDING_AGENT\` 重试；再秒退就去 poll.log 看截下来的 pane 输出。" \
        "worker 秒退" || _r=$?
    DISPATCH_PHASE=done; [ "$_r" != 0 ] || _r=1
    exit "$_r"
fi

# 4.65 # 卡在目录信任确认框上 = 起了也不会干活：截屏、杀会话、转人工（GitHub#108）
dispatch_trust_gate "$ISSUE" "$TMUX_SESSION" "$WORKTREE"

# 4.7 启动侧钉不了 session id 的 driver（codex），到这里把它实际用上的 id 捞回来登记
agent_session_register_launched "$ISSUE" "$WORKTREE" "$PROMPT_FILE"

# 5. 标签在起会话之前就已认领好（dispatch_claim）；任务已交出，这一轮不再写本条的流程标签

log "dispatch-new-issue done: #$ISSUE -> $TMUX_SESSION"

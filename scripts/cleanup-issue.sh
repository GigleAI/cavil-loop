#!/usr/bin/env bash
# 清理一个完工的 issue（PR merge 后、或想中止任务时跑）。
# 用法：
#   bash scripts/cleanup-issue.sh <issue-number> [--force]
#   bash scripts/cleanup-issue.sh <issue-number> --keep-worktree  # 只杀 session，留 worktree
#
# 步骤：
#   1. 安全检查：worker session 不在「busy 处理中」（busy 时拒绝，--force 可绕过）
#   2. 跑项目级 CLEANUP_HOOK（如果 cavil-loop.config 里配了）
#      —— hook 拿到 env: ISSUE / WORKTREE / BRANCH / REPO / PROJECT_ROOT
#   3. 杀 worker tmux session
#   4. 删 worktree（除非 --keep-worktree）
#   5. 可选删本地分支（REMOVE_BRANCH=1 或 --delete-branch）
#
# 注意：**绝不删除远端分支**。远端 feature/issue-<N> 保留供 git log / 复盘 / 重 checkout。
# GitHub 的 auto-delete-branch-on-merge 由仓库 settings 控制，不归 daemon 管。
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=_lib.sh
source "$SCRIPT_DIR/_lib.sh"

ISSUE="${1:?need issue number}"
# 重测试排队（GitHub#343）：这个条目用过它的话，整个清理在条目锁里跑——和派工一先一后，
# 不会删掉正在启动的 worker 的工作树。确认没用过的条目这几行什么都不做，清理过程和以前一样；
# 查不到用没用过（记录目录、记录或清理代次读不到）时，功能没开也照用过处理：查清之前保留工作树、非 0 退出。
HEAVY_CLEANUP=0
if heavy_cleanup_needed "$ISSUE"; then
    item_lock_reexec "$ISSUE" "${BASH_SOURCE[0]}" "$@"
    HEAVY_CLEANUP=1
fi
shift || true

FORCE=0
KEEP_WORKTREE=0
DELETE_BRANCH=0
for arg in "$@"; do
    case "$arg" in
        --force) FORCE=1 ;;
        --keep-worktree) KEEP_WORKTREE=1 ;;
        --delete-branch) DELETE_BRANCH=1 ;;
        *) echo "unknown flag: $arg" >&2; exit 2 ;;
    esac
done

TMUX_SESSION="$(tmux_session_name "$ISSUE")"
WORKTREE="$(worktree_path "$ISSUE")"
BRANCH="$(branch_name "$ISSUE")"

log "cleanup-issue #$ISSUE: session=$TMUX_SESSION worktree=$WORKTREE branch=$BRANCH"

# ── 1. busy 检查 ──
if session_alive "$TMUX_SESSION" && agent_is_busy "$TMUX_SESSION"; then
    if [ "$FORCE" -ne 1 ]; then
        echo "❌ session $TMUX_SESSION 还在 busy（$WORKER_AGENT 在 processing）。" >&2
        echo "   强制清理：bash $0 $ISSUE --force" >&2
        exit 1
    fi
    log "session busy 但 --force：继续"
fi

# ── 1b. 重测试排队：条目的代数加一 ──
# 从这一刻起，这个条目之前起的 worker 再来登记 / 再轮到的重测试都不会启动；之后重新派工拿到的是
# 新代数，不受影响。读不出旧值 / 写不进去 → 什么都没动就退出。
if [ "$HEAVY_CLEANUP" = 1 ] && ! heavy_gen_bump "$ISSUE"; then
    echo "❌ 记不下条目 #$ISSUE 的清理代数，没有清理任何东西"
    exit 1
fi

# ── 2. 项目级 cleanup hook ──
if [ -n "${CLEANUP_HOOK:-}" ]; then
    hook="$CLEANUP_HOOK"
    # 相对路径解释为相对 PROJECT_ROOT
    [ "${hook#/}" = "$hook" ] && hook="$PROJECT_ROOT/$hook"
    if [ -f "$hook" ]; then
        log "running cleanup hook: $hook"
        ISSUE="$ISSUE" WORKTREE="$WORKTREE" BRANCH="$BRANCH" REPO="$REPO" \
            PROJECT_ROOT="$PROJECT_ROOT" \
            bash "$hook" 2>&1 | sed 's/^/  [hook] /' | redact_pipe | tee -a "$LOG_FILE" || \
            log "  ⚠️ hook 非零退出（继续 cleanup）"
    else
        log "  ⚠️ CLEANUP_HOOK=$CLEANUP_HOOK 文件不存在，跳过"
    fi
fi

# ── 3. tmux session ──
if tmux has-session -t "$TMUX_SESSION" 2>/dev/null; then
    log "killing tmux session $TMUX_SESSION"
    tmux kill-session -t "$TMUX_SESSION"
fi

# ── 3b. 重测试排队：停掉本条目还在排队 / 还在跑的重测试 ──
# 先停、确认进程分组消失，再删工作树。查不清 / 停不掉 → 保留工作树，非 0 退出，下次清理再试。
if [ "$HEAVY_CLEANUP" = 1 ] && ! heavy_stop_item_runs "$ISSUE"; then
    log "cleanup-issue #$ISSUE: 本条目的重测试没能确认停掉，保留工作树"
    echo "❌ 条目 #$ISSUE 的重测试没能确认停掉，工作树保留；看 bash $HEAVY_TEST_SCRIPT --list"
    exit 1
fi
# 本条目以前的启动记录用不上了（代数已变），一并删掉
[ "$HEAVY_CLEANUP" != 1 ] || heavy_launch_forget_item "$ISSUE"

# 这条会话的退出码记录（GitHub#731）：会话已经杀掉，留着没用
agent_exit_forget "$TMUX_SESSION" || log "  ⚠️ 删不掉 $TMUX_SESSION 的退出码记录（继续 cleanup）"

# ── 3c. 派工提示词 ──
# worker 只在启动那一刻读它，session 已经杀掉，留着只会在状态目录里越积越多
prompt_files_forget "$ISSUE" || log "  ⚠️ 删不掉条目 #$ISSUE 的派工提示词（继续 cleanup）"
rm -f "$(selfheal_launch_file "$ISSUE")" 2>/dev/null || true   # 本次启动的开工标记（GitHub#744）
grep -ls "^[^ ]* $ISSUE " "$SELFHEAL_DIR"/*.recover 2>/dev/null | while IFS= read -r _f; do rm -f "$_f"; done || true   # 换新对话换到一半的记录（GitHub#969）

# ── 4. worktree ──
if [ "$KEEP_WORKTREE" -eq 0 ] && [ -d "$WORKTREE" ]; then
    log "removing worktree $WORKTREE"
    cd "$PROJECT_ROOT"
    if ! git worktree remove "$WORKTREE" 2>/dev/null; then
        log "  worktree 有未提交改动；--force 强删"
        if [ "$FORCE" -eq 1 ]; then
            git worktree remove --force "$WORKTREE" || log "  ⚠️ 强删也失败，手动处理"
        else
            echo "❌ worktree $WORKTREE 有未提交改动；--force 强删" >&2
            exit 1
        fi
    fi
    git worktree prune
    # worktree 没了，里面那些会话也就无从续接；留着登记只会让下次派工先试一次
    # 必然失败的 resume。--keep-worktree 时不清，因为会话还能续。
    agent_session_forget_all "$ISSUE"
fi
# 外部账号内容的记录（GitHub#391）：只为这一条目的合并前交人服务，条目收尾就用不上了（--keep-worktree 时留着）
if [ "$KEEP_WORKTREE" -eq 0 ]; then
    case "$ISSUE" in ''|*[!0-9]*) ;; *) rm -rf "$(outsider_record_dir "$ISSUE")" ;; esac
fi

# ── 5. 本地分支 ──
if [ "$DELETE_BRANCH" -eq 1 ] || [ "${REMOVE_BRANCH:-0}" = "1" ]; then
    if git -C "$PROJECT_ROOT" show-ref --verify --quiet "refs/heads/$BRANCH"; then
        log "deleting local branch $BRANCH"
        git -C "$PROJECT_ROOT" branch -D "$BRANCH" 2>&1 | sed 's/^/  /' || log "  ⚠️ 分支删除失败"
    fi
fi

log "cleanup-issue #$ISSUE done"
echo "✅ cleanup #$ISSUE done"

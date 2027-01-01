#!/usr/bin/env bash
# 给指定 issue 编号创建 worktree：分支 + 装依赖 + 复制 gitignored 配置文件。
# 用法：
#   scripts/create-worktree.sh <issue-number> [base-branch]
# 例：
#   scripts/create-worktree.sh 42 main
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=_lib.sh
source "$SCRIPT_DIR/_lib.sh"

ISSUE="${1:?need issue number}"
BASE_BRANCH="${2:-main}"

BRANCH="$(branch_name "$ISSUE")"
WORKTREE_DIR="$(worktree_path "$ISSUE")"

log "create-worktree: issue=$ISSUE branch=$BRANCH dir=$WORKTREE_DIR base=$BASE_BRANCH"

cd "$PROJECT_ROOT"

# 1. 分支。走完这一步本地一定有 refs/heads/${BRANCH}，下面的 worktree add 才会挂在它上面：只有同名标签时，
# git 会签出标签指的旧提交、不挂分支，还返回成功
REMOTE_REF="refs/remotes/origin/$BRANCH"
tips=""
if ! git show-ref --verify --quiet "refs/heads/$BRANCH" && [ "$(project_origin_state)" != local ]; then
    # 远端有没有这个任务分支，要问远端：只跟踪别的分支的项目，本机不会有它的引用。问不清就停，不从主干开工——
    # 远端可能已有做了一半的工作；从主干建了同名分支，下一轮还会一直沿用它（维护者在 PR #966 选的：停下交人）
    if ! tips=$(remote_branch_tips "$BRANCH"); then
        log "  ❌ 查不清远端有没有 ${BRANCH}：不建分支、不建工作目录"
        exit "$WORKTREE_RC_BRANCH_UNKNOWN"
    fi
fi
if git show-ref --verify --quiet "refs/heads/$BRANCH"; then
    log "  branch $BRANCH 已存在，复用"
elif [ -n "$tips" ]; then
    log "  远端已有 ${BRANCH}，从它接着做"
    run_git "拉取远端的 $BRANCH" git fetch origin "+refs/heads/$BRANCH:$REMOTE_REF" || exit 1
    git branch "$BRANCH" "$REMOTE_REF"
else
    # 新分支从【最新的 upstream base】切，而不是可能过时的本地 ${BASE_BRANCH}：
    # 先 fetch，基于 origin/$BASE_BRANCH 建分支。不碰主项目工作区（主 checkout
    # 常有未提交 WIP，绝不能 pull/reset/改 HEAD）——只更新 remote-tracking ref。
    # 拉不到时用本机上次拉到的那份，和派工说明的取法一样；从没拉到过才看本地分支。
    fetched="已 fetch 取最新"
    base_fetch 2>/dev/null || fetched="⚠️ 这次没拉到，用本机上次拉到的"
    if git show-ref --verify --quiet "$(base_ref)"; then
        log "  新建分支 $BRANCH ← origin/${BASE_BRANCH}（${fetched}）"
        git branch "$BRANCH" "$(base_ref)"
    else
        log "  ⚠️ 取不到 origin/${BASE_BRANCH}，回退本地 $BASE_BRANCH"
        git branch "$BRANCH" "refs/heads/$BASE_BRANCH"
    fi
fi

# 2. worktree
if [ -d "$WORKTREE_DIR" ]; then
    log "  worktree 目录已存在：${WORKTREE_DIR}（跳过创建）"
else
    # 分支被别的 worktree 签出时，`git worktree add`（不带 --force）本来就会失败，
    # 但错误只写在 stderr 上（只去 journal，不进 poll.log）——
    # 于是 poll.log 里只剩一句「派工失败」。先显式判一次，把占用者路径写进日志。
    #
    # 占用者是主 checkout 时给 `switch`、附加 worktree 时给 `worktree remove`，路径一律是
    # 真实目录（submodule 下 git 报的是 gitdir）。这条路不自动切走主 checkout：分支是
    # daemon 刚为 issue 建的，被主 checkout 占着说明人正在上面干活（GitHub#141）。
    if find_branch_holder "$BRANCH" "$WORKTREE_DIR"; then
        CMP_REF=$(git rev-parse -q --verify "refs/remotes/origin/$BRANCH^{commit}" 2>/dev/null || true)
        branch_holder_state "$BRANCH" "$CMP_REF" "origin/${BRANCH}（本机最近一次 fetch）" "远端没有这个分支（本地提交全部未推送）"
        log "  ⚠️ 分支 $BRANCH 已被$(branch_holder_who) 签出（git 报的路径：${BH_RAW}）"
        log "     占用者现状：$BH_STATE_TEXT"
        log "     两个 worktree 共用一个分支 = 两个 worker 往同一分支提交，拒绝建 worktree"
        log "     怎么继续：$(branch_holder_next_step "$BASE_BRANCH")"
        exit 1
    fi
    mkdir -p "$WORKTREE_BASE"
    run_git "worktree add $WORKTREE_DIR ($BRANCH)" \
        git worktree add "$WORKTREE_DIR" "$BRANCH" || exit 1
fi

# 3a. 这个 worktree 的提交身份：条目的负责人 / 提出者，找不到用配置的身份（GitHub#699，规则见 _lib.sh）
commit_identity_apply "$WORKTREE_DIR" "$ISSUE"

# 3b. 复制 COPY_TO_WORKTREE 列出的本地配置（默认含 .env 和 .claude/settings.local.json）
for rel in ${COPY_TO_WORKTREE:-}; do
    src="$PROJECT_ROOT/$rel"
    dst="$WORKTREE_DIR/$rel"
    if [ -f "$src" ]; then
        mkdir -p "$(dirname "$dst")"
        cp "$src" "$dst"
        log "  复制 $rel"
    fi
done

# 4. 跑 setup 命令
if [ -n "${WORKTREE_SETUP_CMD:-}" ] && [ "${WORKTREE_SETUP_CMD}" != ":" ]; then
    log "  跑 WORKTREE_SETUP_CMD: $WORKTREE_SETUP_CMD"
    (cd "$WORKTREE_DIR" && eval "$WORKTREE_SETUP_CMD") || {
        log "  ⚠️ WORKTREE_SETUP_CMD 失败（继续，不阻塞）"
    }
fi

log "create-worktree done: $WORKTREE_DIR"
echo "$WORKTREE_DIR"

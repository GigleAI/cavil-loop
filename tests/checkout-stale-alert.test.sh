#!/usr/bin/env bash
# kind: unit
# 派工前同步主 checkout（`sync_project_checkout`）、长期落后的告警（`check_checkout_staleness`），
# 以及读主干、接着做任务分支的每个入口用的都是刚拉到的那份（最后一组）。
#
# 跑法：bash tests/checkout-stale-alert.test.sh
# 依赖：git。**不碰网络**——`gh` 被换成记录调用并吐固定 JSON 的 shell 函数，
# git 那侧则是真的：临时建一个 origin 裸库 + 主 checkout，用真 commit 造落后。
#
# 为什么要有这个文件：这条链路的失效方式是**沉默**——daemon 的三条「不动工作区」
# 保护本身没错，错在它们只写 poll.log。实测过主 checkout 卡 9 天、1523 次派工全被
# 挡而毫无外部信号。所以这里盯死三件事：
#   · 阈值：到点才报，没到点不许吵（否则人会学会无视它，等于没有）；
#   · 去重：每 30 秒一个 poll 周期，重复开 issue 会把仓库刷爆；
#   · 自愈：跟上之后必须自动关，留着过期告警比不告警更伤信任。
# 另外守一条安全边界：告警 issue **不能带 pending label**，否则 daemon 会把自己
# 开的 issue 捡去派工，形成回环。
set -uo pipefail
# shellcheck source=lib/report.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/report.sh"

TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(dirname "$TEST_DIR")"
# 派工会话带进来的这些会让测试跑到已安装的版本上
unset CODING_AGENT_RELEASE_ROOT CLAUDE_PLUGIN_ROOT ${!DISPATCH_@}

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

TMP_CONF="$TMP/coding-agent.config"
cat > "$TMP_CONF" <<CONF
REPO="acme/widget"
PROJECT_ROOT="$TMP/project"
WORKTREE_BASE="$TMP/wt"
STATE_DIR="$TMP/state"
TMUX_PREFIX="staletest"
BRANCH_PREFIX="feature/issue-"
SESSION_NAME_PREFIX="issue"
LABEL_PENDING_AGENT="pending/agent"
LABEL_PENDING_HUMAN="pending/human"
BASE_BRANCH="main"
CONF
mkdir -p "$TMP/state" "$TMP/wt" || fixture_die "沙盘目录"

export CODING_AGENT_CONFIG="$TMP_CONF"
exec 8>&2
# shellcheck source=../scripts/_lib.sh
source "$REPO_DIR/scripts/_lib.sh"
exec 2>&8 8>&-
set +e
[ -z "${FIXTURE_SELFTEST:-}" ] || PATH="$FIXTURE_SELFTEST:$PATH"   # 自检的假 git；要在 _lib.sh 改完 PATH 之后放到最前面

pass=0; fail=0
chk() {
    if [ "$2" = "$3" ]; then echo "  ✅ $1"; pass=$((pass+1))
    else echo "  ❌ $1 (期望 '$3'，实得 '$2')"; fail=$((fail+1)); fi
}

# ── gh 替身：把调用原样记到 $GH_CALLS，开 issue 时吐一个号 ──
GH_CALLS="$TMP/gh-calls"
: > "$GH_CALLS"
NEXT_ISSUE=77
gh() {
    printf '%s\n' "$*" >> "$GH_CALLS"
    case "$*" in
        *"-X POST"*"/issues"*) printf '%s\n' "$NEXT_ISSUE" ;;
        *) printf '{}\n' ;;
    esac
    return 0
}

# 准备现场的每一步都走这三个：失败就整套报错，不带着半个现场往下跑（只在主 shell 里调，见 fixture_die）
prep() { "$@" >/dev/null 2>&1 || fixture_die "$*"; }
git_q() { prep git -C "$@"; }
put() { printf '%s\n' "$2" > "$1" || fixture_die "写 $1"; }   # <文件> <内容>

# ── 造场景：origin 裸库 + 主 checkout，n 个 commit 的落后 ──
# 每个用例都重建，避免用例之间互相污染状态（标记文件也一起清）。
setup_repo() {  # <落后 commit 数>
    local behind="$1" i
    prep rm -rf "$TMP/project" "$TMP/origin" "$TMP/seed" "$TMP/state/checkout-stale-alert"
    : > "$GH_CALLS"

    # -b main: don't depend on the machine's init.defaultBranch (CI runners default to master,
    # and a bare repo whose HEAD names a missing branch clones with nothing checked out)
    prep git init -q --bare -b main "$TMP/origin"
    prep git init -q -b main "$TMP/seed"
    git_q "$TMP/seed" config user.email t@t.t
    git_q "$TMP/seed" config user.name t
    put "$TMP/seed/f" base
    git_q "$TMP/seed" add -A
    git_q "$TMP/seed" commit -m base
    git_q "$TMP/seed" branch -M main
    git_q "$TMP/seed" remote add origin "$TMP/origin"
    git_q "$TMP/seed" push -u origin main

    prep git clone -q "$TMP/origin" "$TMP/project"
    git_q "$TMP/project" config user.email t@t.t
    git_q "$TMP/project" config user.name t

    for ((i = 1; i <= behind; i++)); do
        put "$TMP/seed/f" "c$i"
        git_q "$TMP/seed" commit -am "c$i"
    done
    [ "$behind" -eq 0 ] || git_q "$TMP/seed" push origin main
    git_q "$TMP/project" fetch origin main
}

echo "▶ 阈值"

setup_repo 25
CHECKOUT_STALE_ALERT_COMMITS=20 check_checkout_staleness main "有未提交改动" >/dev/null 2>&1
chk "落后 25 ≥ 阈值 20 → 开 issue" "$(grep -c -- '-X POST' "$GH_CALLS")" "1"
chk "issue 号记进标记文件" "$(cat "$TMP/state/checkout-stale-alert" 2>/dev/null)" "77"

setup_repo 19
CHECKOUT_STALE_ALERT_COMMITS=20 check_checkout_staleness main "有未提交改动" >/dev/null 2>&1
chk "落后 19 < 阈值 20 → 不开" "$(grep -c -- '-X POST' "$GH_CALLS")" "0"

setup_repo 25
CHECKOUT_STALE_ALERT_COMMITS=0 check_checkout_staleness main "有未提交改动" >/dev/null 2>&1
chk "阈值 0 = 关掉告警" "$(grep -c -- '-X POST' "$GH_CALLS")" "0"

# 默认必须是关的：这个功能会往别人仓库里开 issue，不该装上框架就自动获得。
# 盯死它，免得哪天默认值被顺手改回一个非 0 值，四个项目一起开始开 issue。
default_val=$(env -u CHECKOUT_STALE_ALERT_COMMITS CODING_AGENT_CONFIG="$TMP_CONF" \
    bash -c 'source "$0" >/dev/null 2>&1; printf "%s" "$CHECKOUT_STALE_ALERT_COMMITS"' \
    "$REPO_DIR/scripts/_lib.sh")
chk "没配 → 默认关闭" "$default_val" "0"

setup_repo 25
CHECKOUT_STALE_ALERT_COMMITS=abc check_checkout_staleness main "有未提交改动" >/dev/null 2>&1
chk "阈值非数字 → 静默跳过，不报错" "$(grep -c -- '-X POST' "$GH_CALLS")" "0"

echo "▶ 去重（poll 每 30 秒一轮，不能每轮都开）"

setup_repo 25
for _ in 1 2 3 4 5; do
    CHECKOUT_STALE_ALERT_COMMITS=20 check_checkout_staleness main "有未提交改动" >/dev/null 2>&1
done
chk "连开 5 轮只开 1 个 issue" "$(grep -c -- '-X POST' "$GH_CALLS")" "1"

echo "▶ 自愈：跟上后自动关"

setup_repo 25
CHECKOUT_STALE_ALERT_COMMITS=20 check_checkout_staleness main "有未提交改动" >/dev/null 2>&1
git_q "$TMP/project" merge --ff-only origin/main
CHECKOUT_STALE_ALERT_COMMITS=20 check_checkout_staleness main "" >/dev/null 2>&1
chk "跟上后 PATCH 关闭告警" "$(grep -c -- '-X PATCH' "$GH_CALLS")" "1"
chk "关闭时带 state=closed" "$(grep -c 'state=closed' "$GH_CALLS")" "1"
chk "标记文件已清除" "$([ -e "$TMP/state/checkout-stale-alert" ] && echo yes || echo no)" "no"

setup_repo 25
CHECKOUT_STALE_ALERT_COMMITS=20 check_checkout_staleness main "有未提交改动" >/dev/null 2>&1
git_q "$TMP/project" merge --ff-only origin/main
CHECKOUT_STALE_ALERT_COMMITS=20 check_checkout_staleness main "" >/dev/null 2>&1
CHECKOUT_STALE_ALERT_COMMITS=20 check_checkout_staleness main "" >/dev/null 2>&1
chk "已跟上时不重复 PATCH" "$(grep -c -- '-X PATCH' "$GH_CALLS")" "1"

echo "▶ 安全边界：告警 issue 不能被 daemon 捡去派工"

# greedy 模式下**所有开着的 issue 都会被派工**，只有挡工 label 拦得住。告警 issue
# 讲的是本机 checkout 状态，worker 在 worktree 里根本改不动 —— 捡去就是白烧一轮，
# 还会在 issue 下留一串「我看不出要改什么」的评论。
setup_repo 25
CHECKOUT_STALE_ALERT_COMMITS=20 check_checkout_staleness main "有未提交改动" >/dev/null 2>&1
chk "开 issue 时挂 pending/human" "$(grep -c 'labels\[\]=pending/human' "$GH_CALLS")" "1"
chk "不挂任何触发 label" "$(grep -c 'labels\[\]=pending/agent' "$GH_CALLS")" "0"

# 直接问 greedy 的挡工判定本人，而不是假设那五个内置 label 没被改过。
blocked=$(greedy_skip_reason "pending/human")
chk "greedy 兜底趟会挡住它" "$?/$blocked" "0/pending/human"

echo "▶ sync_project_checkout 的三条「不动工作区」路径都会检查"

# 告警默认关闭，这一组显式打开——测的是「开了之后三条路径都会走到检查」。
export CHECKOUT_STALE_ALERT_COMMITS=20

# (1) 工作区有未提交改动
setup_repo 25
put "$TMP/project/wip" dirty
sync_project_checkout >/dev/null 2>&1
chk "脏工作区 → 告警" "$(grep -c -- '-X POST' "$GH_CALLS")" "1"
# 告警 issue 是 daemon 写给人看的（GitHub#237）：正文和插进正文的原因都写明「人」，不用「你」「我」
# 正文是多行的，整份调用记录拼成一行再查（这一组只有开 issue 这一次写）
chk "脏工作区 → 告警正文写了原因和影响范围" "$(tr '\n' ' ' < "$GH_CALLS" | grep -c '有未提交改动（daemon 不碰人的工作区）.*影响范围.*人在主 checkout 上')" "1"
chk "脏工作区 → 告警正文不用「你」「我」" "$(grep -cE '[你我]' "$GH_CALLS")" "0"
chk "脏工作区 → 不碰工作区（WIP 还在）" "$([ -e "$TMP/project/wip" ] && echo yes || echo no)" "yes"
chk "脏工作区 → 本地 main 没被 ff" "$(git -C "$TMP/project" rev-list --count refs/heads/main..origin/main)" "25"

# (2) 停在别的分支
setup_repo 25
git_q "$TMP/project" checkout -b feature/x
sync_project_checkout >/dev/null 2>&1
chk "停在别的分支 → 告警" "$(grep -c -- '-X POST' "$GH_CALLS")" "1"
chk "停在别的分支 → 没被切回去" "$(git -C "$TMP/project" rev-parse --abbrev-ref HEAD)" "feature/x"

# (3) 本地 base 与 origin 分叉
setup_repo 25
put "$TMP/project/mine" local
git_q "$TMP/project" add -A
git_q "$TMP/project" commit -m "本地独有"
sync_project_checkout >/dev/null 2>&1
chk "本地分叉 → 告警" "$(grep -c -- '-X POST' "$GH_CALLS")" "1"

# (4) 正常路径：干净 + 在 base → ff 成功，且不告警
setup_repo 25
sync_project_checkout >/dev/null 2>&1
chk "干净工作区 → ff 到最新" "$(git -C "$TMP/project" rev-list --count refs/heads/main..origin/main)" "0"
chk "ff 成功 → 不告警" "$(grep -c -- '-X POST' "$GH_CALLS")" "0"

echo "▶ 离线：fetch 失败时不判断（落后数不可信）"

# 仍然开着阈值：要证明的是「fetch 失败所以不判断」，不是「没开所以不报」。
export CHECKOUT_STALE_ALERT_COMMITS=20

setup_repo 25
put "$TMP/project/wip" dirty
git_q "$TMP/project" remote set-url origin "$TMP/does-not-exist"
sync_project_checkout >/dev/null 2>&1
chk "fetch 失败 → 不开 issue" "$(grep -c -- '-X POST' "$GH_CALLS")" "0"

echo "▶ 读主干、接着做任务分支的每个入口，用的都是刚拉到的那份（GitHub#938）"

# 现场：项目只跟踪开发分支（普通的 git fetch 不更新本机的主干引用），还有个本地分支正好叫 origin/main，远端
# 另有个标签正好叫 main。三个都停在旧主干上；新主干上每份文件都换了内容。哪个入口写了短名、或没把主干拉下来，读到的就是 OLD
export CHECKOUT_STALE_ALERT_COMMITS=1
SKP=.agents/skills/cavil-loop/prompts
main_files() {   # <OLD|NEW>：主干上的这几份都写成这一版
    prep mkdir -p "$TMP/seed/$SKP"
    put "$TMP/seed/$SKP/new-issue.template.md" "MARK-template-$1"
    put "$TMP/seed/$SKP/new-issue.extra.md" "MARK-extra-$1"
    put "$TMP/seed/$SKP/review.extra.md" "MARK-extra-$1"
    put "$TMP/seed/REVIEW.md" "MARK-standard-$1"
    put "$TMP/seed/f" "$1"
    put "$TMP/seed/$SKP/lessons.md" "# 项目复盘经验

<!-- next-id: 2 -->

## 硬规则

### L1
- 规则：MARK-lesson-$1
- Seen 3×: #1 · #2 · #3

## 待确认

## 观察中"
    git_q "$TMP/seed" add -A
    git_q "$TMP/seed" commit -m "$1"
    git_q "$TMP/seed" push origin main
}
head_of() { git -C "$TMP/seed" rev-parse "$@" HEAD; }
setup_repo 0
main_files OLD
git_q "$TMP/seed" push origin main:dev main:refs/tags/main
git_q "$TMP/project" pull --ff-only origin refs/heads/main
OLD=$(head_of) || fixture_die "旧主干的提交号"
prep prompt_dir_ensure
# PR 改了 f 的同一行：和新主干冲突，和旧主干不冲突
git_q "$TMP/seed" checkout -b pr
put "$TMP/seed/f" PR
git_q "$TMP/seed" commit -am pr
git_q "$TMP/seed" push origin HEAD:refs/pull/7/head
PR_HEAD=$(head_of) || fixture_die "PR 的提交号"
git_q "$TMP/seed" checkout main
prep mkdir -p "$TMP/seed/docs/retrospectives"
put "$TMP/seed/docs/retrospectives/pr-9.md" report   # 复盘报告只在新主干上有
main_files NEW
NEW=$(head_of) || fixture_die "新主干的提交号"
NEW_SHORT=$(head_of --short) || fixture_die "新主干的短提交号"
git_q "$TMP/project" config remote.origin.fetch '+refs/heads/dev:refs/remotes/origin/dev'
git_q "$TMP/project" update-ref refs/heads/origin/main "$OLD"
git_q "$TMP/project" fetch origin refs/tags/main:refs/tags/main
stale() { git_q "$TMP/project" update-ref refs/remotes/origin/main "$OLD"; }   # 每个入口都从「还没拉」开始
marks() { grep -ohE 'MARK-[a-z]+-(OLD|NEW)' "$1" | sort -u | paste -sd' '; }

stale; put "$TMP/project/wip" wip; prep rm -f "$TMP/state/checkout-stale-alert"; : > "$GH_CALLS"
sync_project_checkout >/dev/null 2>&1
chk "落后告警：数出落后 1 个提交，远端那一行是新主干" \
    "$(grep -c '落后 1 commit' "$GH_CALLS") $(grep -c "^| \`origin/main\` | \`$NEW_SHORT NEW" "$GH_CALLS")" "1 1"
prep rm "$TMP/project/wip"
stale; sync_project_checkout >/dev/null 2>&1
chk "同步：干净的主 checkout 前进到新主干" "$(git -C "$TMP/project" rev-parse HEAD)" "$NEW"
chk "新任务的派工说明：模板、补充说明、经验都是新的" "$(marks "$(compose_prompt_template new-issue 3 2>/dev/null)")" "MARK-extra-NEW MARK-lesson-NEW MARK-template-NEW"
chk "复审的派工说明：补充说明、经验、审查标准都是新的" "$(marks "$(compose_prompt_template review 5 2>/dev/null)")" "MARK-extra-NEW MARK-lesson-NEW MARK-standard-NEW"

# 下面三个是单独的程序，各自拉主干
prep mkdir -p "$TMP/bin"
put "$TMP/bin/gh" "#!/usr/bin/env bash
case \"\$*\" in *pulls/7*) echo 'main $PR_HEAD' ;; *) echo '{}' ;; esac"
prep chmod +x "$TMP/bin/gh"
# 会失败的 git：命令里有 $GIT_DOWN 的那几次记下命中、退出 128，其余照常
put "$TMP/bin/git" "#!/usr/bin/env bash
case \"\${GIT_DOWN:+ \$* }\" in *\" \${GIT_DOWN:-} \"*) echo \"\$*\" >> '$TMP/git-down'; echo 'fatal: injected' >&2; exit 128 ;; esac
exec '$(command -v git)' \"\$@\""
prep chmod +x "$TMP/bin/git"
# 建工作树，报出它停在哪个提交、挂在哪个分支上
new_worktree() {   # <编号>
    (cd "$TMP/project" && PATH="$TMP/bin:$PATH" bash "$REPO_DIR/scripts/create-worktree.sh" "$1" main) >/dev/null 2>&1
    echo "$(git -C "$TMP/wt/issue-$1" rev-parse HEAD 2>&1) $(git -C "$TMP/wt/issue-$1" symbolic-ref -q HEAD 2>&1)"
}
stale
chk "新工作树从新主干切出来" "$(new_worktree 3)" "$NEW refs/heads/feature/issue-3"

# 远端已有任务分支（停在 PR 那个提交上）：接着它做，不从主干重来，也不认成同名的旧标签
task="feature/issue"
git_q "$TMP/seed" push origin "$PR_HEAD:refs/heads/$task-5" "$PR_HEAD:refs/heads/$task-6" "$PR_HEAD:refs/heads/$task-7" "$PR_HEAD:refs/heads/$task-8"
chk "只跟踪开发分支，本机从没见过它：从远端那份接着做" "$(new_worktree 5)" "$PR_HEAD refs/heads/$task-5"
git_q "$TMP/project" update-ref "refs/remotes/origin/$task-6" "$OLD"
git_q "$TMP/project" tag "$task-6" "$OLD"
chk "本机留着旧引用和同名旧标签：从刚拉到的那份接着做，挂在分支上" "$(new_worktree 6)" "$PR_HEAD refs/heads/$task-6"
git_q "$TMP/project" branch "$task-8" "$NEW"
git_q "$TMP/project" tag "$task-8" "$OLD"
chk "本地已有任务分支（带没推的提交）和同名标签：沿用本地的" "$(new_worktree 8)" "$NEW refs/heads/$task-8"
git_q "$TMP/project" update-ref "refs/remotes/origin/$task-9" "$OLD"
stale
chk "远端确定没有了，本机还留着旧引用：从新主干开始" "$(new_worktree 9)" "$NEW refs/heads/$task-9"
git_q "$TMP/seed" push origin "$PR_HEAD:refs/heads/x/refs/heads/$task-11"
chk "远端只有一个末尾名称相同的长分支名：不算有，从新主干开始" "$(new_worktree 11)" "$NEW refs/heads/$task-11"
# 查不清 ≠ 没有：什么都不建，用约定的退出码告诉派工脚本；之后查清了，照样从远端那份接着做
unsure() {   # <编号> [让哪条 git 命令失败]：退出码 有没有目录 有没有分支
    local rc=0
    (cd "$TMP/project" && GIT_DOWN="${2:-}" PATH="$TMP/bin:$PATH" bash "$REPO_DIR/scripts/create-worktree.sh" "$1" main) >/dev/null 2>&1 || rc=$?
    echo "$rc $([ -e "$TMP/wt/issue-$1" ] && echo dir)/$(git -C "$TMP/project" branch --list "$task-$1")"
}
git_q "$TMP/seed" push origin "$PR_HEAD:refs/heads/$task-10" "$PR_HEAD:refs/heads/$task-12"
git_q "$TMP/project" update-ref "refs/remotes/origin/$task-10" "$OLD"
for c in "10|本机留着它的旧引用" "12|本机从没见过它"; do
    prep rm -f "$TMP/git-down"
    chk "查询失败（${c#*|}）：确实问过远端，没建目录和分支" \
        "$(unsure "${c%%|*}" ls-remote) $(grep -c "ls-remote .*refs/heads/$task-${c%%|*}\$" "$TMP/git-down")" "$WORKTREE_RC_BRANCH_UNKNOWN / 1"
    chk "查询恢复（${c#*|}）：从远端任务分支的提交接着做" "$(new_worktree "${c%%|*}")" "$PR_HEAD refs/heads/$task-${c%%|*}"
done
stale
chk "确定没有任务分支，只是拉不下来主干：用本机上次拉到的那份" "$(GIT_DOWN=fetch new_worktree 13)" "$OLD refs/heads/$task-13"
git_q "$TMP/project" config remote.origin.fetch '+refs/heads/*:refs/remotes/origin/*'
git_q "$TMP/project" fetch origin "refs/heads/$task-7"
chk "跟踪全部分支、没有同名标签：同样从远端那份接着做" "$(new_worktree 7)" "$PR_HEAD refs/heads/$task-7"
git_q "$TMP/project" config remote.origin.fetch '+refs/heads/dev:refs/remotes/origin/dev'
# 开发完照派工说明里的命令推送：同名标签还在，推的得是任务分支
push=$(grep -oE 'git push -u [^`]+' "$REPO_DIR/prompts/issue-comment.template.md") || fixture_die "派工说明里的推送命令"
git_q "$TMP/wt/issue-6" commit --allow-empty -m done
bash -c "cd '$TMP/wt/issue-6' && ${push//'${BRANCH}'/$task-6}" >/dev/null 2>&1
chk "照派工说明推送：远端的任务分支前进到新提交" "$(git -C "$TMP/origin" rev-parse "refs/heads/$task-6")" "$(git -C "$TMP/wt/issue-6" rev-parse HEAD)"
stale
chk "交出 PR 前的冲突检查：和新主干比，有冲突" "$(cd "$TMP/project" && PATH="$TMP/bin:$PATH" bash "$REPO_DIR/scripts/conflict-check.sh" --result-fd 3 --repo acme/widget 7 3>&1 >/dev/null 2>&1 | sed 1d | jq -r '"\(.status) \(.files)"')" 'conflict ["f"]'
stale
chk "合并后复盘：看得到新主干上已有的报告" "$(python3 -B - "$REPO_DIR/scripts" "$TMP/project" <<'PY' 2>&1
import importlib.util, sys
sys.path.insert(0, sys.argv[1])
spec = importlib.util.spec_from_file_location('retro', sys.argv[1] + '/post-merge-retrospective.py')
retro = importlib.util.module_from_spec(spec); spec.loader.exec_module(retro)
print(retro.remote_report(sys.argv[2], 'main', 9, []))
PY
)" "True"

# 整个断网：派工说明用上次拉到的那份；工作树不建，因为问不到远端有没有任务分支；本地已有任务分支的照旧能接着做
stale; git_q "$TMP/project" remote set-url origin "$TMP/does-not-exist"
sync_project_checkout >/dev/null 2>&1
chk "断网：派工说明用上次拉到的那份" "$(marks "$(compose_prompt_template new-issue 4 2>/dev/null)")" "MARK-extra-OLD MARK-lesson-OLD MARK-template-OLD"
chk "断网、本地没有任务分支：不建目录和分支" "$(unsure 4)" "$WORKTREE_RC_BRANCH_UNKNOWN /"
git_q "$TMP/project" branch "$task-14" "$PR_HEAD"
chk "断网、本地已有任务分支：沿用本地的" "$(new_worktree 14)" "$PR_HEAD refs/heads/$task-14"
git_q "$TMP/project" update-ref -d refs/remotes/origin/main
# 以前「有没有配远端」借 grep 判断，它自己出错就成了「没配」，照样从本地主干另起一份
put "$TMP/bin/grep" "#!/usr/bin/env bash
case \"\$*\" in '-qx origin'*) exit 2 ;; esac
exec '$(command -v grep)' \"\$@\""
prep chmod +x "$TMP/bin/grep"
chk "断网、本机从没拉过主干、查找命令又出错：还是认得出配了远端，不建" "$(unsure 16)" "$WORKTREE_RC_BRANCH_UNKNOWN /"
prep rm -f "$TMP/bin/grep"
git_q "$TMP/project" remote remove origin
chk "确定没配远端：从本地主干开始" "$(new_worktree 15)" "$NEW refs/heads/$task-15"

# 上面逐个跑的是现有入口；新加的靠这一条：读、拉、推主干都写全名。release.sh 不在派工里（发版检出是专用的）
name='(main|\$\{?(base|BASE)|\{base|<)'
short="(git [^\`]*[^/]|[\"'])origin/$name|(fetch|push) [^\`]*origin \"?($name|\\$\{?(BRANCH|target))|HEAD:$name"
short_refs() { (cd "$1" && grep -nE "$short" scripts/*.sh scripts/*.py prompts/*.md .agents/skills/cavil-loop/prompts/*.extra.md | grep -vE '^[^:]+:[0-9]+:[[:space:]]*#|^scripts/release\.sh:'); }
chk "脚本和提示词里没有给 git 写主干短名的" "$(short_refs "$REPO_DIR" | cut -d: -f1,2 | paste -sd' ')" ""

if [ -z "${FIXTURE_SELFTEST:-}" ]; then
    echo "▶ 自检：准备步骤失败，整套要红"
    # 假 git 只让最后一组准备项目时的那次拉取失败（前面各组的阈值不是 1），其余照常
    d="$TMP/selftest"; prep mkdir -p "$d"
    put "$d/git" "#!/usr/bin/env bash
case \"\$CHECKOUT_STALE_ALERT_COMMITS \$*\" in '1 '*' fetch origin main') : > '$d/hit'; exit 23 ;; esac
exec '$(command -v git)' \"\$@\""
    prep chmod +x "$d/git"
    FIXTURE_SELFTEST="$d" timeout 120 env -u CHECKOUT_STALE_ALERT_COMMITS bash "$TEST_DIR/checkout-stale-alert.test.sh" > "$d/out" 2>&1; rc=$?
    chk "拉取失败 → 退出码 1，停在那一步、说出是哪一步" \
        "$rc $([ -e "$d/hit" ] && echo hit) $(grep -c '夹具没准备好：git -C .*/project fetch origin main$' "$d/out") $(tail -1 "$d/out" | grep -c '^CAVIL_TEST_COUNTS .* regress_fail=1 ')" "1 hit 1 1"
fi

echo
echo "通过 $pass，失败 $fail"
report_counts "$pass" "$fail"
[ "$fail" -eq 0 ]

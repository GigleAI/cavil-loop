#!/usr/bin/env bash
# kind: unit
# 派工前同步主 checkout（`sync_project_checkout`）、长期落后的告警（`check_checkout_staleness`），
# 以及读主干的每个入口读的都是刚拉到的那份（最后一组）。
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
mkdir -p "$TMP/state" "$TMP/wt"

export CODING_AGENT_CONFIG="$TMP_CONF"
exec 8>&2
# shellcheck source=../scripts/_lib.sh
source "$REPO_DIR/scripts/_lib.sh"
exec 2>&8 8>&-
set +e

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

git_q() { git -C "$1" "${@:2}" >/dev/null 2>&1; }

# ── 造场景：origin 裸库 + 主 checkout，n 个 commit 的落后 ──
# 每个用例都重建，避免用例之间互相污染状态（标记文件也一起清）。
setup_repo() {  # <落后 commit 数>
    local behind="$1" i
    rm -rf "$TMP/project" "$TMP/origin" "$TMP/seed"
    rm -f "$TMP/state/checkout-stale-alert"
    : > "$GH_CALLS"

    # -b main: don't depend on the machine's init.defaultBranch (CI runners default to master,
    # and a bare repo whose HEAD names a missing branch clones with nothing checked out)
    git init -q --bare -b main "$TMP/origin"
    git init -q -b main "$TMP/seed"
    git_q "$TMP/seed" config user.email t@t.t
    git_q "$TMP/seed" config user.name t
    echo base > "$TMP/seed/f"
    git_q "$TMP/seed" add -A
    git_q "$TMP/seed" commit -m base
    git_q "$TMP/seed" branch -M main
    git_q "$TMP/seed" remote add origin "$TMP/origin"
    git_q "$TMP/seed" push -u origin main

    git clone -q "$TMP/origin" "$TMP/project"
    git_q "$TMP/project" config user.email t@t.t
    git_q "$TMP/project" config user.name t

    for ((i = 1; i <= behind; i++)); do
        echo "c$i" >> "$TMP/seed/f"
        git_q "$TMP/seed" commit -am "c$i"
    done
    [ "$behind" -gt 0 ] && git_q "$TMP/seed" push origin main
    git_q "$TMP/project" fetch origin main
    return 0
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
echo dirty > "$TMP/project/wip"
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
echo local > "$TMP/project/mine"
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
echo dirty > "$TMP/project/wip"
git_q "$TMP/project" remote set-url origin "$TMP/does-not-exist"
sync_project_checkout >/dev/null 2>&1
chk "fetch 失败 → 不开 issue" "$(grep -c -- '-X POST' "$GH_CALLS")" "0"

echo "▶ 读主干的每个入口都读刚拉到的那份（GitHub#938）"

# 现场：项目只跟踪开发分支（普通的 git fetch 不更新本机的主干引用），还有个本地分支正好叫 origin/main。
# 两个都停在旧主干上；新主干上每份文件都换了内容。哪个入口写了短名、或没把主干拉下来，读到的就是 OLD
export CHECKOUT_STALE_ALERT_COMMITS=1
SKP=.agents/skills/cavil-loop/prompts
main_files() {   # <OLD|NEW>：主干上的这几份都写成这一版
    (cd "$TMP/seed" && mkdir -p "$SKP" docs/retrospectives \
        && echo "MARK-template-$1" > "$SKP/new-issue.template.md" && echo "MARK-extra-$1" > "$SKP/new-issue.extra.md" \
        && echo "MARK-extra-$1" > "$SKP/review.extra.md" && echo "MARK-standard-$1" > REVIEW.md && echo "$1" > f \
        && printf '# 项目复盘经验\n\n<!-- next-id: 2 -->\n\n## 硬规则\n\n### L1\n- 规则：MARK-lesson-%s\n- Seen 3×: #1 · #2 · #3\n\n## 待确认\n\n## 观察中\n' "$1" > "$SKP/lessons.md" \
        && git add -A && git commit -q -m "$1" && git push -q origin main) >/dev/null 2>&1
}
fixture() { "$@" || { chk "夹具没准备好：$*" failed ok; echo "通过 $pass，失败 $fail"; report_counts "$pass" "$fail"; exit 1; }; }
setup_repo 0
fixture main_files OLD
fixture git_q "$TMP/seed" push origin main:dev
fixture git_q "$TMP/project" pull --ff-only origin main
OLD=$(git -C "$TMP/seed" rev-parse HEAD)
fixture prompt_dir_ensure
# PR 改了 f 的同一行：和新主干冲突，和旧主干不冲突
fixture git_q "$TMP/seed" checkout -b pr
echo PR > "$TMP/seed/f"
fixture git_q "$TMP/seed" commit -am pr
fixture git_q "$TMP/seed" push origin HEAD:refs/pull/7/head
PR_HEAD=$(git -C "$TMP/seed" rev-parse HEAD)
fixture git_q "$TMP/seed" checkout main
echo report > "$TMP/seed/docs/retrospectives/pr-9.md"   # 复盘报告只在新主干上有
fixture main_files NEW
NEW=$(git -C "$TMP/seed" rev-parse HEAD)
fixture git_q "$TMP/project" config remote.origin.fetch '+refs/heads/dev:refs/remotes/origin/dev'
fixture git_q "$TMP/project" update-ref refs/heads/origin/main "$OLD"
stale() { fixture git_q "$TMP/project" update-ref refs/remotes/origin/main "$OLD"; }   # 每个入口都从「还没拉」开始
marks() { grep -ohE 'MARK-[a-z]+-(OLD|NEW)' "$1" | sort -u | paste -sd' '; }

stale; echo wip > "$TMP/project/wip"; : > "$GH_CALLS"; rm -f "$TMP/state/checkout-stale-alert"
sync_project_checkout >/dev/null 2>&1
chk "落后告警：数出落后 1 个提交，远端那一行是新主干" \
    "$(grep -c '落后 1 commit' "$GH_CALLS") $(grep -c "^| \`origin/main\` | \`$(git -C "$TMP/seed" rev-parse --short HEAD) NEW" "$GH_CALLS")" "1 1"
rm "$TMP/project/wip"
stale; sync_project_checkout >/dev/null 2>&1
chk "同步：干净的主 checkout 前进到新主干" "$(git -C "$TMP/project" rev-parse HEAD)" "$NEW"
chk "新任务的派工说明：模板、补充说明、经验都是新的" "$(marks "$(compose_prompt_template new-issue 3 2>/dev/null)")" "MARK-extra-NEW MARK-lesson-NEW MARK-template-NEW"
chk "复审的派工说明：补充说明、经验、审查标准都是新的" "$(marks "$(compose_prompt_template review 5 2>/dev/null)")" "MARK-extra-NEW MARK-lesson-NEW MARK-standard-NEW"

# 下面三个是单独的程序，各自拉主干
mkdir -p "$TMP/bin"
printf '#!/usr/bin/env bash\ncase "$*" in *pulls/7*) echo "main %s" ;; *) echo "{}" ;; esac\n' "$PR_HEAD" > "$TMP/bin/gh" && chmod +x "$TMP/bin/gh"
new_worktree() { (cd "$TMP/project" && PATH="$TMP/bin:$PATH" bash "$REPO_DIR/scripts/create-worktree.sh" "$1" main) >/dev/null 2>&1; git -C "$TMP/wt/issue-$1" rev-parse HEAD 2>&1; }
stale
chk "新工作树从新主干切出来" "$(new_worktree 3)" "$NEW"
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

# 拉不到：派工说明和新工作树都用上次拉到的那份，不是一个用旧的、一个用本地 main（这时已是新的）
stale; fixture git_q "$TMP/project" remote set-url origin "$TMP/does-not-exist"
sync_project_checkout >/dev/null 2>&1
chk "拉不到主干：派工说明和新工作树同是上次拉到的那份" "$(marks "$(compose_prompt_template new-issue 4 2>/dev/null)") $(new_worktree 4)" "MARK-extra-OLD MARK-lesson-OLD MARK-template-OLD $OLD"

# 上面逐个跑的是现有入口；新加的靠这一条：给 git 的主干引用都写全名。release.sh 不在派工里（发版检出是专用的）
short='(git [^`]*[^/]|["'"'"'])origin/(main|\$\{?(base|BASE)|\{base|<)'
short_refs() { (cd "$1" && grep -nE "$short" scripts/*.sh scripts/*.py prompts/*.md .agents/skills/cavil-loop/prompts/*.extra.md | grep -vE '^[^:]+:[0-9]+:[[:space:]]*#|^scripts/release\.sh:'); }
chk "脚本和提示词里没有给 git 写短名 origin/<主干> 的" "$(short_refs "$REPO_DIR" | cut -d: -f1,2 | paste -sd' ')" ""

echo
echo "通过 $pass，失败 $fail"
report_counts "$pass" "$fail"
[ "$fail" -eq 0 ]

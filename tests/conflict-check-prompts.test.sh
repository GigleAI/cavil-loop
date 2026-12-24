#!/usr/bin/env bash
# kind: guard
# PR 交给复审 / 交给人之前先查与主干有没有冲突（GitHub#82）。
#
# 跑法：bash tests/conflict-check-prompts.test.sh
# 依赖：git ≥ 2.38（merge-tree --write-tree）。不联网：origin 是本地 bare 仓库，gh 是假的。
#
# 同一条规矩落在三处：issue 回复模板的开发阶段（首次开 PR，拆出来的子项也走这里）、PR 回复
# 模板（返工）、通用 review 模板（复审下结论前）。只改其中一处不会报错，只会让某个入口照样把
# 冲突的 PR 交给人——所以这里按 daemon 真正拼出来的成品对拍：
#   1. 三份成品都调 `cavil_step conflict-check`，`cavil_step` 的定义块四份成品逐字一致（GitHub#599：
#      整段命令改成了随发布的 scripts/conflict-check.sh），两份 worker 成品里的处理规则逐字一致，
#      且排在翻 label 之前
#   2. 把成品里的定义块原样拿出来，在真实 git worktree 里跑 `cavil_step conflict-check 7`：无冲突 /
#      有冲突 / 只落后 / 取不到分支 / 本地没推的提交，各自判对，而且不动工作区、不产生提交
set -uo pipefail
# shellcheck source=lib/report.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/report.sh"

TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(dirname "$TEST_DIR")"

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
cat > "$TMP/coding-agent.config" <<CONF
REPO="acme/widget"
PROJECT_ROOT="$TMP/project"
WORKTREE_BASE="$TMP/wt"
STATE_DIR="$TMP/state"
TMUX_PREFIX="conflicttest"
BRANCH_PREFIX="feature/issue-"
SESSION_NAME_PREFIX="issue"
LABEL_PENDING_AGENT="pending/agent"
LABEL_PENDING_HUMAN="pending/human"
CONF
mkdir -p "$TMP/state" "$TMP/wt"

export CODING_AGENT_CONFIG="$TMP/coding-agent.config"
exec 8>&2
# shellcheck source=../scripts/_lib.sh
source "$REPO_DIR/scripts/_lib.sh"
exec 2>&8 8>&-
set +e

pass=0; fail=0
ok()  { echo "  ✅ $1"; pass=$((pass+1)); }
bad() { echo "  ❌ $1"; fail=$((fail+1)); }

ALL=(issue-comment pr-comment review)
DEFS=(new-issue issue-comment pr-comment review)
WORKERS=(issue-comment pr-comment)
SECTION_HEAD='## 交出 PR 前：先查和主干有没有冲突'

SANDBOXES=0
make_sandbox() {
    SANDBOXES=$((SANDBOXES + 1))
    rm -rf "$TMP/skill" "$TMP/project"
    mkdir -p "$TMP/skill" "$TMP/project/.agents/skills/cavil-loop"
    cp -r "$REPO_DIR/prompts" "$TMP/skill/prompts"
    cp -r "$REPO_DIR/.agents/skills/cavil-loop/prompts" "$TMP/project/.agents/skills/cavil-loop/prompts"
    SKILL_DIR="$TMP/skill"
}

# `cavil_step` 的定义块：成品里含 `cavil_step() {` 的那个 bash 代码块（不含围栏）
snippet() { awk '/^```bash$/{b=""; inb=1; next} inb && /^```$/{if (b ~ /cavil_step\(\) \{/) printf "%s", b; inb=0; next} inb{b=b $0 "\n"}' "$1"; }
# worker 的处理规则：从段标题截到下一个二级标题之前
section() { awk -v h="$SECTION_HEAD" '$0==h{on=1;print;next} on&&/^## /{exit} on{print}' "$1"; }
line_of() { grep -nF -- "$2" "$1" | head -1 | cut -d: -f1; }

# 打印发现的问题，一行一条；空输出 = 全部满足
check_prompts() {
    local name f s ref_snip="" ref_sec=""
    for name in "${DEFS[@]}"; do
        f=$(compose_prompt_template "$name" 2>/dev/null)
        [ -s "$f" ] || { echo "$name: 拼不出 prompt"; continue; }
        cp "$f" "$TMP/composed-$name.md"; f="$TMP/composed-$name.md"
        s=$(snippet "$f")
        if [ -z "$s" ]; then echo "$name: 没有 cavil_step 定义"; continue; fi
        [ "$(grep -c '^cavil_step() {$' "$f")" -eq 1 ] || echo "$name: cavil_step 定义不止一份"
        grep -qF '冲突检查 开始' "$f" && echo "$name: 还留着整段冲突检查命令"
        if [ -z "$ref_snip" ]; then ref_snip="$s"; elif [ "$s" != "$ref_snip" ]; then echo "$name: cavil_step 定义和 ${DEFS[0]} 不一致"; fi
    done
    for name in "${ALL[@]}"; do
        grep -qF 'cavil_step conflict-check' "$TMP/composed-$name.md" 2>/dev/null || echo "$name: 没有调用 cavil_step conflict-check"
    done

    for name in "${WORKERS[@]}"; do
        f="$TMP/composed-$name.md"; [ -s "$f" ] || continue
        s=$(section "$f")
        if [ -z "$s" ]; then echo "$name: 没有「交出 PR 前」处理规则"; continue; fi
        grep -qF 'cavil_step conflict-check' <<<"$s" || echo "$name: 处理规则里没有检查命令"
        grep -qF '不 rebase、不强推' <<<"$s" || echo "$name: 处理规则缺「不 rebase、不强推」"
        grep -qF 'git merge --abort' <<<"$s" || echo "$name: 处理规则缺解不了时的恢复"
        grep -qF '**只跑手工解过冲突的文件、以及为跟上主干另外改动的地方对应的测试**' <<<"$s" || echo "$name: 处理规则缺解冲突后的测试范围（GitHub#920）"
        grep -qF '都不为解冲突再跑一遍' <<<"$s" || echo "$name: 处理规则缺「跑过的不再跑」"
        grep -qF '标明是哪个旧提交、哪条命令跑的' <<<"$s" || echo "$name: 处理规则缺「旧测试数字保留并标明提交」"
        grep -qF '重跑相关测试' "$f" && echo "$name: 还留着没说清范围的「重跑相关测试」"
        grep -qF '没有冲突时**不要**合主干' <<<"$s" || echo "$name: 处理规则缺「只落后不合」"
        grep -qF '不要写成「无冲突」' <<<"$s" || echo "$name: 处理规则缺检查失败时的如实披露"
        if [ -z "$ref_sec" ]; then ref_sec="$s"; elif [ "$s" != "$ref_sec" ]; then echo "$name: 处理规则和 ${WORKERS[0]} 不一致"; fi
    done

    # 翻 label 的那一步必须先指到这段，而且指向在翻 label 命令之前
    local ref flip
    f="$TMP/composed-pr-comment.md"
    if [ -s "$f" ]; then
        ref=$(grep -E '^3\. .*flip_label' "$f" | head -1)
        flip=${ref%%flip_label*}
        grep -qF '翻 label 之前先做下方「交出 PR 前：先查和主干有没有冲突」' <<<"$flip" \
            || echo "pr-comment: 翻 label 那一步没先指到冲突检查"
    fi
    f="$TMP/composed-issue-comment.md"
    if [ -s "$f" ]; then
        ref=$(line_of "$f" '再做下方「交出 PR 前：先查和主干有没有冲突」')
        flip=$(line_of "$f" 'flip_label <P> --add')
        if [ -z "$ref" ]; then echo "issue-comment: 开 PR 后翻 label 前没指到冲突检查"
        elif [ -z "$flip" ] || [ "$ref" -ge "$flip" ]; then echo "issue-comment: 冲突检查排在翻 label 之后"; fi
    fi

    # 复审：第 2C 步在发结论评论（第 3 步）之前，有冲突改判不通过
    f="$TMP/composed-review.md"
    if [ -s "$f" ]; then
        ref=$(grep -nE '^2C\. ' "$f" | head -1 | cut -d: -f1)
        flip=$(grep -nE '^3\. 在该目标发一条 review 结论评论' "$f" | head -1 | cut -d: -f1)
        local start
        start=$(line_of "$f" 'cavil_step conflict-check')
        if [ -z "$ref" ]; then echo "review: 没有下结论前的冲突检查步骤"
        elif [ -z "$flip" ] || [ "$ref" -ge "$flip" ] || [ -z "$start" ] || [ "$start" -ge "$flip" ]; then
            echo "review: 冲突检查排在发结论评论之后"
        fi
        sed -n "${ref:-1},${flip:-\$}p" "$f" | grep -qF '**改判不通过**' || echo "review: 有冲突没写成改判不通过"
    fi
}

echo "── 仓库现状：四份成品带同一份 cavil_step 定义，三份调冲突检查，worker 处理规则一致，都排在翻 label / 下结论之前 ──"
make_sandbox
out=$(check_prompts)
if [ -z "$out" ]; then ok "全部满足"; else bad "仓库现状不满足："; sed 's/^/       /' <<<"$out"; fi

# ── 2. 成品里的检查命令原样在真实 git worktree 里跑 ──
echo "── 检查命令实跑（真实 git worktree + 假 gh）──"
mkdir -p "$TMP/bin" "$TMP/home"
cat > "$TMP/bin/gh" <<'GH'
#!/usr/bin/env bash
# 只认 conflict-check.sh 读 PR 的那一下：`gh api repos/acme/widget/pulls/7 --jq ...`，按环境变量回答
case "$*" in
    "api repos/acme/widget/pulls/7 --jq "*) echo "$FAKE_BASE $FAKE_OID" ;;
    *) echo "fake gh: unexpected: $*" >&2; exit 1 ;;
esac
GH
chmod +x "$TMP/bin/gh"

GITC=(-c user.name=t -c user.email=t@t -c init.defaultBranch=main)
G() { git "${GITC[@]}" "$@"; }

# origin（bare）+ 主 checkout + 一个 worktree 上的功能分支，PR 头同时推到 refs/pull/7/head
setup_repo() {   # <功能分支改 f 的哪一行内容> <主干改什么：same|other|none>
    rm -rf "$TMP/git"; mkdir -p "$TMP/git"
    G init -q --bare "$TMP/git/origin.git"
    G clone -q "$TMP/git/origin.git" "$TMP/git/main" 2>/dev/null
    (cd "$TMP/git/main" && printf 'a\nb\nc\n' > f && echo x > g && G add . && G commit -qm init && G push -q origin main) || return 1
    (cd "$TMP/git/main" && G worktree add -q -b feature/issue-7 "$TMP/git/wt" main) || return 1
    (cd "$TMP/git/wt" && printf 'a\n%s\nc\n' "$1" > f && G commit -qam feat \
        && G push -q origin feature/issue-7 && G push -q origin HEAD:refs/pull/7/head) || return 1
    case "$2" in
        same)  (cd "$TMP/git/main" && printf 'a\nMAIN\nc\n' > f && G commit -qam main && G push -q origin main) ;;
        other) (cd "$TMP/git/main" && echo z > g && G commit -qam main && G push -q origin main) ;;
        none)  : ;;
    esac
}

run_snippet() {   # <成品 prompt>；在 worktree 里定义 cavil_step 并跑 conflict-check，回显两行
    snippet "$1" | sed -e 's|\${REPO}|acme/widget|g' -e "s|\${CAVIL_STEP_DIR}|$REPO_DIR/scripts|g" > "$TMP/snippet.sh"
    printf 'cavil_step conflict-check 7\necho SENTINEL\n' >> "$TMP/snippet.sh"
    (cd "$TMP/git/wt" && PATH="$TMP/bin:$PATH" HOME="$TMP/home" CAVIL_STEP_RETRY_SLEEP=0 bash -euo pipefail "$TMP/snippet.sh" 2>&1)
}

untouched() {   # 工作区干净、HEAD 没动
    local head="$1"
    [ -z "$(cd "$TMP/git/wt" && git status --porcelain)" ] && [ "$(cd "$TMP/git/wt" && git rev-parse HEAD)" = "$head" ]
}

expect_run() {   # <说明> <期望 status> [期望出现在 files 里的文件]
    local name out head st
    for name in "${ALL[@]}"; do
        head=$(cd "$TMP/git/wt" && git rev-parse HEAD)
        out=$(run_snippet "$TMP/composed-$name.md")
        st=$(sed -n 2p <<<"$out" | jq -r '.status' 2>/dev/null)
        if [ "$(sed -n 1p <<<"$out")" != "EXIT=0" ] || [ "$st" != "$2" ]; then bad "$name: $1 → 期望 $2，实得：$(tr '\n' ' ' <<<"$out")"; continue; fi
        if [ "$(sed -n 3p <<<"$out")" != SENTINEL ]; then bad "$name: $1 → 调用后的语句没执行到（set -e 下中断了）"; continue; fi
        if [ -n "${3:-}" ] && ! sed -n 2p <<<"$out" | jq -e --arg f "$3" '.files | index($f)' >/dev/null; then bad "$name: $1 → files 里没列出 $3"; continue; fi
        if ! untouched "$head"; then bad "$name: $1 → 检查动了工作区或产生了提交"; continue; fi
        ok "$name: $1 → $2"
    done
}

if ! git -C "$REPO_DIR" merge-tree --write-tree HEAD HEAD >/dev/null 2>&1; then
    bad "本机 git 不支持 merge-tree --write-tree（要 ≥ 2.38），实跑部分跳过"
else
    export FAKE_BASE=main
    setup_repo FEAT same;  FAKE_OID=$(cd "$TMP/git/wt" && git rev-parse HEAD); export FAKE_OID
    expect_run "主干改了同一行" conflict f
    setup_repo FEAT other; FAKE_OID=$(cd "$TMP/git/wt" && git rev-parse HEAD)
    expect_run "主干只改了别的文件（落后但不冲突）" clean
    setup_repo FEAT none;  FAKE_OID=$(cd "$TMP/git/wt" && git rev-parse HEAD)
    expect_run "主干没动" clean

    # 本地有一个没推的、会冲突的提交：查的是 GitHub 上的 PR 提交，不算它
    setup_repo FEAT other; FAKE_OID=$(cd "$TMP/git/wt" && git rev-parse HEAD)
    (cd "$TMP/git/main" && G pull -q origin main 2>/dev/null)
    (cd "$TMP/git/wt" && echo LOCAL > g && G commit -qam local)
    expect_run "本地没推的冲突提交" clean

    setup_repo FEAT same;  FAKE_OID=$(cd "$TMP/git/wt" && git rev-parse HEAD)
    FAKE_BASE=nosuch expect_run "目标分支取不到" error
    FAKE_OID=0123456789012345678901234567890123456789 expect_run "PR 提交取不到" error
    FAKE_BASE="" FAKE_OID="" expect_run "gh 什么都没回" error
fi

echo "通过 $pass，失败 $fail"
report_counts "$pass" "$fail"
[ "$fail" -eq 0 ]

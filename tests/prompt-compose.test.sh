#!/usr/bin/env bash
# kind: guard
# prompt 模板的「base + 项目增量」合成（`compose_prompt_template`）。
#
# 跑法：bash tests/prompt-compose.test.sh
# 依赖：无。自造 SKILL_DIR / PROJECT_ROOT 沙盘，不碰网络、不碰真实项目。
#
# 为什么要有这个文件：这条链路错了不会报错，只会让 worker 拿到一份**悄悄不对**的
# prompt——
#   · 增量没被接上 → 项目的特殊规矩（比如「npm test 是整条链」）静默丢失，
#     worker 按通用流程干活，看日志完全正常；
#   · 顺序反了 → base 的通用条款写在后面，把项目的覆盖条款压掉，同样无声;
#   · 老的完全覆写行为被破坏 → 所有已有项目的模板一起失效。
set -uo pipefail
# shellcheck source=lib/report.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/report.sh"
# shellcheck source=lib/review-converge.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/review-converge.sh"

TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(dirname "$TEST_DIR")"
# 派工会话带进来的这些会让测试跑到已安装的版本上
unset CODING_AGENT_RELEASE_ROOT CLAUDE_PLUGIN_ROOT ${!DISPATCH_@}

TMP=$(mktemp -d)
cat > "$TMP/coding-agent.config" <<CONF
REPO="acme/widget"
PROJECT_ROOT="$TMP/project"
WORKTREE_BASE="$TMP/wt"
STATE_DIR="$TMP/state"
TMUX_PREFIX="composetest"
BRANCH_PREFIX="feature/issue-"
SESSION_NAME_PREFIX="issue"
LABEL_PENDING_AGENT="pending/agent"
LABEL_PENDING_HUMAN="pending/human"
# 等前置 / 暂缓 GitHub#551 起没写就开；这里比的是它们关着的状态，写成空值
LABEL_PENDING_BLOCKED=""
LABEL_PENDING_LATER=""
# 托管 GitHub#691 起没写就开；这里比的是它关着的状态，同样写成空值
LABEL_AUTOPILOT=""
# 往返记录 GitHub#669 起没写就开；这里比的同样是关着的状态
ENABLE_ROUND_LOG=""
CONF
PROMPTS="$TMP/project/.agents/skills/coding-agent-work-loop/prompts"
mkdir -p "$TMP/state" "$TMP/wt" "$PROMPTS" "$TMP/skill/prompts"

export CODING_AGENT_CONFIG="$TMP/coding-agent.config"
exec 8>&2
# shellcheck source=../scripts/_lib.sh
source "$REPO_DIR/scripts/_lib.sh"
exec 2>&8 8>&-
set +e
# 指向沙盘里的假 skill，别用真的 prompts/
SKILL_DIR="$TMP/skill"
printf 'BASE-通用工作流\n拍板问题要讲清上下文\n' > "$SKILL_DIR/prompts/new-issue.template.md"

trap 'rm -rf "$TMP"' EXIT
pass=0; fail=0
chk() { if [ "$2" = "$3" ]; then echo "  ✅ $1"; pass=$((pass+1)); else echo "  ❌ $1 (期望 '$3'，实得 '$2')"; fail=$((fail+1)); fi; }
reset() { rm -f "$PROMPTS"/new-issue.*; }

echo "── 什么都不放 → 用 skill 自带的 base ──"
reset
out=$(compose_prompt_template new-issue)
# 沙盘项目不是 git 仓库：主干上的 REVIEW.md 读不到（GitHub#621），拼装会追加一句「未能读取」，所以
# 这里拿到的是合成文件；拿掉那一段之后必须就是 base 原样
chk "拿掉 REVIEW.md 那一段后就是 base 原样" "$(strip_review_converge < "$out" | cmp -s - "$SKILL_DIR/prompts/new-issue.template.md" && echo same)" "same"
chk "内容是 base"           "$(grep -c '^BASE-通用工作流$' "$out")" "1"
chk "追加的是「未能读取」那一句" "$(grep -c '^REVIEW.md 未能读取' "$out")" "1"

echo "── 只放 .template.md → 完全覆写（老行为不能破）──"
reset
printf 'PROJ-完全覆写\n' > "$PROMPTS/new-issue.template.md"
out=$(compose_prompt_template new-issue)
chk "用项目的那份"          "$(grep -c '^PROJ-完全覆写$' "$out")" "1"
chk "不含 base 内容"        "$(grep -c '^BASE-通用工作流$' "$out")" "0"

echo "── 只放 .extra.md → base + 增量（这是要推广的用法）──"
reset
printf 'EXTRA-本项目 npm test 是整条链\n' > "$PROMPTS/new-issue.extra.md"
out=$(compose_prompt_template new-issue)
chk "base 在"               "$(grep -c '^BASE-通用工作流$' "$out")" "1"
chk "base 的新规范也在"     "$(grep -c '拍板问题要讲清上下文' "$out")" "1"
chk "增量在"                "$(grep -c '^EXTRA-本项目 npm test 是整条链$' "$out")" "1"
# 顺序是这条机制的全部意义：后文覆盖前文，增量必须在 base **之后**
chk "增量排在 base 之后"    "$([ "$(grep -n '^EXTRA-' "$out" | cut -d: -f1)" -gt "$(grep -n '^BASE-' "$out" | cut -d: -f1)" ] && echo yes || echo no)" "yes"
chk "有冲突时以增量为准的说明" "$(grep -c '以这一段为准' "$out")" "1"

echo "── 两个都放 → 项目模板当 base，增量仍追加在后 ──"
reset
printf 'PROJ-完全覆写\n' > "$PROMPTS/new-issue.template.md"
printf 'EXTRA-补充\n'     > "$PROMPTS/new-issue.extra.md"
out=$(compose_prompt_template new-issue)
chk "用项目模板当 base"     "$(grep -c '^PROJ-完全覆写$' "$out")" "1"
chk "增量也接上了"          "$(grep -c '^EXTRA-补充$' "$out")" "1"
chk "不含 skill base"       "$(grep -c '^BASE-通用工作流$' "$out")" "0"

echo "── origin/<base> 可读时它是唯一真值，不看本地工作区 ──"
# 为什么要测这个：主 checkout 常年停在别的分支上（daemon 见它 ≠ main 故意不动工作区）。
# 若「远端没有就回落本地」，一个在 main 上**已删除**的模板会从老分支上被捡回来当 base，
# 跟新的增量拼在一起 —— 实测过一次，合成 558 行（应为 382）且整段重复，日志毫无异样。
reset
git -C "$TMP/project" init -q 2>/dev/null
printf 'REMOTE-main 上的版本\n' > "$PROMPTS/new-issue.template.md"
git -C "$TMP/project" add -A >/dev/null 2>&1
git -C "$TMP/project" -c user.email=t@t -c user.name=t commit -qm x >/dev/null 2>&1
git -C "$TMP/project" update-ref refs/remotes/origin/main HEAD
printf 'LOCAL-老分支上的残留\n' > "$PROMPTS/new-issue.template.md"   # 工作区被改脏
out=$(compose_prompt_template new-issue)
chk "用 origin/main 的那份"     "$(grep -c '^REMOTE-main 上的版本$' "$out")" "1"
chk "不捡本地工作区的"          "$(grep -c '^LOCAL-老分支上的残留$' "$out")" "0"

# main 上删掉、本地老分支还留着 —— 必须当"它不存在"，而不是捡尸
git -C "$TMP/project" rm -q --cached "${PROMPTS#$TMP/project/}/new-issue.template.md" >/dev/null 2>&1
git -C "$TMP/project" -c user.email=t@t -c user.name=t commit -qm rm >/dev/null 2>&1
git -C "$TMP/project" update-ref refs/remotes/origin/main HEAD
printf 'BASE-通用工作流\n' > "$SKILL_DIR/prompts/new-issue.template.md"
out=$(compose_prompt_template new-issue)
chk "main 上删了 → 回落 skill base" "$(grep -c '^BASE-通用工作流$' "$out")" "1"
chk "本地残留没被捡回来"            "$(grep -c '^LOCAL-老分支上的残留$' "$out")" "0"

echo "── 没有任何别的追加段的项目：「测试写多少」照样追加（GitHub#941）──"
# 先证明没有规则文件时只有 base 和「暂无硬规则」（主干上确实没有经验文件，GitHub#938），再放上规则文件，结果只多这一段
NONE=$'\n\n---\n\n# 项目复盘经验\n\n本项目暂无硬规则：项目仓库的主干上没有经验文件。\n'
out=$(compose_prompt_template new-issue)
chk "没有规则文件时 = base + 暂无硬规则" "$(cmp "$out" <(cat "$SKILL_DIR/prompts/new-issue.template.md"; printf '%s' "$NONE") >/dev/null 2>&1 && echo same || echo differ)" "same"
cp "$REPO_DIR/prompts/test-writing.md" "$SKILL_DIR/prompts/"
out=$(compose_prompt_template new-issue)
chk "有规则文件时只多这一段原文" "$(cmp "$out" <(cat "$SKILL_DIR/prompts/new-issue.template.md"; printf '\n\n---\n\n'; cat "$REPO_DIR/prompts/test-writing.md"; printf '%s' "$NONE") >/dev/null 2>&1 && echo same || echo differ)" "same"
rm -f "$SKILL_DIR/prompts/test-writing.md"
rm -rf "$TMP/project/.git"

echo "── 合并复盘经验进入通用模板和项目覆写，项目增量保持最后 ──"
reset
printf 'LESSONS-通用经验\n' > "$SKILL_DIR/prompts/lessons.md"
out=$(compose_prompt_template new-issue)
chk "无 overlay 也包含经验" "$(grep -c '^LESSONS-' "$out")" "1"
printf 'PROJ-完全覆写\n' > "$PROMPTS/new-issue.template.md"
printf 'EXTRA-项目要求\n' > "$PROMPTS/new-issue.extra.md"
out=$(compose_prompt_template new-issue)
chk "项目覆写也包含经验" "$(grep -c '^LESSONS-' "$out")" "1"
chk "项目要求排在经验之后" "$([ "$(grep -n '^EXTRA-' "$out" | cut -d: -f1)" -gt "$(grep -n '^LESSONS-' "$out" | cut -d: -f1)" ] && echo yes || echo no)" "yes"

echo "── 通用经验带给所有项目、不占硬规则名额，里面不许有硬规则（GitHub#938）──"
chk "仓库里的 prompts/lessons.md 没有硬规则" "$(grep -nE "$TOOL_LESSONS_HARD_RE" "$REPO_DIR/prompts/lessons.md")" ""
for line in '## 硬规则' '### L3' '<!-- next-id: 4 -->'; do
    printf 'LESSONS-通用经验\n\n%s\n' "$line" > "$SKILL_DIR/prompts/lessons.md"
    why=$(compose_prompt_template new-issue); rc=$?
    chk "出现「$line」→ 不拼，写明原因" "$rc ${why%%里出现*}" "1 拒绝派工：工具自带的通用经验 prompts/lessons.md "
done
printf 'LESSONS-通用经验\n' > "$SKILL_DIR/prompts/lessons.md"

echo "── 项目经验只进入来源项目 ──"
printf 'PROJECT-LESSON-内部经验\n' > "$PROMPTS/lessons.md"
out=$(compose_prompt_template new-issue)
chk "来源项目读到自己的经验" "$(grep -c '^PROJECT-LESSON-' "$out")" "1"
previous_project="$PROJECT_ROOT"
PROJECT_ROOT="$TMP/other-project"
mkdir -p "$PROJECT_ROOT"
out=$(compose_prompt_template new-issue)
chk "其他项目不会读到内部经验" "$(grep -c '^PROJECT-LESSON-' "$out")" "0"
PROJECT_ROOT="$previous_project"

echo "── base 都没有 → 返回空串（调用方回落到内联 minimal prompt）──"
reset
rm -f "$SKILL_DIR/prompts/new-issue.template.md"
chk "空串" "$(compose_prompt_template new-issue)" ""

echo
echo "结果：$pass 通过 / $fail 失败"
report_counts "$pass" "$fail"
[ "$fail" -eq 0 ]

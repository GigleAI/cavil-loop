#!/usr/bin/env bash
# kind: guard
# 评论版式规矩：外面只放要人看的、其余折叠；❌ / ✅ / ⚠️ 默认不标，只标要人看的那几条。
#
# 跑法：bash tests/comment-layout-prompts.test.sh
# 依赖：无。用仓库自带的真实模板，走 daemon 真正拼 prompt 的 compose_prompt_template。
#
# 为什么要有这个文件：以前默认模板对版式只有一句「过程留痕折叠」，没说哪些放外面、
# 哪些折叠，worker 的方案评论于是整篇摊开（有接入项目的方案 120 行、第 100 行才出现第一个
# 折叠块）。同一套规矩写在多份模板里：三份 worker 模板「交人评论怎么写」的第 7、9 条，
# 首次 / 修订方案那一步的「方案评论版式」，复审模板第 3 步的「评论版式」和打回依据 ⑧，
# 以及本项目自己的 review 增量。只改其中一处不会报错，只会让别的环节照样发出整篇摊开的评论。
#
# GitHub#125：旧标识规则要求「标在每条结论、每节标题或验收项的开头」，worker 于是给「本项目暂无
# 硬规则」这种没有事项的说明也挂 ⚠️、放在外面。改成默认不标：⚠️ 只给「要人采取行动 / 会影响人判断」
# 的事，✅ 只给「本该做、做了、人得知道做对了」的事。复审打回依据 ⑧ 用同一判据的反面——打回条件
# 一旦退化成「没有要人处理的事」（只看动作），就会误伤「无需动手但影响判断」的真实限制，这里专门拦。
# 两份 worker 模板的硬规则核对表也要求整张折叠。
# 所以按拼好的成品对拍：每处都在、逐字一致；旧的「测试结果写进正文」说法已改掉。

# ── Comment layout: rules moved here from the root agent guide (GitHub#658); read before changing ──
# Comment layout (only what the human needs outside folds, everything else folded; ❌ / ✅ / ⚠️ markers,
# unmarked by default — GitHub#125) → `tests/comment-layout-prompts.test.sh` (about 1 s). The same
# rules live in: items 7 (what stays outside, what folds) and 9 (markers) of the hand-off section in
# the three worker templates and the project's `review.extra.md`; the "plan comment layout" bullet in
# `new-issue` step 2 and the `issue-comment` plan-revision step; the "comment layout" paragraph plus
# the marker rule in step 3 of `review.template.md`, and its 2B item ⑧ rejection rule. Item 8 and the
# `pr-comment` Q&A section no longer say "put test results in the body"; they now say "in this
# comment, test evidence inside its folds". Edit every copy together Markers are the exception
# (GitHub#125): ⚠️ only for something the human must act on, or a real risk / limit that affects their
# judgement even with nothing to do; ✅ only for work that should be done, was done, and the human
# needs to know it was done right (tests, comparisons). The reviewer's 2B ⑧ rejection uses the inverse
# of that same ⚠️ criterion — never narrow it to "nothing for the human to do", that rejects
# legitimate limits. The verdict title's ✅ / ❌ is a separate rule and stays mandatory. The hard-rule
# self-check table in `issue-comment` / `pr-comment` goes in a fold, including the "no hard rules"
# sentence.
# Test evidence is a summary (GitHub#859): command, commit, exit code, summary line, failing cases only when red;
# never the whole log, never a separate log comment or attachment. One sentence, in item 7 of the four copies and
# in the generic review template's layout paragraph; the round-log instructions no longer use a test log as the
# attachment example (group 9).
#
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
TMUX_PREFIX="layouttest"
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

WORKERS=(new-issue issue-comment pr-comment)
ALL=(new-issue issue-comment pr-comment review)
EXTRA_REL=".agents/skills/cavil-loop/prompts/review.extra.md"

SANDBOXES=0
make_sandbox() {
    SANDBOXES=$((SANDBOXES + 1))
    rm -rf "$TMP/skill" "$TMP/project"
    mkdir -p "$TMP/skill" "$TMP/project/.agents/skills/cavil-loop"
    cp -r "$REPO_DIR/prompts" "$TMP/skill/prompts"
    cp -r "$REPO_DIR/.agents/skills/cavil-loop/prompts" "$TMP/project/.agents/skills/cavil-loop/prompts"
    SKILL_DIR="$TMP/skill"
}

# 每条规矩从加粗开头截到行尾（每处都是一整行），同一条的所有出现应逐字相同
FOLD_HEAD='**外面只放要人看的，其余折叠**'
MARK_HEAD='**❌ / ✅ / ⚠️ 默认不标，只标要人看的那几条**'
OLD_MARK_EVERY='标在每条结论、每节标题或验收项的开头'
OLD_MARK_HEAD='标出每条结论**'
MARK_DEFAULT='只标在需要标的那一条开头，一处一个；不需要标的就不标'
WARN_ALLOW='⚠️ 只标两类事：要人采取行动的事（拍板、动手、确认），或无需动手、但人需要知道且会影响其判断的真实风险 \/ 限制 \/ 未验证范围'
WARN_EMPTY='「本项目暂无硬规则」「本次不需要新测试」「某项不适用」这类没有事项的说明不标'
OK_ONLY='✅ 只标本该做、做了、而且人得知道它做对了的事'
TITLE_EXEMPT='复审结论标题以 ✅ \/ ❌ 开头是另一条专门约定，不受「默认不标」影响'
WARN_REJECT='⚠️ 标在既不要人采取行动、也不影响人判断的内容上'
WARN_REJECT_ACTION_ONLY='没有要人处理的事'
OK_REJECT='✅ 撒在不需要人确认的普通描述上'
REVIEW_OMIT='只放要人采取行动或会影响人判断的事；没有就整节省掉'
HR_FOLD='这张表是自审证据，整张放进折叠块'
# GitHub#649 / #897：能用图就用图，能用表格就用表格（四份「交人评论怎么写」第 12 条 + 通用复审模板评论版式那一段）
DIAGRAM_HEAD='**能用图就用图，能用表格就用表格**'
# GitHub#678：描述问题用白话、先讲具体例子（四份第 13 条 + 通用复审模板评论版式那一段之后）
PLAIN_HEAD='**描述问题用白话，先讲一个具体例子**'
# GitHub#859：测试证据只写摘要，不贴整份日志、不单独发日志评论 / 附件（四份第 7 条 + 通用复审模板评论版式那一段；
# 往返记录说明的附件不再拿测试日志举例）
SUMMARY_HEAD='**测试证据只写摘要**'
# 带 / 的短语在 sed 里要转义，grep 前还原
unesc() { sed 's#\\/#/#g' <<<"$1"; }
PLAN_HEAD='**方案评论版式（外面只放要人看的，其余折叠）**'
REVIEW_HEAD='**评论版式（外面只放要人看的，其余折叠）**'
ITEM8_NEW='测试结果整理进这一条（要人处理的放折叠区外，测试证据和过程放本条的折叠块）'
REVISION_LINE='修订版里「这一版比上一版改了什么」同样是过程，放进折叠块'
texts() { grep -oF -- "$1" "$2" >/dev/null && grep -o -- "$(sed 's/[][\.*^$/]/\\&/g' <<<"$1").*" "$2"; }

# 打印发现的问题，一行一条；空输出 = 全部满足
check_prompts() {
    local name f t n ref_fold="" ref_mark="" ref_plan=""
    for name in "${ALL[@]}"; do
        f=$(compose_prompt_template "$name" 2>/dev/null)
        [ -s "$f" ] || { echo "$name: 拼不出 prompt"; continue; }
        cp "$f" "$TMP/composed-$name.md"
    done

    # 1. 「交人评论怎么写」第 7 条：外面放什么 / 折叠什么（三份 worker + 本项目 review 增量）
    for name in "${ALL[@]}"; do
        f="$TMP/composed-$name.md"; [ -s "$f" ] || continue
        t=$(texts "$FOLD_HEAD" "$f" | sort -u)
        if [ -z "$t" ]; then echo "$name: 没有折叠规则"; continue; fi
        [ "$(wc -l <<<"$t")" -eq 1 ] || { echo "$name: 折叠规则有不同写法"; continue; }
        grep -qF -- "7. $FOLD_HEAD" "$f" || echo "$name: 折叠规则不在交人评论那段的第 7 条"
        grep -qF '<summary>` 后空一行' <<<"$t" || echo "$name: 折叠规则缺「<summary> 后空一行」"
        grep -qF '判据是内容性质不是长度' <<<"$t" || echo "$name: 折叠规则缺判据"
        if [ -z "$ref_fold" ]; then ref_fold="$t"; elif [ "$t" != "$ref_fold" ]; then echo "$name: 折叠规则和 ${ALL[0]} 不一致"; fi
        grep -qF '7. **过程留痕折叠**' "$f" && echo "$name: 还留着旧的一句话折叠规则"
    done

    # 2. ❌ / ✅ / ⚠️ 标识规则：四份成品都有、逐字一致；worker 和本项目 review 增量都在第 9 条
    #    （通用 review 模板那份不带编号，所以 review 成品里的「9.」只可能来自增量自己——
    #     先去重再比较会让通用段的同文规则盖住增量缺失，这里单独查编号那一份）
    for name in "${ALL[@]}"; do
        f="$TMP/composed-$name.md"; [ -s "$f" ] || continue
        if grep -qF -- "$OLD_MARK_EVERY" "$f" || grep -qF -- "$OLD_MARK_HEAD" "$f"; then
            echo "$name: 标识规则还要求每条 / 每节都标"
        fi
        t=$(texts "$MARK_HEAD" "$f" | sort -u)
        if [ -z "$t" ]; then echo "$name: 没有标识规则"; continue; fi
        [ "$(wc -l <<<"$t")" -eq 1 ] || { echo "$name: 标识规则有不同写法"; continue; }
        grep -qF '没跑过、没核对的一律不标 ✅' <<<"$t" || echo "$name: 标识规则没限定 ✅ 只给有证据的结论"
        grep -qF -- "$MARK_DEFAULT" <<<"$t" || echo "$name: 标识规则没写默认不标"
        grep -qF -- "$(unesc "$WARN_ALLOW")" <<<"$t" || echo "$name: 标识规则没写 ⚠️ 只标两类事"
        grep -qF -- "$WARN_EMPTY" <<<"$t" || echo "$name: 标识规则没写没有事项的说明不标"
        grep -qF -- "$OK_ONLY" <<<"$t" || echo "$name: 标识规则没收紧 ✅ 到须告知做对的事"
        grep -qF -- "$(unesc "$TITLE_EXEMPT")" <<<"$t" || echo "$name: 标识规则没保留复审标题的 ✅ / ❌"
        if [ -z "$ref_mark" ]; then ref_mark="$t"; elif [ "$t" != "$ref_mark" ]; then echo "$name: 标识规则和 ${ALL[0]} 不一致"; fi
        grep -qF -- "9. $MARK_HEAD" "$f" || echo "$name: 标识规则不在交人评论那段的第 9 条"
    done

    # 3. 首次 / 修订方案的版式（new-issue 第 2 步、issue-comment 方案迭代）
    for name in new-issue issue-comment; do
        f="$TMP/composed-$name.md"; [ -s "$f" ] || continue
        t=$(texts "$PLAN_HEAD" "$f" | sort -u)
        if [ -z "$t" ]; then echo "$name: 没有方案评论版式"; continue; fi
        [ "$(wc -l <<<"$t")" -eq 1 ] || { echo "$name: 方案评论版式有不同写法"; continue; }
        grep -qF '验收标准' <<<"$t" || echo "$name: 方案评论版式没把验收标准折叠"
        if [ -z "$ref_plan" ]; then ref_plan="$t"; elif [ "$t" != "$ref_plan" ]; then echo "$name: 方案评论版式和 new-issue 不一致"; fi
    done
    f="$TMP/composed-issue-comment.md"
    if [ -s "$f" ]; then
        sed -n '/^### § B\. 方案迭代/,/^### § C\./p' "$f" | grep -qF -- "$PLAN_HEAD" \
            || echo "issue-comment: 方案迭代那一步没有方案评论版式"
        sed -n '/^### § B\. 方案迭代/,/^### § C\./p' "$f" | grep -qF -- "$REVISION_LINE" \
            || echo "issue-comment: 方案迭代没要求把修订记录折叠"
    fi

    # 4. 旧说法：「测试结果写进正文 / 整理进来」已改成「放本条的折叠块」
    for name in "${ALL[@]}"; do
        f="$TMP/composed-$name.md"; [ -s "$f" ] || continue
        grep -qF '测试结果整理进来' "$f" && echo "$name: 还留着「测试结果整理进来」"
        grep -qF '也写进交人评论正文' "$f" && echo "$name: 还留着「也写进交人评论正文」"
        # 只查旧说法没了，整行删掉也算过；所以再查新说法确实在第 8 条里
        grep -E '^8\. \*\*自包含' "$f" | grep -qF -- "$ITEM8_NEW" || echo "$name: 第 8 条没写测试证据放折叠块"
    done

    # 5. 复审：别的项目没有 review 增量，通用模板自己也得带版式、标识和打回依据
    local extra="$TMP/project/$EXTRA_REL"
    [ -f "$extra" ] && mv "$extra" "$extra.off"
    f=$(compose_prompt_template review 2>/dev/null)
    if [ -s "$f" ]; then
        cp "$f" "$TMP/composed-review-bare.md"; f="$TMP/composed-review-bare.md"
        texts "$REVIEW_HEAD" "$f" >/dev/null || echo "review（无项目增量）: 第 3 步没有评论版式"
        texts "$REVIEW_HEAD" "$f" | grep -qF '硬规则逐条核对' || echo "review（无项目增量）: 评论版式没把硬规则核对折叠"
        t=$(texts "$MARK_HEAD" "$f" | sort -u)
        if [ -z "$t" ]; then echo "review（无项目增量）: 没有标识规则"
        elif [ -n "$ref_mark" ] && [ "$t" != "$ref_mark" ]; then echo "review（无项目增量）: 标识规则和 worker 不一致"; fi
        grep -E '^2B\. ' "$f" | grep -qF '✅ 标在没有证据的结论上' || echo "review（无项目增量）: 打回依据 ⑧ 没管到版式和标识"
        grep -E '^2B\. ' "$f" | grep -qF -- "$WARN_REJECT" || echo "review（无项目增量）: 打回依据 ⑧ 没管到乱标 ⚠️"
        grep -E '^2B\. ' "$f" | grep -qF -- "$WARN_REJECT_ACTION_ONLY" \
            && echo "review（无项目增量）: 打回依据 ⑧ 只看有没有动作，会误伤影响判断的限制"
        grep -E '^2B\. ' "$f" | grep -qF -- "$OK_REJECT" || echo "review（无项目增量）: 打回依据 ⑧ 没管到乱撒 ✅"
        texts "$REVIEW_HEAD" "$f" | grep -qF -- "$REVIEW_OMIT" || echo "review（无项目增量）: 评论版式没写无提醒事项时省掉那一节"
        grep -qF '**结论评论的标题以 ✅ / ❌ 开头**' "$f" || echo "review（无项目增量）: 结论标题 ✅ / ❌ 的约定没了"
        if grep -qF -- "$OLD_MARK_EVERY" "$f" || grep -qF -- "$OLD_MARK_HEAD" "$f"; then
            echo "review（无项目增量）: 标识规则还要求每条 / 每节都标"
        fi
        grep -E '^2B\. ' "$f" | grep -qF '缺开头那句说明' || echo "review（无项目增量）: 打回依据 ⑧ 没管到开头说明"
        grep -E '^2B\. ' "$f" | grep -qF '外面混进过程叙述（' || echo "review（无项目增量）: 打回依据 ⑧ 没管到外面混进过程"
        grep -E '^交人评论（通过，或轮次已尽交人）' "$f" | grep -qF -- "$ITEM8_NEW" \
            || echo "review（无项目增量）: 交人评论自包含没写测试证据放折叠块"
    else
        echo "review（无项目增量）: 拼不出 prompt"
    fi
    [ -f "$extra.off" ] && mv "$extra.off" "$extra"

    # 6. 两份会交代码的 worker 模板：硬规则核对表（含「本项目暂无硬规则」）整张折叠
    local ref_hr=""
    for name in issue-comment pr-comment; do
        f="$TMP/composed-$name.md"; [ -s "$f" ] || continue
        t=$(sed -n '/^## 有代码产出时：逐条核对硬规则/,/^## 交人评论怎么写/p' "$f" | grep -F -- "$HR_FOLD")
        if [ -z "$t" ]; then echo "$name: 硬规则核对表没要求整张折叠"; continue; fi
        grep -qF '本项目暂无硬规则」这句同样放进折叠块，不加任何标识' <<<"$t" \
            || echo "$name: 没写「本项目暂无硬规则」也折叠、不标"
        if [ -z "$ref_hr" ]; then ref_hr="$t"; elif [ "$t" != "$ref_hr" ]; then echo "$name: 硬规则折叠要求和 issue-comment 不一致"; fi
    done

    # 7. GitHub#649 / #897：能用图就用图，能用表格就用表格——四份成品都有、逐字一致，worker 和本项目 review 增量都在第 12 条；
    #    没有项目增量的复审模板评论版式里也有同一句；没配出图地址时的退路也在
    local ref_dia=""
    for name in "${ALL[@]}"; do
        f="$TMP/composed-$name.md"; [ -s "$f" ] || continue
        t=$(texts "$DIAGRAM_HEAD" "$f" | sort -u)
        if [ -z "$t" ]; then echo "$name: 没有「能用图就用图」"; continue; fi
        [ "$(wc -l <<<"$t")" -eq 1 ] || { echo "$name: 「能用图就用图」有不同写法"; continue; }
        grep -qF -- "12. $DIAGRAM_HEAD" "$f" || echo "$name: 「能用图就用图」不在交人评论那段的第 12 条"
        grep -qF '本项目没配出图地址时，用表格、mermaid 或分步编号列表' <<<"$t" || echo "$name: 「能用图就用图」没写没出图地址时怎么办"
        grep -qF 'Markdown 表格' <<<"$t" && grep -qF 'mermaid 流程图 / 时序图' <<<"$t" && grep -qF '用发布命令出的图片' <<<"$t" \
            || echo "$name: 「能用图就用图」没列全表格 / mermaid / 图片三种形式"
        grep -qF '结论和例子仍要写在文字里' <<<"$t" || echo "$name: 「能用图就用图」没写图只辅助"
        # GitHub#897：先图、再表格、最后文字；固定格式的地方例外（登记待办写成表格会被 daemon 判为写法不对）
        [[ "$t" == *'前一种合适就不用后一种'*'① 图：'*'② Markdown 表格：'*'③ 文字：'* ]] || echo "$name: 没写「图 → 表格 → 文字」的先后顺序"
        [[ "$t" == *'有固定格式的地方照原格式写'*'勾选框'*'登记合并后待办的列表'* ]] || echo "$name: 没写固定格式的例外"
        if [ -z "$ref_dia" ]; then ref_dia="$t"; elif [ "$t" != "$ref_dia" ]; then echo "$name: 「能用图就用图」和 ${ALL[0]} 不一致"; fi
    done
    f="$TMP/composed-review-bare.md"
    if [ -s "$f" ]; then
        t=$(texts "$DIAGRAM_HEAD" "$f" | sort -u)
        if [ -z "$t" ]; then echo "review（无项目增量）: 评论版式没有「能用图就用图」"
        elif [ -n "$ref_dia" ] && [ "$t" != "$ref_dia" ]; then echo "review（无项目增量）: 「能用图就用图」和 worker 不一致"; fi
        texts "$REVIEW_HEAD" "$f" | grep -qF -- "$DIAGRAM_HEAD" || echo "review（无项目增量）: 「能用图就用图」不在第 3 步评论版式那一段"
    fi

    # 8. GitHub#678：描述问题用白话——四份成品第 13 条逐字一致；三要素、例子、自查句都在；
    #    没有项目增量的复审模板里紧跟评论版式那一段，也是同一句
    local ref_plain=""
    for name in "${ALL[@]}"; do
        f="$TMP/composed-$name.md"; [ -s "$f" ] || continue
        t=$(texts "$PLAIN_HEAD" "$f" | sort -u)
        if [ -z "$t" ]; then echo "$name: 没有「描述问题用白话」"; continue; fi
        [ "$(wc -l <<<"$t")" -eq 1 ] || { echo "$name: 「描述问题用白话」有不同写法"; continue; }
        grep -qF -- "13. $PLAIN_HEAD" "$f" || echo "$name: 「描述问题用白话」不在交人评论那段的第 13 条"
        grep -qF '人会遇到什么、本该怎样、实际怎样' <<<"$t" || echo "$name: 「描述问题用白话」缺例子三要素"
        grep -qF '只读折叠区外的内容，一个不熟这块代码的人能不能说出出了什么问题、要选什么？' <<<"$t" \
            || echo "$name: 「描述问题用白话」缺发出前自查"
        if [ -z "$ref_plain" ]; then ref_plain="$t"; elif [ "$t" != "$ref_plain" ]; then echo "$name: 「描述问题用白话」和 ${ALL[0]} 不一致"; fi
    done
    f="$TMP/composed-review-bare.md"
    if [ -s "$f" ]; then
        t=$(texts "$PLAIN_HEAD" "$f" | sort -u)
        if [ -z "$t" ]; then echo "review（无项目增量）: 没有「描述问题用白话」"
        elif [ -n "$ref_plain" ] && [ "$t" != "$ref_plain" ]; then echo "review（无项目增量）: 「描述问题用白话」和 worker 不一致"; fi
        grep -A1 -F -- "$REVIEW_HEAD" "$f" | tail -1 | grep -qF -- "$PLAIN_HEAD" \
            || echo "review（无项目增量）: 「描述问题用白话」没紧跟第 3 步评论版式那一段"
    fi

    # 9. GitHub#859：测试证据只写摘要——四份成品第 7 条里、没有项目增量的复审模板评论版式那一段里，
    #    都是同一句；它说清摘要写什么、不贴整份日志、不单独发成评论或附件；往返记录说明不再拿测试日志当附件例子
    local ref_sum="" s
    for name in "${ALL[@]}" review-bare; do
        f="$TMP/composed-$name.md"; [ -s "$f" ] || continue
        s=$(grep -o -- "$(sed 's/[][\.*^$/]/\\&/g' <<<"$SUMMARY_HEAD")[^。]*。" "$f" | sort -u)
        if [ -z "$s" ]; then echo "$name: 没有「测试证据只写摘要」"; continue; fi
        [ "$(wc -l <<<"$s")" -eq 1 ] || { echo "$name: 「测试证据只写摘要」有不同写法"; continue; }
        for w in '在哪个提交上跑' '退出码' '汇总行' '只摘失败的用例名和报错' '不贴整份日志' '不把日志单独发成评论或附件' '完整日志留在本机'; do
            grep -qF -- "$w" <<<"$s" || echo "$name: 「测试证据只写摘要」缺「$w」"
        done
        if [ -z "$ref_sum" ]; then ref_sum="$s"; elif [ "$s" != "$ref_sum" ]; then echo "$name: 「测试证据只写摘要」和 ${ALL[0]} 不一致"; fi
        if [ "$name" = review-bare ]; then
            texts "$REVIEW_HEAD" "$f" | grep -qF -- "$SUMMARY_HEAD" || echo "review（无项目增量）: 「测试证据只写摘要」不在第 3 步评论版式那一段"
        else
            grep -F -- "7. $FOLD_HEAD" "$f" | grep -qF -- "$SUMMARY_HEAD" || echo "$name: 「测试证据只写摘要」不在第 7 条里"
        fi
    done
    s=$(round_log_prompt_section issue-comment 2>/dev/null)
    if [ -z "$s" ]; then echo "往返记录说明：拼不出"
    else
        grep -qF '完整测试日志' <<<"$s" && echo "往返记录说明：还拿完整测试日志当附件例子"
        grep -qF '测试和命令的输出不算这类原文' <<<"$s" || echo "往返记录说明：没写测试输出不发附件"
        grep -qF '「测试证据只写摘要」' <<<"$s" || echo "往返记录说明：没指向「测试证据只写摘要」"
    fi
}

echo "── 仓库现状：版式与标识规矩在每份成品里都在、逐字一致 ──"
make_sandbox
out=$(check_prompts)
if [ -z "$out" ]; then ok "全部满足"; else bad "仓库现状不满足："; sed 's/^/       /' <<<"$out"; fi

echo "结果：$pass 通过 / $fail 失败"
report_counts "$pass" "$fail"
[ "$fail" -eq 0 ]

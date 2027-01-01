#!/usr/bin/env bash
# kind: guard
# 派工说明里带哪些项目经验（GitHub#152 目录经验；GitHub#208 裁掉证据；GitHub#938 硬规则上限、并入 / 停用、名单）。
#
# 跑法：bash tests/retrospective-directory-lessons.test.sh   （约 5 秒）
# 依赖：python3、git。自造 SKILL_DIR / PROJECT_ROOT 沙盘，不碰网络、不碰真实项目。全部走派工真正用的
# compose_prompt_template。
#
# 为什么要有这个文件：这里错了什么都不报错。带多了，说明越来越长、复审拿没用的条目打回；带少了或带错了，
# 自审和复审的逐条核对悄悄少几行；worker 和复审带的不一样，worker 就会被没见过的规则打回。
#
# 五组：
#   1. 内容：硬规则 / 待确认只带编号、规则、适用、为什么；观察中、目录经验、举例、出现记录都不带；CRLF 文件结果相同
#   2. 选哪几条：按踩到的不同 PR 数、再按最近的 PR 取前 15 条；并入的次数按并集算；停用的不带；不带的照常计次
#   3. 名单：复审用派 worker 时存好的那份；没有才现算并存下；坏的名单停下、不现算顶替
#   4. 没有文件 / 手写文件照常拼；写坏、丢了 next-id、读不到、程序没跑成都停下，原因各不相同，已有名单不动
#   5. 本仓库真实的经验文件 + 真实四份模板：每份都是同样的 15 条，字段各恰好一次
# 真实派工脚本、真实轮询里的那一半在 tests/prompt-files.test.sh 和 tests/dispatch-backoff.test.sh。
set -uo pipefail
# shellcheck source=lib/report.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/report.sh"

TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(dirname "$TEST_DIR")"

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
cat > "$TMP/cavil-loop.config" <<CONF
REPO="acme/widget"
PROJECT_ROOT="$TMP/project"
WORKTREE_BASE="$TMP/wt"
STATE_DIR="$TMP/state"
TMUX_PREFIX="dirlessons"
BRANCH_PREFIX="feature/issue-"
SESSION_NAME_PREFIX="issue"
LABEL_PENDING_AGENT="pending/agent"
LABEL_PENDING_HUMAN="pending/human"
# 等前置 / 暂缓 GitHub#551 起没写就开；这里比的是它们关着的状态，写成空值
LABEL_PENDING_BLOCKED=""
LABEL_PENDING_LATER=""
# 托管 GitHub#691 起没写就开；这里比的是它关着的状态，同样写成空值
LABEL_AUTOPILOT=""
# 往返记录 GitHub#669 起没写就开；这里看的是它关着时拼出的提示词
ENABLE_ROUND_LOG=""
CONF
PROMPTS="$TMP/project/.agents/skills/cavil-loop/prompts"
mkdir -p "$TMP/state" "$TMP/wt" "$PROMPTS" "$TMP/skill/prompts"

export CODING_AGENT_CONFIG="$TMP/cavil-loop.config"
exec 8>&2
# shellcheck source=../scripts/_lib.sh
source "$REPO_DIR/scripts/_lib.sh"
exec 2>&8 8>&-
set +e
SKILL_DIR="$TMP/skill"
printf 'BASE-通用工作流\n多行模板第二行\n' > "$SKILL_DIR/prompts/new-issue.template.md"

pass=0; fail=0
ok()  { echo "  ✅ $1"; pass=$((pass+1)); }
bad() { echo "  ❌ $1"; fail=$((fail+1)); }
chk() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (期望 '$3'，实得 '$2')"; fi; }

# 项目经验：真实形状（开头声明 + next-id + 三段 + 目录经验），末尾带空行
project_lessons() {
    cat <<'MD'
# 项目复盘经验

以下经验仅适用于本项目。

<!-- next-id: 5 -->

## 硬规则

### L1
- 规则：HARD-RULE-一条硬规则
- 适用：HARD-APPLIES-适用
- 为什么：HARD-WHY-为什么
- 这样做是对的：EXAMPLE-举例
- Seen 3×: #1 · #2 · #3

## 待确认

### L4
- 规则：CONFIRM-待确认
- 为什么：CONFIRM-WHY
- Seen 3×: #7 · #8 · #9

## 观察中

### L2
- 规则：WATCH-观察中
- Seen 1×: #4

## 目录经验

### L3
- 规则：DIR-SECRET-只在扣费目录会踩
- Seen 2×: #5 https://github.com/acme/widget/pull/5#c [server/credits/] · #6 https://github.com/acme/widget/pull/6#d [server/credits/ · server/usage/]

MD
}

LESSONS="$PROMPTS/lessons.md"
gen() { python3 "$TEST_DIR/lib/lessons_gen.py" "$@"; }
# 派工说明里某一段（默认硬规则）的编号，按出现的先后
ids() { awk -v want="## ${2:-硬规则}" '/^## /{on = ($0 == want)} on && /^### L[0-9]+$/{printf "%s ", substr($0, 6)}' < "$1"; }
list() { printf '%s/prompts/%s-lessons.md' "$STATE_DIR" "$1"; }
mkdir -p "$STATE_DIR/prompts"
printf '# 通用公开经验\n\n- GENERAL-通用经验\n' > "$SKILL_DIR/prompts/lessons.md"
cp "$SKILL_DIR/prompts/new-issue.template.md" "$SKILL_DIR/prompts/review.template.md"

echo "── 1. 内容：只带要照做的部分 ──"
for eol in LF CRLF; do
    project_lessons > "$LESSONS"
    [ "$eol" = LF ] || sed -i 's/$/\r/' "$LESSONS"
    out=$(compose_prompt_template new-issue)
    chk "$eol：要带的各恰好一次" \
        "$(for w in HARD-RULE HARD-APPLIES HARD-WHY CONFIRM-待确认 CONFIRM-WHY GENERAL-通用经验 '硬规则共 1 条，本次带 1 条'; do grep -c "$w" "$out"; done | tr '\n' ' ')" "1 1 1 1 1 1 1 "
    chk "$eol：观察中、目录经验、举例、出现记录都不在" "$(grep -cE 'WATCH-|^## 观察中|DIR-SECRET|^## 目录经验|EXAMPLE-|^- Seen' "$out")" "0"
done

echo "── 2. 选哪几条 ──"
# 20 条，编号越大次数越多（3–22 次）：前 15 条是 L20–L6。待确认同样 20 条
gen $(for i in $(seq 1 20); do echo "$i:1-$((i + 2)) c$((i + 20)):1-$((i + 2))"; done) > "$LESSONS"
out=$(compose_prompt_template new-issue)
chk "20 条硬规则：正好带次数最多的 15 条，多的在前" "$(ids "$out")" "$(seq 20 -1 6 | tr '\n' ' ')"
chk "待确认同样最多 15 条" "$(ids "$out" 待确认)" "$(seq 40 -1 26 | tr '\n' ' ')"
chk "写明共几条、带了几条" "$(grep -c '硬规则共 20 条，本次带 15 条.*没带上的不用核对，也不据此打回.*待确认共 20 条，本次带 15 条' "$out")" "1"
# 14 条占住前面，剩一个名额
TOP=$(for i in $(seq 1 14); do echo "$i:1-9"; done)
# 次数相同：编号小的 L15 最近一次是 PR 50，L16 是 PR 60 → 取 L16
gen $TOP 15:1,2,50 16:1,2,60 > "$LESSONS"
chk "次数相同：取最近踩到的 PR 号大的" "$(ids "$(compose_prompt_template new-issue)" | awk '{print NF, $NF}')" "15 16"
# L15（PR 1–3）并入 L16（PR 3–5）：并集 5 个。压过 4 次的 L17；压不过同是 5 次、最近 PR 更大的 L18（按相加 6 次算就会压过）
gen $TOP 15:1-3:并入：L16 16:3-5 17:60-63 > "$LESSONS"
chk "并入的次数算到目标上，说明里只有目标" "$(ids "$(compose_prompt_template new-issue)" | awk '{print NF, $NF}')" "15 16"
gen $TOP 15:1-3:并入：L16 16:3-5 18:60-64 > "$LESSONS"
chk "两条共同的 PR 只算一次" "$(ids "$(compose_prompt_template new-issue)" | awk '{print NF, $NF}')" "15 18"
# L15 次数最多但停用了；L17 还差一次。三种没带上的条目各踩一次：都加 1，L17 够了就带上，文件里其他内容不动
gen $TOP 15:1-20:停用：说明里已有 16:3-5 17:2-4 18:1-3:并入：L1 > "$LESSONS"
chk "停用的不带" "$(ids "$(compose_prompt_template new-issue)" | tr ' ' '\n' | grep -cx 15)" "0"
before=$(ids "$(compose_prompt_template new-issue)" | awk '{print NF, $NF}')
python3 -B - "$REPO_DIR/scripts" "$LESSONS" <<'PY' > "$TMP/hits"
import sys
sys.path.insert(0, sys.argv[1])
import retrospective_lessons as rl
old = open(sys.argv[2], encoding='utf-8').read()
url = 'https://github.com/acme/widget/pull/99'
new, _, counted = rl.merge_output(old, {'lesson_hits': [{'id': i, 'url': url} for i in (15, 17, 18)], 'new_lessons': [],
                                        'lesson_rewrites': []}, pr=99, evidence_urls={url})
changed = [b for a, b in zip(old.split('\n'), new.split('\n')) if a != b]
print(*(f'{i}:{n}' for i, n, *_ in counted), len(changed), all(line.startswith('- Seen ') for line in changed),
      rl.validate(old, new, pr=99, evidence_urls={url}, mode='auto'))
open(sys.argv[2], 'w', encoding='utf-8').write(new)
PY
chk "停用、没带上、并入的条目照常各加一次，别的行不变" "$(cat "$TMP/hits")" "15:21 17:4 18:4 3 True []"
chk "没带上的次数够了，下次就带上" "$before → $(ids "$(compose_prompt_template new-issue)" | awk '{print NF, $(NF - 1), $NF}')" "15 16 → 15 14 17"

echo "── 3. 名单：worker 和复审同一份 ──"
part() { awk '/^# 项目复盘经验$/{on = 1} on && /^---$/{exit} on' < "$1"; }   # 派工说明里的项目经验段
gen $TOP 15:1-5 16:1-4 > "$LESSONS"
part "$(compose_prompt_template new-issue 7)" > "$TMP/worker"
gen $TOP 15:1-5 16:1-8 > "$LESSONS"   # 派完 worker 后主干上次数变了
part "$(compose_prompt_template review 7)" > "$TMP/review"
chk "复审用存好的名单，和 worker 的逐字节相同" "$(cmp -s "$TMP/worker" "$TMP/review" && ids "$TMP/review" | awk '{print NF, $NF}')" "15 15"
part "$(compose_prompt_template review 8)" > "$TMP/direct"
chk "没派过 worker 的复审：按当前主干现算，也最多 15 条，并存下" "$(ids "$TMP/direct" | awk '{print NF, $NF}') $([ -s "$(list 8)" ] && echo saved)" "15 16 saved"
part "$(compose_prompt_template new-issue 7)" > "$TMP/worker"
chk "再派 worker：名单更新" "$(ids "$TMP/worker" | awk '{print NF, $NF}')" "15 16"
echo '- 写坏的一行' >> "$LESSONS"
chk "主干写坏了但名单已存好：复审照常拼，用那份名单" "$(part "$(compose_prompt_template review 7)" | cmp -s - "$TMP/worker" && echo same)" "same"
gen 1:1-3 > "$LESSONS"
bad_list() {   # <说明>：名单坏了 → 停下，写明原因，名单原样
    local why rc was; was=$(ls -ld "$(list 7)"; cat "$(list 7)" 2>/dev/null)
    why=$(compose_prompt_template review 7); rc=$?
    chk "$1：复审停下，不现算顶替" \
        "$rc ${why%%（*} $([ "$was" = "$(ls -ld "$(list 7)"; cat "$(list 7)" 2>/dev/null)" ] && echo untouched)" \
        "1 拒绝派工：存好的硬规则名单读不了、是空的或缺开头标记 untouched"
}
: > "$(list 7)"; bad_list "名单是空的"
cat "$TMP/worker" > "$(list 7)"; bad_list "名单缺开头标记"
rm -f "$(list 7)"; mkdir "$(list 7)"; bad_list "名单读不了"
why=$(compose_prompt_template new-issue 7); rc=$?
chk "名单存不下：worker 也不派" "$rc $why" "1 拒绝派工：硬规则名单存不下（写不进状态目录）"
rmdir "$(list 7)"

echo "── 4. 主干上的经验文件各种情形 ──"
rm -f "$LESSONS"
part "$(compose_prompt_template new-issue 9)" > "$TMP/worker"
chk "没有文件：照常拼，写「本项目暂无硬规则」" "$(grep -c '^本项目暂无硬规则：' "$TMP/worker")/$(ids "$TMP/worker")" "1/"
{ printf '# 项目复盘经验\n\n'; for i in $(seq 1 100); do echo "- 手写第 $i 条"; done; } > "$LESSONS"
chk "派完 worker 才加上文件：复审仍和 worker 一致" "$(part "$(compose_prompt_template review 9)" | cmp -s - "$TMP/worker" && echo same)" "same"
part "$(compose_prompt_template new-issue 9)" > "$TMP/worker"
chk "手写文件 100 条：原样带上，写明不进核对表" "$(grep -c '^- 手写第' "$TMP/worker")/$(grep -c '本项目暂无硬规则：上面这份经验是手写的，没有计次.*不进硬规则核对表' "$TMP/worker")" "100/1"
refused() {   # <说明> <原因的开头>：停下、原因对得上、已有名单一个字节不变
    local why rc was; was=$(cksum < "$(list 9)")
    why=$(compose_prompt_template new-issue 9 2>/dev/null); rc=$?
    case "$why" in "$2"*) ;; *) bad "$1 (原因是 '$why')"; return ;; esac
    chk "$1：停下，名单没动，没留半成品" "$rc $(wc -l <<<"$why" | tr -d ' ') $([ "$was" = "$(cksum < "$(list 9)")" ] && echo same) $(ls "$STATE_DIR/prompts" | grep -c tmp)" "1 1 same 0"
}
HUNDRED=$(for i in $(seq 1 100); do echo "$i:1-$((i % 9 + 3))"; done)
gen $HUNDRED > "$TMP/good.md"
sed 's/^- Seen 8×: #1 · /- Seen 8×: /' "$TMP/good.md" > "$LESSONS"
refused "100 条里有写坏的" "拒绝派工：整理不出硬规则名单，经验文件写坏了：[count] L5: says Seen 8× but lists 7"
sed '/next-id/d' "$TMP/good.md" > "$LESSONS"
refused "丢了 next-id 行" "拒绝派工：整理不出硬规则名单，经验文件写坏了：L1 has a Seen line but the file has no <!-- next-id"
cp "$TMP/good.md" "$LESSONS"
mkdir -p "$TMP/nopy"; printf '#!/usr/bin/env bash\nexit 127\n' > "$TMP/nopy/python3"; chmod +x "$TMP/nopy/python3"
PATH="$TMP/nopy:$PATH" refused "python3 跑不起来" "拒绝派工：整理硬规则名单的程序没跑成（python3 退出码 127）"
git -C "$TMP/project" init -q -b main; git -C "$TMP/project" remote add origin "$TMP/gone.git"
refused "有远端却读不到主干" "拒绝派工：读取主干上的项目经验文件失败"
rm -rf "$TMP/project/.git"
chk "改好之后：照常拼，带 15 条" "$(ids "$(compose_prompt_template new-issue 9)" | wc -w | tr -d ' ')" "15"
# 运维文档「整理不出硬规则名单」给的检查命令：两种语言同一条，照字面跑，写坏 / 写对各一次
ops() { sed -n '/lessons-check-ops:begin/,/lessons-check-ops:end/p' "$REPO_DIR/docs/$1" | sed '/^```/d; /^<!--/d'; }
mkdir -p "$TMP/home/.agents/skills"; ln -s "$REPO_DIR" "$TMP/home/.agents/skills/cavil-loop"
run_ops() { (cd "$TMP/project" && env -i HOME="$TMP/home" PATH="$PATH" LANG=C.UTF-8 PYTHONDONTWRITEBYTECODE=1 bash -c "$(ops operations.zh.md)") > "$TMP/ops" 2>&1; }
chk "中英文文档是同一条命令" "$(ops operations.md)" "$(ops operations.zh.md)"
sed 's/^- Seen 8×: #1 · /- Seen 8×: /' "$TMP/good.md" > "$LESSONS"; run_ops
chk "写坏时打印是哪一条和 exit=3" "$(grep -c '^经验文件写坏了：\[count\] L5: ' "$TMP/ops") $(tail -1 "$TMP/ops")" "1 exit=3"
cp "$TMP/good.md" "$LESSONS"; run_ops
chk "写对时打印会带的 15 条和 exit=0" "$(ids "$TMP/ops" | wc -w | tr -d ' ') $(tail -1 "$TMP/ops")" "15 exit=0"

echo "── 5. 真实经验文件 + 真实模板 ──"
SKILL_DIR="$REPO_DIR"
cp "$REPO_DIR/.agents/skills/cavil-loop/prompts/lessons.md" "$LESSONS"
for kind in new-issue issue-comment pr-comment review; do
    out=$(compose_prompt_template "$kind" 11)
    chk "$kind：15 条硬规则，规则 / 适用 / 为什么各恰好一次，证据不在" "$(python3 -B - "$out" "$LESSONS" "$REPO_DIR/scripts" <<'PY'
import re, sys
sys.path.insert(0, sys.argv[3])
import retrospective_lessons as rl
lines = open(sys.argv[1], encoding='utf-8').read().split('\n')
by = rl.parse(open(sys.argv[2], encoding='utf-8').read()).by_id()
got = [int(m[1]) for line in lines if (m := re.fullmatch(r'### L(\d+)', line))]
bad = [i for i in got if by[i].section != '硬规则' or by[i].mark != (None, None)]
for i in got:
    for name, value in (('规则', by[i].rule), ('适用', by[i].applies), ('为什么', by[i].why)):
        if value and lines.count(f'- {name}：{value}') != 1:
            bad.append((i, name))
print(len(got), len(set(got)), bad, sum(line.startswith(('- Seen ', '- 这样做是对的', '- 并入', '- 停用')) for line in lines))
PY
)" "15 15 [] 0"
done

echo "结果：$pass 通过 / $fail 失败"
report_counts "$pass" "$fail"
[ "$fail" -eq 0 ]

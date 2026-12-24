#!/usr/bin/env bash
# kind: meta
# reads: repo
# 统一测试入口 tests/run.sh 的守卫（GitHub#117：PR 上自动跑测试）。
#
# 跑法：bash tests/run.test.sh
# 依赖：bash 4+、coreutils（timeout）、awk。不碰网络，不跑真测试——
#       用假测试目录（RUN_TESTS_DIR）以真子进程调用入口；只有【2】读真实 tests/ 的清单（--list，不执行）。
#
# 为什么要有这个文件：CI 上这条检查的价值全靠入口脚本说真话，而它的失败模式都是**静默变绿**——
#   · 分组漏了一个文件 → 那个测试从此没人跑，检查照样绿
#   · 测试缺依赖自己打印「⏭ 跳过」再退出 0 → 看起来是通过
#   · 汇总只数「失败的」不数「缺的」→ 某一路没跑起来也绿
#   · 超时 / 退出码没传出来 → 挂死或失败被吞
set -uo pipefail
# shellcheck source=lib/report.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/report.sh"

TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(dirname "$TEST_DIR")"
RUNSH="$TEST_DIR/run.sh"

# 本文件自己也常常跑在 run.sh / GitHub Actions 底下：外层的这些变量不能漏进被测的那次运行，
# 否则被测的 run.sh 会以为自己在 Actions 里（折叠输出、写外层的步骤摘要）。需要时各场景显式设。
unset GITHUB_ACTIONS GITHUB_STEP_SUMMARY RUN_TESTS_DIR RUN_TEST_TIMEOUT

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

pass=0; fail=0
chk() {
    if [ "$2" = "$3" ]; then echo "  ✅ $1"; pass=$((pass+1))
    else echo "  ❌ $1 (期望 [$3]，实得 [$2])"; fail=$((fail+1)); fi
}

# ── 假测试目录 ─────────────────────────────────────────────────────────────────
# mkfx <dir> <kind:name>...   kind: pass / fail / selfskip / groupskip / sleep / cwd / …
# 每个假测试执行时都在 <dir>/../ran/<name> 留一个标记，用来断言「真的跑了 / 真的没跑」。
# 文件头标类型（默认 unit，FX_KIND 可改），退出 0 之前用真的 tests/lib/report.sh 报一行计数（GitHub#212）。
mkfx() {
    local dir="$1"; shift
    mkdir -p "$dir" "$(dirname "$dir")/ran"
    local spec kind name f
    for spec in "$@"; do
        kind="${spec%%:*}"; name="${spec#*:}"; f="$dir/$name.test.sh"
        printf '#!/usr/bin/env bash\n# kind: %s\nsource "%s/lib/report.sh"\ntouch "$(dirname "$0")/../ran/%s"\n' \
            "${FX_KIND:-unit}" "$TEST_DIR" "$name" > "$f"
        case "$kind" in
            pass)      echo 'echo "  ✅ fine"; exit 0' >> "$f" ;;
            fail)      echo 'echo "BOOM-MARKER from the test"; exit 3' >> "$f" ;;
            selfskip)  echo 'echo "⏭  跳过：缺 something"; exit 0' >> "$f" ;;
            groupskip) printf '%s\n' 'echo "  ⏭  本机没有 x，跳过本组"' 'echo "  ✅ rest ran"' 'exit 0' >> "$f" ;;
            sleep)     echo 'sleep 4; exit 0' >> "$f" ;;
            cwd)       echo 'pwd > "$(dirname "$0")/../ran/cwd.txt"; exit 0' >> "$f" ;;
            # 拆段（GitHub#211）：文件头声明 3 段，每段把收到的 TEST_PART 记一行
            parts3)    printf '%s\n' '# parts: 3' 'echo "${TEST_PART:-none}" >> "$(dirname "$0")/../ran/parts.txt"; exit 0' >> "$f" ;;
            # 记下自己收到的 TEST_PART（不拆段的文件应当是空的）
            seepart)   echo 'echo "[${TEST_PART:-}]" > "$(dirname "$0")/../ran/seepart.txt"; exit 0' >> "$f" ;;
            # 并行：开始时留 .live，最多等 4 秒看有没有别的单元也在跑，记下看到的最大同时数
            par)       printf '%s\n' 'R="$(dirname "$0")/../ran"; touch "$R/$$.live"; m=0' \
                           'for i in $(seq 40); do c=$(ls "$R" | grep -c "\.live$"); [ "$c" -gt "$m" ] && m=$c; [ "$m" -ge 2 ] && break; sleep 0.1; done' \
                           'sleep 0.3; echo "$m" >> "$R/par.txt"; rm -f "$R/$$.live"; exit 0' >> "$f" ;;
            # 第一次执行通过、之后每次都失败（测「同一单位只跑一次」：跑两次就会有一次红）
            once)      printf '%s\n' 'R="$(dirname "$0")/../ran"; n=$( { cat "$R/once.n" 2>/dev/null || echo 0; } ); n=$((n + 1)); echo "$n" > "$R/once.n"' \
                           '[ "$n" -eq 1 ] || { sleep 1; echo "SECOND_RUN_FAILED"; exit 1; }; exit 0' >> "$f" ;;
            # 标了 parallel: no：开始时数一数还有几个单元在跑（应当是 0）
            solo)      printf '%s\n' '# parallel: no' 'R="$(dirname "$0")/../ran"; ls "$R" | grep -c "\.live$" > "$R/solo.txt"; exit 0' >> "$f" ;;
            # 计数行的几种错法（GitHub#212）：都退出 0
            nocount)   echo 'echo "  ✅ looked fine"; exit 0' >> "$f" ;;
            twocount)  echo 'report_counts 1 0; report_counts 1 0; exit 0' >> "$f" ;;
            badcount)  echo 'echo "CAVIL_TEST_COUNTS v=2 regress_pass=x"; exit 0' >> "$f" ;;
            # 旧格式计数行（v=1，多三栏，GitHub#684 之前）：照样算格式不对
            oldcount)  echo 'echo "CAVIL_TEST_COUNTS v=1 regress_pass=1 regress_fail=0 compat_ran=0 compat_skipped=0 mut_ran=0 mut_skipped=0 mut_fail=-"; exit 0' >> "$f" ;;
            # 漏改的旧调用（多传两个数）：计数库拒绝、不打印计数行
            fourargs)  echo 'report_counts 1 0 0 0; exit 0' >> "$f" ;;
            failcount) echo 'report_counts 4 1; exit 0' >> "$f" ;;
            compat)    printf '%s\n' 'COMPAT_RAN=1; COMPAT_SKIPPED=2; report_counts 7 0; exit 0' >> "$f" ;;
        esac
        # 退出 0 的那几种：最后一条 exit 0 之前报计数（上面专门测计数错法的那几种自己写）
        case "$kind" in
            nocount|twocount|badcount|oldcount|fourargs|failcount|compat|selfskip|fail) ;;
            *) python3 - "$f" <<'PYX'
import sys
p = sys.argv[1]; s = open(p).read(); i = s.rfind("exit 0")
open(p, "w").write(s[:i] + "report_counts 1 0; " + s[i:])
PYX
            ;;
        esac
    done
}
ran() { [ -e "$(dirname "$1")/ran/$2" ] && echo yes || echo no; }
# run.sh 的 stdout/stderr 存到 $OUTF，返回码到 $RC
OUTF="$TMP/out.txt"
runsh() { local r="$1"; shift; RC=0; RUN_TESTS_DIR="$FX" bash "$r" "$@" > "$OUTF" 2>&1 || RC=$?; }
status_of() { awk -F'\t' -v n="$2" '$1 == n { print $2 }' "$1/results.tsv"; }

# ── 场景（每个场景用传入的 run.sh 跑） ─────────────────────

# 【1】分组：每个文件恰好落进一路；--ci 去掉排除项；结果稳定；新文件自动纳入
part_fixture() {
    rm -rf "$TMP/p"; FX="$TMP/p/tests"
    mkfx "$FX" pass:a pass:b pass:c pass:d pass:e pass:f pass:g pass:x
    printf 'a 100\nb 30\nc 30\nd 20\ne 10\nf 10\n' > "$FX/ci-weights.txt"     # g、x 没登记 → 按 5 秒
    printf 'x  needs a real thing\n' > "$FX/ci-exclude.txt"
}
# 输出：每个文件出现的次数（按名字排序，name=count），只看 --ci 下 N 路的并集
part_union() {  # $1 run.sh, $2 N
    local k; for k in $(seq 1 "$2"); do RUN_TESTS_DIR="$FX" bash "$1" --ci --list --shard "$k/$2"; done \
        | awk '{ c[$2]++ } END { for (n in c) print n "=" c[n] }' | LC_ALL=C sort | paste -sd' '
}
scenario_partition() {  # $1 run.sh → 打印 union
    part_fixture; part_union "$1" 3
}
scenario_heavy_alone() {  # 最重的文件（a=100 > 总量/3）独占一路
    part_fixture
    RUN_TESTS_DIR="$FX" bash "$1" --ci --list --shard 1/3 | awk '{print $2}' | paste -sd' '
}

# 【3】全绿的一次运行：退出 0；每个都 pass 且真的跑了；--ci 下排除项不跑但记成 excluded
scenario_allpass() {  # $1 run.sh → 打印 "rc a b excl_ran excl_status"
    rm -rf "$TMP/ap"; FX="$TMP/ap/tests"
    mkfx "$FX" pass:a pass:b selfskip:excl
    printf 'excl  needs a real thing\n' > "$FX/ci-exclude.txt"
    runsh "$1" --ci --out "$TMP/ap/out"
    echo "$RC $(status_of "$TMP/ap/out" a) $(status_of "$TMP/ap/out" b) $(ran "$FX" a) $(ran "$FX" b) $(ran "$FX" excl) $(status_of "$TMP/ap/out" excl)"
}

# 【4】有一个失败：整体退出非 0，结果记 fail，终端里看得到它的输出
scenario_fail() {
    rm -rf "$TMP/f"; FX="$TMP/f/tests"
    mkfx "$FX" pass:a fail:broken
    runsh "$1" --out "$TMP/f/out"
    echo "$RC $(status_of "$TMP/f/out" broken) $(status_of "$TMP/f/out" a) $(grep -c 'BOOM-MARKER' "$OUTF")"
}

# 【5】整个文件跳过、又不在排除清单 → 判红；在清单里（本机不加 --ci 时会跑到它）→ 不判红
scenario_selfskip() {
    rm -rf "$TMP/s"; FX="$TMP/s/tests"
    mkfx "$FX" pass:a selfskip:quiet selfskip:listed
    printf 'listed  needs a real thing\n' > "$FX/ci-exclude.txt"
    runsh "$1" --out "$TMP/s/out"
    echo "$RC $(status_of "$TMP/s/out" quiet) $(status_of "$TMP/s/out" listed) $(ran "$FX" quiet)"
}

# 【7】超时：判 timeout、整体非 0
scenario_timeout() {
    rm -rf "$TMP/t"; FX="$TMP/t/tests"
    mkfx "$FX" sleep:slow
    RC=0; RUN_TEST_TIMEOUT=1 RUN_TESTS_DIR="$FX" bash "$1" --out "$TMP/t/out" > "$OUTF" 2>&1 || RC=$?
    echo "$RC $(status_of "$TMP/t/out" slow)"
}

# 【9】汇总：各路结果合起来，每个该跑的恰好通过一次才算绿
verify_fixture() {
    rm -rf "$TMP/v"; FX="$TMP/v/tests"
    mkfx "$FX" pass:a pass:b pass:c pass:d pass:e selfskip:x
    printf 'a 40\nb 30\nc 20\n' > "$FX/ci-weights.txt"
    printf 'x  needs a real thing\n' > "$FX/ci-exclude.txt"
    local k; for k in 1 2 3; do RUN_TESTS_DIR="$FX" bash "$RUNSH" --ci --shard "$k/3" --out "$TMP/v/res/shard-$k" > /dev/null 2>&1; done
}
verify_rc() {  # $1 run.sh $2 dir
    local rc=0; RUN_TESTS_DIR="$FX" bash "$1" --ci --verify "$2" > "$OUTF" 2>&1 || rc=$?; echo "$rc"
}
scenario_verify_missing() {  # 删掉一路的结果 → 必须红
    verify_fixture; rm -rf "$TMP/v/res/shard-2"; verify_rc "$1" "$TMP/v/res"
}

# ══ 默认回归 ═══════════════════════════════════════════════════════════════════
echo "【1】分组：不重不漏、排除项不进、稳定、新文件自动纳入"
part_fixture   # 主 shell 里也建一份，下面直接用 $FX（场景函数在 $( ) 子 shell 里，设的变量带不出来）
chk "3 路并集：每个非排除文件恰好一次，排除项 x 不在" "$(scenario_partition "$RUNSH")" "a=1 b=1 c=1 d=1 e=1 f=1 g=1"
first=$(RUN_TESTS_DIR="$FX" bash "$RUNSH" --ci --list --shard 3/3 | paste -sd' ')
second=$(RUN_TESTS_DIR="$FX" bash "$RUNSH" --ci --list --shard 3/3 | paste -sd' ')
chk "同一份文件两次分组结果相同（各路分别计算也对得上）" "$second" "$first"
[ -n "$first" ] && nonempty=yes || nonempty=no
chk "第 3 路确实分到了文件" "$nonempty" "yes"
chk "最重的文件独占一路" "$(scenario_heavy_alone "$RUNSH")" "a"
chk "不加 --ci 时排除项照常在清单里" "$(RUN_TESTS_DIR="$FX" bash "$RUNSH" --list | awk '$2=="x"' | wc -l)" "1"
mkfx "$FX" pass:newcomer
chk "新加的测试文件不用登记就进了某一路" "$(part_union "$RUNSH" 3 | tr ' ' '\n' | grep -c '^newcomer=1$')" "1"
chk "分 1 路时就是全部" "$(RUN_TESTS_DIR="$FX" bash "$RUNSH" --ci --list --shard 1/1 | wc -l)" "8"

echo "【2】真实 tests/：按 tests.yml 的路数分，并集正好是全部调度单位减去排除清单"
# 路数从 .github/workflows/tests.yml 的 matrix 读（GitHub#495 起是 8 路），不在这里另写一个数
NS=$(sed -n 's/^ *shard: *\[\([0-9, ]*\)\].*/\1/p' "$REPO_DIR/.github/workflows/tests.yml" | tr ',' '\n' | grep -c '[0-9]')
chk "从 tests.yml 读到了路数" "$([ "$NS" -ge 2 ] && echo yes || echo "[$NS]")" yes

# 调度单位（GitHub#211）：没声明 parts 的文件是一个单位；声明了「# parts: N」的是 名字:1/N … 名字:N/N
expected=$(cd "$TEST_DIR" && for f in *.test.sh; do n=${f%.test.sh}; grep -qE "^$n[[:space:]]" ci-exclude.txt && continue
    p=$(sed -n 's/^# parts: *\([0-9][0-9]*\) *$/\1/p' "$f" | head -1)
    if [ -n "$p" ] && [ "$p" -gt 1 ]; then for k in $(seq 1 "$p"); do echo "$n:$k/$p"; done; else echo "$n"; fi
done | LC_ALL=C sort | paste -sd' ')
got=$(for k in $(seq 1 "$NS"); do bash "$RUNSH" --ci --list --shard "$k/$NS"; done | awk '{print $2}' | LC_ALL=C sort | paste -sd' ')
chk "并集 = 全部 − 排除" "$got" "$expected"
chk "没有单位出现两次" "$(for k in $(seq 1 "$NS"); do bash "$RUNSH" --ci --list --shard "$k/$NS"; done | awk '{print $2}' | sort | uniq -d | wc -l)" "0"
chk "清单里确有测试（不是两边都空）" "$([ "$(echo "$got" | wc -w)" -gt 40 ] && echo yes || echo no)" "yes"
chk "最慢的几个文件确实拆了段（autopilot 3、requester-bot 2、stuck-worker 6、autopilot-handover 3、ci-failure-report 3 段）" \
    "$(echo "$got" | tr ' ' '\n' | grep -cE '^(autopilot:[123]/3|requester-bot:[12]/2|stuck-worker:[1-6]/6|autopilot-handover:[123]/3|ci-failure-report:[123]/3)$')" 17
# 各路的参考时间合计（拆段文件的一行参考时间平分到各段，单独写了「名字:K/N」的以它为准——和 run.sh 同一规则）
unit_weight() {   # <单位>
    local u="$1" f="${1%%:*}" p w
    w=$(awk -v n="$u" '$1 == n {print $2; f=1} END {if (!f) print ""}' "$TEST_DIR/ci-weights.txt")
    if [ -n "$w" ]; then echo "$w"; return; fi
    w=$(awk -v n="$f" '$1 == n {print $2; f=1} END {if (!f) print 5}' "$TEST_DIR/ci-weights.txt")
    if [ "$u" != "$f" ]; then p=${u##*/}; awk -v w="$w" -v p="$p" 'BEGIN {printf "%.3f\n", w / p}'; else echo "$w"; fi
}
shard_total() { bash "$RUNSH" --ci --list --shard "$1/$NS" | awk '{print $2}' | while read -r u; do unit_weight "$u"; done | awk '{s += $1} END {printf "%.3f\n", s + 0}'; }
totals=$(for k in $(seq 1 "$NS"); do shard_total "$k"; done | paste -sd' ')
max_unit=$(for k in $(seq 1 "$NS"); do bash "$RUNSH" --ci --list --shard "$k/$NS"; done | awk '{print $2}' | while read -r u; do unit_weight "$u"; done | sort -g | tail -1)
# 先放最重的、每个放进当前最轻的那一路：最重一路和最轻一路之差不会超过最重的那个单位
chk "各路负载均衡：最重一路 − 最轻一路 ≤ 最重的单个调度单位（${totals}；最重单位 ${max_unit} 秒）" \
    "$(echo "$totals" | tr ' ' '\n' | sort -g | awk -v m="$max_unit" 'NR == 1 {lo = $1} {hi = $1} END {print (hi - lo <= m + 0.001) ? "yes" : "no"}')" yes
chk "到达性 · 确实读到了各路的参考时间" "$(echo "$totals" | awk '{print ($1 > 0 && $NF > 0) ? "yes" : "no"}')" yes
chk "排除清单里的 preview-socket-activation 不在 --ci 清单" "$(bash "$RUNSH" --ci --list | awk '$2=="preview-socket-activation"' | wc -l)" "0"

echo "【3】全绿：退出 0、真的跑了、排除项没跑但有记录"
chk "rc / 两个结果 / 两个真跑了 / 排除项没跑 / 记成 excluded" "$(scenario_allpass "$RUNSH")" "0 pass pass yes yes no excluded"
chk "汇总表写进了 summary.md" "$(grep -c '^| `a` | ✅ pass' "$TMP/ap/out/summary.md")" "1"
chk "每个测试的完整输出存成了日志" "$(grep -c 'fine' "$TMP/ap/out/logs/a.log")" "1"
FX="$TMP/ap/tests"; mkfx "$FX" cwd:cwd
runsh "$RUNSH" cwd --out "$TMP/ap/out2"
chk "测试在仓库根目录下运行" "$(cat "$TMP/ap/ran/cwd.txt" 2>/dev/null)" "$(cd "$TMP/ap" && pwd)"

echo "【4】有失败：退出非 0，看得到失败输出"
chk "rc / broken=fail / a=pass / 终端里有失败输出" "$(scenario_fail "$RUNSH")" "1 fail pass 1"

echo "【5】整个文件跳过"
chk "rc / 没登记的判 skipped / 登记过的不判红 / 它确实被执行了" "$(scenario_selfskip "$RUNSH")" "1 skipped skipped-ok yes"
rm -rf "$TMP/s2"; FX="$TMP/s2/tests"; mkfx "$FX" selfskip:listed
printf 'listed  needs a real thing\n' > "$FX/ci-exclude.txt"
runsh "$RUNSH" --out "$TMP/s2/out"
chk "只有登记过的自跳过文件 → 本机整体仍是绿的" "$RC" "0"

echo "【6】文件里只跳过一组：照常判 pass，并注明"
rm -rf "$TMP/g"; FX="$TMP/g/tests"; mkfx "$FX" groupskip:partial
runsh "$RUNSH" --out "$TMP/g/out"
chk "rc / 结果" "$RC $(status_of "$TMP/g/out" partial)" "0 pass"
chk "注明跳过了几组" "$(awk -F'\t' '$1=="partial"{print $4}' "$TMP/g/out/results.tsv")" "1 group(s) skipped inside the file"

echo "【7】超时"
chk "rc / 结果" "$(scenario_timeout "$RUNSH")" "1 timeout"

echo "【8】GitHub Actions 下按测试折叠、失败打 error"
rm -rf "$TMP/m"; FX="$TMP/m/tests"; mkfx "$FX" pass:m fail:broken
RC=0; GITHUB_ACTIONS=true GITHUB_STEP_SUMMARY="$TMP/m/summary" RUN_TESTS_DIR="$FX" bash "$RUNSH" --out "$TMP/m/out" > "$OUTF" 2>&1 || RC=$?
chk "通过的那个确实跑了" "$(ran "$FX" m)" "yes"
chk "每个测试一个折叠组" "$(grep -c '^::group::' "$OUTF")" "2"
chk "失败的测试有一条 ::error" "$(grep -c '^::error title=broken fail::' "$OUTF")" "1"
chk "失败输出打在折叠组外（共出现两次：组内 + 组外）" "$(grep -c 'BOOM-MARKER' "$OUTF")" "2"
chk "结果表写进了 Actions 的步骤摘要" "$(grep -c '^| `broken` | ❌ fail' "$TMP/m/summary")" "1"

echo "【9】汇总各路结果"
verify_fixture
chk "三路都在 → 绿" "$(verify_rc "$RUNSH" "$TMP/v/res")" "0"
chk "绿的那次确实读到了 5 个结果" "$(grep -c 'All 5 tests passed' "$OUTF")" "1"
chk "汇总里列出排除项及原因" "$(grep -c '`x` — needs a real thing' "$OUTF")" "1"
chk "少了一路 → 红" "$(scenario_verify_missing "$RUNSH")" "1"
chk "少了一路 → 说清是哪个测试没结果" "$(grep -c 'no result (no shard ran it)' "$OUTF")" "$(awk 'END{print NR}' <(RUN_TESTS_DIR="$FX" bash "$RUNSH" --ci --list --shard 2/3))"
verify_fixture; cp -r "$TMP/v/res/shard-1" "$TMP/v/res/shard-1-again"
chk "同一路结果出现两次 → 红" "$(verify_rc "$RUNSH" "$TMP/v/res")" "1"
verify_fixture; f=$(grep -l . "$TMP"/v/res/shard-*/results.tsv | head -1); sed -i '1s/\tpass\t/\tfail\t/' "$f"
chk "有一个结果是 fail → 红" "$(verify_rc "$RUNSH" "$TMP/v/res")" "1"
verify_fixture; printf 'ghost\tpass\t1\t\n' >> "$TMP/v/res/shard-1/results.tsv"
chk "多出一个不该有的结果 → 红" "$(verify_rc "$RUNSH" "$TMP/v/res")" "1"
verify_fixture; printf 'x\texcluded\t0\tneeds a real thing\n' >> "$TMP/v/res/shard-1/results.tsv"
chk "排除项的 excluded 记录不算多余" "$(verify_rc "$RUNSH" "$TMP/v/res")" "0"

echo "【10】排除清单写错 / 参数冲突：直接报错"
rm -rf "$TMP/e"; FX="$TMP/e/tests"; mkfx "$FX" pass:a
printf 'gone  removed long ago\n' > "$FX/ci-exclude.txt"
runsh "$RUNSH" --ci --list
chk "清单里的文件不存在 → 退出 2" "$RC" "2"
chk "并说明是哪一个" "$(grep -c 'lists gone' "$OUTF")" "1"
printf 'a\n' > "$FX/ci-exclude.txt"
runsh "$RUNSH" --ci --list
chk "没写原因 → 退出 2" "$RC" "2"
rm -f "$FX/ci-exclude.txt"
runsh "$RUNSH" --shard 1/2 a
chk "--shard 和指定测试名混用 → 退出 2" "$RC" "2"
runsh "$RUNSH" --shard 3/2
chk "--shard 越界 → 退出 2" "$RC" "2"

echo "【11】拆段：每段一个调度单位，用 TEST_PART=K/N 跑一次；汇总要每段恰好通过一次（GitHub#211）"
rm -rf "$TMP/pt"; FX="$TMP/pt/tests"; mkfx "$FX" parts3:big seepart:small
chk "清单里拆段文件出现为 3 个单位" "$(RUN_TESTS_DIR="$FX" bash "$RUNSH" --list | awk '{print $2}' | paste -sd' ')" "big:1/3 big:2/3 big:3/3 small"
RC=0; TEST_PART=9/9 RUN_TESTS_DIR="$FX" bash "$RUNSH" -j 2 --out "$TMP/pt/out" > "$OUTF" 2>&1 || RC=$?
chk "rc / 三段各跑一次、各收到自己的 TEST_PART" "$RC $(LC_ALL=C sort "$TMP/pt/ran/parts.txt" | paste -sd' ')" "0 1/3 2/3 3/3"
chk "不拆段的文件收不到 TEST_PART（外面带进来的也不漏进去）" "$(cat "$TMP/pt/ran/seepart.txt")" "[]"
chk "结果里每段一行" "$(awk -F'\t' '{print $1 "=" $2}' "$TMP/pt/out/results.tsv" | LC_ALL=C sort | paste -sd' ')" "big:1/3=pass big:2/3=pass big:3/3=pass small=pass"
rm -f "$TMP/pt/ran/parts.txt"; runsh "$RUNSH" big:2/3 --out "$TMP/pt/out1"
chk "点名一段：只跑那一段" "$RC $(cat "$TMP/pt/ran/parts.txt")$(grep '^run.sh:' "$OUTF")" "0 2/3"
# 查「有没有这一段」时不能找到就走：列段的那头还在写，会被判成「没有这一段」（机器忙时 3 段也偶发，段数多时必现；PR #916）
rm -rf "$TMP/pm"; FX="$TMP/pm/tests"; mkfx "$FX" parts3:many; sed -i 's/^# parts: 3$/# parts: 2000/' "$FX/many.test.sh"
runsh "$RUNSH" many:2/2000 --out "$TMP/pm/out"
chk "段数很多时点名靠前的一段：照样只跑那一段" "$RC $(cat "$TMP/pm/ran/parts.txt")$(grep '^run.sh:' "$OUTF")" "0 2/2000"
FX="$TMP/pt/tests"
runsh "$RUNSH" big:4/3 --out "$TMP/pt/out2"
chk "点名不存在的段 → 退出 2" "$RC" "2"
for k in 1 2; do RUN_TESTS_DIR="$FX" bash "$RUNSH" --shard "$k/2" --out "$TMP/pt/res/shard-$k" > /dev/null 2>&1; done
chk "各路合起来每段恰好一次 → 绿" "$(verify_rc "$RUNSH" "$TMP/pt/res" | sed 's/^/rc=/')" "rc=0"
cp -r "$TMP/pt/res" "$TMP/pt/res-miss"; grep -l 'big:2/3' "$TMP"/pt/res-miss/*/results.tsv | xargs sed -i '/^big:2\/3\t/d'
chk "少跑一段 → 红" "$(verify_rc "$RUNSH" "$TMP/pt/res-miss")" "1"
chk "  并说明是哪一段" "$(grep -c 'big:2/3: no result' "$OUTF")" 1
cp -r "$TMP/pt/res" "$TMP/pt/res-dup"; grep -h '^big:1/3' "$TMP"/pt/res/*/results.tsv >> "$TMP/pt/res-dup/shard-1/results.tsv"
chk "同一段跑了两次 → 红" "$(verify_rc "$RUNSH" "$TMP/pt/res-dup")" "1"
cp -r "$TMP/pt/res" "$TMP/pt/res-extra"; printf 'big:4/3\tpass\t1\t\n' >> "$TMP/pt/res-extra/shard-1/results.tsv"
chk "多跑一段（不存在的第 4 段）→ 红" "$(verify_rc "$RUNSH" "$TMP/pt/res-extra")" "1"
cp -r "$TMP/pt/res" "$TMP/pt/res-whole"; printf 'big\tpass\t1\t\n' >> "$TMP/pt/res-whole/shard-1/results.tsv"
chk "拆段文件又整份跑了一次 → 红" "$(verify_rc "$RUNSH" "$TMP/pt/res-whole")" "1"
printf 'big:2/3 40\nbig 30\n' > "$FX/ci-weights.txt"
chk "参考时间：段自己有一行就用它，其余段平分整份那一行" \
    "$(RUN_TESTS_DIR="$FX" bash "$RUNSH" --list --shard 1/2 | awk '{print $2}' | paste -sd' ')" "big:2/3"

echo "【12】并行：-j 2 时两个单位同时在跑；标了 parallel: no 的单独跑"
rm -rf "$TMP/j"; FX="$TMP/j/tests"; mkfx "$FX" par:p1 par:p2 solo:s
runsh "$RUNSH" -j 2 --out "$TMP/j/out"
chk "rc / 两个并行单位都看到了对方（同时数 2）" "$RC $(LC_ALL=C sort "$TMP/j/ran/par.txt" | paste -sd' ')" "0 2 2"
chk "parallel: no 的那个开始时没有别的单位在跑" "$(cat "$TMP/j/ran/solo.txt")" "0"
chk "三个都有结果" "$(awk -F'\t' '$2 == "pass"' "$TMP/j/out/results.tsv" | wc -l)" 3
rm -f "$TMP/j/ran/par.txt"; runsh "$RUNSH" -j 1 p1 p2 --out "$TMP/j/out1"
chk "-j 1：一个接一个（每个都只看到自己）" "$RC $(paste -sd' ' "$TMP/j/ran/par.txt")" "0 1 1"
runsh "$RUNSH" -j 0 --list
chk "-j 0 → 退出 2" "$RC" "2"

echo "【13】同一单位点名两次 / 整份文件和其中一段一起点名：每个单位只跑一次（PR #221 复审第 1 轮）"
# 输出：rc / 执行次数 / results.tsv 行数 / 拆段文件各段的执行记录
scenario_dup() {   # $1 run.sh
    rm -rf "$TMP/dup"; FX="$TMP/dup/tests"; mkfx "$FX" once:probe parts3:big
    RC=0; RUN_TESTS_DIR="$FX" bash "$1" probe probe big big:2/3 -j 2 --out "$TMP/dup/out" > "$OUTF" 2>&1 || RC=$?
    echo "$RC $(cat "$TMP/dup/ran/once.n" 2>/dev/null || echo 0) $(wc -l < "$TMP/dup/out/results.tsv" | tr -d ' ') $(LC_ALL=C sort "$TMP/dup/ran/parts.txt" | paste -sd,)"
}
chk "rc / probe 只执行 1 次 / 4 行结果 / 三段各 1 次" "$(scenario_dup "$RUNSH")" "0 1 4 1/3,2/3,3/3"
chk "  并说明哪些名字重复了" "$(grep -c 'named more than once' "$OUTF")" 2

echo "【14】类型标注：每个文件恰好一个合法类型，缺了、多了、写错都直接报错（GitHub#212）"
# 输出：rc / 报错里点名了这个文件
scenario_kind_bad() {   # $1 run.sh  $2 怎么改坏：none / two / bogus
    rm -rf "$TMP/kb"; FX="$TMP/kb/tests"; mkfx "$FX" pass:good pass:odd
    case "$2" in
        none)  sed -i '/^# kind:/d' "$FX/odd.test.sh" ;;
        two)   sed -i '2a # kind: e2e' "$FX/odd.test.sh" ;;
        bogus) sed -i 's/^# kind: unit$/# kind: regression/' "$FX/odd.test.sh" ;;
    esac
    runsh "$1" --out "$TMP/kb/out"
    echo "$RC $(grep -c 'odd.test.sh' "$OUTF") $(ran "$FX" good)"
}
chk "删掉类型行 → 退出 2、点名、一个都没跑" "$(scenario_kind_bad "$RUNSH" none)" "2 1 no"
chk "两行类型 → 退出 2、点名" "$(scenario_kind_bad "$RUNSH" two)" "2 1 no"
chk "写错类型 → 退出 2、点名" "$(scenario_kind_bad "$RUNSH" bogus)" "2 1 no"
rm -rf "$TMP/kb2"; FX="$TMP/kb2/tests"; mkfx "$FX" pass:good; sed -i '/^# kind:/d' "$FX/good.test.sh"
for mode in --list "--verify $TMP/kb2" "--ci --shard 1/2 --list"; do
    # shellcheck disable=SC2086
    runsh "$RUNSH" $mode
    chk "类型缺失时 $mode 也退出 2（CI 的分组、汇总都拦得住）" "$RC" "2"
done
chk "真实 tests/：每个文件都有合法类型（--list 没报错）" "$(bash "$RUNSH" --list > /dev/null 2>&1; echo $?)" "0"
chk "真实 tests/：类型行逐个文件恰好一行" \
    "$(cd "$TEST_DIR" && for f in *.test.sh; do grep -cE '^# kind: (unit|e2e|install|guard|smoke|meta)$' "$f"; done | sort -u | paste -sd' ')" "1"

echo "【15】--kind / --quick：只挑指定类型；和点名、未知类型混用直接报错"
rm -rf "$TMP/k"; FX="$TMP/k/tests"
FX_KIND=unit mkfx "$FX" pass:u1; FX_KIND=e2e mkfx "$FX" pass:e1 parts3:e2; FX_KIND=guard mkfx "$FX" pass:g1
FX_KIND=smoke mkfx "$FX" pass:s1; FX_KIND=meta mkfx "$FX" pass:m1; FX_KIND=install mkfx "$FX" pass:i1
chk "--kind unit,guard 的清单" "$(RUN_TESTS_DIR="$FX" bash "$RUNSH" --kind unit,guard --list | awk '{print $2}' | paste -sd' ')" "g1 u1"
chk "--kind e2e 拆段文件按段列出" "$(RUN_TESTS_DIR="$FX" bash "$RUNSH" --kind e2e --list | awk '{print $2}' | paste -sd' ')" "e1 e2:1/3 e2:2/3 e2:3/3"
chk "--quick = smoke + unit + guard + meta" "$(RUN_TESTS_DIR="$FX" bash "$RUNSH" --quick --list | awk '{print $2}' | paste -sd' ')" "g1 m1 s1 u1"
runsh "$RUNSH" --quick --out "$TMP/k/out"
chk "--quick 真的只跑了这四类（rc / 跑了 s1 / 没跑 e1、i1）" "$RC $(ran "$FX" s1) $(ran "$FX" e1) $(ran "$FX" i1)" "0 yes no no"
chk "--quick 的结果表只有 4 行" "$(wc -l < "$TMP/k/out/results.tsv" | tr -d ' ')" "4"
runsh "$RUNSH" --kind unit --list --shard 1/2
chk "--kind 和 --shard 一起用：只在这一类里分" "$RC $(cat "$OUTF" | awk '{print $2}' | paste -sd' ')" "0 u1"
runsh "$RUNSH" --kind bogus --list; chk "--kind 未知类型 → 退出 2" "$RC" "2"
runsh "$RUNSH" --kind unit u1; chk "--kind 和点名混用 → 退出 2" "$RC" "2"
runsh "$RUNSH" --kind unit --quick --list; chk "--kind 和 --quick 混用 → 退出 2" "$RC" "2"
chk "真实 tests/：--quick 里有冒烟测试、没有端到端" \
    "$(bash "$RUNSH" --quick --list | awk '{print $2}' | grep -cxE 'smoke|autopilot:1/3')" "1"

echo "【16】计数行：退出 0 却没有、出现两次、格式不对（含旧格式）、报了失败 → 都判红（GitHub#212）"
# 输出：rc / 结果 / 结果里的说明里带的关键字（有 = 1）
scenario_counts() {   # $1 run.sh  $2 fixture kind  $3 说明里应有的字
    rm -rf "$TMP/c"; FX="$TMP/c/tests"; mkfx "$FX" "$2:x"
    runsh "$1" --out "$TMP/c/out"
    echo "$RC $(status_of "$TMP/c/out" x) $(awk -F'\t' '$1 == "x" {print $4}' "$TMP/c/out/results.tsv" | grep -cF -- "$3")"
}
chk "没有计数行 → fail「没汇报计数」" "$(scenario_counts "$RUNSH" nocount '没汇报计数')" "1 fail 1"
chk "计数行两次 → fail" "$(scenario_counts "$RUNSH" twocount '2 times')" "1 fail 1"
chk "计数行格式不对 → fail" "$(scenario_counts "$RUNSH" badcount 'malformed')" "1 fail 1"
chk "计数里有失败、退出码却是 0 → fail" "$(scenario_counts "$RUNSH" failcount '1 failed')" "1 fail 1"
chk "旧格式计数行（v=1）→ fail" "$(scenario_counts "$RUNSH" oldcount 'malformed')" "1 fail 1"
chk "多传两个数的旧调用 → 不打印计数行，fail「没汇报计数」" "$(scenario_counts "$RUNSH" fourargs '没汇报计数')" "1 fail 1"
chk "正例 → pass（改动前对拍的两项也算进来）" "$(scenario_counts "$RUNSH" compat '')" "0 pass 1"
chk "  结果表里记下类型和各项计数，一共 9 栏" "$(awk -F'\t' '$1 == "x" {print NF, $5, $6, $7, $8, $9}' "$TMP/c/out/results.tsv")" "9 unit 7 0 1 2"
chk "失败、也没报计数的文件 → 计数记成「-」，不出错" "$(scenario_counts "$RUNSH" fail 'exit 3' | cut -d' ' -f2) $(awk -F'\t' '$1 == "x" {print $6}' "$TMP/c/out/results.tsv")" "fail -"
rm -rf "$TMP/c2"; FX="$TMP/c2/tests"; mkfx "$FX" selfskip:quiet; printf 'quiet  needs a real thing\n' > "$FX/ci-exclude.txt"
runsh "$RUNSH" --out "$TMP/c2/out"
chk "登记过的自跳过文件不需要计数行（仍是 skipped-ok）" "$RC $(status_of "$TMP/c2/out" quiet)" "0 skipped-ok"
echo "【17】汇报：结果表按类型分组；汇总（--verify）读到同一张表"
rm -rf "$TMP/r"; FX="$TMP/r/tests"; FX_KIND=e2e mkfx "$FX" compat:e1; FX_KIND=unit mkfx "$FX" pass:u1 pass:u2
runsh "$RUNSH" --out "$TMP/r/out"
chk "rc" "$RC" "0"
chk "summary.md：每类一节（先 unit 后 e2e）" "$(grep -E '^#### ' "$TMP/r/out/summary.md" | paste -sd'|')" '#### `unit` 单元回归|#### `e2e` 端到端'
chk "summary.md：按类型一行" "$(grep -F '| `unit` 单元回归 |' "$TMP/r/out/summary.md")" '| `unit` 单元回归 | 2 | 2 / 0 | 0 / 0 |  |'
chk "summary.md：e2e 那一行带改动前对拍" "$(grep -F '| `e2e` 端到端 |' "$TMP/r/out/summary.md")" '| `e2e` 端到端 | 1 | 7 / 0 | 1 / 2 |  |'
chk "summary.md：合计「回归 9 项」" "$(grep -c '^\*\*回归 9 项\*\*$' "$TMP/r/out/summary.md")" "1"
chk "终端里也有这张表" "$(grep -c '^| \*\*合计\*\* | 3 | 9 / 0 | 1 / 2 |' "$OUTF")" "1"
mkdir -p "$TMP/r/v/shard-1"; cp "$TMP/r/out/results.tsv" "$TMP/r/v/shard-1/"
chk "--verify：绿" "$(verify_rc "$RUNSH" "$TMP/r/v")" "0"
s_line=$(grep '^| \*\*合计\*\*' "$TMP/r/out/summary.md")
chk "--verify：合计行和本次运行的结果表相同（$s_line）" "$(grep '^| \*\*合计\*\*' "$OUTF")" "$s_line"
chk "  合计行确有内容" "$([ -n "$s_line" ] && echo yes || echo no)" "yes"
awk -F'\t' -v OFS='\t' '{ print $1, $2, $3, $4 }' "$TMP/r/out/results.tsv" > "$TMP/r/v/shard-1/results.tsv"
chk "--verify：通过了却没有计数的结果 → 红" "$(verify_rc "$RUNSH" "$TMP/r/v")" "1"
chk "  并说明是哪个" "$(grep -c 'u2: passed but its result has no counts' "$OUTF")" "1"
chk "计数库：只收两个数，多传就拒绝、不打印计数行" "$(bash -c "source '$TEST_DIR/lib/report.sh'; report_counts 7 0 2 0" 2>/dev/null; echo "rc=$?")" "rc=2"
chk "计数库：两个数照常报出" "$(bash -c "source '$TEST_DIR/lib/report.sh'; report_counts 7 0")" "CAVIL_TEST_COUNTS v=2 regress_pass=7 regress_fail=0 compat_ran=0 compat_skipped=0"

echo "【19】只改文档 / 只改测试文件的改动：只跑它够得着的；读不出改动就全跑；汇总复算并核对各路记下的清单（GitHub#495）"
# 一个真的 git 仓库（带本地「远端」），tests/ 里是假测试，tests/run.sh 是被测的那份。
# 读文件的方式各不同：提到 README.md / operations.md / docs/deep/、文件头声明 # reads: repo、什么都没提。
WF="$REPO_DIR/.github/workflows/tests.yml"
SG="$TMP/sel/g"
selq() { git -C "$SG" -c user.name=t -c user.email=t@t "$@"; }
sel_fixture() {   # 主干：全部假测试 + 几份文档 / 脚本 / 模板；推到本地远端
    rm -rf "$TMP/sel"; mkdir -p "$TMP/sel"
    git init -q --bare -b main "$TMP/sel/origin.git"
    git init -q -b main "$SG"
    FX_KIND=guard mkfx "$SG/tests" pass:g1
    FX_KIND=meta mkfx "$SG/tests" pass:m1
    FX_KIND=e2e mkfx "$SG/tests" pass:e_heavy
    mkfx "$SG/tests" pass:u_readme pass:u_ops pass:u_deep pass:u_plain pass:u_repo
    echo '# 读 README.md 里的一段' >> "$SG/tests/u_readme.test.sh"
    echo '# 读 docs/${f}，f 取 operations.md 和 operations.zh.md' >> "$SG/tests/u_ops.test.sh"
    echo '# 读 docs/deep/ 下的每一份' >> "$SG/tests/u_deep.test.sh"
    sed -i '2a # reads: repo' "$SG/tests/u_repo.test.sh"
    echo '# 跑 scripts/x.sh' >> "$SG/tests/e_heavy.test.sh"
    cp "$RUNSH" "$SG/tests/run.sh"
    mkdir -p "$SG/docs/deep" "$SG/scripts" "$SG/prompts"
    echo readme > "$SG/README.md"; echo ops > "$SG/docs/operations.md"; echo ops > "$SG/docs/operations.zh.md"
    echo deep > "$SG/docs/deep/a.md"; echo 'echo x' > "$SG/scripts/x.sh"; echo tpl > "$SG/prompts/p.md"
    printf 'ran/\nresults/\n' > "$SG/.gitignore"
    selq add -A; selq commit -qm main
    selq remote add origin "$TMP/sel/origin.git"; selq push -q origin main
    selq checkout -qb pr
}
sel_edit() {   # <path>... → 改（不存在就新建）并提交一次
    local p; for p in "$@"; do mkdir -p "$SG/$(dirname "$p")"; echo "edit $RANDOM" >> "$SG/$p"; done
    selq add -A; selq commit -qm "edit $*"
}
sel_list() {   # [ref] → 这次 --changed-from 选中的单位（排好序、空格分隔）
    (cd "$SG" && CAVIL_TEST_RUNS_LOG="$TMP/sel/runs.jsonl" bash tests/run.sh --ci --list --changed-from "${1:-origin/main}" 2>/dev/null) \
        | awk '{print $2}' | LC_ALL=C sort | paste -sd' '
}
ALL8="e_heavy g1 m1 u_deep u_ops u_plain u_readme u_repo"
sel_case() {   # <说明> <期望> <改动…>   每例从主干重新切分支
    local what="$1" want="$2"; shift 2
    sel_fixture; sel_edit "$@"; chk "$what" "$(sel_list)" "$want"
}
sel_case "只改 README.md → 守卫 / 自测类 + 提到它的 + 声明读全仓库的" "g1 m1 u_readme u_repo" README.md
sel_case "只改 docs/operations.zh.md → 带上按文件名（operations.md）读它的" "g1 m1 u_ops u_repo" docs/operations.zh.md
sel_case "只改 docs/deep/a.md → 带上读整个 docs/deep/ 的" "g1 m1 u_deep u_repo" docs/deep/a.md
sel_case "只改一个测试文件 → 加上它自己" "g1 m1 u_plain u_repo" tests/u_plain.test.sh
sel_case "README + 一个脚本 → 全跑" "$ALL8" README.md scripts/x.sh
sel_case "只改派工模板（prompts/ 下的 .md）→ 全跑" "$ALL8" prompts/p.md
sel_case "加了一个 tests/lib/ 下的文件 → 全跑" "$ALL8" tests/lib/new.sh
sel_case "改 tests/run.sh 本身 → 全跑" "$ALL8" tests/run.sh
sel_fixture; sel_edit scripts/x.sh; sel_edit README.md
chk "先一个提交改脚本、最后一个提交只改 README → 仍全跑（看整个分支，不是最后一个提交）" "$(sel_list)" "$ALL8"
sel_fixture; selq mv docs/deep/a.md docs/b.md; selq commit -qm mv
chk "改名：旧名字也算（读 docs/deep/ 的被带上）" "$(sel_list)" "g1 m1 u_deep u_repo"
sel_fixture; selq rm -q tests/u_plain.test.sh; selq commit -qm rm
chk "删掉一个测试文件 → 只剩守卫 / 自测类和声明读全仓库的" "$(sel_list)" "g1 m1 u_repo"
sel_fixture
chk "分支和主干一样（没有改动）→ 全跑" "$(sel_list)" "$ALL8"
sel_fixture; sel_edit README.md
chk "比较的分支不存在（共同祖先取不到）→ 全跑" "$(sel_list origin/nope)" "$ALL8"
chk "取不到时说明原因" "$(cd "$SG" && bash tests/run.sh --ci --list --changed-from origin/nope 2>&1 >/dev/null | grep -c 'full — no merge-base')" 1
chk "不给 --changed-from → 照旧全跑" "$( (cd "$SG" && CAVIL_TEST_RUNS_LOG="$TMP/sel/runs.jsonl" bash tests/run.sh --ci --list) | awk '{print $2}' | LC_ALL=C sort | paste -sd' ')" "$ALL8"
cp -r "$SG" "$TMP/sel/nogit"; rm -rf "$TMP/sel/nogit/.git"
chk "不在 git 仓库里 → 全跑" "$( (cd "$TMP/sel/nogit" && bash tests/run.sh --ci --list --changed-from origin/main 2>/dev/null) | wc -l | tr -d ' ')" 8
chk "--changed-from 和点名混用 → 报错" "$( (cd "$SG" && bash tests/run.sh --changed-from origin/main g1 >/dev/null 2>&1); echo $?)" 2
sed -i 's/^# reads: repo$/# reads: everything/' "$SG/tests/u_repo.test.sh"
chk "# reads: 只认 repo，写错直接报错" "$( (cd "$SG" && bash tests/run.sh --list >/dev/null 2>&1); echo $?)" 2

# 照 tests.yml 的原文跑：每一路那行命令、路数、汇总那行命令都从 yml 里读出来，不另抄一份
yml_n=$(sed -n 's/^ *shard: *\[\([0-9, ]*\)\].*/\1/p' "$WF" | tr ',' '\n' | grep -c '[0-9]')
yml_shard=$(grep -E '^ *run: bash tests/run.sh --ci --shard ' "$WF" | sed 's/^ *run: //')
yml_verify=$(grep -E 'bash tests/run.sh --ci --verify results' "$WF" | sed 's/^ *//; s/ *|| rc=\$?$//')
chk "从 tests.yml 读到了路数、每一路的命令和汇总命令" \
    "$([ "$yml_n" -ge 2 ] && [ -n "$yml_shard" ] && [ -n "$yml_verify" ] && echo yes || echo no)" yes
chk "每一路的命令把比较基点交给 run.sh" "$(grep -c -- '--changed-from "$CHANGED_FROM"' <<< "$yml_shard")" 1
yml_run() {   # 在 $SG 里按 yml 跑满 yml_n 路，结果收进 $TMP/sel/results/shard-K；$1 = CHANGED_FROM 的值
    rm -rf "$TMP/sel/rt" "$TMP/sel/results" "$SG/ran"; mkdir -p "$TMP/sel/results" "$SG/ran"
    local k
    for k in $(seq 1 "$yml_n"); do
        (cd "$SG" && CHANGED_FROM="$1" RUNNER_TEMP="$TMP/sel/rt/$k" CAVIL_TEST_RUNS_LOG="$TMP/sel/runs.jsonl" \
            bash -c "${yml_shard//'${{ matrix.shard }}'/$k}") > "$TMP/sel/shard-$k.out" 2>&1 || echo "shard $k rc=$?" >> "$TMP/sel/shard-fail"
        cp -r "$TMP/sel/rt/$k/results" "$TMP/sel/results/shard-$k"
    done
}
yml_verify_rc() {   # $1 = CHANGED_FROM 的值 → 汇总的退出码；输出在 $OUTF
    local rc=0; (cd "$SG" && rm -rf results && cp -r "$TMP/sel/results" results && CHANGED_FROM="$1" bash -c "$yml_verify") > "$OUTF" 2>&1 || rc=$?
    echo "$rc"
}
sel_fixture; sel_edit README.md; rm -f "$TMP/sel/shard-fail"
yml_run origin/main
chk "README-only：每一路都正常退出" "$(cat "$TMP/sel/shard-fail" 2>/dev/null)" ""
chk "README-only：真跑了的正是选中的那几个，别的一个没启动" "$(ls "$SG/ran" | LC_ALL=C sort | paste -sd' ')" "g1 m1 u_readme u_repo"
chk "README-only：每一路记下的清单逐字相同" "$(cat "$TMP"/sel/results/shard-*/selection.txt | sort | uniq -c | awk '{print $1}' | sort -u | paste -sd' ')" "$yml_n"
chk "README-only：记下的是「部分」" "$(grep -c '^mode partial$' "$TMP/sel/results/shard-1/selection.txt")" 1
chk "README-only：照 yml 跑汇总 → 绿" "$(yml_verify_rc origin/main)" 0
chk "README-only：汇总写明只跑了够得着的" "$(grep -c 'only what this change can reach' "$OUTF")" 1
chk "README-only：汇总数到 4 个通过" "$(grep -c 'All 4 tests passed' "$OUTF")" 1
chk "汇总没拿到比较基点 → 红（少跑了没法核对）" "$(yml_verify_rc '')" 1
chk "  并说明原因" "$(grep -c 'was not given it' "$OUTF")" "$yml_n"
f=$(ls "$TMP"/sel/results/shard-*/selection.txt | head -1); cp "$f" "$TMP/sel/sel.bak"; sed -i '/^unit u_readme$/d' "$f"
chk "有一路记下的清单少了一项 → 红" "$(yml_verify_rc origin/main)" 1
cp "$TMP/sel/sel.bak" "$f"; rm "$f"
chk "有一路没留清单 → 红" "$(yml_verify_rc origin/main)" 1
chk "  并说明是哪一路" "$(grep -c 'no selection.txt' "$OUTF")" 1
cp "$TMP/sel/sel.bak" "$f"
chk "清单恢复后 → 又是绿（上面的红只因为清单）" "$(yml_verify_rc origin/main)" 0
sel_edit scripts/x.sh; rm -f "$TMP/sel/shard-fail"; yml_run origin/main
chk "再改一个脚本：每一路都正常退出" "$(cat "$TMP/sel/shard-fail" 2>/dev/null)" ""
chk "再改一个脚本：全部都跑了" "$(ls "$SG/ran" | LC_ALL=C sort | paste -sd' ')" "$ALL8"
vrc=$(yml_verify_rc origin/main); chk "再改一个脚本：汇总 → 绿，且写明全跑的原因" "$vrc$(grep -c 'full run — scripts/x.sh is not' "$OUTF")" 01
rm -f "$TMP/sel/shard-fail"; yml_run ''
chk "push 到主干（不给基点）：全部都跑了，汇总绿，各路不留清单" \
    "$(ls "$SG/ran" | wc -l | tr -d ' ') $(yml_verify_rc '') $(ls "$TMP"/sel/results/shard-*/selection.txt 2>/dev/null | wc -l | tr -d ' ')" "8 0 0"
chk "各路没拿基点、汇总却拿了 → 红" "$(yml_verify_rc origin/main)" 1

# 真实 tests/：本 PR 的整个工作树当主干、分支只改 README.md，按 yml 的路数列出每一路会跑什么，
# 和下面另写的一份 Python 规则对拍（两份实现，同一份输入）
RT="$TMP/real"; rm -rf "$RT"; mkdir -p "$RT"
(cd "$REPO_DIR" && git ls-files -co --exclude-standard -z | tar -c --null -T - 2>/dev/null) | tar -x -C "$RT"
git -C "$RT" init -q -b main; git -C "$RT" -c user.name=t -c user.email=t@t add -A
git -C "$RT" -c user.name=t -c user.email=t@t commit -qm snapshot
git -C "$RT" branch -q base; git -C "$RT" checkout -qb pr
echo "readme edit" >> "$RT/README.md"; git -C "$RT" -c user.name=t -c user.email=t@t commit -qam readme
chk "真实工作树快照：分支和基点之间只差 README.md" "$(git -C "$RT" diff --name-only base HEAD)" "README.md"
real_got=$(for k in $(seq 1 "$yml_n"); do (cd "$RT" && bash tests/run.sh --ci --list --shard "$k/$yml_n" --changed-from base 2>/dev/null); done \
    | awk '{print $2}' | LC_ALL=C sort)
real_want=$(python3 - "$RT/tests" README.md <<'PYS'
import os, re, sys
tests, changed = sys.argv[1], sys.argv[2:]
excl = set()
for line in open(os.path.join(tests, "ci-exclude.txt"), encoding="utf-8"):
    line = line.strip()
    if line and not line.startswith("#"):
        excl.add(line.split()[0].removesuffix(".test.sh"))
def keys(p):
    out = [p]
    if p.endswith(".md"):
        s = p[:-3]
        s = s[:-3] if s.endswith(".zh") else s
        b = s.rsplit("/", 1)[-1]
        out += [s, b + ".md", b + ".zh.md", b + "{"]
    if p.count("/") >= 2:
        out.append(p.rsplit("/", 1)[0] + "/")
    return out
ks = [k for p in changed for k in keys(p)]
units = []
for f in sorted(os.listdir(tests)):
    if not f.endswith(".test.sh"):
        continue
    n = f[: -len(".test.sh")]
    if n in excl:
        continue
    text = open(os.path.join(tests, f), encoding="utf-8", errors="replace").read()
    kind = re.search(r"^# kind: *(\S+)", text, re.M).group(1)
    keep = (kind in ("guard", "smoke", "meta") or re.search(r"^# reads: repo *$", text, re.M)
            or any(k in text for k in ks))
    if not keep:
        continue
    m = re.search(r"^# parts: *(\d+) *$", text, re.M)
    p = int(m.group(1)) if m else 1
    units += [n] if p <= 1 else [f"{n}:{k}/{p}" for k in range(1, p + 1)]
print("\n".join(sorted(units)))
PYS
)
chk "真实 tests/：README-only 时各路合起来 = 另写的规则算出的清单" "$(paste -sd' ' <<< "$real_got")" "$(LC_ALL=C sort <<< "$real_want" | paste -sd' ')"
chk "  各路之间没有重复" "$(sort <<< "$real_got" | uniq -d | wc -l | tr -d ' ')" 0
chk "  确实少跑了（比全部少一半以上）" \
    "$(awk -v a="$(wc -l <<< "$real_got")" -v b="$(cd "$RT" && bash tests/run.sh --ci --list | wc -l)" 'BEGIN { print (a > 0 && a * 2 < b) ? "yes" : "no" }')" yes
chk "  守卫类一个不少" "$(cd "$RT/tests" && grep -l '^# kind: guard' *.test.sh | sed 's/\.test\.sh$//' | while read -r n; do grep -qxF "$n" <<< "$real_got" || echo "$n"; done | paste -sd,)" ""

# 扫整个仓库的测试（git ls-files、对仓库根目录递归 grep / find / os.walk、仓库根下的通配）必须声明
# # reads: repo：它们读什么不会写出文件名，只改文档时按「提到了哪个文件」挑不中它们
undeclared=$(cd "$TEST_DIR" && for f in *.test.sh; do
    grep -qE 'git ls-files|(grep -[A-Za-z]*[rR][A-Za-z]*|find|rglob|os\.walk)[^#]*\$\{?(REPO_DIR|ROOT)\b|\$\{?REPO_DIR\}?"?/\*|\$\{?REPO_DIR\}?/docs"' "$f" || continue
    grep -qxE '# reads: repo *' "$f" || echo "${f%.test.sh}"
done | paste -sd,)
chk "扫整个仓库的测试都声明了 # reads: repo" "$undeclared" ""
chk "  到达性 · 确实认出了这样的测试（不是一个都没扫到）" "$(cd "$TEST_DIR" && grep -lxE '# reads: repo *' *.test.sh | wc -l | tr -d ' ' | awk '{print ($1 >= 5) ? "yes" : "no"}')" yes
# 用变量拼文档路径（docs/${f}）读文档的，文件里得照原样写出它读的文件名，按名字才挑得中
noname=$(cd "$TEST_DIR" && for f in *.test.sh; do
    grep -qE 'docs/\$' "$f" || continue
    grep -qxE '# reads: repo *' "$f" && continue
    named=0; for d in "$REPO_DIR"/docs/*.md; do grep -qF "$(basename "$d")" "$f" && { named=1; break; }; done
    [ "$named" = 1 ] || echo "${f%.test.sh}"
done | paste -sd,)
chk "用 docs/\$变量 读文档的测试都写出了文档的文件名" "$noname" ""

echo
echo "结果：$pass 通过 / $fail 失败"
report_counts "$pass" "$fail"
[ "$fail" -eq 0 ]

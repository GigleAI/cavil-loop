#!/usr/bin/env bash
# 验算「合并前必须人过目的文件」清单（GitHub#560）：照给定的清单值和测试文件豁免开关，daemon 的托管合并检查
# 拦不拦这些路径。只读：不读 GitHub、不读项目配置、不写任何文件；判断用的是合并检查同一份规则（_human_paths.sh）。
#
# 用法：
#   bash human-paths-check.sh --spec '<AUTOPILOT_HUMAN_PATHS 的值>' --exempt-tests on|off [<仓库内相对路径>...] \
#       [--renamed <旧路径> <新路径>]... [--lessons <在用的复盘经验文件>] [--git <本机仓库目录> <PR 最新提交> <目标分支提交>]
#       [--nul-paths <文件>]
#
# 每一项按一条改动记录判，和合并检查对 GitHub 改动文件列表里的一项判法相同（_human_paths.sh 的 rec_verdict）：
# 单个路径 = 修改（新增、删除也一样）；改名 / 复制的文件用 --renamed 把新旧路径一起交进来——测试文件豁免看的是
# 「新旧路径都算测试文件」，拆成两个路径分别判会得出和合并检查不一样的结论。
# --lessons：项目在用的那一份复盘经验文件（GitHub#811；daemon 在 PR 最新提交上按派工读取的规则选出，本命令不读 GitHub，
# 由调用的人告诉它）。单个路径等于它的那一项不比清单；改名 / 复制的那一项照常比（合并检查只放行「修改」）。
# --git：变更历史归档（GitHub#849）。给了它，单个路径里文件名是 history.md 的那几项交给合并检查同一个 history_exempt
# （_human_paths.sh）核对：在给定仓库里按「PR 最新提交相对它和目标分支提交的分叉点」的差异，这个文件两端都是不可执行的
# 普通文件、只改了内容，最新提交上同目录有普通文件 AGENTS.md → 不比清单。提交要已在这个仓库里（先 git fetch）。
# 本命令不读 GitHub：daemon 另外要求 GitHub 的改动文件列表读全、和本机差异的文件名单完全一致，这一半本命令不核对，
# 只当给它的就是这份改动。不给 --git 就不认这条例外（照常比清单）。
# --nul-paths：从文件读路径，按 NUL 分隔（例如 `git diff --name-only -z` 的输出），每个一项、和单个路径一样判，排在
# 命令行上给的路径后面输出。名字里有换行或制表符的路径只能这样给（命令行上的路径不收这两种字符）；这种路径在输出里
# 写成带引号的 JSON 字符串。清单文件只读一次（整份拷进临时目录），拷贝确认是合法 UTF-8 后才交给判定；不是能读的普通文件、读出错、不是 UTF-8、
# 里面有写法不对的路径，都退出 2、不输出任何逐路径结论。
#
# 每一项输出一行（制表符分隔；改名的那一项写成「旧路径 -> 新路径」）：
#   拦<TAB><路径>                      命中清单，只改它的托管 PR 会交人
#   不拦<TAB><路径><TAB>不在清单里
#   不拦<TAB><路径><TAB>测试文件豁免（命中清单）       名字算测试文件、豁免开着，合并检查不拿它去比
#   不拦<TAB><路径><TAB>测试文件豁免（也不在清单里）   同上，而且关了豁免也不命中
#   不拦<TAB><路径><TAB>在用的复盘经验文件（不比清单）   --lessons 给的那个路径，只改它的内容时合并检查不拿它去比
#   不拦<TAB><路径><TAB>变更历史归档（不比清单）         --git 核对通过的 history.md
# 退出码：0 = 全部拦；1 = 至少一个不拦；2 = 用法错误、清单里有写法不认识的条目（这时 daemon 每次托管合并都交人）、
# 或 jq 跑不起来。2 的时候不输出逐路径结论。
#
# --exempt-tests 只收 on / off：daemon 里不写这一行、写成空或 "on" 都是 on，其余任何值都是 off。
set -euo pipefail

usage() {
    echo "用法：bash $(basename "$0") --spec '<清单值>' --exempt-tests on|off [<路径>...] [--renamed <旧路径> <新路径>]... [--lessons <经验文件路径>] [--git <仓库目录> <PR 最新提交> <目标分支提交>]" >&2
    exit 2
}

# 命令行上一个路径的写法检查，通过就打印规整后的路径（--nul-paths 清单里的路径由 NUL_JQ 按同样的规则查）
norm_path() {   # <路径>
    local p="${1#./}"
    case "$p" in
        ""|/*) echo "路径要写成仓库内的相对路径：「${p}」" >&2; return 1 ;;
        *$'\n'*|*$'\t'*) echo "路径里不能有换行或制表符（这种路径用 --nul-paths 给）" >&2; return 1 ;;
    esac
    case "/$p/" in
        */../*|*/./*|*//*) echo "路径里不能有 . / .. 段或空段：「${p}」" >&2; return 1 ;;
    esac
    printf '%s\n' "$p"
}

# 每一项是一条改动记录，和 GitHub 改动文件列表的一项同形：单个路径 = 修改；--renamed = 改名 / 复制（新旧路径一起判）
spec="" spec_set="" ex="" lessons="" recs=() gdir="" ghead="" gbase="" nul_lists=()
while [ $# -gt 0 ]; do
    case "$1" in
        --spec) [ $# -ge 2 ] || usage; spec="$2"; spec_set=1; shift 2 ;;
        --exempt-tests) [ $# -ge 2 ] || usage; ex="$2"; shift 2 ;;
        --renamed)
            [ $# -ge 3 ] || usage
            old=$(norm_path "$2") || exit 2; new=$(norm_path "$3") || exit 2
            recs+=("$(jq -cn --arg f "$new" --arg o "$old" '{filename: $f, previous_filename: $o, status: "renamed"}')"); shift 3 ;;
        --lessons) [ $# -ge 2 ] || usage; lessons=$(norm_path "$2") || exit 2; shift 2 ;;
        --nul-paths) [ $# -ge 2 ] || usage; nul_lists+=("$2"); shift 2 ;;
        --git) [ $# -ge 4 ] || usage; gdir="$2"; ghead="$3"; gbase="$4"; shift 4
               [ -n "$gdir" ] && [ -n "$ghead" ] && [ -n "$gbase" ] || usage ;;
        --) shift; while [ $# -gt 0 ]; do p=$(norm_path "$1") || exit 2; recs+=("$(jq -cn --arg f "$p" '{filename: $f, status: "modified"}')"); shift; done ;;
        -*) usage ;;
        *) p=$(norm_path "$1") || exit 2; recs+=("$(jq -cn --arg f "$p" '{filename: $f, status: "modified"}')"); shift ;;
    esac
done
[ -n "$spec_set" ] || usage
case "$ex" in on|off) ;; *) usage ;; esac
# 路径清单文件：整个读完、确认合法再整体并进来；任何一步不成就退出 2（不沿用半份结果）
# shellcheck disable=SC2016
NUL_JQ='split("\u0000") | map(select(. != "")) | map(sub("^\\./"; ""))
    | if any(.[]; . == "" or startswith("/") or (split("/") | any(.[]; . == "" or . == "." or . == "..")))
      then error("bad") else map({filename: ., status: "modified"}) | .[] | tojson end'
tmpd=$(mktemp -d) || exit 2
trap 'rm -rf "$tmpd"' EXIT
i=0
for nf in ${nul_lists[@]+"${nul_lists[@]}"}; do
    if [ ! -f "$nf" ] || [ ! -r "$nf" ]; then echo "--nul-paths 要给一个能读的路径清单文件：${nf}" >&2; exit 2; fi
    # 只读原文件一次：整份拷出来，编码检查和路径判定都只用这份拷贝（原文件之后被替换也不会混进来）
    i=$((i + 1)); cp="$tmpd/nul.$i"
    if ! cat -- "$nf" > "$cp" 2>/dev/null; then echo "读不了路径清单文件：${nf}" >&2; exit 2; fi
    if ! iconv -f UTF-8 -t UTF-8 "$cp" >/dev/null 2>&1; then echo "路径清单文件里不是合法的 UTF-8：${nf}" >&2; exit 2; fi
    if ! out=$(jq -Rsr "$NUL_JQ" "$cp" 2>/dev/null); then
        echo "路径清单文件读不了，或里面有写法不对的路径（要仓库内相对路径，不能有 . / .. 段或空段）：${nf}" >&2; exit 2
    fi
    while IFS= read -r line; do [ -n "$line" ] && recs+=("$line"); done <<< "$out"
done
[ "${#recs[@]}" -gt 0 ] || usage

# shellcheck source=_human_paths.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_human_paths.sh"

# 变更历史归档：候选（单个路径、文件名 history.md）交给 history_exempt；提交名先解析成完整编号
hist='[]'
if [ -n "$gdir" ]; then
    git -C "$gdir" rev-parse --git-dir >/dev/null 2>&1 || { echo "--git 给的不是 git 仓库：${gdir}" >&2; exit 2; }
    h=$(git -C "$gdir" rev-parse --verify -q "$ghead^{commit}" 2>/dev/null) || { echo "仓库里找不到提交：${ghead}（先 git fetch）" >&2; exit 2; }
    b=$(git -C "$gdir" rev-parse --verify -q "$gbase^{commit}" 2>/dev/null) || { echo "仓库里找不到提交：${gbase}（先 git fetch）" >&2; exit 2; }
    printf '%s\n' "${recs[@]}" | jq -j "$AUTOPILOT_PATHS_JQ"'select(history_cand) | .filename + "\u0000"' > "$tmpd/c" || { echo "验算失败（jq）" >&2; exit 2; }
    history_exempt "$gdir" "$h" "$b" "$tmpd/c" ""
    hist="$HX_OK"
fi
histf="$tmpd/hist"
printf '%s' "$hist" > "$histf"

if ! out=$(printf '%s\n' "${recs[@]}" | jq -nr --arg spec "$spec" --arg def "$AUTOPILOT_HUMAN_PATHS_DEFAULT" --arg ex "$ex" --arg lessons "$lessons" --slurpfile hist "$histf" \
        "$AUTOPILOT_PATHS_JQ"'
        def shown: if test("[\n\t]") then tojson else . end;
        [inputs] as $rs0 | rules($spec; $def) as $rs
        | ($rs | map(select(.bad))) as $bad
        | if ($bad | length) > 0 then "bad\t\($bad[0].raw)（\($bad[0].bad)）"
          else ($rs | map(.re)) as $res
            | $rs0[] | "\(rec_verdict($res; $ex; $lessons; $hist[0]))\t\(if .previous_filename then "\(.previous_filename | shown) -> \(.filename | shown)" else (.filename | shown) end)"
          end' 2>&1); then
    echo "验算失败（jq）：$out" >&2
    exit 2
fi

rc=0
while IFS=$'\t' read -r v p; do
    case "$v" in
        bad) echo "清单里有写法不认识的条目：${p}——这时 daemon 每次托管合并都交人，先改好清单再验算" >&2; exit 2 ;;
        hit) printf '拦\t%s\n' "$p" ;;
        miss) printf '不拦\t%s\t不在清单里\n' "$p"; rc=1 ;;
        exempt-hit) printf '不拦\t%s\t测试文件豁免（命中清单）\n' "$p"; rc=1 ;;
        exempt-miss) printf '不拦\t%s\t测试文件豁免（也不在清单里）\n' "$p"; rc=1 ;;
        lessons) printf '不拦\t%s\t在用的复盘经验文件（不比清单）\n' "$p"; rc=1 ;;
        history) printf '不拦\t%s\t变更历史归档（不比清单）\n' "$p"; rc=1 ;;
        *) echo "验算失败：认不出的结论「${v}」" >&2; exit 2 ;;
    esac
done <<< "$out"
exit "$rc"

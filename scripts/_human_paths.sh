#!/usr/bin/env bash
# 「合并前必须人过目的文件」清单的规则（GitHub#337 / #548 / #560）。
#
# 两处 source 这一份，规则只写在这里：
#   - _lib.sh：托管合并检查（autopilot_paths_verdict）
#   - human-paths-check.sh：给复审 / 维护者用的只读验算命令——「照这个配置，daemon 拦不拦这些路径」
# source 时只定义变量和函数，不读配置、不做任何 I/O；history_exempt 被调用时只读本机 git（GitHub#849）。
# `default` 这个词展开成的内置清单：之后会以维护者身份运行代码的文件（CI、git hooks、agent 配置、
# 项目级提示词覆盖、打开目录就可能执行任务的编辑器 / 容器配置、安装 / 构建 / 环境配置）

# ── Files a human must look at before an autopilot merge: rules moved from the root AGENTS.md (GitHub#658); read before changing ──
# Files a human must look at before an autopilot merge (GitHub#337: `AUTOPILOT_HUMAN_PATHS` /
# `AUTOPILOT_HUMAN_PATHS_DEFAULT`, `autopilot_paths_verdict` in `_lib.sh` and the `AUTOPILOT_PATHS_JQ`
# rules in `_human_paths.sh`, the branch in `autopilot_permit`) →
# `tests/autopilot-human-paths.test.sh` (~2 min; real `agent-poll.sh` against the stateful fake
# GitHub, which now reports `changed_files` on a PR and can serve a raw file-list answer from
# `raw_pulls_<n>_files`) plus `tests/autopilot.test.sh`. Empty or unset means the old `.github/` code
# path, untouched: the test compares five scenarios, abnormal file lists included, with the merge-base
# scripts — GitHub calls byte for byte on the three where nothing is handed over, and state, labels
# and the visible comment text on the two that hand the PR over (the hand-over's own calls changed in
# GitHub#382) — so **every new behaviour hangs on the value being non-empty**, never add one outside
# that branch. The one exception is the change-history archive (GitHub#849, end of this comment): it
# also applies to the `.github/` path, and only does anything (reads the PR's commits into the local
# clone) when the file list has a modified `history.md` under `.github/`; without one the `.github/`
# path makes the same GitHub calls and, for any file list it can read, the same decision as before —
# but a filter that cannot run is now "can't read", never "nothing under .github/" (review round 3). With a value: the list is matched and read-completeness is checked in one jq program;
# an entry that cannot be read is a hand-off naming it, never skipped; a file list that is not
# provably whole (count ≠ the PR's `changed_files`, missing count, malformed, failed) is "can't read",
# never "no hit". The two new hand-offs (`AP_STOP` = `paths` / `paths-config`) go through
# `autopilot_to_human` like every other reason: before each write the whole permit is re-run and must
# give the same verdict, the same `AP_STOP_KEY` (files hit / bad entry) and the same PR identity
# (GitHub#382, next entry). The config lines in `docs/operations{,.zh}.md` (behind `<!--
# autopilot-human-paths:examples:begin -->`) are run through the real poller by the test; keep the two
# copies identical. Test files do not count (GitHub#548, `AUTOPILOT_HUMAN_PATHS_EXEMPT_TESTS`, not set
# / empty / `on` = on): what a test file is lives only in `is_test` inside `AUTOPILOT_PATHS_JQ` — the
# same jq program used for the decision and every re-judgement — and the docs list exactly its rules;
# a renamed file is skipped only when both paths are test files, and nothing under the root `.github/`
# is ever a test file (the maintainer's choice in #548). Skipping needs a complete record: for a file
# whose new path is a test file, an unknown or missing `status`, or a rename / copy without a
# non-empty `previous_filename`, is "can't read" (`test_rec_ok`), never "no old path" (PR #549 code
# review round 1). Any other value leaves the jq output untouched: the test diffs calls, state, labels
# and comments against the merge-base scripts with `off` and with a misspelled value. Files a hook
# calls from outside the list (GitHub#560): the daemon still looks at paths only — it never reads a
# hook to find what it runs. The gap is covered in two places. ① The docs tell maintainers to *append*
# the called file to the existing value (never replace the line) and, for a test-named file with the
# exemption on, also turn the exemption off or rename. ② `prompts/autopilot-review-human-paths.md`,
# appended by `autopilot_review_paths_section` to the autopilot **review** prompt only when the list
# is set (unset: every composed prompt equals the merge-base copy byte for byte, the test diffs them),
# has the reviewer follow listed hooks to the repo files they run and hand over instead of queuing the
# merge when the PR changes a file on that chain that the daemon would not block, or when a call's
# path cannot be worked out. Any config advice it gives must first be checked with
# `scripts/human-paths-check.sh` (read-only, managed entrypoint `entrypoints/human-paths-check.sh`).
# That command and the merge check judge a change record (one file, or the old + new path of one
# rename / copy) with the same `rec_exempt` / `rec_hits` in `_human_paths.sh` (`rec_verdict` on top
# for the command; a rename goes in as `--renamed <old> <new>`, never as two paths — PR #565 code
# review round 1), and the test cross-checks the command against real poll rounds for every list ×
# exemption × file-name combination, renames included; the doc command behind `<!--
# autopilot-human-paths:check:begin -->` is run verbatim. This is the reviewer reading code, not a
# daemon check: never describe it as a guarantee. The retrospective lessons file in use is not matched
# (GitHub#811): `rec_lessons` skips one change record when its status is exactly `modified`, it has no old
# path and its path is the lessons file the dispatch reads — picked on the PR's head commit by
# `autopilot_lessons_pick` in `_lib.sh` from the same candidate list as `find_project_prompt_file`
# (`project_prompt_rels`) with the same "first non-empty" rule. Added, removed, renamed or copied lessons files,
# candidates that are not the one picked and every other prompt file are matched as before; a candidate whose
# state cannot be read means no file is picked (matched as before, never let through). The check command takes the
# picked path as `--lessons <path>`. The change-history archive is not matched either (GitHub#849):
# `history_exempt` below decides which `history.md` records are a plain content edit of an archive next
# to an `AGENTS.md`, from local git only — name exactly `history.md`, GitHub record `modified` with no old
# path, the GitHub file list complete (count = `changed_files`, checked by the daemon) and its path set
# (new and old paths) equal to the local `git diff --raw --no-renames <merge-base> <head>`, that local
# diff saying `:100644 100644 … M` for the file, and a regular `AGENTS.md` in the same directory on the
# head commit. Anything unreadable = not exempt. `rec_history` skips the verified records; the daemon
# (`autopilot_history_check` in `_lib.sh`, for both the list and the `.github/` path) records the
# exempted files, the base commit and the merge-base as `AP_HIST_BASIS`, compared before the merge and
# before every hand-over write, and takes this round's verified files out of "controlled earlier"
# (`autopilot_paths_controlled`). The check command takes `--git <clone> <head> <base>` and calls the
# same function (without the GitHub half: it trusts the paths it is given). Tests:
# `tests/autopilot-history-archive.test.sh`
#
AUTOPILOT_HUMAN_PATHS_DEFAULT="/.github/ .husky/ .githooks/ /.pre-commit-config.yaml /lefthook.yml .claude/ .codex/ .agents/ .mcp.json .devcontainer/ .vscode/ package.json Makefile .envrc"

# 清单条目 → 正则。rules(spec; def)：[{raw, re} | {raw, bad}]
# is_test：这个路径算不算测试文件（GitHub#548，只此一份，文档 docs/operations*.md 同名一节列的就是这几条）：
#   文件名形如 <名字>.test.<扩展名> / <名字>.spec.<扩展名>（名字、扩展名都不能空，扩展名不含 . ），
#   或者路径里某一层目录叫 __tests__；但仓库根目录 .github/ 下的一律不算（GitHub 会运行那里任何名字的工作流）
# shellcheck disable=SC2016
AUTOPILOT_PATHS_JQ='
    def esc: explode | map([.] | implode | . as $c
        | if $c == "*" then "[^/]*"
          elif ([".", "^", "$", "+", "?", "(", ")", "[", "]", "{", "}", "|", "\\"] | index($c)) != null then "\\" + $c
          else $c end) | join("");
    def rule: . as $raw
        | startswith("/") as $rooted | endswith("/") as $dir
        | (if $rooted then .[1:] else . end | if $dir then .[:-1] else . end) as $core
        | ($core | split("/")) as $segs
        | if $core == "" then {raw: $raw, bad: "空条目"}
          elif ($segs | any(. == "")) then {raw: $raw, bad: "有空的一段"}
          elif ($segs | any(. == "." or . == "..")) then {raw: $raw, bad: "不能含 . 或 .. 段"}
          elif ($core | contains("**")) then {raw: $raw, bad: "不支持 **"}
          elif (($rooted | not) and ($segs | length) > 1) then {raw: $raw, bad: "中间含 / 的条目要以 / 开头"}
          else {raw: $raw, re: ((if $rooted then "^" else "(^|/)" end) + ($segs | map(esc) | join("/")) + (if $dir then "/" else "$" end))}
          end;
    def is_test:
        (startswith(".github/") | not)
        and ((split("/") | last | test("^.+\\.(test|spec)\\.[^./]+$"))
             or (split("/") | .[:-1] | any(.[]; . == "__tests__")));
    # status_known：GitHub 改动记录的改动类型是认识的词（只此一份：测试文件检查和 rec_complete 都用它）
    def status_known: (type == "string") and IN("added", "removed", "modified", "renamed", "copied", "changed", "unchanged");
    def test_rec_ok:
        .status as $st
        | ($st | status_known)
          and (if $st == "renamed" or $st == "copied"
               then ((.previous_filename | type) == "string" and .previous_filename != "")
               else true end);
    # files_ok：GitHub 改动文件列表（按页的数组）形状对：每页都是数组、每项都是带非空文件名的对象、旧路径有就是字符串。
    # 合并检查的每一步（认归档候选、核对归档、没配清单的 .github/ 筛选、配了清单的命中计算）都先过它，坏页绝不跳过
    # 每一项另外过 rec_complete（下面）：不完整的记录一律算读不全
    def files_ok: type == "array" and all(.[]; type == "array")
        and all(.[][]; type == "object" and (.filename | type) == "string" and .filename != ""
                        and ((has("status") | not) or (.status | type) == "string"));
    # rec_complete：这条记录说得清有没有旧路径。旧路径字段有就必须是非空字符串（null、false、数字、空串都不算）；改动
    #   类型是 renamed / copied 的必须带旧路径；改动类型有就必须是认识的词（status_known：空串、不认识的词说明不了有没有
    #   旧路径）；改动类型和旧路径都没有的，分不清是普通改动还是缺了旧路径的改名，也不算完整。GitHub 对别的改动不给旧路径字段，有改动类型、没有这个字段就是「没有旧路径」。
    #   不完整的记录不管新路径受不受控，一律算读不全：重试，连续读不到到上限才交人（交人说明不带授权段）——维护者在
    #   PR #855 复审第 6 轮选的 A；否则只认新路径会生成、接受只覆盖新路径的授权
    def rec_complete: ((has("previous_filename") | not)
                       or ((.previous_filename | type) == "string" and .previous_filename != ""))
        and (if has("status") then (.status | status_known) else has("previous_filename") end)
        and ((((.status == "renamed") or (.status == "copied")) | not) or has("previous_filename"));
    def rules($spec; $def):
        ([$spec | splits("[,\\s]+") | select(. != "")]
         | map(if . == "default" then ($def | splits("\\s+") | select(. != "")) else . end)
         | ["/.github/"] + . | unique) | map(rule);
    # 一条改动记录（{filename, previous_filename?}：GitHub 改动文件列表的一项，或验算命令拼出来的一项）的判定。
    # 合并检查和验算命令（human-paths-check.sh，GitHub#560）都只用下面这几个函数，不各写一份：
    #   rec_paths      新旧路径（旧路径只在改名 / 复制时有）
    #   rec_exempt     测试文件豁免开着、而且新旧路径都算测试文件 → 整条记录不拿去比清单
    #   rec_hits       新旧路径里命中清单的那些
    def rec_paths: [.filename, (.previous_filename // empty) | select(type == "string" and . != "")];
    def rec_exempt($ex): $ex == "on" and (rec_paths | all(is_test));
    def rec_hits($res): [rec_paths[] | select(. as $f | any($res[]; . as $re | $f | test($re)))];

    #   rec_lessons    这条是「只改了在用的复盘经验文件的内容」（GitHub#811）：$l 是派工读取规则在 PR 最新提交上
    #                  选中的那一份（空串 = 没有选中的），改动类型必须正好是 modified、没有旧路径——新建、删除、改名、
    #                  复制都会改变派工读哪一份，照常拿去比清单
    def rec_lessons($l): $l != "" and .status == "modified" and .filename == $l and ((.previous_filename // "") == "");
    #   rec_history    这条是「只改了变更历史归档的内容」（GitHub#849）：$h 是 history_exempt 核对通过的路径（JSON 数组），
    #                  改动类型必须正好是 modified、没有旧路径
    #   history_cand   要交给 history_exempt 核对的记录：文件名正好是 history.md、改动类型正好是 modified、没有旧路径
    def rec_history($h): .status == "modified" and ((.previous_filename // "") == "") and (.filename as $f | $h | index($f)) != null;
    def history_cand: type == "object" and .status == "modified" and (has("previous_filename") | not)
        and (.filename | type) == "string" and (.filename | split("/") | last) == "history.md";
    # 验算命令的结论：hit（拦）/ miss（不在清单里）/ exempt-hit（豁免掉了，关豁免就会拦）/ exempt-miss（豁免掉了，关了也不拦）/
    # lessons（在用的复盘经验文件，不比清单）/ history（核对通过的变更历史归档，不比清单）
    def rec_verdict($res; $ex; $l; $h):
        (rec_hits($res) | length > 0) as $m
        | if rec_exempt($ex) then (if $m then "exempt-hit" else "exempt-miss" end)
          elif rec_lessons($l) then "lessons"
          elif rec_history($h) then "history"
          elif $m then "hit" else "miss" end;
'

# 变更历史归档核对（GitHub#849）：哪些候选路径是「与 AGENTS.md 同目录的 history.md，只改了内容」。只读本机 git，
# 提交必须已在本机（daemon 先用 autopilot_grant_fetch 拉下来；验算命令由调用的人给本机仓库）。
#   <候选文件>      NUL 分隔的候选路径（history_cand 选出的）
#   <路径集合文件>  NUL 分隔的 GitHub 改动列表全部路径（新旧路径都算）；给了就要求和本机差异的路径集合完全相同，
#                   空串 = 不比（验算命令：它只知道调用的人给的路径）
# 结果在调用方的 shell 里：HX_OK = 核对通过的路径（JSON 数组，排序去重）；HX_MB = 用到的分叉点（算不出为空）。
# 读不到、对不上一律不放行：HX_OK 为 []。路径一律按 NUL 分隔、逐字节整串比较：名字里有换行、制表符也是一个路径
history_exempt() {   # <本机仓库目录> <PR 最新提交 H> <目标分支提交 B> <候选文件> [<路径集合文件>]
    local dir="$1" h="$2" b="$3" cf="$4" lf="${5:-}" d meta path c dn ag rec ok
    HX_OK='[]'; HX_MB=""
    [[ "$h" =~ ^[0-9a-f]{40}([0-9a-f]{24})?$ ]] && [[ "$b" =~ ^[0-9a-f]{40}([0-9a-f]{24})?$ ]] || return 0
    git -C "$dir" cat-file -e "$h^{commit}" 2>/dev/null && git -C "$dir" cat-file -e "$b^{commit}" 2>/dev/null || return 0
    HX_MB=$(git -C "$dir" merge-base "$h" "$b" 2>/dev/null) || HX_MB=""
    [[ "$HX_MB" =~ ^[0-9a-f]{40}([0-9a-f]{24})?$ ]] || { HX_MB=""; return 0; }
    d=$(mktemp -d 2>/dev/null) || return 0
    # 合并进去的就是 H 相对分叉点的这份改动；不认改名（一删一增），每条记录「元数据 NUL 路径 NUL」
    if ! git -C "$dir" diff --raw -z --no-renames --no-abbrev --no-ext-diff --ignore-submodules=none "$HX_MB" "$h" > "$d/raw" 2>/dev/null; then
        rm -rf "$d"; return 0
    fi
    : > "$d/paths"; : > "$d/plain"; : > "$d/ok"
    {
        while IFS= read -r -d '' meta; do
            IFS= read -r -d '' path || { : > "$d/broken"; break; }
            case "$meta" in :*) ;; *) : > "$d/broken"; break ;; esac
            printf '%s\0' "$path" >> "$d/paths"
            # 两端都是不可执行的普通文件、只改内容
            [[ "$meta" =~ ^:100644\ 100644\ [0-9a-f]+\ [0-9a-f]+\ M$ ]] && printf '%s\0' "$path" >> "$d/plain"
        done
    } < "$d/raw"
    if [ -e "$d/broken" ]; then rm -rf "$d"; return 0; fi
    if [ -n "$lf" ]; then
        LC_ALL=C sort -z -u "$d/paths" > "$d/a" 2>/dev/null && LC_ALL=C sort -z -u "$lf" > "$d/b" 2>/dev/null \
            && cmp -s "$d/a" "$d/b" || { rm -rf "$d"; return 0; }
    fi
    while IFS= read -r -d '' c; do
        [ "${c##*/}" = history.md ] || continue
        # 本机差异里这个路径是「只改内容的普通文件」（--no-renames 下同一路径只有一条）；整串比较，不经 grep 的模式
        hx_in_nul "$c" "$d/plain" || continue
        case "$c" in */*) dn="${c%/*}/" ;; *) dn="" ;; esac
        ag="${dn}AGENTS.md"
        git -C "$dir" --literal-pathspecs ls-tree -z "$h" -- "$ag" > "$d/ls" 2>/dev/null || continue
        rec=""; IFS= read -r -d '' rec < "$d/ls" || continue
        # 「<模式> <类型> <对象>\t<路径>」：路径完全相同、普通文件（可执行与否都算）
        [ "${rec#*$'\t'}" = "$ag" ] || continue
        case "${rec%%$'\t'*}" in "100644 blob "*|"100755 blob "*) ;; *) continue ;; esac
        # 每个路径单独从标准输入转成 JSON 字符串（不经命令行参数），最后合成一个数组
        printf '%s' "$c" | jq -Rs . >> "$d/ok" 2>/dev/null || { rm -rf "$d"; return 0; }
    done < "$cf"
    ok=$(jq -cs 'unique' "$d/ok" 2>/dev/null) || ok=""
    rm -rf "$d"
    printf '%s' "$ok" | jq -e 'type == "array" and all(.[]; type == "string")' >/dev/null 2>&1 || return 0
    HX_OK="$ok"
}
# NUL 分隔的文件里有没有和 <路径> 逐字节相同的一项。0 = 有
hx_in_nul() {   # <路径> <文件>
    local x
    while IFS= read -r -d '' x; do [ "$x" = "$1" ] && return 0; done < "$2"
    return 1
}

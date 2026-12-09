#!/usr/bin/env bash
# kind: e2e
# parts: 3
# 变更历史归档不拦托管合并 —— GitHub#849：与 AGENTS.md 同目录、名为 history.md、只改了内容的文件，不拿去和
# 「合并前必须人过目的文件」清单比（没配清单时也不算碰了 .github/）；新建、删除、改名、改权限 / 类型、读不全照旧拦。
#
# 跑法：bash tests/autopilot-history-archive.test.sh
# 依赖：bash、jq、python3、git。不碰网络：有状态的假 GitHub（tests/lib/fake_github.py）+ 本地裸仓库当 origin
# （PR 的 refs/pull/8/head 真的在里面），PR 的改动文件列表由真实 git 差异生成。每一轮都真的起 agent-poll.sh。
# 单独成一个文件（不并进 autopilot-human-paths.test.sh）：那边没有真实 git 仓库，这里每个场景都要拉提交、算差异；
# 授权那个测试文件已经要跑 3 分钟多，不再往里加。没碰 history.md 时和改动前逐字节一样，由
# autopilot-human-paths.test.sh 的【1】【10】（没配清单 / 开关关掉，对拍合并基点的脚本）和 tests/autopilot.test.sh 覆盖。
#
# 这块错了的方向都不报错：
#   · 新建 / 删除 / 改名 / 改权限 / 换成链接、同目录没有 AGENTS.md、名字大小写不对 被当成归档放行 → 少拦
#   · 列表读不全、和本机差异对不上、提交拉不到时照样放行 → 读不到被当成「核对通过」
#   · 混有别的受控文件时，交人说明和授权段里还列着 history.md → 维护者被要求审不用审的东西
#   · 判定之后、写之前目标分支推进了，仍按旧依据合并或交人
#   · 交过人的 PR 在资料补全后永远要授权（只改归档的 PR 永远合不了），或把同 PR 的别的受控文件一起放掉
#   · 验算命令和真实合并检查判得不一样
set -uo pipefail
# shellcheck source=lib/report.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/report.sh"
# shellcheck source=lib/parts.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/parts.sh"

TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(dirname "$TEST_DIR")"
SANDBOX=$(mktemp -d)
trap '[ -n "${KEEP_SANDBOX:-}" ] && echo "SANDBOX=$SANDBOX" || rm -rf "$SANDBOX"' EXIT
mkdir -p "$SANDBOX/bin" "$SANDBOX/home"
export HOME="$SANDBOX/home" TZ=UTC
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@x GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@x
unset CODING_AGENT_RELEASE_ROOT LABEL_AUTOPILOT DISPATCH_AUTOPILOT DISPATCH_AUTOPILOT_ISSUE DISPATCH_AUTOPILOT_PR \
      DISPATCH_AUTOPILOT_WHERE DISPATCH_PROMPT_KIND AUTOPILOT_HUMAN_PATHS AUTOPILOT_HUMAN_PATHS_DEFAULT
unset GH_TOKEN WRITE_GH_TOKEN GITHUB_TOKEN
export FAKE_GH_REPO="example/ap"

bash "$TEST_DIR/lib/fake_gh_client.sh" install "$SANDBOX/bin/gh" python3 "$TEST_DIR/lib/fake_github.py"
cat > "$SANDBOX/bin/tmux" <<'SH'
#!/usr/bin/env bash
case "$1" in has-session) exit 1 ;; ls|list-sessions) exit 1 ;; esac
exit 0
SH
chmod +x "$SANDBOX/bin/tmux"
# 拉 PR 提交失败注入（只管带 refs/pull/ 的 fetch，即 daemon 拉 PR 和目标分支的那一种）：
#   F_git_fetch 在 → 每次都失败；git_fetch_plan 每行一次（fail / ok），用完照常
REAL_GIT=$(command -v git)
cat > "$SANDBOX/bin/git" <<SH
#!/usr/bin/env bash
f=""; pr=""
for a in "\$@"; do case "\$a" in fetch) f=1 ;; refs/pull/*) pr=1 ;; esac; done
if [ -n "\$f" ] && [ -n "\$pr" ] && [ -n "\${FAKE_GH_DIR:-}" ]; then
    [ -e "\$FAKE_GH_DIR/F_git_fetch" ] && { echo "fatal: injected" >&2; exit 128; }
    if [ -s "\$FAKE_GH_DIR/git_fetch_plan" ]; then
        step=\$(head -n1 "\$FAKE_GH_DIR/git_fetch_plan"); sed -i 1d "\$FAKE_GH_DIR/git_fetch_plan"
        echo "\$step" >> "\$FAKE_GH_DIR/git_fetch_done"
        [ "\$step" = fail ] && { echo "fatal: injected" >&2; exit 128; }
    fi
fi
exec "$REAL_GIT" "\$@"
SH
chmod +x "$SANDBOX/bin/git"

# 筛选失败注入：F_jq_hist 在时，排除归档的那一次 jq（没配清单的 .github/ 筛选、配了清单的命中计算）失败退出；
# F_jq_cand 在时，认归档候选的那一次 jq 失败退出
REAL_JQ=$(command -v jq)
cat > "$SANDBOX/bin/jq" <<SH
#!/usr/bin/env bash
if [ -n "\${FAKE_GH_DIR:-}" ] && [ -e "\$FAKE_GH_DIR/F_jq_hist" ]; then
    for a in "\$@"; do case "\$a" in *'rec_history(\$h[0])'*|*'rec_history(\$hist[0])'*) echo "jq: injected" >&2; exit 5 ;; esac; done
fi
if [ -n "\${FAKE_GH_DIR:-}" ] && [ -e "\$FAKE_GH_DIR/F_jq_cand" ]; then
    for a in "\$@"; do case "\$a" in *'select(history_cand)'*) echo "jq: injected" >&2; exit 5 ;; esac; done
fi
exec "$REAL_JQ" "\$@"
SH
chmod +x "$SANDBOX/bin/jq"

pass=0; fail=0
chk() {
    if [ "$2" = "$3" ]; then echo "  ✅ $1"; pass=$((pass+1))
    else
        echo "  ❌ $1 (期望 [$3]，实得 [$2])"; fail=$((fail+1))
        if [ -n "${KEEP_SANDBOX:-}" ]; then cp "$W/state/poll.log" "$SANDBOX/fail-$fail.poll.log" 2>/dev/null; cp -r "$W/gh" "$SANDBOX/fail-$fail.gh" 2>/dev/null; fi
    fi
}
section() { echo "$1"; }

SCRIPTS="$REPO_DIR/scripts"
CHECK="$SCRIPTS/human-paths-check.sh"
W="$SANDBOX/run"
HM=.github/history.md
NLD=$'.github/we\nird'
ON='AUTOPILOT_HUMAN_PATHS="default"'

g() { git -C "$W/seed" "$@"; }
put() { mkdir -p "$W/seed/$(dirname "$1")"; printf '%s' "$2" > "$W/seed/$1"; }
commit() { g add -A >/dev/null; g commit -qm "$1" >/dev/null; g rev-parse HEAD; }
push_pr() { g push -qf origin "$1:refs/pull/8/head" >/dev/null 2>&1; }
push_main() { g push -qf origin "$1:refs/heads/main" >/dev/null 2>&1; }

# 假 GitHub 的改动文件列表：从 PR 分支相对分叉点的真实差异生成（认改名，和 GitHub 一样）。
# M / T（改内容、改权限、换类型）一律报成 modified —— 最坏情况：GitHub 不说权限变了，只能靠本机差异认出来
gh_files() {   # <提交>
    local mb; mb=$(g merge-base "$1" main)
    g diff --raw -z -M --no-abbrev "$mb" "$1" | python3 -c '
import json, sys
parts = sys.stdin.buffer.read().split(b"\0")
out, i = [], 0
while i < len(parts) and parts[i]:
    meta = parts[i].decode().split(); st = meta[4][0]; i += 1
    if st in "RC":
        old, new = parts[i].decode(), parts[i + 1].decode(); i += 2
        out.append({"filename": new, "previous_filename": old, "status": "renamed" if st == "R" else "copied", "additions": 1, "deletions": 1})
    else:
        p = parts[i].decode(); i += 1
        out.append({"filename": p, "status": {"A": "added", "D": "removed"}.get(st, "modified"), "additions": 1, "deletions": 1})
print(json.dumps(out))'
}
files() { jset files.json '.["8"] = $f' --argjson f "$1"; jset items.json '.["8"].changed_files = ($f | length)' --argjson f "$1"; }
pr_to() {   # <提交>：PR 指到这个提交（推上去、详情 / 列表 / 复审记录都跟上）
    push_pr "$1"
    jset items.json '.["8"].head.sha = $h' --arg h "$1"
    files "$(gh_files "$1")"
    reviewed "$1"
}

fresh() {   # [额外配置行…]：main 上有各种 AGENTS.md / history.md；PR 分支先不改任何东西
    rm -rf "$W"; mkdir -p "$W/state" "$W/wt" "$W/gh"
    git init -q --bare "$W/origin.git"
    git init -q -b main "$W/seed"; g remote add origin "$W/origin.git"
    put README.md hi
    put .github/AGENTS.md "规则"; put "$HM" "旧1"$'\n'; put .github/workflows/ci.yml "jobs: {}"
    put .github/x/AGENTS.md "x 规则"                       # x 下没有 history.md（新建用）
    put .github/sub/history.md "sub"$'\n'                    # sub 下没有 AGENTS.md
    put .github/History.md "大写"$'\n'
    put .agents/AGENTS.md "a 规则"; put .agents/history.md "a 旧"$'\n'
    put "$NLD/AGENTS.md" "换行目录规则"; put "$NLD/history.md" "nl 旧"$'\n'   # 目录名里有换行
    M0=$(commit init); push_main "$M0"
    g checkout -qb pr
    git clone -q "$W/origin.git" "$W/project" 2>/dev/null
    GD="$W/gh"; export FAKE_GH_DIR="$GD"; CALLS="$GD/calls.log"; STATE="$W/state/state.json"
    CONF="$W/cavil-loop.config"
    cat > "$CONF" <<CONF
REPO="example/ap"
PROJECT_ROOT="$W/project"
WORKTREE_BASE="$W/wt"
STATE_DIR="$W/state"
TMUX_PREFIX="aptest"
BRANCH_PREFIX="feature/issue-"
SESSION_NAME_PREFIX="issue"
LABEL_PENDING_AGENT="pending/agent"
LABEL_PENDING_HUMAN="pending/human"
LABEL_PENDING_BLOCKED=""
LABEL_PENDING_LATER=""
ENABLE_ROUND_LOG=""
LABEL_AGENT_DOING="doing/agent"
LABEL_PENDING_REVIEW="pending/review"
LABEL_AUTOPILOT="autopilot"
POST_MERGE_RETROSPECTIVE=false
AUTO_CLEANUP_ON_MERGE=false
PENDING_HUMAN_CONFLICT_CHECK=false
POLL_BACKOFF_LADDER=""
PRICE_AUTO_FETCH=0
MAX_CONCURRENT_WORKERS=0
AUTOPILOT_UNKNOWN_MAX=3
PATH="$SANDBOX/bin:\$PATH"
GH_TOKEN="fake-token-for-test"
CONF
    local l; for l in "$@"; do printf '%s\n' "$l" >> "$CONF"; done
    echo '{}' > "$GD/items.json"; echo '{}' > "$GD/labels.json"; echo '{}' > "$GD/events.json"
    echo '{}' > "$GD/comments.json"; echo '{"maint":"admin"}' > "$GD/perms.json"
    echo '{}' > "$GD/checks.json"; echo '{}' > "$GD/files.json"; echo '{}' > "$GD/trees.json"; echo loop-bot > "$GD/me"
    T=1000; setnow
    jset items.json '.["7"] = {kind:"issue", state:"open", title:"t", body:"需求", user:{login:"maint"}, updated_at:"2026-01-01T00:00:00Z"}'
    jset labels.json '.["7"] = ["autopilot","pending/PR"]'
    ev 7 labeled autopilot maint 1
    jset items.json '.["8"] = {kind:"pr", state:"open", merged:false, draft:false, title:"t", body:"做了 X。\n\nRefs #7",
            user:{login:"loop-bot"}, updated_at:"2026-01-01T00:00:00Z", created_at:"2025-12-01T00:00:00Z",
            head:{sha:$b, ref:"feature/issue-7", repo:{full_name:"example/ap"}}, base:{ref:"main", sha:$b},
            mergeable:true, mergeable_state:"clean"}' --arg b "$M0"
    jset labels.json '.["8"] = ["pending/merge","autopilot"]'
    ev 8 labeled autopilot loop-bot 2
    ev 8 labeled pending/merge loop-bot 3
}
ts() { jq -nr --argjson s "$1" '1772323200 + $s | strftime("%Y-%m-%dT%H:%M:%SZ")'; }
setnow() { ts "$T" > "$GD/now"; }
jset() { local f="$GD/$1" e="$2"; shift 2; jq "$@" "$e" "$f" > "$f.tmp" && mv "$f.tmp" "$f"; }
ev() {   # <n> <labeled|unlabeled> <标签> <操作人> [秒]
    jset events.json '.[$n] = ((.[$n] // []) + [{event:$e, label:{name:$l}, actor:{login:$a, type:"User"}, created_at:$c}])' \
        --arg n "$1" --arg e "$2" --arg l "$3" --arg a "$4" --arg c "$(ts "${5:-$T}")"
}
lab() { jset labels.json '.[$n] = (((.[$n] // []) + $add) - $del | unique)' --arg n "$1" --argjson add "$2" --argjson del "$3"; }
reviewed() {
    [ -f "$STATE" ] || echo '{}' > "$STATE"
    jq --arg h "$1" '.autopilot.prs["8"] = {reviewed_head:$h, reviewed_at:"2026-01-01T00:00:00Z", reviewed_base:"main"}' \
        "$STATE" > "$STATE.tmp" && mv "$STATE.tmp" "$STATE"
    jset comments.json '.["8"] = ((.["8"] // []) + [{id:(900 + ((.["8"] // []) | length)), user:{login:"loop-bot"}, created_at:"2026-02-01T00:00:00Z",
            body:("## ✅ 复审通过\n\n<!-- autopilot-review-pass head=" + $h + " passed=12 failed=0 -->")}])' --arg h "$1"
}
reply() { jset comments.json '.["8"] += [{id:(2000 + (.["8"] | length)), body:$b, user:{login:"maint", type:"User"}, created_at:$c,
            updated_at:$c, html_url:"https://github.com/example/ap/pull/8#issuecomment-1"}]' --arg b "$1" --arg c "$(ts "$2")"; }
requeue() {   # <秒>：人把 pending/human 换成 pending/merge
    ev 8 labeled pending/merge maint "$1"; ev 8 unlabeled pending/human maint "$1"
    lab 8 '["pending/merge"]' '["pending/human"]'
}
tick() { : > "$CALLS"; T=$((T + 60)); setnow; env CODING_AGENT_CONFIG="$CONF" bash "$SCRIPTS/agent-poll.sh" >/dev/null 2>&1; }
n_calls() { grep -cE -- "$1" "$CALLS" 2>/dev/null || true; }
writes() { n_calls '^gh api -X (POST|PUT|DELETE|PATCH) '; }
merged() { jq -r '.["8"].merged' "$GD/items.json"; }
labels_of() { jq -r '(.["8"] // []) | sort | join(",")' "$GD/labels.json"; }
has_label() { case ",$(labels_of)," in *",$1,"*) echo yes ;; *) echo no ;; esac; }
bodies() { jq -r '(.["8"] // [])[].body' "$GD/comments.json"; }
comments_with() { bodies | grep -cF -- "$1" || true; }
n_handovers() { comments_with 'cavil-loop:autopilot-handover'; }
n_offers() { comments_with 'cavil-loop:auth-offer'; }
last_code() { bodies | grep -oE 'auth-offer pr=8 code=[A-Z0-9]{6}' | tail -1 | sed 's/.*code=//'; }
# 最近一份交人说明里记下的受控文件（paths-handover 标记，URL 编码、逗号分隔）
handed_files() { bodies | grep -oE 'paths-handover pr=8 files=[^ ]*' | tail -1 | sed 's/.*files=//'; }
offer_files() { bodies | grep -oE 'auth-offer pr=8 [^>]* files=[^ ]*' | tail -1 | sed 's/.*files=//'; }
enc() { jq -rn --arg f "$1" '$f | @uri'; }
handed() { echo "$(has_label pending/human)/$(has_label pending/merge)/$(merged)"; }
unknown_n() { jq -r '.autopilot.prs["8"].unknown // 0' "$STATE" 2>/dev/null; }

# PR 分支上的各种改动（每个场景一个函数）
s_add() { put .github/x/history.md "新"$'\n'; }
s_del() { g rm -q "$HM"; }
s_ren() { g mv .github/sub/history.md .github/x/history.md; }
s_mode() { chmod +x "$W/seed/$HM"; }
s_both() { put "$HM" "旧1"$'\n'"旧2"$'\n'; chmod +x "$W/seed/$HM"; }
s_link() { rm "$W/seed/$HM"; ln -s AGENTS.md "$W/seed/$HM"; }
s_noag() { put .github/sub/history.md "sub"$'\n'"新"$'\n'; }
s_case() { put .github/History.md "大写"$'\n'"新"$'\n'; }
edit_hm() { put "$HM" "旧1"$'\n'"旧2"$'\n'; pr_to "$(commit 挪一条)"; }
s_edit() { put "$HM" "旧1"$'\n'"旧2"$'\n'; }

if part_on 1; then
# ─────────────────────────────────────────────────────────────────────────
section "【1】只改了与 AGENTS.md 同目录的 history.md 的内容 → 照常合并（没配清单 / 配了清单）"
for mode in off list; do
    if [ "$mode" = list ]; then fresh "$ON"; else fresh; fi
    put "$HM" "旧1"$'\n'"旧2"$'\n'; pr_to "$(commit 挪一条变更历史)"
    tick
    chk "$mode：只改 .github/history.md → 发出合并请求、没有交人" "$(merged)/$(n_handovers)" "true/0"
done
fresh "$ON"
put .agents/history.md "a 旧"$'\n'"a 新"$'\n'; pr_to "$(commit 挪一条)"
tick
chk "配了 default 清单：.agents/history.md 同样放行" "$(merged)/$(n_handovers)" "true/0"

# ─────────────────────────────────────────────────────────────────────────
section "【2】同时改了 .github/AGENTS.md → 交人，说明和授权段里只有 AGENTS.md"
for mode in off list; do
    if [ "$mode" = list ]; then fresh "$ON"; else fresh; fi
    put .github/AGENTS.md "规则 v2"; put "$HM" "旧1"$'\n'"旧2"$'\n'; pr_to "$(commit 改规则)"
    tick
    chk "$mode：交人" "$(handed)" "yes/no/false"
    chk "$mode：交人记下的受控文件只有 AGENTS.md" "$(handed_files)" "$(enc .github/AGENTS.md)"
    chk "$mode：授权段的受控改动只有 AGENTS.md" "$(offer_files)/$(comments_with "- \`$HM\`")" "$(enc .github/AGENTS.md)/0"
done
chk "list：交人原因只点名 AGENTS.md" "$(comments_with '改动碰了合并前需人过目的文件：`.github/AGENTS.md`。')" 1

# ─────────────────────────────────────────────────────────────────────────
section "【3】不是「只改归档内容」→ 照旧交人，点名那个文件（两种配置各一遍）"
blocked() {   # <说明> <点名的文件> <改动命令…>
    local what="$1" name="$2" mode; shift 2
    for mode in off list; do
        if [ "$mode" = list ]; then fresh "$ON"; else fresh; fi
        "$@"; pr_to "$(commit "$what")"
        tick
        chk "$mode：$what → 交人" "$(handed)" "yes/no/false"
        chk "$mode：$what → 交人记下的受控文件里有 $name" "$(handed_files | tr ',' '\n' | grep -cxF "$(enc "$name")")" 1
    done
}
blocked "新建 history.md" .github/x/history.md s_add
blocked "删除 history.md" "$HM" s_del
blocked "改名成 history.md" .github/x/history.md s_ren
blocked "只改权限" "$HM" s_mode
blocked "改内容同时改成可执行" "$HM" s_both
blocked "换成链接" "$HM" s_link
blocked "同目录没有 AGENTS.md" .github/sub/history.md s_noag
blocked "文件名是 History.md" .github/History.md s_case
s_fetch() { put "$HM" "旧1"$'\n'"旧2"$'\n'; : > "$GD/F_git_fetch"; }
blocked "拉不到 PR 提交" "$HM" s_fetch
chk "  → 拉不到时日志写明归档这轮不放行" "$([ "$(grep -c '变更历史归档这轮不放行' "$W/state/poll.log")" -ge 1 ] && echo yes)" yes

fi

if part_on 2; then
# ─────────────────────────────────────────────────────────────────────────
section "【4】读不全：照「读不全时怎么处理」那张表逐格、跨轮"

# ① GitHub 列表缺页（条数 ≠ 自报数）
fresh "$ON" 'AUTOPILOT_UNKNOWN_MAX=2'; edit_hm; jset items.json '.["8"].changed_files = 2'
tick
chk "① list：当轮零写入、读不到计数 1" "$(writes)/$(unknown_n)/$(merged)" "0/1/false"
tick
chk "① list：连续读不到到上限 → 交人，原因是连续读不到，不带授权段" \
    "$(handed)/$(comments_with '连续 2 轮读不到')/$(n_offers)" "yes/no/false/1/0"
fresh; edit_hm; jset items.json '.["8"].changed_files = 2'
tick
chk "① off：例外不生效 → 当轮交人、点名 history.md、带授权段" \
    "$(handed)/$(handed_files)/$(n_offers)/$(offer_files)" "yes/no/false/$(enc "$HM")/1/$(enc "$HM")"
fresh "$ON"; edit_hm; jset items.json '.["8"].changed_files = 2'
tick
chk "① list 缺页、计数未到上限" "$(writes)/$(unknown_n)" "0/1"
jset items.json '.["8"].changed_files = 1'
tick
chk "① list：没交过人、缺页恢复的那一轮 → 发出合并请求" "$(merged)" true

# ② 条数对，但和本机差异的名单不一致（GitHub 多报了一个本机差异里没有的文件）
for mode in off list; do
    if [ "$mode" = list ]; then fresh "$ON"; else fresh; fi
    edit_hm
    files "$(jq -c '.["8"] + [{filename:"docs/x.md", status:"modified", additions:1, deletions:1}]' "$GD/files.json")"
    tick
    chk "② $mode：名单对不上 → 当轮交人、点名 history.md、带授权段" \
        "$(handed)/$(handed_files)/$(n_offers)" "yes/no/false/$(enc "$HM")/1"
done

# ③ 提交持续拉不到 → 交人说明不带授权段，受控文件标记里有 history.md；⑤ 资料补全后重新入队
for mode in off list; do
    if [ "$mode" = list ]; then fresh "$ON"; else fresh; fi
    edit_hm; : > "$GD/F_git_fetch"
    tick
    chk "③ $mode：发出交人说明、翻 pending/human、没有授权段" "$(n_handovers)/$(handed)/$(n_offers)" "1/yes/no/false/0"
    chk "③ $mode：受控文件标记里有 history.md" "$(handed_files)" "$(enc "$HM")"
    T=$((T + 5)); requeue "$T"
    tick
    chk "⑤c $mode：资料仍缺时重新入队 → 再次交人" "$(n_handovers)/$(handed)" "2/yes/no/false"
    rm -f "$GD/F_git_fetch"
    T=$((T + 5)); requeue "$T"
    tick
    chk "⑤a $mode：补全后重新入队（PR 只改归档）→ 发出合并请求" "$(merged)/$(n_handovers)" "true/2"
done

# ⑤b PR 同时改了 .github/AGENTS.md，两者都交过人；补全后重新入队、没有授权 → 再交人，只列 AGENTS.md；授权后合并
for mode in off list; do
    if [ "$mode" = list ]; then fresh "$ON"; else fresh; fi
    put .github/AGENTS.md "规则 v2"; edit_hm; : > "$GD/F_git_fetch"
    tick
    chk "⑤b $mode：拉不到时两个都交过人" "$(handed_files)" "$(enc .github/AGENTS.md),$(enc "$HM")"
    rm -f "$GD/F_git_fetch"; T=$((T + 5)); requeue "$T"
    tick
    chk "⑤b $mode：补全后重新入队 → 再交人，受控文件和授权段只有 AGENTS.md" \
        "$(handed)/$(handed_files)/$(offer_files)" "yes/no/false/$(enc .github/AGENTS.md)/$(enc .github/AGENTS.md)"
    C=$(last_code); reply "授权自动合并 $C" $((T + 1)); requeue $((T + 2))
    T=$((T + 5)); tick
    chk "⑤b $mode：按说明回复授权、重新入队 → 合并" "$(merged)" true
done

# ④ 判定时拉不到、准备交人时又拉到了。一轮里拉 PR 提交的顺序：判定 → 生成授权段 → 写前重判（每次一回）
for mode in off list; do
    if [ "$mode" = list ]; then fresh "$ON"; else fresh; fi
    edit_hm; printf 'fail\nok\nok\n' > "$GD/git_fetch_plan"
    tick
    chk "④a $mode：重判时归档已核对通过 → 当轮零写入、标签不变" "$(writes)/$(labels_of)" "0/autopilot,pending/merge"
    : > "$GD/git_fetch_plan"
    tick
    chk "④a $mode：下一轮按新结果 → 发出合并请求" "$(merged)" true

    if [ "$mode" = list ]; then fresh "$ON"; else fresh; fi
    edit_hm; printf 'fail\nok\nfail\nfail\nfail\nfail\n' > "$GD/git_fetch_plan"
    tick
    chk "④b $mode：重判仍拉不到、依据不变、授权段生成出来了 → 带授权段的说明" "$(handed)/$(n_offers)/$(offer_files)" "yes/no/false/1/$(enc "$HM")"

    if [ "$mode" = list ]; then fresh "$ON"; else fresh; fi
    edit_hm; printf 'fail\nfail\nfail\nfail\nfail\nfail\n' > "$GD/git_fetch_plan"
    tick
    chk "④c $mode：重判仍拉不到、授权段也生成不出 → 普通说明，没有授权段" "$(handed)/$(n_handovers)/$(n_offers)" "yes/no/false/1/0"
done

fi

if part_on 3; then
# ─────────────────────────────────────────────────────────────────────────
section "【5】判定依据变了（目标分支前进）→ 本轮不写，下一轮重判"
advance_main_hook() {   # <钩子文件>：主干前进一个无关提交，PR 详情的目标分支提交跟上
    g checkout -q main; M1=$(put README.md "hi $RANDOM"; commit 主干前进); g checkout -q pr
    printf 'cd %q && git -C %q push -qf origin %s:refs/heads/main >/dev/null 2>&1; jq %q items.json > i.tmp && mv i.tmp items.json\n' \
        "$GD" "$W/seed" "$M1" '.["8"].base.sha = "'"$M1"'"' > "$1"
}
for mode in off list; do
    # 先跑一轮基线：数出合并请求之前最后一次读 PR 详情（合并前复判那一次）是这一轮的第几次读
    if [ "$mode" = list ]; then fresh "$ON"; else fresh; fi
    edit_hm; tick
    merged_once=$(merged)
    n_read=$(awk '/^gh api -X PUT [^ ]*\/pulls\/8\/merge/ {print c + 0; exit} $0 == "gh api repos/example/ap/pulls/8" {c++}' "$CALLS")
    chk "$mode：基线一轮能合并（合并前复判是第 $n_read 次读 PR 详情）" "$merged_once/$([ "${n_read:-0}" -ge 2 ] && echo ok)" true/ok
    # 重来：在合并前复判读详情之前推进主干
    if [ "$mode" = list ]; then fresh "$ON"; else fresh; fi
    edit_hm
    advance_main_hook "$GD/hook_pulls_8_$n_read"
    tick
    chk "$mode：两次许可之间目标分支前进（分叉点变了）→ 本轮不发合并请求" "$(merged)/$(n_calls '^gh api -X PUT [^ ]*/pulls/8/merge')" "false/0"
    chk "  → 日志写明判定之后有变化" "$(grep -c '判定之后有变化' "$W/state/poll.log")" 1
    tick
    chk "$mode：下一轮重判后合并" "$(merged)" true
done

# 交人前目标分支前进、命中文件名不变：带授权段、授权段生成失败只发普通说明两种
for offer in yes no; do
    for mode in off list; do
        if [ "$mode" = list ]; then fresh "$ON"; else fresh; fi
        put .github/AGENTS.md "规则 v2"; edit_hm
        # 交人函数里读已有评论（这一轮第 2 次读评论）之后生成授权段、再重判：这次读之前推进主干
        advance_main_hook "$GD/hook_issues_8_comments_2"
        [ "$offer" = no ] && printf 'ok\nfail\n' > "$GD/git_fetch_plan"
        tick
        chk "授权段=$offer $mode：交人前依据变了 → 不发说明、不翻标签" "$(n_handovers)/$(labels_of)" "0/autopilot,pending/merge"
        : > "$GD/git_fetch_plan"
        tick
        chk "授权段=$offer $mode：依据稳定后的下一轮正常交人（只点名 AGENTS.md）" "$(handed)/$(handed_files)" "yes/no/false/$(enc .github/AGENTS.md)"
    done
done

# ─────────────────────────────────────────────────────────────────────────
section "【6】验算命令（--git）和真实合并检查对拍：同一个仓库、同一份改动"
# 命令的结论（拦 / 不拦）对两种配置下真实轮询的结论（交人 / 合并）
pair() {   # <说明> <改动函数> <要验算的路径> [no-fetch]
    local what="$1" fn="$2" path="$3" nf="${4:-}" mode real cmd spec h
    for mode in off list; do
        if [ "$mode" = list ]; then fresh "$ON"; spec="default"; else fresh; spec=""; fi
        "$fn"; h=$(commit "$what"); pr_to "$h"
        if [ -n "$nf" ]; then
            # 拉不到提交：命令那边是本机仓库里没有这个提交（project 是 PR 之前的克隆）
            : > "$GD/F_git_fetch"
            cmd=$(bash "$CHECK" --spec "$spec" --exempt-tests on "$path" --git "$W/project" "$h" "$M0" 2>/dev/null; echo "rc=$?")
        else
            cmd=$(bash "$CHECK" --spec "$spec" --exempt-tests on "$path" --git "$W/seed" "$h" "$M0" 2>/dev/null | cut -f1)
        fi
        tick
        case "$(merged)/$(has_label pending/human)" in true/no) real="不拦" ;; false/yes) real="拦" ;; *) real="?" ;; esac
        [ -n "$nf" ] && case "$cmd" in *rc=2) cmd="拦" ;; esac
        chk "$what（$mode）：命令和真实轮询一致" "$cmd" "$real"
    done
}
pair "只改内容" s_edit "$HM"
pair "只改权限" s_mode "$HM"
pair "同目录没有 AGENTS.md" s_noag .github/sub/history.md
pair "换成链接" s_link "$HM"
pair "拉不到提交" s_edit "$HM" no-fetch
# 混有别的受控文件：命令逐项的结论 = 交人说明里的受控文件清单
for mode in off list; do
    if [ "$mode" = list ]; then fresh "$ON"; spec="default"; else fresh; spec=""; fi
    put .github/AGENTS.md "规则 v2"; s_edit; h=$(commit 混合); pr_to "$h"
    cmd=$(bash "$CHECK" --spec "$spec" --exempt-tests on .github/AGENTS.md "$HM" --git "$W/seed" "$h" "$M0" 2>/dev/null | awk -F'\t' '$1 == "拦" {print $2}')
    tick
    chk "混合（$mode）：命令拦下的 = 交人说明的受控文件" "$(enc "$cmd")" "$(handed_files)"
done
chk "不给 --git：history.md 照常比清单（拦）" "$(bash "$CHECK" --spec '' --exempt-tests on "$HM" | cut -f1)" "拦"
chk "--git 给的提交不在仓库里 → 用法错误（退出码 2）" "$(bash "$CHECK" --spec '' --exempt-tests on "$HM" --git "$W/seed" 0000000000000000000000000000000000000000 "$M0" >/dev/null 2>&1; echo $?)" 2


# ─────────────────────────────────────────────────────────────────────────
section "【7】排除归档的那一步筛选失败 → 判不了：不合并、不交人、不记空的受控范围；恢复后照常"
for mode in off list; do
    if [ "$mode" = list ]; then fresh "$ON"; else fresh; fi
    edit_hm; : > "$GD/F_jq_hist"
    tick
    chk "$mode 只改归档：筛选失败 → 不发合并请求、零写入、读不到计数 1" "$(merged)/$(writes)/$(unknown_n)" "false/0/1"
    rm -f "$GD/F_jq_hist"; tick
    chk "$mode 只改归档：恢复后 → 发出合并请求" "$(merged)" true

    if [ "$mode" = list ]; then fresh "$ON"; else fresh; fi
    put .github/AGENTS.md "规则 v2"; edit_hm; : > "$GD/F_jq_hist"
    tick
    chk "$mode 混合：筛选失败 → 不合并、零写入（没有空受控范围的交人说明）" "$(merged)/$(writes)/$(n_handovers)" "false/0/0"
    rm -f "$GD/F_jq_hist"; tick
    chk "$mode 混合：恢复后 → 交人，受控文件只有 AGENTS.md" "$(handed)/$(handed_files)" "yes/no/false/$(enc .github/AGENTS.md)"
done

# 归档核对不了（提交拉不到）时同样走这一支：后面的筛选再失败，也不能当成没碰（第 2 轮复审问题 1）
for mode in off list; do
    if [ "$mode" = list ]; then fresh "$ON"; else fresh; fi
    put .github/AGENTS.md "规则 v2"; edit_hm; : > "$GD/F_git_fetch"; : > "$GD/F_jq_hist"
    tick
    chk "$mode 混合、拉不到提交：筛选失败 → 不合并、零写入、读不到计数 1" "$(merged)/$(writes)/$(n_handovers)/$(unknown_n)" "false/0/0/1"
    rm -f "$GD/F_jq_hist"; tick
    chk "$mode 混合、拉不到提交：筛选恢复 → 交人，两个文件都受控" "$(handed)/$(handed_files)" "yes/no/false/$(enc .github/AGENTS.md),$(enc "$HM")"

    if [ "$mode" = list ]; then fresh "$ON"; else fresh; fi
    edit_hm; : > "$GD/F_git_fetch"; : > "$GD/F_jq_hist"
    tick
    chk "$mode 只改归档、拉不到提交：筛选失败 → 不合并、零写入" "$(merged)/$(writes)/$(unknown_n)" "false/0/1"
    rm -f "$GD/F_jq_hist"; rm -f "$GD/F_git_fetch"; tick
    chk "$mode 只改归档：两样都恢复 → 发出合并请求" "$(merged)" true
done

# 更早的一步：认归档候选本身跑不成（第 3 轮复审问题 1），以及没有候选的 PR 筛选跑不成
for mode in off list; do
    if [ "$mode" = list ]; then fresh "$ON"; else fresh; fi
    put .github/AGENTS.md "规则 v2"; edit_hm; : > "$GD/F_jq_cand"; : > "$GD/F_jq_hist"
    tick
    chk "$mode 混合：认候选失败（筛选也失败）→ 不合并、零写入、读不到计数 1" "$(merged)/$(writes)/$(n_handovers)/$(unknown_n)" "false/0/0/1"
    rm -f "$GD/F_jq_hist"; tick
    chk "$mode 混合：只剩认候选失败 → 仍不合并、零写入、读不到计数 2" "$(merged)/$(writes)/$(unknown_n)" "false/0/2"
    rm -f "$GD/F_jq_cand"; tick
    chk "$mode 混合：恢复后 → 交人，受控文件只有 AGENTS.md" "$(handed)/$(handed_files)" "yes/no/false/$(enc .github/AGENTS.md)"

    if [ "$mode" = list ]; then fresh "$ON"; else fresh; fi
    put .github/workflows/ci.yml "jobs: {x: 1}"; h=$(commit 改工作流); pr_to "$h"; : > "$GD/F_jq_hist"
    tick
    chk "$mode 没有归档候选、只改 .github/ 工作流：筛选失败 → 不合并、零写入、读不到计数 1" "$(merged)/$(writes)/$(unknown_n)" "false/0/1"
    rm -f "$GD/F_jq_hist"; tick
    chk "$mode 没有归档候选：恢复后 → 交人，受控文件是那个工作流" "$(handed)/$(handed_files)" "yes/no/false/$(enc .github/workflows/ci.yml)"
done

# 文件列表有一页是空值 / 形状不对（第 4 轮复审问题 1）：不能跳过坏页、只看剩下的页
badpage() {   # <模式 off|list> <坏页 JSON>
    if [ "$1" = list ]; then fresh "$ON"; else fresh; fi
    put .github/AGENTS.md "规则 v2"; edit_hm
    printf '[[{"filename":"docs/x.md","status":"modified"}],%s]' "$2" > "$GD/raw_pulls_8_files"
    tick
    chk "$1 有一页是 $2：不合并、零写入、读不到计数 1" "$(merged)/$(writes)/$(unknown_n)" "false/0/1"
    rm -f "$GD/raw_pulls_8_files"; tick
    chk "$1 有一页是 $2：恢复后 → 交人，受控文件只有 AGENTS.md" "$(handed)/$(handed_files)" "yes/no/false/$(enc .github/AGENTS.md)"
}
badpage off null
badpage off '{"oops":1}'
badpage list null
# 改名 / 复制记录的旧路径读不全（第 5 轮复审问题 1）：把 .github/ 下的文件挪出去，GitHub 记录只给了新路径
badprev() {   # <模式> <说明> <jq：改坏那条改名记录>
    if [ "$1" = list ]; then fresh "$ON"; else fresh; fi
    g mv .github/workflows/ci.yml ci.yml; pr_to "$(commit 挪出工作流)"
    good=$(jq -c '.["8"]' "$GD/files.json")
    chk "$1 $2：真实差异确实是一条带旧路径的改名" "$(printf '%s' "$good" | jq -r '.[0] | "\(.status) \(.previous_filename)"')" "renamed .github/workflows/ci.yml"
    files "$(printf '%s' "$good" | jq -c "map($3)")"
    tick
    chk "$1 $2：不合并、零写入、读不到计数 1" "$(merged)/$(writes)/$(unknown_n)" "false/0/1"
    files "$good"; tick
    chk "$1 $2：恢复完整记录后 → 交人，受控文件是旧路径" "$(handed)/$(handed_files)" "yes/no/false/$(enc .github/workflows/ci.yml)"
}
badprev off "旧路径缺失" 'del(.previous_filename)'
badprev off "旧路径是 false" '.previous_filename = false'
badprev off "旧路径是空串" '.previous_filename = ""'
badprev list "旧路径缺失" 'del(.previous_filename)'
# 新路径本身就受控、旧路径缺了：也先重试，连续读不到到上限才交人，交人说明不带授权段——不会生成或接受只覆盖新路径的
# 授权（PR #855 复审第 6 轮，维护者选 A）
for mode in off list; do
    if [ "$mode" = list ]; then fresh "$ON" 'AUTOPILOT_UNKNOWN_MAX=2'; else fresh 'AUTOPILOT_UNKNOWN_MAX=2'; fi
    g mv .github/workflows/ci.yml .github/ci2.yml; pr_to "$(commit 在 .github 里挪)"
    good=$(jq -c '.["8"]' "$GD/files.json")
    files "$(printf '%s' "$good" | jq -c 'map(del(.previous_filename))')"
    tick
    chk "$mode 新旧路径都在 .github/、缺旧路径 → 先不交人：零写入、读不到计数 1" "$(writes)/$(unknown_n)/$(n_handovers)" "0/1/0"
    tick
    chk "$mode 连续读不到到上限 → 交人，原因是连续读不到，没有授权段" \
        "$(handed)/$(comments_with '连续 2 轮读不到')/$(n_offers)" "yes/no/false/1/0"
    files "$good"; T=$((T + 5)); requeue "$T"; tick
    chk "$mode 资料补全、重新入队 → 再交人，授权段列出新旧两个路径" \
        "$(handed)/$(offer_files)" "yes/no/false/$(enc .github/ci2.yml),$(enc .github/workflows/ci.yml)"
done
# 改动类型是空串或不认识的词、又没有旧路径（第 1 轮复审，重新入队后）：说不清是不是改名 → 先重试，到上限交人不带授权段，
# 恢复后按完整记录判
badstatus() {   # <模式> <改动类型>
    if [ "$1" = list ]; then fresh "$ON" 'AUTOPILOT_UNKNOWN_MAX=2'; else fresh 'AUTOPILOT_UNKNOWN_MAX=2'; fi
    g mv .github/workflows/ci.yml ci.yml; pr_to "$(commit 挪出工作流)"
    printf '[[{"filename":"ci.yml","status":"%s"}]]' "$2" > "$GD/raw_pulls_8_files"
    tick
    chk "$1 改动类型「$2」、没有旧路径 → 不合并、零写入、读不到计数 1" "$(merged)/$(writes)/$(unknown_n)" "false/0/1"
    tick
    chk "$1 改动类型「$2」：连续读不到到上限 → 交人、没有授权段" "$(handed)/$(comments_with '连续 2 轮读不到')/$(n_offers)" "yes/no/false/1/0"
    rm -f "$GD/raw_pulls_8_files"; T=$((T + 5)); requeue "$T"; tick
    chk "$1 改动类型「$2」：恢复完整记录、重新入队 → 交人，受控文件是旧路径" "$(handed)/$(handed_files)" "yes/no/false/$(enc .github/workflows/ci.yml)"
}
badstatus off ""
badstatus off unknown
badstatus list ""
badstatus list unknown
# 改动类型和旧路径都没有（只能原样交出这种记录）：分不清是普通改动还是缺旧路径的改名 → 读不全
fresh; put README.md "hi 2"; pr_to "$(commit 改说明)"
printf '[[{"filename":"README.md"}]]' > "$GD/raw_pulls_8_files"
tick
chk "off 记录缺改动类型又缺旧路径 → 不合并、零写入、读不到计数 1" "$(merged)/$(writes)/$(unknown_n)" "false/0/1"
rm -f "$GD/raw_pulls_8_files"; tick
chk "off 恢复完整记录 → 照常合并" "$(merged)" true
fresh; put README.md "hi 2"; pr_to "$(commit 只改说明)"
tick
chk "off 完整列表、没碰需人过目的文件 → 照常合并（正向对照）" "$(merged)/$(n_handovers)" "true/0"

# ─────────────────────────────────────────────────────────────────────────
section "【8】目录名里有换行：按完整路径比，合规归档照常放行；验算命令用 --nul-paths 给出同样结论"
for mode in off list; do
    if [ "$mode" = list ]; then fresh "$ON"; spec="default"; else fresh; spec=""; fi
    put "$NLD/history.md" "nl 旧"$'\n'"nl 新"$'\n'; h=$(commit 换行目录挪一条); pr_to "$h"
    printf '%s\0' "$NLD/history.md" > "$W/nul"
    cmd=$(bash "$CHECK" --spec "$spec" --exempt-tests on --nul-paths "$W/nul" --git "$W/seed" "$h" "$M0" 2>/dev/null)
    tick
    chk "$mode：换行目录里的 history.md 只改内容 → 发出合并请求、没有交人" "$(merged)/$(n_handovers)" "true/0"
    chk "$mode：验算命令同样不拦，路径写成 JSON 字符串" "$cmd" "$(printf '不拦\t%s\t变更历史归档（不比清单）' '".github/we\nird/history.md"')"
    if [ "$mode" = list ]; then fresh "$ON"; else fresh; fi
    chmod +x "$W/seed/$NLD/history.md"; h=$(commit 换行目录改权限); pr_to "$h"
    tick
    chk "$mode：同一路径改了权限 → 照旧交人，受控文件按完整名字记" "$(handed)/$(handed_files)" "yes/no/false/$(enc "$NLD/history.md")"
done
mkdir -p "$W/nuldir"; printf '.github/a.md\0docs/b.md' > "$W/nul-ok"
chk "--nul-paths 正常清单（最后一项不带结尾 NUL）→ 逐项结论" \
    "$(timeout 10 bash "$CHECK" --spec '' --exempt-tests on --nul-paths "$W/nul-ok" | cut -f1,2 | tr '\t\n' ':,')" "拦:.github/a.md,不拦:docs/b.md,"
printf 'a/../b\0' > "$W/nul-bad"; printf '\377\0' > "$W/nul-notutf8"
for bad in "$W/nul-bad" "$W/nul-notutf8" /proc/self/mem; do
    out=$(timeout 10 bash "$CHECK" --spec '' --exempt-tests on .github/ordinary.md --nul-paths "$bad" 2>/dev/null); rc=$?
    chk "--nul-paths 清单 $(basename "$bad")（写法不对 / 不是 UTF-8 / 读的时候出错）→ 退出 2、不输出任何逐路径结论" "$rc/$out" "2/"
done
# 读的过程中清单文件被换掉（第 4 轮复审问题 4）：iconv 包装在跑完真 iconv 之后把原文件换成另一版。
# 命令只读原文件一次，判定只用那一次读到的内容
mkdir -p "$W/swapbin"; REAL_ICONV=$(command -v iconv)
printf '#!/usr/bin/env bash\n"%s" "$@"; rc=$?\n[ -n "${SWAP_SRC:-}" ] && cp "$SWAP_TO" "$SWAP_SRC"\nexit $rc\n' "$REAL_ICONV" > "$W/swapbin/iconv"
chmod +x "$W/swapbin/iconv"
printf '.github/a.md\0docs/b.md' > "$W/swap-good"; printf '\377\0' > "$W/swap-bad"
cp "$W/swap-good" "$W/swap-list"
out=$(SWAP_SRC="$W/swap-list" SWAP_TO="$W/swap-bad" PATH="$W/swapbin:$PATH" timeout 10 bash "$CHECK" --spec '' --exempt-tests on --nul-paths "$W/swap-list" 2>/dev/null | cut -f1,2 | tr '\t\n' ':,')
chk "--nul-paths 读完后原文件被换成坏版本 → 只按读到的那一版判（不出现替换字符）" "$out/$(cmp -s "$W/swap-list" "$W/swap-bad" && echo swapped)" "拦:.github/a.md,不拦:docs/b.md,/swapped"
cp "$W/swap-bad" "$W/swap-list"
out=$(SWAP_SRC="$W/swap-list" SWAP_TO="$W/swap-good" PATH="$W/swapbin:$PATH" timeout 10 bash "$CHECK" --spec '' --exempt-tests on --nul-paths "$W/swap-list" 2>/dev/null); rc=$?
chk "--nul-paths 读到的是坏版本、之后被换成好版本 → 仍退出 2、不输出结论" "$rc/$out/$(cmp -s "$W/swap-list" "$W/swap-good" && echo swapped)" "2//swapped"
for pre in "" .github/ordinary.md; do
    out=$(timeout 10 bash "$CHECK" --spec '' --exempt-tests on $pre --nul-paths "$W/nuldir" 2>/dev/null); rc=$?
    chk "--nul-paths 给了目录${pre:+（前面还有路径 $pre）} → 立刻退出 2、不输出逐路径结论" "$rc/$out" "2/"
done
chk "命令行直接给带换行的路径 → 用法错误、提示用 --nul-paths" \
    "$(bash "$CHECK" --spec '' --exempt-tests on "$NLD/history.md" 2>&1 >/dev/null | grep -c -- '--nul-paths')" 1
fi

report_counts "$pass" "$fail"
echo
echo "结果: $pass passed, $fail failed"
[ "$fail" -eq 0 ]

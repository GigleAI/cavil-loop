#!/usr/bin/env bash
# kind: e2e
# 复审收敛与 REVIEW.md（GitHub#621）。
#
# 跑法：bash tests/review-converge.test.sh（约 1.5 分钟：每个项目 6 次真实派工）
# 依赖：git（merge-tree --write-tree，2.38 起）、jq、python3。不碰网络：假 gh，HOME 指到临时目录。
#
#   【1】REVIEW.md 三态 × 全部入口：本地裸仓库当 origin、有状态的假 GitHub，真实派工脚本写出新 issue、
#        issue 回复、PR 回复、拆出的子 issue 四个 worker 入口和普通 / 托管复审的提示词，另有一个整份替换了
#        复审 / worker 模板的项目。主干有 → 复审含全文、worker 含自查句；主干确认没有 → 都不含；读不到
#        （远端引用不在 / 是目录）→ 都含「未能读取」；只在本地工作区有 → 不含。继承来的派工环境一律清掉
#   【2】收敛段送达：每份复审 prompt 都有、worker prompt 都没有；托管复审时托管规则段排在它后面
#   【3】修复范围脚本：真实 git 仓库里造跨轮历史，docs/operations.md 两张表每行一例；往返记录里的复审节
#        （GitHub#676：记录由真实的 round-log.sh post 写出）
#   【4】问题编号不带井号：六份成品里的编号规则、返工回应句、「只有真的 issue / PR 才写 #编号」，示例按自动链接规则对拍
#   【5】worker 四个入口的提示词第一行是维护者给的身份句（GitHub#758），复审两份不带，整份替换模板的项目不加
#   【6】测试跑多少（GitHub#921）：复审分快慢测试、慢测试先核对已有结果；worker 照项目默认范围，不扩大；
#        与改动无关的偶发失败（GitHub#940）：两边同一组判断条件，CI 变红仍照拦
#   【8】一次性交付不跑项目测试（GitHub#956）：规则送到六份成品，排在后面、写着「以这一段为准」的几处都带例外；
#        从成品里取出清单命令，在真实 git 仓库里跑
#
# ── Problem numbers in review lists (GitHub#646); read before changing ──
# Reviews number problems 「问题 1」「问题 2」, never `#1`: GitHub turns `#1` into a link to issue 1, and the lists
# on #644 / PR #645 were full of links to old issues. The rule lives in `prompts/review-converge.md` (with the
# transition: a list written with `#N` earlier is read as problem N); the one rework sentence
# 「按复审结论里的问题编号逐条回应…」 is byte-identical in `issue-comment.template.md` and `pr-comment.template.md`
# (the two entries that handle rework; a split sub-issue goes through the issue-comment one); 「只有真的 issue /
# PR 才写 `#编号`」 is item 11 of the four hand-off sections plus the review-comment paragraph of
# `review.template.md` (`tests/plain-language-prompts.test.sh` diffs those copies). 【4】 checks the six prompts
# the real dispatch scripts write, and runs the sentence's own example through GitHub's autolink rule.
set -uo pipefail
# shellcheck source=lib/report.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/report.sh"

TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(dirname "$TEST_DIR")"
# shellcheck source=lib/prompt-files.sh
source "$TEST_DIR/lib/prompt-files.sh"
TMP=$(mktemp -d)
trap '[ -n "${KEEP:-}" ] && echo "TMP=$TMP" || rm -rf "$TMP"' EXIT
export TZ=UTC GIT_CONFIG_GLOBAL="$TMP/gitconfig" GIT_CONFIG_NOSYSTEM=1
printf '[user]\n\tname = t\n\temail = t@example.invalid\n[init]\n\tdefaultBranch = main\n' > "$GIT_CONFIG_GLOBAL"

pass=0; fail=0
ok()  { echo "  ✅ $1"; pass=$((pass + 1)); }
bad() { echo "  ❌ $1"; [ -n "${2:-}" ] && printf '     %s\n' "$2"; fail=$((fail + 1)); }
check() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "期望「$3」，实得「$2」"; fi; }

# 准备步骤失败就 fixture_die（tests/lib/report.sh），整套停下、退出码非零：后面的步骤可能把失败盖过去（下一次推送会把没推上的提交一起带上），GitHub#956

CONVERGE_HEAD='# 复审收敛规则：首轮一次报全，之后只复核修复'
MD_HEAD='# 本项目的审查标准（仓库根目录 REVIEW.md）'
MD_BODY='本项目的独特审查标准：数据口径错一律必须改'
WORKER_LINE='交出 PR 或方案之前，先读它'
UNREAD_REVIEW='本项目 REVIEW.md 未能读取（不代表没有）：本轮按全量复审'
UNREAD_WORKER='REVIEW.md 未能读取（daemon 拼这份说明时读不到主干上的它'

# ════════ 【1】【2】拼 prompt：全部经真实的派工脚本 ════════
# 继承来的派工环境（本测试可能正跑在一个复审 / 托管派工的会话里）一律清掉，每次派工只带这里写明的变量
CLEAN_ENV=(-u DISPATCH_PROMPT_KIND -u DISPATCH_AUTOPILOT -u DISPATCH_AUTOPILOT_ISSUE -u DISPATCH_AUTOPILOT_PR
           -u DISPATCH_AUTOPILOT_WHERE -u CODING_AGENT_RELEASE_ROOT -u CODING_AGENT_CONFIG -u DISPATCH_STUCK_RELEASE)
mkdir -p "$TMP/bin" "$TMP/home" || fixture_die "临时目录"
bash "$TEST_DIR/lib/fake_gh_client.sh" install "$TMP/bin/gh" python3 "$TEST_DIR/lib/fake_github.py" || fixture_die "假 gh"
cat > "$TMP/bin/tmux" <<'SH'
#!/usr/bin/env bash
case "$1" in has-session) exit 1 ;; ls|list-sessions) exit 0 ;; esac
exit 0
SH
printf '#!/usr/bin/env bash\nexit 0\n' > "$TMP/bin/claude"
chmod +x "$TMP/bin/tmux" "$TMP/bin/claude" || fixture_die "假 tmux / claude"

N_NEW=962001; N_CMT=962002; N_PR=962003; N_SUB=962004; N_PARENT=962050
items_json() {
    jq -n --arg n "$N_NEW" --arg c "$N_CMT" --arg p "$N_PR" --arg s "$N_SUB" --arg pa "$N_PARENT" '{
        ($n): {kind:"issue", state:"open", title:"新需求", body:"做一件事", user:{login:"maint"}},
        ($c): {kind:"issue", state:"open", title:"有新评论的需求", body:"x", user:{login:"maint"}},
        ($p): {kind:"pr", state:"open", merged:false, title:"自己的 PR", body:"x", user:{login:"loop-bot"},
               head:{sha:"1111111111111111111111111111111111111111", ref:("feature/issue-" + $p), repo:{full_name:"example/rc"}}, base:{ref:"main"}},
        ($s): {kind:"issue", state:"open", title:"子项", user:{login:"loop-bot"},
               body:("拆出来的一块\n\n<!-- agent-split-from: #" + $pa + " -->"),
               parent_issue_url:("https://api.github.com/repos/example/rc/issues/" + $pa)},
        ($pa): {kind:"issue", state:"open", title:"父 issue", body:"x", user:{login:"maint"}}
    }'
}

# make_project <名字> <REVIEW.md 怎么放：remote / none / dir> [replace]
make_project() {
    local d="$TMP/proj-$1"
    git init -q --bare -b main "$d/upstream.git"
    git clone -q "$d/upstream.git" "$d/seed" 2>/dev/null
    (
        cd "$d/seed"
        echo x > f
        case "$2" in
            remote) printf '# REVIEW\n\n%s\n' "$MD_BODY" > REVIEW.md ;;
            dir) mkdir REVIEW.md; echo y > REVIEW.md/inner ;;
        esac
        if [ "${3:-}" = replace ]; then
            local P=.agents/skills/cavil-loop/prompts t
            mkdir -p "$P"
            printf '项目自己的复审模板，整份替换工具的。\n' > "$P/review.template.md"
            for t in new-issue issue-comment pr-comment; do printf '项目自己的 worker 模板，整份替换工具的。\n' > "$P/$t.template.md"; done
        fi
        git add -A && git commit -qm init && git push -q origin HEAD:main
    ) >/dev/null 2>&1
    git clone -q "$d/upstream.git" "$d/project" 2>/dev/null
    mkdir -p "$d/state" "$d/wt" "$d/gh"
    cat > "$d/config" <<CONF
REPO="example/rc"
PROJECT_ROOT="$d/project"
WORKTREE_BASE="$d/wt"
STATE_DIR="$d/state"
TMUX_PREFIX="rcv"
BRANCH_PREFIX="feature/issue-"
SESSION_NAME_PREFIX="issue"
LABEL_PENDING_AGENT="pending/agent"
LABEL_PENDING_HUMAN="pending/human"
LABEL_PENDING_BLOCKED=""
LABEL_PENDING_LATER=""
LABEL_PENDING_PR="pending/PR"
LABEL_AGENT_DOING="doing/agent"
LABEL_PENDING_REVIEW="pending/review"
LABEL_AUTOPILOT="autopilot"
LABEL_PENDING_MERGE="pending/merge"
POST_MERGE_RETROSPECTIVE=false
PRICE_AUTO_FETCH=0
AGENT_TRUST_PROMPT_WAIT_SECS=1
WORKER_SECRET_ENV=""
WORKER_AGENT_DEFAULT="claude"
PATH="$TMP/bin:\$PATH"
GH_TOKEN="fake-token-for-test"
CONF
    chmod 600 "$d/config"
    echo '{}' > "$d/gh/events.json"; echo '{}' > "$d/gh/perms.json"; echo loop-bot > "$d/gh/me"
    items_json > "$d/gh/items.json"
    jq -n --arg n "$N_NEW" --arg c "$N_CMT" --arg p "$N_PR" --arg s "$N_SUB" \
        '{($n): ["pending/agent"], ($c): ["pending/agent"], ($p): ["pending/agent"], ($s): ["pending/agent"]}' > "$d/gh/labels.base"
}

# new_project <同 make_project 的参数>：建好后 P = 项目目录。整段在 set -e 下跑，任何一步失败都停。
# 别放进 if / || / && 里调用，也别给 make_project 加 ||：bash 在条件里会让 set -e 失效
new_project() {
    local rc
    (set -e; make_project "$@"); rc=$?
    [ "$rc" -eq 0 ] || fixture_die "项目 $1"
    P="$TMP/proj-$1"
}
add_config() { printf '%s\n' "$@" >> "$P/config" || fixture_die "配置没写进去：$*"; }
drop_config() { local k; for k in "$@"; do sed -i "/^$k=/d" "$P/config" || fixture_die "配置没删掉：$k"; done; }

# dispatch_all <项目目录> <输出目录>：真实派工脚本写出 new-issue / issue-comment / pr-comment / sub-issue /
# review（issue 评论派工，DISPATCH_PROMPT_KIND=review）/ review-autopilot（再加托管标记）六份提示词
dispatch_all() {
    local d="$1" out="$2" name f
    mkdir -p "$out" || fixture_die "输出目录 $out"
    for name in new-issue issue-comment pr-comment sub-issue review review-autopilot; do
        prompt_files_clear "$REPO_DIR" "$d/state" || fixture_die "旧提示词没清掉"
        cp "$d/gh/labels.base" "$d/gh/labels.json" || fixture_die "标签没复位"
        local extra=() cmd=()
        case "$name" in
            new-issue) cmd=(dispatch-new-issue.sh "$N_NEW") ;;
            sub-issue) cmd=(dispatch-new-issue.sh "$N_SUB") ;;
            issue-comment) cmd=(dispatch-issue-comment.sh "$N_CMT" 0) ;;
            pr-comment) cmd=(dispatch-pr-comment.sh "$N_PR" "feature/issue-$N_PR" 0) ;;
        esac
        # WORKER_AUTOPILOT=1：worker 四个入口按托管条目派工（【5】用；授权编号就是各自的条目）
        case "${WORKER_AUTOPILOT:-}:$name" in
            1:new-issue) extra=(DISPATCH_AUTOPILOT=1 "DISPATCH_AUTOPILOT_ISSUE=$N_NEW") ;;
            1:sub-issue) extra=(DISPATCH_AUTOPILOT=1 "DISPATCH_AUTOPILOT_ISSUE=$N_SUB") ;;
            1:issue-comment) extra=(DISPATCH_AUTOPILOT=1 "DISPATCH_AUTOPILOT_ISSUE=$N_CMT") ;;
            1:pr-comment) extra=(DISPATCH_AUTOPILOT=1 "DISPATCH_AUTOPILOT_ISSUE=$N_PR" "DISPATCH_AUTOPILOT_PR=$N_PR") ;;
        esac
        case "$name" in
            review) cmd=(dispatch-issue-comment.sh "$N_CMT" 0); extra=(DISPATCH_PROMPT_KIND=review) ;;
            review-autopilot) cmd=(dispatch-issue-comment.sh "$N_CMT" 0)
                extra=(DISPATCH_PROMPT_KIND=review DISPATCH_AUTOPILOT=1 "DISPATCH_AUTOPILOT_ISSUE=$N_CMT") ;;
        esac
        (cd "$d/project" && env "${CLEAN_ENV[@]}" HOME="$TMP/home" FAKE_GH_DIR="$d/gh" FAKE_GH_REPO=example/rc CODING_AGENT_CONFIG="$d/config" "${extra[@]}" \
            timeout 120 bash "$REPO_DIR/scripts/${cmd[0]}" "${cmd[@]:1}") >/dev/null 2>&1
        case "$name" in
            new-issue) f=$(prompt_file_of "$REPO_DIR" "$d/state" new "$N_NEW") ;;
            sub-issue) f=$(prompt_file_of "$REPO_DIR" "$d/state" new "$N_SUB") ;;
            pr-comment) f=$(prompt_file_of "$REPO_DIR" "$d/state" pr "$N_PR") ;;
            *) f=$(prompt_file_of "$REPO_DIR" "$d/state" cmt "$N_CMT" 0) ;;
        esac
        : > "${out:?}/${name:?}.md"; [ -s "$f" ] && cp "$f" "${out:?}/${name:?}.md"
    done
}

has() { grep -qF -- "$2" "$1"; }
WORKERS=(new-issue issue-comment pr-comment sub-issue)

# 一份项目的全部成品对一种期望
expect_set() {   # <标签> <输出目录> present|absent|unreadable
    local tag="$1" out="$2" st="$3" w f probs=""
    for f in review review-autopilot "${WORKERS[@]}"; do [ -s "$out/$f.md" ] || probs+="$f 派工没写出提示词; "; done
    for f in review review-autopilot; do
        has "$out/$f.md" "$CONVERGE_HEAD" || probs+="$f 没有收敛段; "
        case "$st" in
            present) has "$out/$f.md" "$MD_BODY" || probs+="$f 没有 REVIEW.md 全文; " ;;
            absent) has "$out/$f.md" "$MD_HEAD" && probs+="$f 有 REVIEW.md 段; " ;;
            unreadable) has "$out/$f.md" "$UNREAD_REVIEW" || probs+="$f 没有「未能读取」; "
                        has "$out/$f.md" "$MD_BODY" && probs+="$f 带了全文; " ;;
        esac
    done
    for w in "${WORKERS[@]}"; do
        has "$out/$w.md" "$CONVERGE_HEAD" && probs+="$w 有收敛段; "
        has "$out/$w.md" "$MD_BODY" && probs+="$w 贴了 REVIEW.md 全文; "
        case "$st" in
            present) has "$out/$w.md" "$WORKER_LINE" || probs+="$w 没有自查句; " ;;
            absent) has "$out/$w.md" "$MD_HEAD" && probs+="$w 有 REVIEW.md 段; " ;;
            unreadable) has "$out/$w.md" "$UNREAD_WORKER" || probs+="$w 没有「未能读取」; " ;;
        esac
    done
    # 到达性：各入口确实走到了各自的路径
    has "$out/sub-issue.md" '只做本子项正文写明的那一块' || probs+="sub-issue 没走子项路径; "
    has "$out/review-autopilot.md" '# 托管规则（本条是托管条目）' || probs+="review-autopilot 没带托管规则; "
    has "$out/review.md" '# 托管规则（本条是托管条目）' && probs+="普通复审带了托管规则; "
    if [ -z "$probs" ]; then ok "$tag：真实派工的复审 ×2、worker ×4 都符合「$st」"; else bad "$tag" "$probs"; fi
}

# 自检：把整套再起一遍，让准备项目时的一步失败一次 → 停在准备这一步、退出码 1；没拦下就会一路跑下去，由 timeout 收住。
# 推送：失败会被下一次推送盖过去；权限：排在中间、后面的步骤都还能成功
if [ -z "${FIXTURE_SELFTEST:-}" ]; then
    selftest() {   # <说明> <命令> <参数里含什么就失败>
        local d="$TMP/selftest-$2" real rc
        real=$(command -v "$2") && mkdir -p "$d" && cat > "$d/$2" <<SH || fixture_die "自检的包装命令"
#!/usr/bin/env bash
case "\$*" in *"$3"*) [ -e "$d/hit" ] || { : > "$d/hit"; exit 1; } ;; esac
exec "$real" "\$@"
SH
        chmod +x "$d/$2" || fixture_die "自检的包装命令"
        FIXTURE_SELFTEST=1 PATH="$d:$PATH" timeout 60 bash "$TEST_DIR/review-converge.test.sh" > "$d/out" 2>&1; rc=$?
        check "自检：$1失败 → 整套退出码 1，并说出是哪个项目" \
            "$rc $([ -e "$d/hit" ] && echo hit) $(grep -c '夹具没准备好：项目 present' "$d/out")" "1 hit 1"
    }
    selftest "推送" git "push -q origin HEAD:main"
    selftest "设置配置权限" chmod "/proj-present/config"
fi

echo "── 【1】【2】REVIEW.md 三态 × 全部入口（真实派工脚本）──"
new_project present remote; dispatch_all "$P" "$TMP/out-present"; expect_set "主干有 REVIEW.md" "$TMP/out-present" present
new_project absent none; dispatch_all "$P" "$TMP/out-absent"; expect_set "主干没有 REVIEW.md" "$TMP/out-absent" absent
# 只在本地工作区有：不捡本地文件
printf '# REVIEW\n\n%s\n' "$MD_BODY" > "$P/project/REVIEW.md" || fixture_die "本地 REVIEW.md"
dispatch_all "$P" "$TMP/out-local"; expect_set "只在本地工作区有" "$TMP/out-local" absent
# 远端引用不在：远端连不上（派工前的同步拉取失败），本地的远端分支引用也删了。六种派工都停下（GitHub#938），停在各自
# 先碰到的那一步：新 issue、拆出来的子 issue 要先建工作目录，问不清远端有没有任务分支就暂停；其余四种先拼说明，
# 读不到项目有哪些硬规则就不派。REVIEW.md 自己读不到、别的都读得到的情形是下面的「是目录」
new_project noref remote
{ git -C "$P/project" remote set-url origin "$TMP/nonexistent.git" && git -C "$P/project" update-ref -d refs/remotes/origin/main; } || fixture_die "远端引用没删掉"
dispatch_all "$P" "$TMP/out-noref"
check "远端引用不在：六种派工都没写出提示词；两种停在问不清任务分支，四种停在读不到项目经验" \
    "$(cat "$TMP"/out-noref/*.md | wc -c | tr -d ' ')/$(grep -oE '查不清远端有没有 feature/issue-[0-9]+' "$P/state/poll.log" | grep -oE '[0-9]+$' | paste -sd,)/$(grep -c '❌ 拒绝派工：读取主干上的项目经验文件失败' "$P/state/poll.log")" \
    "0/$N_NEW,$N_SUB/4"
new_project dir dir; dispatch_all "$P" "$TMP/out-dir"; expect_set "主干上 REVIEW.md 是目录" "$TMP/out-dir" unreadable
new_project replace remote replace; dispatch_all "$P" "$TMP/out-replace"
expect_set "整份替换了模板的项目" "$TMP/out-replace" present
has "$TMP/out-replace/review.md" '项目自己的复审模板' && ok "替换项目的复审 prompt 用的是项目模板" || bad "替换项目的复审 prompt 没用项目模板"
has "$TMP/out-replace/new-issue.md" '项目自己的 worker 模板' && ok "替换项目的 worker prompt 用的是项目模板" || bad "替换项目的 worker prompt 没用项目模板"

# 托管条目又开了外部内容保护：方案复审不跑范围命令（不留第二条读正文的路径），B 类每轮全量；不是托管条目的
# 复审照常带方案模式的命令。标记行一律不留在成品里
new_project guarded remote; add_config 'AUTOPILOT_OUTSIDER_GUARD="on"'
dispatch_all "$P" "$TMP/out-guarded"
f="$TMP/out-guarded/review-autopilot.md"
if [ -s "$f" ] && has "$f" 'B 类每一轮都按全量轮审' && ! has "$f" ' plan <issue 编号>' && ! has "$f" 'fingerprint <评论 id>' \
   && ! has "$f" 'review-baseline: plan' && has "$f" "--repo 'example/rc' pr <被审 PR 的编号> --round <N> --baseline-mark" \
   && ! has "$f" 'A 类命令读评论只为找'; then
    ok "托管 + 外部内容保护：没有方案模式；A 类命令只带交进来的基线、不自己读评论；B 类每轮全量"
else bad "托管 + 外部内容保护：复审说明不对" "$(grep -n 'B 类' "$f" 2>/dev/null | head -5)"; fi
has "$f" '# 外部账号的内容' && ok "到达性：这份确实带着外部内容保护段" || bad "这份没带外部内容保护段（测的不是保护开着的情形）"
# 两种情形各指向自己的处置：读完了没有基线 → 全量；读取命令本身失败 → 照外部内容段重试一次、仍失败交人，不按全量审。
# 拿 A 类那一行逐句看，免得两句话落在别处时互相顶替
aline=$(grep -F -- '--baseline-mark' "$f" | head -1)
case "$aline" in
  *'成功读完'*'找不到这样的结论'*'本轮按全量轮审'*) ok "受保护读取成功但没有基线 → 全量轮" ;;
  *) bad "没写「读完了没有基线才全量」" "$aline" ;;
esac
case "$aline" in
  *'本身失败'*'不是「没有基线」'*'重试一次'*'仍然失败就交人'*'写明命令的报错'*'不按全量轮继续审'*) ok "受保护读取命令失败 → 重试一次、仍失败交人，不按全量继续" ;;
  *) bad "读取失败没有指向重试和交人" "$aline" ;;
esac
case "$aline" in *'受保护读取命令失败、找不到'*) bad "读取失败仍和没有基线并在一起" "$aline" ;; *) ok "读取失败不再和没有基线并成一句" ;; esac
grep -qF '命令失败（退出码不是 0' "$f" && grep -qF '重试一次；仍然失败就照上文交人' "$f" \
  && ok "外部内容段的失败规则也在同一份成品里，两处说法一致" || bad "成品里没有外部内容段的失败规则"
f="$TMP/out-guarded/review.md"
if has "$f" ' plan <issue 编号>' && ! has "$f" 'B 类每一轮都按全量轮审' && ! has "$f" '--baseline-mark' && has "$f" 'A 类命令读评论只为找'; then
    ok "同一项目的非托管复审：方案模式和自己找基线的代码命令照常"
else bad "同一项目的非托管复审不该换成受保护的写法"; fi
if grep -lE '<!-- (plain|guarded)-only:(begin|end) -->' "$TMP"/out-*/*.md >/dev/null 2>&1; then bad "成品里留下了标记行" "$(grep -lE 'only:(begin|end)' "$TMP"/out-*/*.md | head -3)"
else ok "成品里没有标记行"; fi

# 顺序：REVIEW.md 段 → 收敛段 → 托管规则段（托管段改收敛规则的第 ④ 步，得在后面）
f="$TMP/out-present/review-autopilot.md"
l_md=$(grep -nF -- "$MD_HEAD" "$f" | head -1 | cut -d: -f1)
l_cv=$(grep -nF -- "$CONVERGE_HEAD" "$f" | head -1 | cut -d: -f1)
l_ap=$(grep -nF -- '# 托管规则（本条是托管条目）' "$f" | head -1 | cut -d: -f1)
l_late=$(grep -nF -- '## 迟到的「必须改」（覆盖复审收敛规则判断顺序的第 ④ 步）' "$f" | head -1 | cut -d: -f1)
if [ -n "$l_md" ] && [ -n "$l_cv" ] && [ -n "$l_ap" ] && [ -n "$l_late" ] && [ "$l_md" -lt "$l_cv" ] && [ "$l_cv" -lt "$l_ap" ] && [ "$l_ap" -lt "$l_late" ]; then
    ok "托管复审：REVIEW.md 段 → 收敛段 → 托管规则（含迟到必须改照打回）"
else bad "托管复审里段落顺序不对" "REVIEW.md=$l_md 收敛=$l_cv 托管=$l_ap 迟到=$l_late"; fi
# 收敛段里的命令是渲染好的，指向随发布的修复范围脚本
if has "$f" "bash '$REPO_DIR/scripts/review-scope.sh' --repo 'example/rc' pr" && ! has "$f" '@@SCOPE_CMD@@'; then
    ok "收敛段里的修复范围命令已渲染"
else bad "收敛段里的修复范围命令没渲染对" "$(grep -m1 'review-scope' "$f")"; fi
has "$TMP/out-present/new-issue.md" 'git show refs/remotes/origin/main:REVIEW.md' && ok "自查句里的读法已渲染成主干分支" || bad "自查句里没有主干分支"
for s in '没输出、退出码不是 0、第一行不是上面两种' '全量轮里不存在「修复范围以外」' '**交人记录**：不打回' '只剩建议时判通过' \
         '上文清单里写明「判不通过」的条目一律是「必须改」' 'worker 这一轮交出的评论、方案和 PR 正文，总在本轮审查范围内' \
         'fingerprint <评论 id> --issue <issue 编号> --expect'; do
    has "$TMP/out-present/review.md" "$s" && ok "收敛段有「$s」" || bad "收敛段缺「$s」"
done

# ════════ 【3b】只为解冲突的复核轮：测试范围各处一致（GitHub#920）════════
# 主干放本仓库真实的 REVIEW.md，看复审实际收到的成品：审查标准、收敛规则、托管规则三处用同一句范围；
# 平常轮次的快速检查要求还在（不是整条删掉了事）
echo "── 【3b】只为解冲突的复核轮：测试范围各处一致 ──"
new_project realmd none
(cp "$REPO_DIR/REVIEW.md" "$P/seed/REVIEW.md" && cd "$P/seed" && git add REVIEW.md && git commit -qm review && git push -q origin HEAD:main) >/dev/null 2>&1 || fixture_die "真实的 REVIEW.md 没推上主干"
dispatch_all "$P" "$TMP/out-realmd"
CONFLICT_SCOPE='只跑手工解过冲突的文件、以及为跟上主干另外改动的地方对应的测试'
section_of() { awk -v h="$2" 'index($0, h)==1{on=1; print; next} on && /^# /{exit} on{print}' "$1"; }
f="$TMP/out-realmd/review-autopilot.md"
# REVIEW.md 自己也以一级标题开头，所以这一段从它的「测试证据」小节取
for h in '## 测试证据（本项目的测试约定）' "$CONVERGE_HEAD" '# 托管规则（本条是托管条目）'; do
    n=$(section_of "$f" "$h" | grep -cF -- "$CONFLICT_SCOPE")
    check "托管复审「$h」写明解冲突轮的测试范围" "$n" 1
done
f="$TMP/out-realmd/review.md"
check "普通复审：审查标准和收敛规则两处写明，没有托管那一处" "$(grep -cF -- "$CONFLICT_SCOPE" "$f")" 2
for f in review review-autopilot; do
    if has "$TMP/out-realmd/$f.md" '复审在本机只跑快速检查（`bash tests/run.sh --quick`）和这次改动涉及的测试文件' \
       && has "$TMP/out-realmd/$f.md" '首次审查、全量轮、同时改了别的代码的轮次照上面跑' \
       && has "$TMP/out-realmd/$f.md" '全量轮、以及同时改了别的代码的复核轮，测试照平常的规则跑'; then
        ok "$f：首次审查、全量轮、夹带别的改动时仍照平常的规则（含快速检查）"
    else bad "$f：平常轮次的测试要求丢了"; fi
done
for w in issue-comment pr-comment; do
    has "$TMP/out-realmd/$w.md" "**$CONFLICT_SCOPE**" && ok "$w：worker 用同一句范围" || bad "$w：worker 的范围和复审不是同一句"
done

# ════════ 【4】问题编号不带井号（GitHub#646）════════
# 复审问题编号写「问题 N」；worker 两个返工入口同一句回应规则；全部入口的交人评论写法都有「只有真的 issue / PR
# 才写 #编号」，各处逐字一致；示例按 GitHub 自动链接的规则只认出真的 issue 号，换回旧写法会多认出一个
echo "── 【4】问题编号不带井号（真实派工脚本拼出的六份）──"
O="$TMP/out-present"
NUM_RULE='**只有真的 issue / PR 才写 `#编号`**'
num_texts() { grep -o -- '\*\*只有真的 issue / PR 才写 `#编号`\*\*。.*' "$1"; }
REWORK_HEAD='按复审结论里的问题编号逐条回应'
rework_texts() { grep -o -- '按复审结论里的问题编号逐条回应：[^。]*。' "$1"; }
probs=""; ref_num=""
for f in review review-autopilot "${WORKERS[@]}"; do
    t=$(num_texts "$O/$f.md" | sort -u); n=$(num_texts "$O/$f.md" | wc -l)
    if [ -z "$t" ]; then probs+="$f 没有「只有真的 issue / PR 才写」; "; continue; fi
    [ "$(wc -l <<<"$t")" -eq 1 ] || probs+="$f 这一句有不同写法; "
    if [ -z "$ref_num" ]; then ref_num="$t"; elif [ "$t" != "$ref_num" ]; then probs+="$f 这一句和 review 不一致; "; fi
    case "$f" in
        # 这里的测试项目没有复审增量，复审只剩通用模板那一处；带本项目增量的那份由 plain-language-prompts 对拍
        review*) grep -qF -- "review 评论同样遵守：$NUM_RULE" "$O/$f.md" || probs+="$f 通用模板 review 评论那一段没有这一句; " ;;
        *) grep -qF -- "11. $NUM_RULE" "$O/$f.md" || probs+="$f 不在交人评论那段的第 11 条; " ;;
    esac
    for old in '编号 `#1`、`#2`' '（`#1`、`#2`…）' '安全规则 #2' '逻辑判断同 #1'; do
        has "$O/$f.md" "$old" && probs+="$f 还有旧写法「$old」; "
    done
done
[ -z "$probs" ] && ok "六份成品都有「只有真的 issue / PR 才写 #编号」且逐字一致，旧的井号编号要求一处不剩" || bad "井号编号规则" "$probs"
probs=""
for f in review review-autopilot; do
    has "$O/$f.md" '编号写「问题 1」「问题 2」……，不带井号' || probs+="$f 没有「问题 N」编号规则; "
    has "$O/$f.md" '跨轮引用写「第 2 轮问题 3」' || probs+="$f 没有跨轮写法; "
    has "$O/$f.md" '上一轮清单用的是旧写法 `#N` 时，它就是问题 N：照同一个号核对' || probs+="$f 没有旧编号过渡; "
done
[ -z "$probs" ] && ok "两份复审：编号规则是「问题 N」、跨轮「第 N 轮问题 M」、旧写法 #N 当问题 N 核对" || bad "复审编号规则" "$probs"
# 处理返工的是 issue 回复、PR 回复两个入口（拆出的子 issue 走 issue 回复的模板，同一句也在）
a=$(rework_texts "$O/issue-comment.md"); b=$(rework_texts "$O/pr-comment.md"); c=$(rework_texts "$O/sub-issue.md")
if [ -n "$a" ] && [ "$a" = "$b" ] && [ "$a" = "$c" ] && [ "$(wc -l <<<"$a")" -eq 1 ] && grep -qF '第 N 轮问题 M' <<<"$a" && grep -qF '旧写法 `#N` 时，它就是问题 N' <<<"$a"; then
    ok "issue 回复、PR 回复（含子 issue）返工入口是同一句回应规则（问题 N、第 N 轮问题 M、旧写法当问题 N）"
else bad "返工入口的回应规则不同或缺了" "issue=[$a] pr=[$b] sub=[$c]"; fi
for f in new-issue review review-autopilot; do has "$O/$f.md" "$REWORK_HEAD" && bad "$f 不处理返工，不该有返工回应规则"; done
# 示例按 GitHub 的自动链接规则算：代码段以外、前面不是字母数字的「井号 + 数字」
autolinks() { python3 -c '
import re, sys
t = re.sub(r"`[^`]*`", "", sys.stdin.read())
print(" ".join(re.findall(r"(?<![0-9A-Za-z_/#&])#([0-9]+)(?![0-9A-Za-z_])", t)))'; }
ex=$(grep -o -- '例：「[^」]*」' <<<"$ref_num" | sed 's/^例：「//; s/」$//')
check "示例取得到" "$([ -n "$ex" ] && echo yes)" yes
check "示例（新写法）只认出真的 issue 号" "$(autolinks <<<"$ex")" "610"
check "同一句换回旧写法（问题 2 → #2）会多认出一个链接" "$(sed 's/问题 \([0-9]\)/#\1/' <<<"$ex" | autolinks)" "2 610"
check "跨轮写法「第 1 轮问题 3」不会被认成链接" "$(printf '| 第 1 轮问题 3 | 已改 |\n' | autolinks)" ""
check "旧跨轮写法「第 1 轮 #3」会被认成链接（测得出两种写法的差别）" "$(printf '| 第 1 轮 #3 | 已改 |\n' | autolinks)" "3"

# ════════ 【5】worker 提示词第一行是维护者给的身份句（GitHub#758）════════
# 放在这里，因为这个文件已经经真实派工脚本写出全部 worker 入口和复审的成品。这句话写在三份 worker 模板的
# 开头（同一句三份副本，这里逐份对拍）；复审独立、不改代码，不带它；整份替换了模板的项目用自己的开头
echo "── 【5】worker 提示词第一行（真实派工脚本拼出的成品）──"
OWNER_LINE='You are the owner and long-term maintainer of this codebase, and its design is up to you.'
AP_HEAD='# 托管规则（本条是托管条目）'; RL_HEAD='# 往返记录（本项目开启了'; BL_HEAD='# 等前置规则（本项目开启了等前置标签'
# 两组配置，各经真实派工写出 worker 四份：off = 托管、往返记录、等前置全关；on = 三项全开、worker 按托管条目派工
new_project owner-off none
drop_config LABEL_AUTOPILOT ENABLE_ROUND_LOG
add_config 'LABEL_AUTOPILOT=""' 'ENABLE_ROUND_LOG=false'
dispatch_all "$P" "$TMP/out-owner-off"
new_project owner-on remote
drop_config LABEL_PENDING_BLOCKED ENABLE_ROUND_LOG
add_config 'LABEL_PENDING_BLOCKED="pending/blocked"' 'ENABLE_ROUND_LOG=true'
WORKER_AUTOPILOT=1 dispatch_all "$P" "$TMP/out-owner-on"
for O in "$TMP/out-owner-off" "$TMP/out-owner-on"; do
    probs=""; tag=${O##*/out-}
    for w in "${WORKERS[@]}"; do
        f="$O/$w.md"
        [ -s "$f" ] || { probs+="$w 派工没写出提示词; "; continue; }
        [ "$(sed -n 1p "$f")" = "$OWNER_LINE" ] || probs+="$w 第一行是「$(sed -n 1p "$f")」; "
        [ -z "$(sed -n 2p "$f")" ] || probs+="$w 第二行不是空行; "
        [ "$(grep -cxF -- "$OWNER_LINE" "$f")" = 1 ] || probs+="$w 这句出现了不止一次; "
        # 到达性：这组配置确实是它声称的样子
        for h in "$AP_HEAD" "$RL_HEAD" "$BL_HEAD"; do
            case "$tag" in
                owner-on) has "$f" "$h" || probs+="$w 没有「$h」; " ;;
                owner-off) has "$f" "$h" && probs+="$w 不该有「$h」; " ;;
            esac
        done
    done
    # 第三行起就是原来的开头（这句只是加在前面，没有顶掉模板原有内容）
    case "$(sed -n 3p "$O/new-issue.md")" in '仓库：example/rc') ;; *) probs+="new-issue 第三行不是原来的开头; " ;; esac
    case "$(sed -n 3p "$O/pr-comment.md")" in "PR #$N_PR 有新评论，请处理。") ;; *) probs+="pr-comment 第三行不是原来的开头; " ;; esac
    for f in review review-autopilot; do
        [ -s "$O/$f.md" ] || { probs+="$f 派工没写出提示词; "; continue; }
        has "$O/$f.md" "$OWNER_LINE" && probs+="$f 带了身份句; "
    done
    [ -z "$probs" ] && ok "$tag：worker ×4（含子项）第一行是身份句、第二行空、只出现一次，托管 / 往返记录 / 等前置三段按配置在或不在；复审 ×2 不带" || bad "$tag：身份句" "$probs"
done
probs=""
for w in "${WORKERS[@]}"; do has "$TMP/out-replace/$w.md" "$OWNER_LINE" && probs+="$w 带了身份句; "; done
[ -z "$probs" ] && ok "整份替换了 worker 模板的项目：用项目自己的开头，不加身份句" || bad "整份替换的项目" "$probs"

# ════════ 【7】测试写多少（GitHub#941）════════
# 规则只有一份（prompts/test-writing.md），worker 四个入口和两种复审都带它；「写多了怎么打回」只进复审说明；
# 慢测试增减那一行的位置写在好几处，都得是「验证 / 测试证据」折叠块。没有任何别的追加段的情形在 prompt-compose 里测
echo "── 【7】测试写多少：每个入口恰好一份、逐字相同 ──"
TW_HEAD='# 测试写多少'; OVER_HEAD='## 六、测试写得多不多'
for o in present replace owner-off owner-on; do
    probs=""
    for f in review review-autopilot "${WORKERS[@]}"; do
        python3 - "$TMP/out-$o/$f.md" "$REPO_DIR/prompts/test-writing.md" <<'PY' || probs+="$f 不是恰好一份原文; "
import sys
got, want = (open(p, encoding="utf-8").read() for p in sys.argv[1:3])
parts = [p for p in got.split("\n\n---\n\n") if p.startswith("# 测试写多少\n")]
sys.exit(0 if len(parts) == 1 and parts[0].strip() == want.strip() and got.count("\n# 测试写多少\n") == 1 else 1)
PY
        n=$(grep -cF -- "$OVER_HEAD" "$TMP/out-$o/$f.md")
        case "$f" in review*) [ "$n" = 1 ] || probs+="$f 没有「写得多不多」一节; " ;; *) [ "$n" = 0 ] || probs+="$f 不该有「写得多不多」一节; " ;; esac
        has "$TMP/out-$o/$f.md" 'TDD 优先补测试' && probs+="$f 还有旧说法; "
    done
    [ -z "$probs" ] && ok "$o：worker ×4、复审 ×2 各带一份逐字相同的规则，判多写的一节只在复审" || bad "$o：测试写多少" "$probs"
done
# 上面只证明「送到的 = 源文件」；下面点名每条规则都在（GitHub#945），源文件里误删一条也会红
TW_RULES=('而且只留给人常用的操作和主要页面' '语言、屏幕尺寸、入口、皮肤这类维度不相乘' '在一条测试里循环跑完全部组合，也算相乘'
          '某个组合有自己的实现，或真出过 bug，单独留一条' '能在一次启动里顺着查完的，合成一条' '要求写的照样写，限制写的照样不写'
          # 机器忙时测试超时怎么修（GitHub#952）
          '确认是无关的偶发失败的，照「测试跑多少」只记录、不修' '先分清是慢还是挂' '先限制测试工具的并发，再看时限'
          '改成等明确的信号；编译、起服务这类准备工作不算进用例时限' '统一写在测试配置里，不逐条放宽' '不删断言，不靠自动重试变绿')
OVER_RULES=('**几个维度相乘铺出来的慢测试**' '写明了原因而且站得住的组合照留' '同一套慢启动反复做很多遍' '修 bug 的回归测试不按「写多了」打回')
for o in present replace; do
    probs=""
    for f in review review-autopilot "${WORKERS[@]}"; do
        for r in "${TW_RULES[@]}"; do has "$TMP/out-$o/$f.md" "$r" || probs+="$f 缺「$r」; "; done
        # 查 PR 和查方案各有一条打回判据，例外要写在各自那一条里，别处出现过不算（PR #946 复审第 1 轮问题 1）
        case "$f" in review*) for b in '- **几个维度相乘铺出来的慢测试**' '- **方案（B 类）**：验收标准'; do
            line=$(grep -F -- "$b" "$TMP/out-$o/$f.md")
            for r in '有自己的实现' '真出过 bug' '项目明文要求测' '站得住的'; do [[ "$line" == *"$r"* ]] || probs+="$f「$b」那一条缺「$r」; "; done
        done ;; esac
        for r in "${OVER_RULES[@]}"; do
            case "$f" in review*) has "$TMP/out-$o/$f.md" "$r" || probs+="$f 缺「$r」; " ;; *) has "$TMP/out-$o/$f.md" "$r" && probs+="$f 不该有「$r」; " ;; esac
        done
    done
    [ -z "$probs" ] && ok "$o：不铺组合、只留常用操作、慢启动合并、项目规定优先、超时怎么修，六份都有；整批打回的判据和例外只在复审" || bad "$o：组合不相乘的规则" "$probs"
done
PLACE='「验证 / 测试证据」折叠块'
check "慢测试增减的位置：共用规则" "$(section_of "$TMP/out-present/issue-comment.md" "$TW_HEAD" | grep -F '慢测试：新增' | grep -cF "$PLACE")" 1
check "慢测试增减的位置：复审判据" "$(awk -v h="$OVER_HEAD" 'index($0, h)==1{on=1; next} on && /^## /{exit} on' "$TMP/out-present/review.md" | grep -F '慢测试增减那一行' | grep -cF "$PLACE")" 1
for w in issue-comment pr-comment; do
    check "慢测试增减的位置：$w 的 PR 正文版式" "$(grep -cF '验证 / 测试证据（慢测试有增减时，第一行照「测试写多少」写增减条数）' "$TMP/out-present/$w.md")" 1
done

# ════════ 【6】测试跑多少（GitHub#921）════════
# 两个项目各经真实派工写出六份：heavy = 只登记了本机整套验收、另有一条没登记的云端浏览器验收；plain = 什么都没登记。
# 慢测试的定义三条取并集、两个项目逐字相同；托管段排在最后、冲突时以它为准，所以要看它没有留下盖过新规则的旧说法
echo "── 【6】测试跑多少：复审分快慢、worker 不扩大范围 ──"
new_project scope-heavy remote; add_config 'HEAVY_TEST_COMMANDS="npm run verify:local"'
dispatch_all "$P" "$TMP/out-scope-heavy"
new_project scope-plain remote; add_config 'HEAVY_TEST_COMMANDS=""'
dispatch_all "$P" "$TMP/out-scope-plain"
new_project scope-replace remote replace; add_config 'HEAVY_TEST_COMMANDS="npm run verify:local"'
dispatch_all "$P" "$TMP/out-scope-replace"
sub_section() { awk -v h="$2" 'index($0, h)==1{on=1; print; next} on && /^##? /{exit} on{print}' "$1"; }
SCOPE_HEAD='## 五、测试跑多少'
ref=$(sub_section "$TMP/out-scope-heavy/review.md" "$SCOPE_HEAD")
probs=""
for s in '满足下面任何一条就是慢测试，和项目有没有配置过排队命令无关' '- 项目在 `HEAVY_TEST_COMMANDS`' '- 浏览器端到端测试、云端预览验收' '- 项目的整套测试' \
         '| 本轮提交的 CI 通过，而且那项检查确实跑了这套测试' '| worker agent 在本轮提交上的记录完整' '| CI 或 worker agent 的完整记录在较早的提交上 |' \
         '| 没有记录、记录不全，或只有一句「已测试」 |' '| 有失败，但确认是无关的偶发失败（确认办法见表后） | 不打回，不要求在本 PR 里修，也不重跑整套 |' '| 其他失败 | 照测试红打回 |'; do
    [ "$(grep -cF -- "$s" <<<"$ref")" = 1 ] || probs+="缺「$s」; "
done
[ -z "$probs" ] && ok "复审的「测试跑多少」：慢测试三条取并集，六种现有结果各有做法" || bad "复审的「测试跑多少」不全" "$probs"
probs=""
for o in scope-heavy scope-plain scope-replace; do for f in review review-autopilot; do
    [ -n "$ref" ] && [ "$(sub_section "$TMP/out-$o/$f.md" "$SCOPE_HEAD")" = "$ref" ] || probs+="$o/$f; "
done; done
[ -z "$probs" ] && ok "登记过、没登记过、整份替换模板的项目 × 普通 / 托管复审：这一节六份逐字相同" || bad "这一节不一致或没送到" "$probs"
probs=""
for o in scope-heavy scope-plain scope-replace; do for w in "${WORKERS[@]}"; do has "$TMP/out-$o/$w.md" "$SCOPE_HEAD" && probs+="$o/$w; "; done; done
[ -z "$probs" ] && ok "复审那一节不进 worker 的说明" || bad "worker 收到了复审那一节" "$probs"
# 排队清单只有登记的那一条
for f in review review-autopilot; do
    check "$f：排队命令只有登记的那一条" "$(grep -oE '^bash [^ ]*/heavy-test\.sh -- .*' "$TMP/out-scope-heavy/$f.md" | sed 's/.* -- //')" "npm run verify:local"
done
has "$TMP/out-scope-plain/review.md" '# 重测试排队' && bad "没登记的项目带了排队段" || ok "没登记的项目没有排队段，慢测试的定义照样在"
# 托管段：指向这一节，没有不分快慢的旧说法；通过数只算复审自己跑的
for o in scope-heavy scope-plain; do
    f="$TMP/out-$o/review-autopilot.md"; ap=$(section_of "$f" '# 托管规则（本条是托管条目）')
    if grep -qF '照复审收敛规则「测试跑多少」一节' <<<"$ap" && grep -qF '只算复审自己跑出来的，不把 worker 或 CI 的数字加进去' <<<"$ap" \
       && grep -qF '抽跑 1–3 条慢测试作为依据' <<<"$ap" && ! has "$f" '亲手重跑测试' && ! has "$f" '别信「已测试」的说法' && ! has "$f" '必要时运行相关本地测试'; then
        ok "$o：托管段指向这一节、通过数只算复审自己跑的，整份说明里没有不分快慢的旧说法"
    else bad "$o：托管复审的测试说法不对" "$(grep -nE '亲手重跑|已测试|必要时运行' "$f" | cut -c1-200)"; fi
done
has "$TMP/out-scope-plain/review.md" '照末尾「复审收敛规则」的「测试跑多少」一节' && ok "普通复审第 2A 步指向这一节" || bad "普通复审第 2A 步没指向这一节"
# worker：开发、返工（含子项）同一段；新 issue 只在验收标准里带范围
a=$(sub_section "$TMP/out-scope-heavy/issue-comment.md" '## 测试跑多少')
b=$(sub_section "$TMP/out-scope-heavy/pr-comment.md" '## 测试跑多少')
c=$(sub_section "$TMP/out-scope-heavy/sub-issue.md" '## 测试跑多少')
if [ -n "$a" ] && [ "$a" = "$b" ] && [ "$a" = "$c" ] && grep -qF '也不打开暂缓开关' <<<"$a" && grep -qF '只单跑对应的那几个文件' <<<"$a" \
   && grep -qF '仍按项目默认范围跑，并在回复里写明' <<<"$a" && grep -qF '命令、在哪个提交上跑、退出码、通过 / 失败数' <<<"$a"; then
    ok "开发、返工、子项三份的 worker 规则逐字一致：默认范围、暂缓、笼统要求、记录写全"
else bad "worker 的测试范围规则不同或缺了" "issue=$(wc -l <<<"$a") pr=$(wc -l <<<"$b") sub=$(wc -l <<<"$c")"; fi
has "$TMP/out-scope-heavy/new-issue.md" '要跑的测试按项目默认的范围写' && ok "新 issue 的验收标准写明测试范围" || bad "新 issue 的验收标准没写测试范围"
# 与改动无关的偶发失败（GitHub#940）。$a 是 worker 三个入口逐字相同的那一段，$ref 是六份复审逐字相同的那一节（上面已对拍）
missing_in() { local t=$1 s; shift; for s in "$@"; do grep -qF -- "$s" <<<"$t" || printf '缺「%s」; ' "$s"; done; }
probs=$(missing_in "$a" '**必须修**：和本次改动有关、说不准有没有关，或单独重跑还会红' '同时满足两条才算' '共用的组件、样式、依赖、测试配置和测试数据也算在内' \
    '在同一个提交上只跑这一条，连续 3 次都通过' '不追查原因，不改无关模块，不为它重跑整套' '失败数照实写，不写成全绿' '判定无关的理由' \
    '建议另开 issue 跟踪' '托管条目写在总结段的结论后面' '远端自动检查（CI）的失败不适用这一条。项目有更严的要求时照项目的')
[ -z "$probs" ] && ok "worker：有关 / 说不准 / 单跑仍红必修，无关且连过 3 次才记录后交付，CI 除外" || bad "worker 的偶发失败规则不全" "$probs"
probs=$(missing_in "$ref" '共用的组件、样式、依赖、测试配置和测试数据也算有关' '亲手单跑这条用例 1 次' '理由不成立、说不准有没有关，或单跑又红，都是「其他失败」' \
    '由复审补跑核实，不为此打回' '在本轮提交上只跑这一条，连续 3 次都通过' '失败数照实写，不写成全绿' '`gh pr checks` 里失败或被取消的行仍按第四节第 ① 步打回')
[ -z "$probs" ] && ok "复审：核对理由并亲手单跑，自己跑出的失败同样要连过 3 次，CI 除外" || bad "复审的偶发失败规则不全" "$probs"
for o in scope-heavy scope-plain scope-replace; do for f in review review-autopilot; do
    t=$(<"$TMP/out-$o/$f.md")
    probs=$(missing_in "$t" '| ① 照拦关卡（工具自带，任何项目规则都不能降级） | `gh pr checks` 有失败或被取消的行？')
    grep -qF '| 有失败 | 照测试红打回 |' <<<"$t" && probs+="还留着不分情况的打回; "
    [ -z "$probs" ] && ok "$o/$f：CI 照拦还在，没有不分情况的「有失败就打回」" || bad "$o/$f：打回规则不对" "$probs"
done; done
# 托管段排在最后、冲突时以它为准：例外要写在它自己那里，不能只在前一节有
for o in scope-heavy scope-plain scope-replace; do
    ap=$(section_of "$TMP/out-$o/review-autopilot.md" '# 托管规则（本条是托管条目）')
    probs=$(missing_in "$ap" '有失败就不能判通过，只有照那一节确认过的「无关的偶发失败」除外' '必须写在总结段的注意事项里' \
        '不计入 `failed`，正文同时写明整套那次原本的失败数和用例名，不写成整套全绿；其他失败一律计入 `failed`')
    [ "$(grep -oF '有失败就不能判通过' <<<"$ap" | wc -l)" = 1 ] || probs+="「有失败就不能判通过」不是恰好一处; "
    [ -z "$probs" ] && ok "$o：托管段带同一个例外，机器计数和原始失败数分开写" || bad "$o：托管段的例外不对" "$probs"
done

# ════════ 【8】一次性交付不跑项目测试（GitHub#956）════════
# 规则只在「测试写多少」里；【7】已证明六份成品各带一份逐字相同的原文，这里点名每条规则都在、别处的指引都在
echo "── 【8】一次性交付：规则送到、例外不被后面的段落盖回去、清单命令真的列全 ──"
new_project oneoff none
OV='本项目规定：每个 PR 都跑整站验收，修 bug 先写回归测试。'
(
    cd "$P/seed" || exit 1
    d=.agents/skills/cavil-loop/prompts; mkdir -p "$d" || exit 1
    for t in new-issue issue-comment pr-comment review; do printf '%s\n第二行原文\n' "$OV" > "$d/$t.extra.md" || exit 1; done
    git add -A && git commit -qm extra && git push -q origin HEAD:main
) >/dev/null 2>&1 || fixture_die "附加要求没推上主干"
add_config 'HEAVY_TEST_COMMANDS="npm run verify:local"'
dispatch_all "$P" "$TMP/out-oneoff"
ONE_RULES=('**两条同时满足才算一次性交付：**' '做完交付就结束，脚本以后不会定期或反复使用' '依赖清单、构建 / 部署 / 测试配置、已有的测试'
           '| 决定跑不跑测试、要不要排队之前 | worker agent |' '| 提交并推送之后、交出去之前 | worker agent |' '| 复审时 | 复审 agent |'
           '会被程序读取的文字（提示词模板、网站内容）算产品' '会修改或删除线上已有数据的，不适用' '不符合，PR 却仍写着跳过项目回归：打回' '不符合，PR 也没写跳过：不因此打回，照常规规则审' '清单读取失败，或有一个文件说不准，按不适用处理，照常测试'
           '后来碰了产品，就删掉这句话，照常测试' '`一次性交付，未改动产品代码/构建配置，跳过项目回归测试`'
           '| 1 | 安全限制、CI 变红、合并冲突、适用的硬规则 | 照旧，不放宽 |' '**点名**一次性交付也要测 | 照要求测 |' '| 3 | 本节规则 | 免跑 |' '不管写在本说明的哪一段、项目的哪份文件 | 不适用 |')
for o in present replace oneoff; do
    probs=""
    for f in review review-autopilot "${WORKERS[@]}"; do
        t=$(section_of "$TMP/out-$o/$f.md" "$TW_HEAD"); m=$(missing_in "$t" "${ONE_RULES[@]}")
        [ -z "$m" ] || probs+="$f $m"
    done
    [ -z "$probs" ] && ok "$o：条件、三个核对时点、恢复条件、优先级六份都在" || bad "$o：一次性交付的规则不全" "$probs"
done
# 附加要求排在规则后面、写着「以这一段为准」：开头要带例外，项目原文一字不变
probs=""
for f in review review-autopilot "${WORKERS[@]}"; do
    t=$(section_of "$TMP/out-oneoff/$f.md" '# 本项目的附加要求')
    m=$(missing_in "$t" '两者冲突时**以这一段为准**' '只有一个例外：一次性交付测不测' '一般测试要求对它不适用，点名一次性交付也要测的照测')
    [ -z "$m" ] || probs+="$f $m"
    [ "$(grep -A1 -xF -- "$OV" <<<"$t")" = "$OV"$'\n第二行原文' ] || probs+="$f 项目原文变了; "
done
[ -z "$probs" ] && ok "附加要求的开头六份都带例外，项目原文不变" || bad "附加要求又盖过了规则" "$probs"
probs=""
for f in review review-autopilot; do
    t=$(section_of "$TMP/out-oneoff/$f.md" "$CONVERGE_HEAD")
    m=$(missing_in "$t" '**一次性交付先单独判断**' '核对属实的一次性交付，里面的一般测试要求不适用' '没写长期测试不算漏测，查 PR 和查方案都一样')
    [ -z "$m" ] || probs+="$f $m"
done
m=$(missing_in "$(section_of "$TMP/out-oneoff/review-autopilot.md" '# 托管规则（本条是托管条目）')" '不跑项目测试，也不为凑数抽跑' '每个有明确对错的核验项算一项' '一项都没核验就不判通过' '一次性交付除外，照第 2 步计交付物核验项数')
[ -z "$m" ] || probs+="托管段 $m"
for f in review review-autopilot "${WORKERS[@]}"; do
    m=$(missing_in "$(section_of "$TMP/out-oneoff/$f.md" '# 重测试排队')" '不跑这些命令，不进队列')
    [ -z "$m" ] || probs+="$f 排队段 $m"
done
for f in issue-comment pr-comment sub-issue; do
    m=$(missing_in "$(sub_section "$TMP/out-oneoff/$f.md" '## 测试跑多少')" '先判断是不是一次性交付：决定跑不跑测试、要不要排队之前')
    [ -z "$m" ] || probs+="$f $m"
done
has "$TMP/out-oneoff/issue-comment.md" '一次性交付不写，见同一段的「一次性交付」一节' || probs+="开发步骤没有例外; "
has "$TMP/out-oneoff/pr-comment.md" '一次性交付不补，见同一段的「一次性交付」一节' || probs+="返工步骤没有例外; "
has "$TMP/out-oneoff/new-issue.md" '在方案里写明，验收只列交付物核验' || probs+="方案的验收标准没有例外; "
[ -z "$probs" ] && ok "收敛规则、托管通过数、排队段、开发 / 返工 / 方案几处都指向这一节" || bad "有一处旧说法会盖过新规则" "$probs"

# 清单命令：从真实派工的成品里取，在真实仓库里跑
LIST_CMD=$(section_of "$TMP/out-oneoff/issue-comment.md" "$TW_HEAD" | awk '/^```bash$/{on=1; b=""; next} on && /^```$/{on=0; if (b ~ /merge-base FETCH_HEAD/) printf "%s", b; next} on{b=b $0 "\n"}')
[ -n "$LIST_CMD" ] && ok "成品里取到了清单命令" || bad "成品里没取到清单命令"
OG="$TMP/oneoff-git"
oneoff_repo() {   # 主干有网站文件，分支上已提交一个剪辑脚本
    rm -rf "$OG"; mkdir -p "$OG" && git init -q --bare "$OG/up.git" && git clone -q "$OG/up.git" "$OG/wt" 2>/dev/null \
        && cd "$OG/wt" && mkdir -p src scripts && echo site > src/a.js && git add -A && git commit -qm base && git push -q origin HEAD:main \
        && git checkout -qb work
}
list_files() { (cd "$OG/wt/${2:-.}" && bash -c "${LIST_CMD//'<目标分支>'/$1}" 2>/dev/null) | paste -sd' '; }
(oneoff_repo && mkdir promo && echo cut > promo/cut.sh) || fixture_die "首次交付的仓库没建好"
check "首次交付还没提交：列出剪辑脚本" "$(list_files main)" "promo/cut.sh"
check "目标分支读不到：说读取失败，不当成没有改动" "$(list_files missing)" "清单读取失败"
(cd "$OG/wt" && git add -A && git commit -qm cut && mv src/a.js scripts/a.js) || fixture_die "返工的仓库没建好"
check "返工移走产品文件（没暂存）：新旧位置都列出" "$(list_files main)" "promo/cut.sh scripts/a.js src/a.js"
(cd "$OG/wt" && git add -A) || fixture_die "没暂存上"
check "返工移走产品文件（已暂存，在子目录里跑）：新旧位置都列出" "$(list_files main promo)" "promo/cut.sh scripts/a.js src/a.js"

# 项目把子项目设成「平时不显示差异」、本机设成「只列当前目录」：两种清单照样列全
FINAL_CMD=$(section_of "$TMP/out-oneoff/review.md" "$TW_HEAD" | grep -oE 'git fetch [^`]*FETCH_HEAD\.\.\.<提交>')
[ -n "$FINAL_CMD" ] && ok "成品里取到了最终提交的清单命令" || bad "成品里没取到最终提交的清单命令"
final_files() { local c="${FINAL_CMD//'<目标分支>'/main}"; (cd "$OG/wt/docs" && bash -c "${c//'<提交>'/HEAD}") | sort | paste -sd' '; }
(
    oneoff_repo && git init -q "$OG/sub" && cd "$OG/sub" && echo 1 > app.js && git add -A && git commit -qm v1 \
        && cd "$OG/wt" && git checkout -q -B main origin/main && git -c protocol.file.allow=always submodule add -q "$OG/sub" site \
        && git config -f .gitmodules submodule.site.ignore all && git add -A && git commit -qm sub && git push -q origin HEAD:main \
        && git checkout -q -B work && git config diff.relative true && mkdir docs && echo hi > docs/a.md \
        && git add docs && echo tmp > site/tmp.txt
) >/dev/null 2>&1 || fixture_die "带子项目的仓库没建好"
check "子项目里只多了不提交的临时文件：不算换版本，不列出它" "$(list_files main docs)" "docs/a.md"
(cd "$OG/wt/site" && echo 2 > app.js) || fixture_die "子项目里的文件没改上"
check "子项目里改了文件、还没在子项目里提交：进不了这个 PR，同样不列" "$(list_files main docs)" "docs/a.md"
(cd "$OG/wt/site" && git commit -qam v2) || fixture_die "子项目的新版本没提交上"
check "子项目换了版本、还没暂存：排队前的清单列出它" "$(list_files main docs)" "docs/a.md site"
(cd "$OG/wt" && git add -f site) || fixture_die "子项目版本没暂存上"
check "子项目换了版本、已暂存：排队前的清单列出它" "$(list_files main docs)" "docs/a.md site"
(cd "$OG/wt" && git commit -qm bump) || fixture_die "子项目版本没提交上"
check "提交以后：最终提交的清单也列出它（在子目录里跑）" "$(final_files)" "docs/a.md site"
check "对照：不带那几个参数，在同一处确实会漏" "$(cd "$OG/wt/docs" && git diff --name-only origin/main...HEAD | paste -sd' ')" "a.md"

# 远端有个标签也叫 main，正指向这次提交：拉到标签的话，和自己比，清单是空的
(oneoff_repo && mkdir docs && echo hi > docs/guide.md && echo changed > src/a.js && git add -A && git commit -qm change \
    && git push -q origin HEAD:refs/tags/main) || fixture_die "带同名标签的仓库没建好"
check "远端有同名标签：排队前的清单照样列全" "$(list_files main)" "docs/guide.md src/a.js"
check "远端有同名标签：最终提交的清单照样列全" "$(final_files)" "docs/guide.md src/a.js"

# ════════ 【3】修复范围脚本 ════════
echo "── 【3】修复范围脚本 ──"
G="$TMP/gh-data"; mkdir -p "$G" "$TMP/bin3"
REAL_GIT=$(command -v git)
# 假 gh：gh api [--paginate] <路径> [--jq 表达式]；数据是 $G 下的文件，fail-<键> 存在 = 这个请求失败
cat > "$TMP/bin3/gh" <<'SH'
#!/usr/bin/env bash
[ "$1" = api ] || exit 9
shift
path="" jqx=""
while [ $# -gt 0 ]; do
    case "$1" in --paginate) shift ;; --jq) jqx="$2"; shift 2 ;; *) path="$1"; shift ;; esac
done
key=$(printf '%s' "$path" | tr '/' '_')
printf '%s\n' "$path" >> "$GH_DATA/calls"
[ ! -e "$GH_DATA/fail-$key" ] || { echo "HTTP 500" >&2; exit 1; }
f="$GH_DATA/$key.json"
[ -f "$f" ] || { echo "gh: Not Found (HTTP 404)" >&2; exit 1; }
if [ -n "$jqx" ]; then jq -r "$jqx" < "$f"; else cat "$f"; fi
SH
# git 包一层：GIT_FAIL=<子命令> 时那个子命令失败（退出码 128），其余照常
cat > "$TMP/bin3/git" <<SH
#!/usr/bin/env bash
for a in "\$@"; do
    if [ -n "\${GIT_FAIL:-}" ] && [ "\$a" = "\$GIT_FAIL" ]; then echo "fatal: injected" >&2; exit 128; fi
    case "\$a" in -*) ;; *) break ;; esac
done
exec "$REAL_GIT" "\$@"
SH
chmod +x "$TMP/bin3/gh" "$TMP/bin3/git"
SCOPE="$REPO_DIR/scripts/review-scope.sh"
echo '{"login":"loop-bot"}' > "$G/user.json"

UP="$TMP/scope-up.git"; git init -q --bare "$UP"
SEED="$TMP/scope-seed"; git clone -q "$UP" "$SEED" 2>/dev/null
WT="$TMP/scope-wt"
g() { git -C "$SEED" "$@"; }
commit_file() { printf '%s\n' "$2" > "$SEED/$1"; g add -A; g commit -qm "$3"; }
lines() { local i; for i in $(seq 1 "$1"); do echo "line $i"; done; }
lines 10 > "$SEED/a.txt"; lines 10 > "$SEED/b.txt"; g add -A; g commit -qm base; g push -q origin HEAD:main

# PR 的提交推到 refs/pull/<N>/head；PR 接口返回最新提交与目标分支
set_pr() {   # <N> <提交> [目标分支]
    g push -q -f origin "$2:refs/pull/$1/head"
    jq -n --arg h "$(g rev-parse "$2")" --arg b "${3:-main}" '{head: {sha: $h}, base: {ref: $b}}' > "$G/repos_o_r_pulls_$1.json"
}
# 结论评论：<N> <提交 / 原样标记行>；第二个参数是 40 位提交号就写成代码基线标记
review_comments() {   # <N> <标记行>...
    local n="$1"; shift
    local arr='[]' m i=1
    for m in "$@"; do
        arr=$(jq -c --arg b "<!-- codex-review-round:$i -->"$'\n'"$m"$'\n'"## ❌ 复审未通过" --argjson id "$((1000 + i))" \
            '. + [{id: $id, user: {login: "loop-bot"}, body: $b}]' <<<"$arr")
        i=$((i + 1))
    done
    # 别的账号发的、带着另一个基线的评论：不算
    arr=$(jq -c '. + [{id: 9, user: {login: "someone"}, body: "<!-- codex-review-round:9 -->\n<!-- review-baseline: code head=0000000000000000000000000000000000000000 base=main -->"}]' <<<"$arr")
    printf '%s\n' "$arr" > "$G/repos_o_r_issues_${n}_comments.json"
}
code_mark() { printf '<!-- review-baseline: code head=%s base=%s -->' "$(g rev-parse "$1")" "${2:-main}"; }
run_scope() {   # <参数>...：在 worktree 里跑，打印第一行，差异存进 $TMP/scope-out
    rm -rf "$WT"; git clone -q "$UP" "$WT" 2>/dev/null
    (cd "$WT" && PATH="$TMP/bin3:$PATH" GH_DATA="$G" bash "$SCOPE" --repo o/r "$@") > "$TMP/scope-out" 2>/dev/null
    echo "rc=$? $(head -1 "$TMP/scope-out")"
}

# PR 1：在 a.txt 上改了第 2 行（上轮审过的提交 P1），之后的情形各自从这里长
g checkout -qb pr1 main
sed -i 's/^line 2$/line 2 pr/' "$SEED/a.txt"; g commit -qam "pr: a2"; P1=$(g rev-parse HEAD)

# 行 1：首轮
set_pr 1 "$P1"; review_comments 1 "$(code_mark "$P1")"
check "代码 1：最近人工动作后的第 1 轮 → full first-round" "$(run_scope pr 1 --round 1)" "rc=0 full first-round"
# 行 2：读评论失败
touch "$G/fail-repos_o_r_issues_1_comments"
check "代码 2：读评论失败 → full read-failed" "$(run_scope pr 1 --round 2)" "rc=0 full read-failed"
rm -f "$G/fail-repos_o_r_issues_1_comments"
touch "$G/fail-repos_o_r_pulls_1"
check "代码 2：读 PR 失败 → full read-failed" "$(run_scope pr 1 --round 2)" "rc=0 full read-failed"
rm -f "$G/fail-repos_o_r_pulls_1"
# 行 3：最新一条结论没有基线标记 / 标记格式不符（更早那条有标记也不认）
review_comments 1 "$(code_mark "$P1")" "（没有基线标记）"
check "代码 3：最新结论没有基线标记 → full no-baseline" "$(run_scope pr 1 --round 2)" "rc=0 full no-baseline"
review_comments 1 "<!-- review-baseline: code head=$(g rev-parse --short "$P1") base=main -->"
check "代码 3：标记格式不符 → full no-baseline" "$(run_scope pr 1 --round 2)" "rc=0 full no-baseline"
printf '[{"id":9,"user":{"login":"someone"},"body":"<!-- codex-review-round:1 -->\\n%s"}]\n' "$(code_mark "$P1")" > "$G/repos_o_r_issues_1_comments.json"
check "代码 3：只有别的账号的结论 → full no-baseline" "$(run_scope pr 1 --round 2)" "rc=0 full no-baseline"
# 行 4：改投分支
review_comments 1 "$(code_mark "$P1" release)"
check "代码 4：目标分支与标记不同 → full base-changed" "$(run_scope pr 1 --round 2)" "rc=0 full base-changed"
# 行 5：上轮审过的提交取不到 / 拉取失败
review_comments 1 "<!-- review-baseline: code head=1234567890123456789012345678901234567890 base=main -->"
check "代码 5：上轮审过的提交取不到 → full baseline-missing" "$(run_scope pr 1 --round 2)" "rc=0 full baseline-missing"
review_comments 1 "$(code_mark "$P1")"
check "代码 5：拉取失败 → full baseline-missing" "$(GIT_FAIL=fetch run_scope pr 1 --round 2)" "rc=0 full baseline-missing"
# 行 6：强推（上轮的提交不在本轮历史里）
g checkout -q -b pr1-rewritten main; sed -i 's/^line 2$/line 2 rewritten/' "$SEED/a.txt"; g commit -qam rewritten
set_pr 1 pr1-rewritten
check "代码 6：变基 / 强推 → full history-rewritten" "$(run_scope pr 1 --round 2)" "rc=0 full history-rewritten"
# 行 7：分叉点算不出（目标分支和 PR 没有共同祖先）
g checkout -q --orphan unrelated; g rm -rqf . ; echo z > "$SEED/z.txt"; g add -A; g commit -qm unrelated; g push -q origin HEAD:unrelated
set_pr 1 "$P1" unrelated; review_comments 1 "$(code_mark "$P1" unrelated)"
check "代码 7：分叉点算不出 → full read-failed" "$(run_scope pr 1 --round 2)" "rc=0 full read-failed"
# 行 9、10：合成出别的错、比较失败
set_pr 1 "$P1"; review_comments 1 "$(code_mark "$P1")"
check "代码 9：合成出错 → full read-failed" "$(GIT_FAIL=merge-tree run_scope pr 1 --round 2)" "rc=0 full read-failed"
check "代码 10：比较失败 → full read-failed" "$(GIT_FAIL=diff run_scope pr 1 --round 2)" "rc=0 full read-failed"
# 行 11：没有新提交
check "代码 11：没有新提交 → scope 0" "$(run_scope pr 1 --round 2)" "rc=0 scope 0"
[ "$(wc -l < "$TMP/scope-out")" = 1 ] && ok "代码 11：scope 0 后面没有差异" || bad "代码 11：scope 0 后面还有内容"
# 行 11：只同步了主干——主干改了 PR 也改的同一个文件（另一处）
g checkout -q main; sed -i 's/^line 9$/line 9 main/' "$SEED/a.txt"; g commit -qam "main: a9"; g push -q origin HEAD:main
g checkout -q pr1; g merge -q --no-edit main >/dev/null; set_pr 1 pr1
check "代码 11：只合入主干（同一文件另一处）→ scope 0" "$(run_scope pr 1 --round 2)" "rc=0 scope 0"
# 行 12：同步主干之后在同一文件实改一行 → 只列这一行
sed -i 's/^line 5$/line 5 fix/' "$SEED/a.txt"; g commit -qam "fix: a5"; set_pr 1 pr1
check "代码 12：同步主干后实改一行 → scope 1" "$(run_scope pr 1 --round 2)" "rc=0 scope 1"
if grep -q '^+line 5 fix$' "$TMP/scope-out" && grep -q '^-line 5$' "$TMP/scope-out" \
   && ! grep -q 'line 9 main' "$TMP/scope-out" && [ "$(grep -c '^[-+][^-+]' "$TMP/scope-out")" = 2 ]; then
    ok "代码 12：差异只有修复的那一行，主干带进来的不在里面"
else bad "代码 12：差异不对" "$(cat "$TMP/scope-out")"; fi
# 目标是纯 issue、结论评论发在 issue 上：--on
cp "$G/repos_o_r_issues_1_comments.json" "$G/repos_o_r_issues_77_comments.json"; echo '[]' > "$G/repos_o_r_issues_1_comments.json"
check "代码：结论评论在 issue 上（--on）→ 照样找到基线" "$(run_scope pr 1 --round 2 --on 77)" "rc=0 scope 1"
# 行 8：PR 与主干改同一行，PR 本轮手工解决冲突
g checkout -q -b pr2 main; sed -i 's/^line 3$/line 3 pr/' "$SEED/b.txt"; g commit -qam "pr2: b3"; P2=$(g rev-parse HEAD)
set_pr 2 "$P2"; review_comments 2 "$(code_mark "$P2")"
g checkout -q main; sed -i 's/^line 3$/line 3 main/' "$SEED/b.txt"; g commit -qam "main: b3"; g push -q origin HEAD:main
g checkout -q pr2; g merge -q --no-edit main >/dev/null 2>&1
sed -i -e '/^<<<<<<<\|^=======\|^>>>>>>>/d' -e '/^line 3 main$/d' "$SEED/b.txt"; g commit -qam "resolve" >/dev/null 2>&1
set_pr 2 pr2; R2=$(g rev-parse pr2)
check "代码 8：PR 手工解决了与主干的内容冲突 → scope，冲突文件算进去" "$(run_scope pr 2 --round 3)" "rc=0 scope 1"
if grep -q '^===== 与主干冲突的文件：b.txt =====$' "$TMP/scope-out" && grep -q '^ *[0-9]*| <<<<<<< ' "$TMP/scope-out" \
   && grep -q '^ *[0-9]*| line 3 main$' "$TMP/scope-out" && grep -q '^本轮提交里残留的冲突标记：无$' "$TMP/scope-out" \
   && grep -q '^-line 3 main$' "$TMP/scope-out" && ! grep -q '^[-+]line 2 pr' "$TMP/scope-out"; then
    ok "代码 8：列出冲突原样（两边各一行）和「残留标记：无」，差异是解法本身，上轮审过的改动不在里面"
else bad "代码 8：冲突段不对" "$(cat "$TMP/scope-out")"; fi
# 同一处冲突，解冲突时还顺手改了别的文件：那个文件也在范围里
sed -i 's/^line 7$/line 7 extra/' "$SEED/a.txt"; g commit -qam "extra" >/dev/null; set_pr 2 pr2
check "代码 8：解冲突时还改了别的文件 → scope 2" "$(run_scope pr 2 --round 3)" "rc=0 scope 2"
grep -q '^+line 7 extra$' "$TMP/scope-out" && ok "代码 8：别的改动也在差异里" || bad "代码 8：别的改动不见了" "$(cat "$TMP/scope-out")"
# worker 把冲突标记原样提交：和带标记的合成结果一样，普通差异为空——冲突文件照样列出、残留标记逐行列出，不是空范围
g checkout -q -b pr2-markers "$R2"; g reset -q --hard "$R2~1"; g merge -q --no-edit main >/dev/null 2>&1
MT=$(g merge-tree --write-tree "$P2" "$(g rev-parse main)" | head -1); g show "$MT:b.txt" > "$SEED/b.txt"; g commit -qam "keep markers" >/dev/null 2>&1
set_pr 2 pr2-markers
check "代码 8：冲突标记原样提交 → 仍是 scope 1（不会报成空范围）" "$(run_scope pr 2 --round 3)" "rc=0 scope 1"
if grep -q '^普通差异里没有这个文件' "$TMP/scope-out" && grep -q '^本轮提交里残留的冲突标记：$' "$TMP/scope-out" \
   && [ "$(grep -c '^ *[0-9]*| \(<<<<<<<\|=======\|>>>>>>>\)' "$TMP/scope-out")" -ge 6 ]; then
    ok "代码 8：残留的三行冲突标记逐行列出（冲突原样三行 + 残留三行）"
else bad "代码 8：残留标记没列出" "$(cat "$TMP/scope-out")"; fi
# 改名 / 删除冲突：带标记的树里没有能读的冲突原样 → 照旧全量
g checkout -q -b pr3 main; sed -i 's/^line 4$/line 4 pr3/' "$SEED/b.txt"; g commit -qam "pr3: b4"; P3=$(g rev-parse HEAD)
set_pr 3 "$P3"; review_comments 3 "$(code_mark "$P3")"
g checkout -q main; g rm -q b.txt; g commit -qm "main: drop b"; g push -q origin HEAD:main
g checkout -q pr3; g merge -q --no-edit main >/dev/null 2>&1; g rm -q b.txt >/dev/null 2>&1; g commit -qm "resolve: drop" >/dev/null 2>&1
set_pr 3 pr3
check "代码 8：修改 / 删除冲突 → full merge-conflict" "$(run_scope pr 3 --round 3)" "rc=0 full merge-conflict"
# 内容冲突，但仓库对这个文件关了文本差异（-diff）：解法在差异里只剩「二进制文件有差异」，看不到 → 照旧全量
g checkout -q main; lines 5 > "$SEED/c.txt"; printf 'c.txt -diff\n' > "$SEED/.gitattributes"; g add -A; g commit -qm "c + attrs"; g push -q origin HEAD:main
g checkout -q -b pr4 main; sed -i 's/^line 2$/line 2 pr4/' "$SEED/c.txt"; g commit -qam "pr4: c2"; P4=$(g rev-parse HEAD)
set_pr 4 "$P4"; review_comments 4 "$(code_mark "$P4")"
g checkout -q main; sed -i 's/^line 2$/line 2 main/' "$SEED/c.txt"; g commit -qam "main: c2"; g push -q origin HEAD:main
g checkout -q pr4; g merge -q --no-edit main >/dev/null 2>&1; lines 5 | sed 's/^line 2$/line 2 resolved/' > "$SEED/c.txt"; g commit -qam "resolve c" >/dev/null 2>&1
set_pr 4 pr4
check "代码 8：冲突文件的解法在差异里看不到（关了文本差异）→ full merge-conflict" "$(run_scope pr 4 --round 3)" "rc=0 full merge-conflict"
rm -f "$SEED/.gitattributes"; g checkout -q main; g rm -q .gitattributes; g commit -qm "drop attrs"; g push -q origin HEAD:main

# 基线由复审从受保护读取的输出里交进来（--baseline-mark）：命令一条评论都不读——评论接口设成必失败也照样算出范围
g checkout -q pr1
touch "$G/fail-repos_o_r_issues_1_comments"; rm -f "$G/calls"; set_pr 1 pr1
check "交进来的基线 → 照样 scope 1" "$(run_scope pr 1 --round 2 --baseline-mark "$(code_mark "$P1")")" "rc=0 scope 1"
if [ -s "$G/calls" ] && ! grep -q '/comments' "$G/calls"; then ok "交进来的基线时没有任何评论请求（只读了 PR）"
else bad "交进来的基线时仍请求了评论（或一条请求都没记下）" "$(cat "$G/calls" 2>/dev/null)"; fi
check "交进来的基线格式不对 → full no-baseline" "$(run_scope pr 1 --round 2 --baseline-mark '## ❌ 复审未通过')" "rc=0 full no-baseline"
check "交进来的基线为空（受保护读取里没找到）→ full no-baseline" "$(run_scope pr 1 --round 2 --baseline-mark '')" "rc=0 full no-baseline"
check "交进来的基线 + 第 1 轮 → full first-round" "$(run_scope pr 1 --round 1 --baseline-mark "$(code_mark "$P1")")" "rc=0 full first-round"
rm -f "$G/fail-repos_o_r_issues_1_comments"
out=$(cd "$WT" && PATH="$TMP/bin3:$PATH" GH_DATA="$G" bash "$SCOPE" --repo o/r plan 9 --round 2 --comment 1 --baseline-mark x 2>/dev/null); rc=$?
check "方案模式不接受 --baseline-mark → 用法错误" "rc=$rc out=$out" "rc=2 out="

# 用法错误：退出码 2，不输出结论
out=$(cd "$WT" && PATH="$TMP/bin3:$PATH" GH_DATA="$G" bash "$SCOPE" --repo o/r pr 1 2>/dev/null); rc=$?
check "用法错误（没给轮次）→ 退出码 2、没有输出" "rc=$rc out=$out" "rc=2 out="

# 基线只认结论评论的第一、二行：之后一条普通评论里引用了旧的轮次标记和基线标记，不算新的结论
review_comments 1 "$(code_mark "$P1")"
jq -c --arg b "说明一下上一轮的标记：
<!-- codex-review-round:1 -->
<!-- review-baseline: code head=1234567890123456789012345678901234567890 base=main -->" \
    '. + [{id: 4000, user: {login: "loop-bot"}, body: $b}]' "$G/repos_o_r_issues_1_comments.json" > "$G/q.json" && mv "$G/q.json" "$G/repos_o_r_issues_1_comments.json"
set_pr 1 "$P1"
check "代码 3：后来的普通评论引用了旧标记 → 仍按真正的结论算（scope 0）" "$(run_scope pr 1 --round 2)" "rc=0 scope 0"

echo "── 【3】方案 ──"
B501=$'## 方案 v1\n\n第一段\n第二段'
B502=$'## 方案 v2\n\n第一段\n第二段改了'
cmt() {   # <id> <正文> [作者] [所在 issue]
    jq -n --argjson id "$1" --arg b "$2" --arg u "${3:-loop-bot}" --arg i "${4:-9}" \
        '{id: $id, user: {login: $u}, body: $b, issue_url: ("https://api.github.com/repos/o/r/issues/" + $i)}' > "$G/repos_o_r_issues_comments_$1.json"
}
# 输出里「本轮方案全文」那一段（不含末尾补的换行）
shown_text() { awk '/^===== 本轮方案全文/ { f = 1; next } /^===== 全文结束 =====$/ { f = 0 } f' "$TMP/scope-out" | sed -e '$ s/$//' | python3 -c 'import sys; d=sys.stdin.read(); sys.stdout.write(d[:-1] if d.endswith("\n") else d)'; }
cmt 501 "$B501"; cmt 502 "$B502"
# 指纹用系统的 sha256sum 独立算（不经被测代码）：GitHub 返回的正文原样，不加换行
FP501=$(printf '%s' "$B501" | sha256sum | cut -d' ' -f1); FP502=$(printf '%s' "$B502" | sha256sum | cut -d' ' -f1)
scope_cmd() { (cd "$WT" && PATH="${SCOPE_PATH:-$TMP/bin3:$PATH}" GH_DATA="$G" bash "$SCOPE" --repo o/r "$@"); }
plan_mark() { printf '<!-- review-baseline: plan comment=%s sha256=%s -->' "$1" "$2"; }
review_comments 9 "$(plan_mark 501 "$FP501")"
check "方案 1：第 1 轮 → full first-round" "$(run_scope plan 9 --round 1 --comment 502)" "rc=0 full first-round"
check "方案：第 1 轮也给出本轮评论的 current 指纹" "$(sed -n 2p "$TMP/scope-out")" "current sha256=$FP502"
review_comments 9 "（没有基线标记）"
check "方案 1：找不到上轮标记 → full no-baseline" "$(run_scope plan 9 --round 2 --comment 502)" "rc=0 full no-baseline"
touch "$G/fail-repos_o_r_issues_9_comments"
check "方案 1：读评论失败 → full read-failed" "$(run_scope plan 9 --round 2 --comment 502)" "rc=0 full read-failed"
rm -f "$G/fail-repos_o_r_issues_9_comments"
review_comments 9 "$(plan_mark 599 "$FP501")"
check "方案 2：上一版评论已删除 → full deleted" "$(run_scope plan 9 --round 2 --comment 502)" "rc=0 full deleted"
review_comments 9 "$(plan_mark 501 "$(printf '%064d' 0)")"
check "方案 3：上一版被原地编辑过（指纹不同）→ full edited" "$(run_scope plan 9 --round 2 --comment 502)" "rc=0 full edited"
review_comments 9 "$(plan_mark 501 "$FP501")"
check "方案 4：上一版就是本轮这条 → full same-comment" "$(run_scope plan 9 --round 2 --comment 501)" "rc=0 full same-comment"
check "方案 5：另一条新评论、指纹一致 → scope 1" "$(run_scope plan 9 --round 2 --comment 502)" "rc=0 scope 1"
check "方案 5：第二行是本轮评论的 current 指纹" "$(sed -n 2p "$TMP/scope-out")" "current sha256=$FP502"
if grep -q '^+第二段改了$' "$TMP/scope-out" && grep -q '^-第二段$' "$TMP/scope-out" && ! grep -q '^[-+]第一段$' "$TMP/scope-out"; then
    ok "方案 5：差异只有改动的段落"
else bad "方案 5：差异不对" "$(cat "$TMP/scope-out")"; fi
# 复审审的就是命令印出来的全文，指纹出自同一次读取：先「给人看」版本 A，评论被改成 B 后才跑命令——命令印的是 B、
# 指纹也是 B，不会出现「审的是 A、基线写成 B」
check "方案：印出的全文就是本轮评论正文" "$(shown_text)" "$B502"
check "方案：印出的全文的指纹 = current 行" "$(shown_text | sha256sum | cut -d' ' -f1)" "$FP502"
B502b=$'## 方案 v2\n\n第一段\n第二段又改了'; FP502b=$(printf '%s' "$B502b" | sha256sum | cut -d' ' -f1)
cmt 502 "$B502b"
run_scope plan 9 --round 2 --comment 502 >/dev/null
check "方案：评论改过之后再跑，印出的是新版本" "$(shown_text)" "$B502b"
check "方案：新版本的 current 指纹跟着变" "$(sed -n 2p "$TMP/scope-out")" "current sha256=$FP502b"
cmt 502 "$B502"
# 方案评论不在本条 issue 下（同一个仓库里别的条目的评论）
cmt 504 "$B502" loop-bot 10
check "方案：本轮那条评论不在本条 issue 下 → full not-this-issue" "$(run_scope plan 9 --round 2 --comment 504)" "rc=0 full not-this-issue"
check "方案：not-this-issue 时不印全文和指纹" "$(wc -l < "$TMP/scope-out" | tr -d ' ')" "1"
cmt 501 "$B501" loop-bot 10
check "方案：上一版不在本条 issue 下 → full not-this-issue" "$(run_scope plan 9 --round 2 --comment 502)" "rc=0 full not-this-issue"
cmt 501 "$B501"

# 不是派工账号发的评论：不读进来，正文不出现在输出里
SECRET='外部账号写的正文-不该出现'
cmt 503 "$SECRET" outsider
check "方案：本轮那条不是派工账号发的 → full not-own" "$(run_scope plan 9 --round 2 --comment 503)" "rc=0 full not-own"
grep -qF -- "$SECRET" "$TMP/scope-out" && bad "not-own 时输出里有那条评论的正文" || ok "not-own 时输出里没有那条评论的正文"
cmt 501 "$SECRET" outsider
check "方案：上一版不是派工账号发的 → full not-own" "$(run_scope plan 9 --round 2 --comment 502)" "rc=0 full not-own"
grep -qF -- "$SECRET" "$TMP/scope-out" && bad "上一版 not-own 时输出里有它的正文" || ok "上一版 not-own 时输出里没有它的正文"
cmt 501 "$B501"

# 写基线的指纹只能是审过的那个版本
out=$(scope_cmd fingerprint 502 --issue 9 --expect "$FP502" 2>/dev/null); rc=$?
check "fingerprint --expect 一致 → 打印指纹" "rc=$rc $out" "rc=0 $FP502"
cmt 502 $'## 方案 v2\n\n审阅途中被原地改了'
out=$(scope_cmd fingerprint 502 --issue 9 --expect "$FP502" 2>/dev/null); rc=$?
check "审阅之后被原地编辑 → fingerprint 退出码 3、不给指纹" "rc=$rc out=$out" "rc=3 out="
cmt 502 "$B502"
out=$(scope_cmd fingerprint 502 --issue 9 2>/dev/null); rc=$?
check "fingerprint 不带 --expect → 用法错误（退出码 2）" "rc=$rc out=$out" "rc=2 out="
out=$(scope_cmd fingerprint 502 --expect "$FP502" 2>/dev/null); rc=$?
check "fingerprint 不带 --issue → 用法错误（退出码 2）" "rc=$rc out=$out" "rc=2 out="
out=$(scope_cmd fingerprint 502 --issue 10 --expect "$FP502" 2>/dev/null); rc=$?
check "fingerprint 评论不在这个 issue 下 → 退出码 1、不给指纹" "rc=$rc out=$out" "rc=1 out="
out=$(scope_cmd fingerprint 503 --issue 9 --expect "$FP502" 2>/dev/null); rc=$?
check "fingerprint 别的账号的评论 → 退出码 1、不给指纹" "rc=$rc out=$out" "rc=1 out="

# sha256 工具：只有 macOS 那种 shasum、两个都没有
mkdir -p "$TMP/path-shasum" "$TMP/path-none"
for dir in /usr/local/bin /usr/bin /bin; do
    [ -d "$dir" ] || continue
    for exe in "$dir"/*; do
        n="${exe##*/}"
        [ "$n" = sha256sum ] && continue
        [ -e "$TMP/path-shasum/$n" ] || ln -s "$exe" "$TMP/path-shasum/$n"
        [ "$n" = shasum ] && continue
        [ -e "$TMP/path-none/$n" ] || ln -s "$exe" "$TMP/path-none/$n"
    done
done
if [ -e "$TMP/path-shasum/shasum" ]; then
    export SCOPE_PATH="$TMP/bin3:$TMP/path-shasum"
    out=$(scope_cmd fingerprint 502 --issue 9 --expect "$FP502" 2>/dev/null); rc=$?
    check "只有 shasum：fingerprint 照样一致" "rc=$rc $out" "rc=0 $FP502"
    rm -rf "$WT"; git clone -q "$UP" "$WT" 2>/dev/null
    out=$(scope_cmd plan 9 --round 2 --comment 502 2>/dev/null | head -2 | tr '\n' '|'); 
    check "只有 shasum：方案复核照样 scope 1" "$out" "scope 1|current sha256=$FP502|"
else
    bad "本机没有 shasum，「只有 shasum」那一组测不了"
fi
export SCOPE_PATH="$TMP/bin3:$TMP/path-none"
out=$(scope_cmd plan 9 --round 2 --comment 502 2>/dev/null | head -1); 
check "两种 sha256 工具都没有：方案 → full read-failed（不是 edited）" "$out" "full read-failed"
out=$(scope_cmd fingerprint 502 --issue 9 --expect "$FP502" 2>/dev/null); rc=$?
check "两种 sha256 工具都没有：fingerprint 退出码 1、不给指纹" "rc=$rc out=$out" "rc=1 out="
unset SCOPE_PATH

# ════════ 【3】往返记录里的复审结论（GitHub#676）════════
# 记录用真实的写入命令（round-log.sh post，有状态的假 GitHub）写出来，再把那条 issue 的评论原样交给范围命令的假 gh
echo "── 【3】往返记录里的复审结论 ──"
RLD="$TMP/rl-gh"; mkdir -p "$RLD" "$TMP/rl-state" "$TMP/rl-wt" "$TMP/rl-proj"
RLCONF="$TMP/rl.config"
cat > "$RLCONF" <<CONF
REPO="o/r"
PROJECT_ROOT="$TMP/rl-proj"
WORKTREE_BASE="$TMP/rl-wt"
STATE_DIR="$TMP/rl-state"
TMUX_PREFIX="rctest"
BRANCH_PREFIX="feature/issue-"
SESSION_NAME_PREFIX="issue"
LABEL_PENDING_AGENT="pending/agent"
LABEL_PENDING_HUMAN="pending/human"
LABEL_AGENT_DOING="doing/agent"
LABEL_PENDING_REVIEW="pending/review"
GH_TOKEN="fake-token-for-test"
ENABLE_ROUND_LOG=true
CONF
echo loop-bot > "$RLD/me"
echo '{"77": {"kind": "issue", "state": "open", "title": "t", "body": "需求", "user": {"login": "maint"}}}' > "$RLD/items.json"
echo '{"77": ["doing/agent"]}' > "$RLD/labels.json"
echo '{"77": [{"id": 100, "body": "人的补充", "user": {"login": "maint"}, "created_at": "2026-01-01T00:00:00Z"}]}' > "$RLD/comments.json"
RLW() { env "${CLEAN_ENV[@]}" HOME="$TMP/home" PATH="$TMP/bin:$PATH" FAKE_GH_DIR="$RLD" FAKE_GH_REPO=o/r \
        bash "$REPO_DIR/scripts/round-log.sh" --config "$RLCONF" "$@"; }
rlf() { printf '%s\n' "$2" > "$TMP/rl-$1"; echo "$TMP/rl-$1"; }
RLRES=$(RLW post 77 --role worker --to pending/review --body "$(rlf b1 '✅ 第 1 版交付')" --full "$(rlf f1 '交付说明 1')" | grep '^RESULT=')
RL_OF=$(RLW show 77 | grep -o -- '--of [^`]*' | head -1 | cut -d' ' -f2)
RLRES="$RLRES $(RLW post 77 --role review --of "$RL_OF" --to pending/agent \
        --body "$(rlf r1 "<!-- codex-review-round:1 -->"$'\n'"$(code_mark "$P1")"$'\n'"## ❌ 复审未通过")" | grep '^RESULT=')"
RLRES="$RLRES $(RLW post 77 --role worker --to pending/review --body "$(rlf b2 '✅ 第 2 版交付')" --full "$(rlf f2 '交付说明 2')" | grep '^RESULT=')"
check "真实写入命令写出三节" "$RLRES" "RESULT=written RESULT=written RESULT=written"
check "三节都在同一条往返记录里" "$(jq '[.["77"][] | select(.body | startswith("<!-- cavil-round-log:v1 -->"))] | length' "$RLD/comments.json")" "1"
RLC="$TMP/rl-77-comments.json"   # 写出来的评论原样存一份，各情形从它改出交给假 gh 的那份
jq '.["77"]' "$RLD/comments.json" > "$RLC"; cp "$RLC" "$G/repos_o_r_issues_77_comments.json"
REC_ID=$(jq '[.[] | select(.body | startswith("<!-- cavil-round-log:v1 -->"))][0].id' "$RLC")
set_pr 1 pr1
check "记录里的复审节 → 找到基线，复核轮 scope 1" "$(run_scope pr 1 --round 2 --on 77)" "rc=0 scope 1"
grep -q '^+line 5 fix$' "$TMP/scope-out" && ok "记录里的基线：差异就是这次修复" || bad "记录里的基线：差异不对" "$(cat "$TMP/scope-out")"
# 单独的结论评论比记录里的那一节新 → 用评论的基线（审到 pr1 最新 → scope 0）；比它旧 → 用节里的
jq --arg b "<!-- codex-review-round:2 -->"$'\n'"$(code_mark pr1)" '. + [{id: 999999, user: {login: "loop-bot"}, body: $b}]' "$RLC" > "$G/q.json"
cp "$G/q.json" "$G/repos_o_r_issues_77_comments.json"
check "单独评论更新 → 用评论的基线（scope 0）" "$(run_scope pr 1 --round 3 --on 77)" "rc=0 scope 0"
jq --arg b "<!-- codex-review-round:1 -->"$'\n'"$(code_mark pr1)" '[{id: 50, user: {login: "loop-bot"}, body: $b}] + .' "$RLC" > "$G/q.json"
cp "$G/q.json" "$G/repos_o_r_issues_77_comments.json"
check "记录里的那一节更新 → 用节里的基线（scope 1）" "$(run_scope pr 1 --round 2 --on 77)" "rc=0 scope 1"
# 别的账号写的同款记录不算
jq '[.[] | .user.login = "someone"]' "$RLC" > "$G/repos_o_r_issues_77_comments.json"
check "别的账号写的往返记录 → 不算结论（full no-baseline）" "$(run_scope pr 1 --round 2 --on 77)" "rc=0 full no-baseline"
# 派工账号的记录标记坏了（少了一节的结束标记）→ 读取失败，不猜
jq --argjson id "$REC_ID" '[.[] | if .id == $id then .body |= sub("<!-- cavil-round-log:sec-end -->"; "") else . end]' "$RLC" > "$G/repos_o_r_issues_77_comments.json"
check "记录读不懂 → full read-failed" "$(run_scope pr 1 --round 2 --on 77)" "rc=0 full read-failed"
cp "$RLC" "$G/repos_o_r_issues_77_comments.json"
# 方案模式：本轮那条方案评论是往返记录 → full round-log，不印全文、不给指纹
jq --argjson id "$REC_ID" '.[] | select(.id == $id) | {id: 505, user: {login: "loop-bot"}, body, issue_url: "https://api.github.com/repos/o/r/issues/9"}' "$RLC" > "$G/repos_o_r_issues_comments_505.json"
review_comments 9 "$(plan_mark 501 "$FP501")"
check "方案评论是往返记录 → full round-log" "$(run_scope plan 9 --round 2 --comment 505)" "rc=0 full round-log"
check "full round-log 时不印全文和指纹" "$(wc -l < "$TMP/scope-out" | tr -d ' ')" "1"
check "普通方案评论照旧 scope 1（同一份夹具）" "$(run_scope plan 9 --round 2 --comment 502)" "rc=0 scope 1"

echo "通过 $pass，失败 $fail"
report_counts "$pass" "$fail"
[ "$fail" -eq 0 ]

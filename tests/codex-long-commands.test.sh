#!/usr/bin/env bash
# kind: e2e
# 派给 codex 的说明里追加「长命令怎么跑」（GitHub#917）。
#
# 跑法：bash tests/codex-long-commands.test.sh     （约 25 秒，四种派工同时跑）
# 依赖：bash、jq、python3、git。不碰网络：常驻假 GitHub（tests/lib/fake_github.py）+ 假 tmux / 假 agent，
# HOME 指向临时目录；三个派工脚本都是真的，读的是它们最终写给 agent 的那份说明。
#
# codex 在 Linux 上会误杀不带终端的长命令（退出码 143，上游 openai/codex#46702）。这里守的几件事错了都
# 不报错，只会悄悄发出一份不对的说明：
#   ① Linux + codex：复审、新 issue、issue 评论、PR 评论四种派工都恰好带一次；整份替换了模板的项目也带
#   ② claude，以及系统名不是 Linux 的 codex：一个字节都不多
#   ③ 同一进程里换 driver，上一个 agent 的声明不留下
#   ④ 用量统计认得出带终端跑的测试命令，时长和不带终端时一样
# codex 真的照做、命令真的不再被误杀，只能真机验证（记录在 PR 正文里），这里测不了。
# 上游修复后和 prompts/codex-long-commands.md 一起删掉。
set -uo pipefail
# shellcheck source=lib/report.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/report.sh"

TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(dirname "$TEST_DIR")"
# shellcheck source=lib/prompt-files.sh
source "$TEST_DIR/lib/prompt-files.sh"

SANDBOX=$(mktemp -d)
trap '[ -n "${KEEP_SANDBOX:-}" ] && echo "SANDBOX=$SANDBOX" || rm -rf "$SANDBOX"' EXIT
mkdir -p "$SANDBOX/bin" "$SANDBOX/home"
export HOME="$SANDBOX/home"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 TZ=UTC
unset CODING_AGENT_RELEASE_ROOT LABEL_AUTOPILOT LABEL_PENDING_BLOCKED GH_TOKEN WRITE_GH_TOKEN GITHUB_TOKEN POLL_FAKE_NOW CODEX_HOME
while IFS= read -r v; do unset "$v"; done < <(compgen -e | grep '^DISPATCH_' || true)
export FAKE_GH_LISTS=1 FAKE_GH_REPO="example/cl"

bash "$TEST_DIR/lib/fake_gh_client.sh" install "$SANDBOX/bin/gh" python3 "$TEST_DIR/lib/fake_github.py"
cat > "$SANDBOX/bin/tmux" <<'SH'
#!/usr/bin/env bash
[[ "$*" == *" -s cavil-bincheck-"* ]] && exit 1
live="${FAKE_GH_DIR:?}/tmux-live"; t=""; prev=""
for a in "$@"; do [ "$prev" = -t ] || [ "$prev" = -s ] && t="${a#=}"; prev="$a"; done
case "$1" in
    new-session) echo "${t%%:*}" >> "$live" ;;
    has-session) grep -qxF -- "${t%%:*}" "$live" 2>/dev/null; exit $? ;;
esac
exit 0
SH
# 系统名由 FAKE_UNAME_S 决定；别的查询照真的回答
real_uname="$(command -v uname)"
printf '#!/usr/bin/env bash\n[ "$*" = -s ] && { echo "${FAKE_UNAME_S:-Linux}"; exit 0; }\nexec %q "$@"\n' "$real_uname" > "$SANDBOX/bin/uname"
for a in claude codex; do printf '#!/usr/bin/env bash\nexit 0\n' > "$SANDBOX/bin/$a"; done
chmod +x "$SANDBOX"/bin/*

pass=0; fail=0
chk() {
    if [ "$2" = "$3" ]; then echo "  ✅ $1"; pass=$((pass+1))
    else echo "  ❌ $1 (期望 [$3]，实得 [$2])"; fail=$((fail+1)); fi
}

git init -q --bare -b main "$SANDBOX/origin.git"
git clone -q "$SANDBOX/origin.git" "$SANDBOX/seed" 2>/dev/null
(cd "$SANDBOX/seed" && git config user.email t@x && git config user.name t && git commit -q --allow-empty -m init && git push -q origin HEAD:main \
    && git commit -q --allow-empty -m "pr work" && git push -q origin "HEAD:refs/pull/40/head" && git reset -q --hard HEAD~1 \
    && mkdir -p .agents/skills/cavil-loop/prompts && cd .agents/skills/cavil-loop/prompts \
    && for k in new-issue issue-comment pr-comment review; do echo "PROJECT-OWN $k" > "$k.template.md"; done \
    && git add . && git commit -q -m own && git push -q origin HEAD:own) >/dev/null 2>&1

HEAD_SHA="1111111111111111111111111111111111111111"
SECTION="$REPO_DIR/prompts/codex-long-commands.md"
TITLE="$(head -1 "$SECTION")"

# 派一次工，把最终说明存成 $OUT/<组>-<派工>.md。四种派工：new（新 issue）、cmt（issue 评论）、pr（PR 评论）、
# review（PR 上的复审）
OUT="$SANDBOX/out"; mkdir -p "$OUT"
dispatch() {   # <组> <派工> <agent> <系统名> [base 分支]
    local g="$1" k="$2" agent="$3" sys="$4" base="${5:-main}" n=11 trig=pending/agent kind="" rc=0
    local -a cmd
    # 每次派工一套自己的目录：四种派工同时跑
    local W="$SANDBOX/w-$g-$k" CONF="$SANDBOX/w-$g-$k/cavil-loop.config"
    export FAKE_GH_DIR="$W/gh"
    mkdir -p "$W/state" "$W/wt" "$W/gh"
    git clone -q -b "$base" "$SANDBOX/origin.git" "$W/project" 2>/dev/null
    cat > "$CONF" <<CONF
REPO="example/cl"
PROJECT_ROOT="$W/project"
WORKTREE_BASE="$W/wt"
STATE_DIR="$W/state"
BASE_BRANCH="$base"
TMUX_PREFIX="cltest"
BRANCH_PREFIX="feature/issue-"
SESSION_NAME_PREFIX="issue"
LABEL_PENDING_AGENT="pending/agent"
LABEL_PENDING_HUMAN="pending/human"
LABEL_PENDING_REVIEW="pending/review"
LABEL_AGENT_DOING="doing/agent"
AGENT_TRUST_PROMPT_WAIT_SECS=0
AGENT_SESSION_CAPTURE_SECS=1
WORKER_SECRET_ENV=""
PATH="$SANDBOX/bin:\$PATH"
GH_TOKEN="fake-token-for-test"
CONF
    chmod 600 "$CONF"
    local f; for f in events perms comments; do echo '{}' > "$W/gh/$f.json"; done; echo loop-bot > "$W/gh/me"
    echo '{"cleaned_prs":[],"cleaned_issues":[]}' > "$W/state/state.json"
    case "$k" in
        new) cmd=(dispatch-new-issue.sh 11) ;;
        cmt) cmd=(dispatch-issue-comment.sh 11 0) ;;
        pr)  n=40; cmd=(dispatch-pr-comment.sh 40 feature/issue-40 0) ;;
        review) n=40; trig=pending/review; kind=review; cmd=(dispatch-pr-comment.sh 40 feature/issue-40 0) ;;
    esac
    jq -n --arg sha "$HEAD_SHA" '{
        "11": {kind:"issue", state:"open", title:"t", body:"b", user:{login:"maint"}, updated_at:"2026-01-01T00:00:00Z"},
        "40": {kind:"pr", state:"open", merged:false, draft:false, title:"p", body:"x", user:{login:"loop-bot"}, updated_at:"2026-01-01T00:00:00Z",
               head:{sha:$sha, ref:"feature/issue-40", repo:{full_name:"example/cl"}}, base:{ref:"main"}}}' > "$W/gh/items.json"
    jq -n --arg n "$n" --arg l "$trig" '{($n): [$l]}' > "$W/gh/labels.json"
    (cd "$W/project" && env FAKE_UNAME_S="$sys" PATH="$SANDBOX/bin:$PATH" CODING_AGENT_CONFIG="$CONF" DISPATCH_WORKER_AGENT="$agent" \
        DISPATCH_PENDING_AGENT_LABEL="$trig" DISPATCH_CLAIM_SOURCE=label ${kind:+DISPATCH_PROMPT_KIND="$kind"} \
        timeout 120 bash "$REPO_DIR/scripts/${cmd[0]}" "${cmd[@]:1}" >"$W/out.log" 2>&1) || rc=$?
    case "$k" in
        new) f="$(prompt_file_of "$REPO_DIR" "$W/state" new 11)" ;;
        cmt) f="$(prompt_file_of "$REPO_DIR" "$W/state" cmt 11 0)" ;;
        *)   f="$(prompt_file_of "$REPO_DIR" "$W/state" pr 40)" ;;
    esac
    # 每次派工都不同的：目录、派工时刻、启动标记
    sed -E "s|$W|<W>|g"';s/20[0-9]{2}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}/<TIME>/g; s/^<!-- coding-agent-launch: .*$/<LAUNCH>/' "$f" > "$OUT/$g-$k.md" 2>/dev/null
    [ -s "$OUT/$g-$k.md" ] || { echo "  （$g/$k 没拿到说明，退出码 $rc）"; tail -5 "$W/out.log"; }
}
count() { grep -cxF -- "$TITLE" "$1" || true; }
# 去掉「分隔 + 追加段全文」，其余逐字节保留；找不到整段就原样输出
without_section() {
    python3 -c '
import sys
s = open(sys.argv[1], encoding="utf-8").read(); sec = open(sys.argv[2], encoding="utf-8").read()
sys.stdout.write(s.replace("\n\n---\n\n" + sec, "", 1))' "$1" "$SECTION"
}

for k in new cmt pr review; do
    ( dispatch linux "$k" codex Linux; dispatch mac "$k" codex Darwin
      dispatch claude "$k" claude Linux; dispatch own "$k" codex Linux own ) &
done
wait
for k in new cmt pr review; do
    echo "── ${k} ──"
    chk "$k · Linux + codex：恰好一次" "$(count "$OUT/linux-$k.md")" 1
    chk "$k · 是文件全文，去掉它就和 macOS 上的 codex 逐字节一致" \
        "$(without_section "$OUT/linux-$k.md" | cmp -s - "$OUT/mac-$k.md" && [ -s "$OUT/mac-$k.md" ] && echo same)" same
    chk "$k · macOS + codex：没有（说明确实生成了）" "$(count "$OUT/mac-$k.md")/$([ "$(wc -l < "$OUT/mac-$k.md")" -gt 50 ] && echo full)" 0/full
    chk "$k · Linux + claude：没有（说明确实生成了）" "$(count "$OUT/claude-$k.md")/$([ "$(wc -l < "$OUT/claude-$k.md")" -gt 50 ] && echo full)" 0/full
    chk "$k · 项目整份替换了模板：用的是项目的，也恰好一次" "$(grep -c '^PROJECT-OWN' "$OUT/own-$k.md")/$(count "$OUT/own-$k.md")" 1/1
done

echo "── 换 driver 不留上一个的声明 ──"
got=$(PATH="$SANDBOX/bin:$PATH" bash -c 'source "$1/scripts/drivers/_common.sh"
    source_driver codex; printf "%s," "$AGENT_PROMPT_SECTION"; source_driver claude; printf "%s" "$AGENT_PROMPT_SECTION"' _ "$REPO_DIR" 2>/dev/null)
chk "codex 有、换成 claude 后没有" "$got" "codex-long-commands.md,"

echo "── 用量统计：带终端跑的测试命令，时长和不带时一样 ──"
# 形状照 codex 0.180.0 的真实会话记录：带终端的输出行尾是 \r\n，其余字段相同
: > "$SANDBOX/runs.jsonl"
stats() {   # <tty: true|false>
    local d="$SANDBOX/roll-$1"; mkdir -p "$d/2026/12/24"
    python3 - "$1" > "$d/2026/12/24/rollout-x.jsonl" <<'PY'
import json, sys
tty = sys.argv[1] == "true"; nl = "\r\n" if tty else "\n"
def rec(ts, **p): print(json.dumps({"timestamp": ts, "type": "response_item", "payload": p}))
print(json.dumps({"timestamp": "2026-12-24T03:00:00.000Z", "type": "session_meta", "payload": {"cwd": "/wt/x"}}))
arg = ', tty:true' if tty else ''
rec("2026-12-24T03:00:01.000Z", type="custom_tool_call", name="exec", call_id="a",
    input='text(await tools.exec_command({cmd:"bash tests/foo.test.sh"%s, yield_time_ms:30000}));' % arg)
rec("2026-12-24T03:00:13.000Z", type="custom_tool_call_output", call_id="a", output=[
    {"type": "input_text", "text": "Script completed\nOutput:\n"},
    {"type": "input_text", "text": json.dumps({"wall_time_seconds": 12.0, "exit_code": 0, "output": "1 passed" + nl})}])
PY
    env CAVIL_FOOTER_START_EPOCH=1798081200 CAVIL_FOOTER_WORKTREE=/wt/x CAVIL_FOOTER_AGENT=codex CODEX_SESSIONS_DIR="$d" \
        CAVIL_TEST_RUNS_LOG="$SANDBOX/runs.jsonl" python3 "$REPO_DIR/scripts/drivers/token-usage/test_time.py" 2>&1
}
with=$(stats true); plain=$(stats false)
chk "带终端的认得出、计了 12 秒" "$(head -1 <<< "$with")" "test_secs=12"
chk "整份结果和不带终端时一致" "$with" "$plain"

echo
echo "结果：$pass 通过 / $fail 失败"
report_counts "$pass" "$fail"
[ "$fail" -eq 0 ]

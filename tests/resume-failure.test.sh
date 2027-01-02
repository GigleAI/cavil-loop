#!/usr/bin/env bash
# kind: e2e
# parts: 4
# 续不上的对话不再反复续；退出前的最后一屏存进会话日志，交人时如实说存没存下（GitHub#738）。
#
# 跑法：bash tests/resume-failure.test.sh   （四段，各自独立；单独跑一段：TEST_PART=3/4）
# 依赖：tmux、git、jq、python3。不碰网络：假 gh；真 tmux，开在本次运行自己的服务上（tests/lib/tmux-sandbox.sh）；
# 真 agent-poll.sh、真派工脚本、真 agent-exit-screen.sh / resume_failure.py。
#
# 2026-11-27 本机换了 codex 的模型供应商，旧对话一打开就报错退出（约 3 秒后，派工脚本只等 2 秒）；
# 自动恢复每次都续同一条，三次后交人，评论里只有「退出码 1」，报错一行都没留下。这里断言：
#   1. 识别规则：tests/fixtures/resume-failure/ 的真实截屏认对；用量上限、目录信任框的真实截屏都不认
#   2. 续接 3 秒后才退出、屏幕上是「找不到这条对话」→ 下一轮自动恢复退役那条 id（进退役名单、登记清空），
#      日志写原因；再派工开的是新对话（新 id）；会话日志里有那段报错和保存标记，令牌样式的字符串已换掉
#   3. 不退役的：登记在两轮之间换成了别的 id；最后一屏不是这次启动的（记号对不上）；程序以 0 正常结束、
#      屏幕最后一行恰好是那句报错；那句报错之后又有别的输出、以 1 退出——都照旧重试。退役名单写不进 / 登记删不掉 → 登记原样保留（归属不丢）
#   4. 用完次数交人：认出原因时写原因和「已停用旧对话」；认不出时按保存结果写——存好 / 关了会话日志 /
#      抓屏失败 / 去令牌失败（什么都不留）/ 写入日志失败 / 只有上一次启动的记录（结果不明）；评论里都没有屏幕原文
#   5. 派工脚本（issue 评论、PR 评论两个入口）续接 2 秒内就退出：日志写认出的原因，照旧降级开新对话
#   6. 开会话日志时程序已经退出：日志说「程序已经退出」，不说「认不出窗格」
#   7. cleanup-issue.sh 删掉新加的三个记录文件
#   8–12. 报完错停在输入框、不退出的（GitHub#969，codex 复审一条 PR，卡住检测关着）：
#      8 下一轮就认出来 → 停用旧对话、结束会话、换回触发标签，再一轮开的是新对话
#      9 结束会话之前条目变了（提交、分支、关闭、标签、关联 issue 被暂停、读不全）→ 什么都不动；之后按新的样子重新判断
#     10 会话结束后，直到起新会话之前：换标签、派工认领、转人工，每一次写之前条目被暂停 / 读不到 → 停在那一步、
#        不起会话；解除后接着做完
#     11 停用之后被打断 → 下一轮接着做，仍受同一套核对；换回标签后派工一直起不来 → 转人工
#     12 不该动的：这次是新开的对话、登记已换、停用名单写不进
set -uo pipefail
# shellcheck source=lib/report.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/report.sh"
# shellcheck source=lib/parts.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/parts.sh"
# 本次运行独用一个 tmux 服务，跑完收掉（GitHub#647）。必须在建任何东西之前载入。
# shellcheck source=lib/tmux-sandbox.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/tmux-sandbox.sh"
tmux_sandbox_start

TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(dirname "$TEST_DIR")"
FIX="$TEST_DIR/fixtures/resume-failure"
if ! command -v tmux > /dev/null 2>&1; then
    echo "⏭ 本机没有 tmux，整份跳过"; exit 0
fi
TMP="$(mktemp -d)" || exit 1
tmux_sandbox_own_dir "$TMP"
TMP="$(cd "$TMP" && pwd -P)"

pass=0; fail=0
chk() { if [ "$2" = "$3" ]; then echo "  ✅ $1"; pass=$((pass+1)); else echo "  ❌ $1 (期望 [$3]，实得 [$2])"; fail=$((fail+1)); fi; }
has() { case "$2" in *"$3"*) echo "  ✅ $1"; pass=$((pass+1)) ;; *) echo "  ❌ $1 (找不到 [$3]；实得 [${2:0:800}])"; fail=$((fail+1)) ;; esac; }
lacks() { case "$2" in *"$3"*) echo "  ❌ $1 (不该出现 [$3])"; fail=$((fail+1)) ;; *) echo "  ✅ $1"; pass=$((pass+1)) ;; esac; }

if part_on 1; then
echo "【1】识别规则：真实截屏"
for f in "$FIX"/*.txt; do
    a=codex; case "$f" in */claude-*) a=claude ;; esac
    want=provider-gone; case "$f" in *session-missing*) want=session-missing ;; esac
    out="$(python3 "$REPO_DIR/scripts/resume_failure.py" "$a" < "$f")"
    chk "$(basename "$f") 认成 $want" "${out%%$'\t'*}" "$want"
done
neg=0; negn=0
for f in "$TEST_DIR"/fixtures/usage-limit/*.txt "$TEST_DIR"/fixtures/trust-dialog/*.txt; do
    for a in claude codex; do
        negn=$((negn + 1))
        [ -z "$(python3 "$REPO_DIR/scripts/resume_failure.py" "$a" < "$f")" ] || { neg=$((neg + 1)); echo "    误认：$f ($a)"; }
    done
done
chk "反例（用量上限、信任框的真实截屏，$negn 次）一个都不认" "$neg" 0
chk "到达性 · 反例确实读到了" "$([ "$negn" -ge 20 ] && echo yes)" yes
chk "别的 agent 的规则不串：claude 的规则不认 codex 的报错" \
    "$(python3 "$REPO_DIR/scripts/resume_failure.py" claude < "$FIX/codex-session-missing.txt")" ""
chk "报错后面还有 1 行别的输出 → 不认（只有最后一行算）" \
    "$( { cat "$FIX/claude-session-missing.txt"; echo 1; } | python3 "$REPO_DIR/scripts/resume_failure.py" claude)" ""
chk "旧报错 → 已恢复的说明 → 另一条报错 → 不认" \
    "$( { cat "$FIX/codex-provider-gone.txt"; echo '以上是历史报错示例，当前对话已经正常续接。'; echo 'Error: transport connection closed'; } | python3 "$REPO_DIR/scripts/resume_failure.py" codex)" ""
chk "到达性 · 报错前面有上文、报错是最后一行 → 仍认" \
    "$( { seq 1 5; cat "$FIX/codex-provider-gone.txt"; echo; } | python3 "$REPO_DIR/scripts/resume_failure.py" codex | cut -f1)" provider-gone
chk "引用在行中间（agent 在说明里提到那句报错）→ 不认" \
    "$(printf '%s\n' '文档示例：{"type":"modelProviderNotConfigured"}' '任务完成，以上只是说明里引用的报错。' | python3 "$REPO_DIR/scripts/resume_failure.py" codex)" ""
chk "引用在行中间（claude 那句）→ 不认" \
    "$(sed 's/^/报错原文是：/' "$FIX/claude-session-missing.txt" | python3 "$REPO_DIR/scripts/resume_failure.py" claude)" ""

echo "【1b】识别规则：对话记录的最后一行（GitHub#969）"
REC="$TMP/rec.jsonl"; LAUNCH="$TMP/rec.launch"; echo x > "$LAUNCH"
touch -d '2027-01-01T21:42:30Z' "$LAUNCH"   # 样本里那次启动（报错在 21:42:36）
rec_says() { python3 "$REPO_DIR/scripts/resume_failure.py" "${1:-codex}" --record "$REC" --after "$LAUNCH" | cut -f1; }
REAL_REC="$FIX/codex-encrypted-content.jsonl"
cp "$REAL_REC" "$REC"
chk "真实记录 → 认出" "$(rec_says)" content-unreadable
chk "别的 agent 没有这条规则 → 不认" "$(rec_says claude)" ""
touch -d '2027-01-01T21:43:00Z' "$LAUNCH"
chk "报错早于这次启动（上一次留下的）→ 不认" "$(rec_says)" ""
touch -d '2027-01-01T21:42:30Z' "$LAUNCH"
printf '%s' "$(cat "$REAL_REC")" > "$REC"
chk "最后一行没写完 → 不认" "$(rec_says)" ""
{ cat "$REAL_REC"; head -n 1 "$REAL_REC"; } > "$REC"
chk "报错之后又开始了新一轮 → 不认" "$(rec_says)" ""
sed 's/invalid_encrypted_content/rate_limit_exceeded/' "$REAL_REC" > "$REC"
chk "同样的收场、别的错误码 → 不认" "$(rec_says)" ""
MSG="$(tail -n 1 "$REAL_REC" | jq -r .payload.error.message)"
quoted=0
for q in '{type:"event_msg", payload:{type:"task_complete", last_agent_message:$m}}' \
         '{type:"response_item", payload:{type:"message", role:"assistant", content:[{type:"output_text", text:$m}]}}' \
         '{type:"response_item", payload:{type:"message", role:"user", content:[{type:"input_text", text:$m}]}}' \
         '{type:"response_item", payload:{type:"function_call_output", output:$m}}'; do
    jq -cn --arg m "$MSG" '{timestamp:"2027-01-01T21:42:36.701Z"} + '"$q" > "$REC"
    grep -q invalid_encrypted_content "$REC" && [ -z "$(rec_says)" ] && quoted=$((quoted + 1))
done
chk "同一句话出现在 agent 收尾、agent 回复、派工说明、工具输出里 → 4 种都不认" "$quoted" 4
{ head -c 1500000 /dev/zero | tr '\0' x; echo; cat "$REAL_REC"; } > "$REC"
chk "前面有很长的内容（只读文件末尾）→ 仍认" "$(rec_says)" content-unreadable
fi

CTL="$TMP/ctl"; mkdir -p "$CTL"
NEXT_TMUX="$(command -v tmux)"   # 沙盒的 tmux 包装
REAL_PY="$(command -v python3)"
TOKEN="gh""p_$(printf 'Z%.0s' $(seq 36))"   # 令牌样式的字符串（拼出来写，源码里没有整串）

# 本机 PATH 里凡是有 claude 的目录都从被测脚本的 PATH 里拿掉
: > "$CTL/hide"
IFS=: read -r -a _dirs <<< "$PATH"
for _d in "${_dirs[@]}"; do [ -n "$_d" ] && [ -e "$_d/claude" ] && printf '%s\n' "$_d" >> "$CTL/hide"; done
printf '%s\n' "$TMP/__none__" >> "$CTL/hide"

# 假 claude：记下每次怎么起的；--session-id 新开时建对话文件（daemon 下次才会续它）。$CTL/mode：
#   sleep   一直睡
#   gone    续接时打出 claude 真实的「找不到这条对话」，等测试放行（$CTL/go）后以 1 退出——派工早已结束，
#           等于「2 秒之后才退出」，不靠固定时长
#   gone-now 续接时打出同一句，立刻以 1 退出（派工脚本的 2 秒检查看得到）；新开时一直睡
#   gone0   续接时打出同一句，放行后以 0 退出（正常结束，屏幕最后一行恰好是那句）
#   history 续接时先打出同一句（引用的旧报错），再打一句说明和另一条报错，放行后以 1 退出
#   boom    打出一句认不出的报错和一个令牌样式的字符串，放行后以 1 退出
#   ok-exit 放行后以 0 退出
mkdir -p "$TMP/agentbin"
cat > "$TMP/agentbin/claude" <<SH
#!/usr/bin/env bash
[ -n "\${TMUX:-}" ] || exit 0
id=""; res=""; prev=""
for a in "\$@"; do case "\$prev" in --session-id) id="\$a" ;; --resume) res="\$a" ;; esac; prev="\$a"; done
if [ -n "\$res" ]; then echo "resume:\$res" >> "$CTL/launches"; else echo "new:\$id" >> "$CTL/launches"; fi
if [ -n "\$id" ]; then d="\$(cat "$CTL/home")/.claude/projects/\$(pwd -P | tr -c 'A-Za-z0-9' '-')"; mkdir -p "\$d"; : > "\$d/\$id.jsonl"; fi
waitgo() { local i; for ((i = 0; i < 900; i++)); do [ -e "$CTL/go" ] && return 0; sleep 0.1; done; }
case "\$(cat "$CTL/mode" 2>/dev/null)" in
    gone) [ -n "\$res" ] || exec sleep 120; echo "No conversation found with session ID: \$res"; waitgo; exit 1 ;;
    gone-now) [ -n "\$res" ] || exec sleep 120; echo "No conversation found with session ID: \$res"; exit 1 ;;
    boom) echo "boom: unexpected failure near $TOKEN"; waitgo; exit 1 ;;
    gone0) echo "No conversation found with session ID: \$res"; waitgo; exit 0 ;;
    history) echo "No conversation found with session ID: \$res"; echo "以上是历史报错示例，当前对话已经正常续接。"; echo "Error: transport connection closed"; waitgo; exit 1 ;;
    ok-exit) waitgo; exit 0 ;;
esac
exec sleep 120
SH
chmod +x "$TMP/agentbin/claude"

# 垫片：tmux 在 \$CTL/fail-capture 在时拒绝 capture-pane、\$CTL/fail-launch 在时起不了会话；python3 在 \$CTL/fail-redact 在时、被保存最后一屏的
# 脚本调用时失败（别处照常）
mkdir -p "$TMP/shim"
cat > "$TMP/shim/tmux" <<SH
#!/usr/bin/env bash
[ -e "$CTL/fail-capture" ] && [ "\${1:-}" = capture-pane ] && exit 1
[ -e "$CTL/fail-launch" ] && [ "\${1:-}" = new-session ] && exit 1
exec "$NEXT_TMUX" "\$@"
SH
cat > "$TMP/shim/python3" <<SH
#!/usr/bin/env bash
if [ -e "$CTL/fail-redact" ] && tr '\0' ' ' < /proc/\$PPID/cmdline 2>/dev/null | grep -q agent-exit-screen; then exit 1; fi
exec "$REAL_PY" "\$@"
SH
printf '#!/usr/bin/env bash\nexit 0\n' > "$TMP/shim/systemctl"
chmod +x "$TMP/shim"/*

gq() { git -c user.email=t@example.invalid -c user.name=t "$@" >/dev/null 2>&1; }
gq init -q --bare -b main "$TMP/up.git"
gq clone -q "$TMP/up.git" "$TMP/seed"
(cd "$TMP/seed" && echo x > f && gq add f && gq commit -qm init && gq push -q origin HEAD:main)

N=987411
SESS="abc-issue$N"
OLD_ID="11111111-2222-4333-8444-555555555555"
P=""; GD=""; WT=""
sess_alive() { tmux has-session -t "=$SESS" 2>/dev/null; }
wait_gone() { local i; for ((i = 0; i < 150; i++)); do sess_alive || return 0; sleep 0.1; done; return 1; }
reg() { tr -d "[:space:]" 2>/dev/null < "$P/state/agent-sessions/$N.claude.worker"; }
retired() { cat "$P/state/agent-sessions/$N.claude.worker.retired" 2>/dev/null; }
plabels() { jq -r --arg n "$N" '(.[$n] // []) | sort | join(",")' "$GD/labels.json"; }
plog() { cat "$P/state/poll.log" 2>/dev/null; }
pcomments() { jq -r '.. | .body? // empty' "$GD"/comments.json 2>/dev/null; }
launches() { cat "$CTL/launches" 2>/dev/null; }
slog() { cat "$P/state/sessions/$SESS.log" 2>/dev/null; }
xdir() { printf '%s' "$P/state/worker-exit"; }

# 一个场景一套：真 git、已有工作目录、登记着一条已有对话文件的旧对话 OLD_ID、条目挂 pending/agent。
# $1 = 名字；其余参数追加进配置
setup() {
    P="$TMP/p.$1"; rm -rf "$P"; mkdir -p "$P/gh" "$P/bin" "$P/state" "$P/wt" "$P/home"
    shift
    gq clone -q "$TMP/up.git" "$P/project"
    WT="$P/wt/issue-$N"
    gq -C "$P/project" worktree add -q "$WT" -b "feature/issue-$N"
    bash "$TEST_DIR/lib/fake_gh_client.sh" install "$P/bin/gh" python3 "$TEST_DIR/lib/fake_github.py"
    GD="$P/gh"
    echo '{}' > "$GD/events.json"; echo '{}' > "$GD/perms.json"; echo loop-bot > "$GD/me"
    jq -n --arg i "$N" '{($i): {kind:"issue", state:"open", title:"续接测试", body:"做一件事", user:{login:"maint"}, updated_at:"2026-01-01T00:00:00Z"}}' > "$GD/items.json"
    jq -n --arg i "$N" '{($i): ["pending/agent"]}' > "$GD/labels.json"
    echo '{}' > "$GD/comments.json"
    cat > "$P/config" <<CONF
REPO="example/rf"
PROJECT_ROOT="$P/project"
WORKTREE_BASE="$P/wt"
STATE_DIR="$P/state"
TMUX_PREFIX="abc"
BRANCH_PREFIX="feature/issue-"
SESSION_NAME_PREFIX="issue"
LABEL_PENDING_AGENT="pending/agent"
LABEL_PENDING_HUMAN="pending/human"
LABEL_PENDING_PR="pending/PR"
LABEL_PENDING_REVIEW="pending/review"
LABEL_AGENT_DOING="doing/agent"
LABEL_DONE="Done"
LABEL_PENDING_BLOCKED=""
LABEL_AUTOPILOT=""
WORKER_AGENT="claude"
WORKER_SECRET_ENV=""
POST_MERGE_RETROSPECTIVE=false
PENDING_HUMAN_CONFLICT_CHECK=false
POLL_BACKOFF_LADDER=""
PRICE_AUTO_FETCH=0
SELFHEAL_MAX_RETRIES=9
AGENT_TRUST_PROMPT_WAIT_SECS=1
CAVIL_AGENT_BIN_CHECK_WAIT=2
GH_TOKEN="fake-token-for-test"
PATH="$TMP/shim:$P/bin:$TMP/agentbin:\$(printf '%s' "\$PATH" | tr ':' '\n' | grep -vxF -f "$CTL/hide" | paste -sd: -)"
CONF
    local extra; for extra in "$@"; do printf '%s\n' "$extra" >> "$P/config"; done
    chmod 600 "$P/config"
    echo '{"cleaned_prs":[],"cleaned_issues":[]}' > "$P/state/state.json"
    mkdir -p "$P/state/agent-sessions"
    echo "$OLD_ID" > "$P/state/agent-sessions/$N.claude.worker"
    local d="$P/home/.claude/projects/$(printf %s "$WT" | tr -c 'A-Za-z0-9' '-')"
    mkdir -p "$d"; : > "$d/$OLD_ID.jsonl"
    echo "$P/home" > "$CTL/home"
    rm -f "$CTL/launches" "$CTL/go" "$CTL/mode" "$CTL"/fail-*
    tmux kill-session -t "=$SESS" 2>/dev/null
    return 0
}
poll_round() {
    (cd "$P/project" && tmux_sandbox_env_i HOME="$P/home" LANG=C.UTF-8 CODING_AGENT_CONFIG="$P/config" \
        FAKE_GH_LISTS=1 FAKE_GH_REPO=example/rf FAKE_GH_DIR="$GD" \
        timeout 180 bash "$REPO_DIR/scripts/agent-poll.sh") > "$P/poll.out" 2>&1
}
# 派一次续接（模式 $1），放行让它退出、等会话消失
resume_and_die() {
    echo "$1" > "$CTL/mode"; rm -f "$CTL/go"
    poll_round
    chk "到达性 · [$1] 这一轮续的是旧对话" "$(launches | tail -n 1)" "resume:$OLD_ID"
    chk "到达性 · [$1] 派工后条目在 doing/agent" "$(plabels)" "doing/agent"
    [ -z "${2:-}" ] || "$2"   # 程序退出之前要布置的故障
    touch "$CTL/go"; wait_gone; rm -f "$CTL/go"
    chk "到达性 · [$1] 程序退出、会话消失" "$(sess_alive && echo alive || echo gone)" gone
}

OTHER="99999999-8888-4777-8666-555555555555"   # 另一条对话
if part_on 1; then
echo "【2】续接 3 秒后才退出、认出「找不到这条对话」→ 退役，下一次派工开新对话"
setup retire
resume_and_die gone
X="$(xdir)/$SESS"
chk "保存结果：已存进会话日志" "$(cut -d' ' -f2- "$X.saved" 2>/dev/null)" saved
has "会话日志里有那段报错" "$(slog)" "No conversation found with session ID: $OLD_ID"
has "会话日志里有这次的保存标记" "$(slog)" "程序退出（记号 $(cat "$X.launch")），最后一屏"
echo sleep > "$CTL/mode"
poll_round
has "自动恢复的日志写了认出的原因" "$(plog)" "认出的原因：claude 找不到这条对话的记录，已退役这条对话，下一次派工开新对话"
chk "旧 id 进了退役名单" "$(retired)" "$OLD_ID"
chk "登记清空了" "$(reg)" ""
chk "送回派工标签" "$(plabels)" "pending/agent"
chk "这一轮计了一次重试（计数不清零）" "$(cat "$P/state/selfheal/$N" 2>/dev/null)" 1
for _ in 1 2; do launches | tail -n 1 | grep -q '^new:' && break; poll_round; done
L="$(launches | tail -n 1)"
chk "再派工开的是新对话" "${L%%:*}" new
NEW_ID="${L#new:}"
chk "新对话的 id 不是旧的、登记的就是它" "$([ "$NEW_ID" != "$OLD_ID" ] && [ "$(reg)" = "$NEW_ID" ] && echo yes)" yes
chk "新对话起来了" "$(sess_alive && echo alive)" alive
tmux kill-session -t "=$SESS" 2>/dev/null

echo "【3a】登记在两轮之间换成了别的 id → 不退役，照旧重试"
setup swapped
resume_and_die gone
echo "$OTHER" > "$P/state/agent-sessions/$N.claude.worker"
poll_round
has "日志写明登记已换、不退役" "$(plog)" "对话登记已不是这次续的那条（或读不到），不退役"
chk "退役名单里没有旧 id" "$(retired | grep -c "$OLD_ID")" 0
chk "登记还是换上去的那条" "$(reg)" "$OTHER"
chk "照旧送回派工标签" "$(plabels)" "pending/agent"
has "日志仍写了认出的原因" "$(plog)" "认出的原因：claude 找不到这条对话的记录）"

echo "【3b】最后一屏不是这次启动的（记号对不上）→ 不退役、不说原因"
setup stale-token
resume_and_die gone
echo "00000000-0000-4000-8000-000000000000" > "$(xdir)/$SESS.launch"   # 之后又有一次启动，没留任何记录
poll_round
chk "登记没动" "$(reg)" "$OLD_ID"
chk "退役名单是空的" "$(retired)" ""
lacks "日志没有认出的原因" "$(plog)" "认出的原因"
has "到达性 · 这一轮确实做了自动恢复" "$(plog)" "self-heal: issue #$N session=$SESS 不存在"

echo "【3c】程序以 0 正常结束、屏幕最后一行恰好是那句报错 → 不退役、不说原因"
setup exit0
resume_and_die gone0
has "到达性 · 那句话确实存进了最后一屏" "$(cat "$(xdir)/$SESS.screen")" "No conversation found with session ID: $OLD_ID"
poll_round
chk "登记没动" "$(reg)" "$OLD_ID"
chk "退役名单是空的" "$(retired)" ""
lacks "日志没有认出的原因" "$(plog)" "认出的原因"
has "到达性 · 这一轮确实做了自动恢复（退出码 0）" "$(plog)" "不存在（退出码 0：程序自己正常结束了"

echo "【3c2】旧报错之后又有说明和另一条报错、以 1 退出 → 不退役、不说原因"
setup history
resume_and_die history
has "到达性 · 旧报错确实在最后一屏里" "$(cat "$(xdir)/$SESS.screen")" "No conversation found with session ID: $OLD_ID"
poll_round
chk "登记没动" "$(reg)" "$OLD_ID"
chk "退役名单是空的" "$(retired)" ""
lacks "日志没有认出的原因" "$(plog)" "认出的原因"
has "到达性 · 这一轮确实做了自动恢复（退出码 1）" "$(plog)" "不存在（退出码 1：程序报错退出）"

echo "【3d】退役名单写不进 → 登记原样保留"
setup retired-unwritable
resume_and_die gone
mkdir -p "$P/state/agent-sessions/$N.claude.worker.retired"   # 退役名单的位置被一个目录占着：追加写不进
poll_round
has "日志写明没能退役、登记保留" "$(plog)" "对话没能退役（退役名单写不进或登记删不掉，登记原样保留）"
chk "登记还在" "$(reg)" "$OLD_ID"
has "到达性 · 这一轮确实认出了原因" "$(plog)" "认出的原因：claude 找不到这条对话的记录）"
chk "照旧送回派工标签" "$(plabels)" "pending/agent"

echo "【3e】登记删不掉 → 不算退役"
setup forget-fails
resume_and_die gone
: > "$P/state/agent-sessions/$N.claude.worker.retired"
chmod 555 "$P/state/agent-sessions"   # 目录只读：名单（已有文件）还能追加，登记删不掉
poll_round
chmod 755 "$P/state/agent-sessions"
has "日志写明没能退役" "$(plog)" "对话没能退役"
chk "登记还在" "$(reg)" "$OLD_ID"
chk "到达性 · 名单确实写进了" "$(retired)" "$OLD_ID"
lacks "日志不说已退役" "$(plog)" "已退役这条对话"

fi

if part_on 2; then
echo "【4】用完次数交人：评论按事实写"
at_cap() { mkdir -p "$P/state/selfheal"; echo 9 > "$P/state/selfheal/$N"; }
handoff() {   # $1 = 名字，$2 = 期望评论里有的句子，$3 = 退出前布置故障的函数（可空），其余 = 配置
    local name="$1" want="$2" arm="$3"; shift 3
    setup "$name" "$@"
    resume_and_die boom "$arm"
    at_cap
    poll_round
    chk "[$name] 转 pending/human" "$(plabels)" "pending/human"
    has "[$name] 评论写了退出码" "$(pcomments)" "退出码 1：程序报错退出"
    has "[$name] 评论写了保存结果" "$(pcomments)" "$want"
    lacks "[$name] 评论里没有屏幕原文" "$(pcomments)" "boom"
    lacks "[$name] 评论里没有令牌样式的字符串" "$(pcomments)" "$TOKEN"
    lacks "[$name] 没认出原因就不说原因" "$(pcomments)" "认出的原因"
}
handoff saved '退出前的最后一屏已存进会话日志（令牌已去掉），在 daemon 机器上用 `session-log.sh '"$N"' -c` 看' ""
has "[saved] 会话日志里有那句报错" "$(slog)" "boom: unexpected failure near"
lacks "[saved] 会话日志里没有令牌原文" "$(slog)" "$TOKEN"
has "[saved] 会话日志里令牌换成了占位" "$(slog)" "REDACTED-"
handoff log-off '本项目关了会话日志，退出前的最后一屏没有存下来' "" 'SESSION_LOG_DIR=""'
chk "[log-off] 没建会话日志" "$(ls "$P/state/sessions" 2>/dev/null | wc -l | tr -d ' ')" 0
has "[log-off] 最后一屏仍存了一份给识别用（令牌已换掉）" "$(cat "$(xdir)/$SESS.screen")" "boom: unexpected failure near REDACTED-"
arm_capture() { touch "$CTL/fail-capture"; }
handoff capture '这次没能存下退出前的最后一屏（抓屏失败）' arm_capture
arm_redact() { touch "$CTL/fail-redact"; }
handoff redact '去掉令牌这一步失败，为了不留明文什么都没存' arm_redact
chk "[redact] 记录目录里没有令牌原文" "$(grep -rl "$TOKEN" "$(xdir)" 2>/dev/null | wc -l | tr -d ' ')" 0
chk "[redact] 没留最后一屏" "$([ -e "$(xdir)/$SESS.screen" ] && echo yes || echo no)" no
arm_write() { chmod 444 "$P/state/sessions/$SESS.log"; }
handoff write '这次没能存下退出前的最后一屏（写文件失败）' arm_write
# 只有上一次启动的记录：把「这次启动」换成一次没留任何记录的新启动再交人
setup stale
resume_and_die boom
echo "00000000-0000-4000-8000-000000000000" > "$(xdir)/$SESS.launch"
at_cap; poll_round
has "[stale] 只有上一次启动的记录：评论写结果不明" "$(pcomments)" "不确定退出前的最后一屏有没有存下来"
lacks "[stale] 不说已存" "$(pcomments)" "已存进会话日志"
# 认出原因时：写原因和「已停用旧对话」
setup cap-known
resume_and_die gone
at_cap; poll_round
chk "[认出原因] 转 pending/human" "$(plabels)" "pending/human"
has "[认出原因] 评论写了原因" "$(pcomments)" "认出的原因：claude 找不到这条对话的记录，再续多少次都一样"
has "[认出原因] 评论写了已停用旧对话" "$(pcomments)" "daemon 已停用这条旧对话，标签改回后会开一条新对话接着做"
lacks "[认出原因] 评论里没有屏幕原文" "$(pcomments)" "No conversation found"
chk "[认出原因] 旧 id 进了退役名单" "$(retired)" "$OLD_ID"

echo "【5】派工脚本续接 2 秒内就退出：日志写原因，照旧降级开新对话"
# issue 评论入口走真 agent-poll；PR 评论入口直接跑派工脚本（假 gh 只管条目和标签）
setup now-issue
echo gone-now > "$CTL/mode"
poll_round
has "[issue 评论] 降级日志写了原因" "$(plog)" "降级为全新"
has "[issue 评论] 降级日志带认出的原因" "$(plog)" "认出的原因：claude 找不到这条对话的记录）"
chk "[issue 评论] 降级后开的是新对话" "$(launches | tail -n 1 | cut -d: -f1)" new
tmux kill-session -t "=$SESS" 2>/dev/null
setup now-pr
PR=987412
mkdir -p "$CTL/items"; rm -f "$CTL/items"/*; : > "$CTL/items/$PR.pr"
(cd "$TMP/seed" && gq push -q origin "HEAD:refs/pull/$PR/head")
cat > "$P/bin/gh" <<SH
#!/usr/bin/env bash
FAKE_ITEM_DIR="$CTL/items" . "$TEST_DIR/lib/fake_item_labels.sh" "\$@"
case "\$*" in *title*) echo "测试标题"; exit 0 ;; esac
echo "{}"
SH
chmod +x "$P/bin/gh"
echo gone-now > "$CTL/mode"
(cd "$P/project" && tmux_sandbox_env_i HOME="$P/home" LANG=C.UTF-8 CODING_AGENT_CONFIG="$P/config" \
    timeout 120 bash "$REPO_DIR/scripts/dispatch-pr-comment.sh" "$PR" "feature/issue-$N" 0) > "$P/dispatch.out" 2>&1
chk "[PR 评论] 到达性 · 先续的是旧对话" "$(launches | head -n 1)" "resume:$OLD_ID"
has "[PR 评论] 降级日志带认出的原因" "$(plog)" "认出的原因：claude 找不到这条对话的记录）"
chk "[PR 评论] 降级后开的是新对话" "$(launches | tail -n 1 | cut -d: -f1)" new
tmux kill-session -t "=$SESS" 2>/dev/null

echo "【6】开会话日志时程序已经退出"
tmux_sandbox_env_i HOME="$P/home" CODING_AGENT_CONFIG="$P/config" REPO_DIR="$REPO_DIR" \
    bash -c 'source "$REPO_DIR/scripts/_lib.sh"; start_session_logging abc-issue-nosuch' > /dev/null 2>&1
has "日志说程序已经退出" "$(plog)" "abc-issue-nosuch 里的程序已经退出，没挂上会话日志"
lacks "不说认不出窗格" "$(plog | grep abc-issue-nosuch)" "认不出"

echo "【7】cleanup-issue.sh 删掉记录文件"
setup cleanup
resume_and_die boom
chk "到达性 · 清理前三个记录文件都在" "$(ls "$(xdir)" | grep -cE "^$SESS\.(screen|saved|session)$")" 3
mkdir -p "$P/state/selfheal"; echo "tok $N codex review x" > "$P/state/selfheal/987413.recover"; echo "tok 1 codex review x" > "$P/state/selfheal/2.recover"
(cd "$P/project" && tmux_sandbox_env_i HOME="$P/home" LANG=C.UTF-8 CODING_AGENT_CONFIG="$P/config" \
    timeout 60 bash "$REPO_DIR/scripts/cleanup-issue.sh" "$N") > /dev/null 2>&1
chk "清理后一个都不剩" "$(ls "$(xdir)" 2>/dev/null | grep -c "^$SESS")" 0
chk "换到一半的记录只删这一条的" "$(ls "$P/state/selfheal" | grep recover)" 2.recover
fi

# ── 报完错停在输入框、不退出（GitHub#969）──
# 假 codex：续接时往那条对话的记录里追加真实的最后一轮（样本，时间换成现在），打出真实屏幕，停着不退出；
# 新开时建一条新记录，照常等着。$CTL/mode = new-broken：新开的对话也以同样的报错收场
cat > "$TMP/fake_codex.py" <<'PY'
import datetime, glob, json, os, sys, time, uuid
ctl, fix, args = sys.argv[1], sys.argv[2], sys.argv[3:]
d = open(ctl + "/home").read().strip() + "/.codex/sessions/2027/01/01"
os.makedirs(d, exist_ok=True)
now = lambda: datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"
put = lambda f, o: f.write(json.dumps({**o, "timestamp": now()}, ensure_ascii=False, separators=(",", ":")) + "\n")
mode = open(ctl + "/mode").read().strip()
resume = args[:1] == ["resume"]
sid = args[1] if resume else str(uuid.uuid4())
path = (glob.glob(d + "/rollout-*-%s.jsonl" % sid) or ["%s/rollout-2027-01-01T00-00-00-%s.jsonl" % (d, sid)])[0]
with open(path, "a", encoding="utf-8") as f:
    if not resume:
        put(f, {"type": "session_meta", "payload": {"id": sid, "cwd": os.getcwd()}})
        put(f, {"type": "response_item", "payload": {"type": "message", "role": "user",
                "content": [{"type": "input_text", "text": args[-1]}]}})
    if resume or mode == "new-broken":
        for line in open(fix + "/codex-encrypted-content.jsonl", encoding="utf-8"):
            put(f, json.loads(line))
        print(open(fix + "/codex-encrypted-content.screen", encoding="utf-8").read(), flush=True)
with open(ctl + "/launches", "a") as f:
    f.write(("resume:" if resume else "new:") + sid + "\n")
time.sleep(600)
PY
cat > "$TMP/agentbin/codex" <<SH
#!/usr/bin/env bash
[ -n "\${TMUX:-}" ] || exit 0
exec "$REAL_PY" "$TMP/fake_codex.py" "$CTL" "$FIX" "\$@"
SH
chmod +x "$TMP/agentbin/codex"

CXPR=987413
CX_ID="01a00000-0000-7000-8000-00000000c0de"
jset() { local f="$1"; shift; jq "$@" < "$f" > "$f.t" && mv "$f.t" "$f"; }
lab() { jq -r --arg n "$1" '(.[$n] // []) | sort | join(",")' "$GD/labels.json"; }
setlab() { local n="$1"; shift; jset "$GD/labels.json" --arg n "$n" '.[$n] = $ARGS.positional' --args "$@"; }
setpr() { jset "$GD/items.json" --arg n "$CXPR" ".[\$n] |= ($1)"; }
cxreg() { tr -d "[:space:]" 2>/dev/null < "$P/state/agent-sessions/$N.codex.review"; }
cxretired() { cat "$P/state/agent-sessions/$N.codex.review.retired" 2>/dev/null; }
# 只数 PR 上的写入：PR 被关闭时，同一轮里别的流程会照常处理关联 issue
cxwrites() { grep -cE -- "-X (POST|DELETE|PATCH|PUT) repos/example/rf/issues/$CXPR/" "$GD/calls.log"; }
# 条目和本机现在的样子：会话 / 登记 / PR 的标签
cxnow() { printf '%s/%s/%s' "$(sess_alive && echo alive || echo gone)" "$(cxreg)" "$(lab "$CXPR")"; }
CX_KEPT="alive/$CX_ID/doing/agent"
# 这一轮里第 k 次重读 PR 之前执行（第 1 次 = 认定时的基线）：stuck_doc 每次先读 issues/<PR>
on_read() {   # <k> <bash 命令>
    local k=$(( $(cat "$GD/count_issues_$CXPR" 2>/dev/null || echo 0) + $1 ))
    rm -f "$GD/hook.ran" "$GD"/hook_issues_"$CXPR"_*
    printf 'cd %q || exit 1\n%s\ntouch hook.ran\n' "$GD" "$2" > "$GD/hook_issues_${CXPR}_$k"
}
hook_ran() { [ -e "$GD/hook.ran" ] && echo yes || echo no; }
# 假 GitHub 目录里改一个文件（给 on_read 用）
hjq() { printf 'jq %q %s > t && mv t %s' "$2" "$1" "$1"; }

# 出事时的组合：PR 在复审，关联 issue 挂 pending/PR，登记着一条 codex 复审对话。跑一轮派工，
# 停在「续接 → 报错 → 会话还活着」。$1 = 名字，$2 = 假 codex 的 mode
cx_broken() {
    setup "$1"
    rm -f "$P/state/agent-sessions/$N.claude.worker"
    jset "$GD/items.json" --arg n "$CXPR" --arg br "feature/issue-$N" --arg b "Closes #$N" \
        '.[$n] = {kind:"pr", state:"open", merged:false, draft:false, title:"实现", body:$b, user:{login:"loop-bot"}, updated_at:"2026-01-01T00:00:00Z",
                  head:{sha:"1111111111111111111111111111111111111111", ref:$br, repo:{full_name:"example/rf"}}, base:{ref:"main"}}'
    setlab "$N" pending/PR; setlab "$CXPR" pending/review
    (cd "$TMP/seed" && gq push -q origin "HEAD:refs/pull/$CXPR/head")
    echo "${2:-broken}" > "$CTL/mode"
    if [ "${2:-}" != new-broken ]; then
        echo "$CX_ID" > "$P/state/agent-sessions/$N.codex.review"
        local d="$P/home/.codex/sessions/2027/01/01"; mkdir -p "$d"
        jq -cn --arg c "$WT" --arg i "$CX_ID" '{timestamp:"2027-01-01T05:47:59.956Z", type:"session_meta", payload:{id:$i, cwd:$c}}' \
            > "$d/rollout-2027-01-01T05-47-59-$CX_ID.jsonl"
    fi
    poll_round
    local i; for ((i = 0; i < 50; i++)); do [ -s "$CTL/launches" ] && break; sleep 0.1; done
    chk "到达性 · [$1] 派出去了、会话停着不退出" "$(launches | tail -n 1 | cut -d: -f1)/$(sess_alive && echo alive)/$(lab "$CXPR")" \
        "$([ "${2:-}" = new-broken ] && echo new || echo resume)/alive/doing/agent"
}

if part_on 3; then
echo "【8】续接后报错、停在输入框不退出 → 下一轮停用旧对话并换回标签，再一轮开新对话"
cx_broken stays-open
chk "到达性 · 续的是登记的那条" "$(launches | tail -n 1)" "resume:$CX_ID"
has "到达性 · 窗格上是真实的报错屏幕" "$(tmux capture-pane -p -t "=$SESS:" 2>/dev/null)" 'param":null,"code":"invalid_encrypted_c'
poll_round
chk "旧对话进了停用名单、登记清空、会话结束、标签换回" "$(cxretired)|$(cxnow)" "$CX_ID|gone//pending/review"
has "日志写了认出的原因和接下来怎么办" "$(plog)" "（codex 旧对话里的加密内容已经解不开，每次续接都会被上游接口拒绝）→ 已停用这条对话、会话已结束，翻 doing/agent → pending/review，下一次派工开新对话"
chk "关联 issue 的标签没动" "$(lab "$N")" "pending/PR"
chk "没有发评论" "$(jq 'map(length) | add // 0' "$GD/comments.json")" 0
echo sleep > "$CTL/mode"
poll_round
L="$(launches | tail -n 1)"
chk "再一轮开的是新对话，条目回到 doing/agent" "${L%%:*}/$(sess_alive && echo alive)/$(lab "$CXPR")" "new/alive/doing/agent"
chk "登记的是新对话" "$([ -n "${L#new:}" ] && [ "${L#new:}" != "$CX_ID" ] && cxreg)" "${L#new:}"
poll_round
chk "新对话正常等着时不动它" "$(cxnow)" "alive/${L#new:}/doing/agent"

echo "【9】结束会话之前条目变了 → 会话、登记、标签都不动"
cx_broken changed
cp "$GD/items.json" "$TMP/items.ok"; cp "$GD/labels.json" "$TMP/labels.ok"
still() {   # <说明> <日志里应有的原因> <第 2 次重读之前执行的命令>
    local w0; w0="$(cxwrites)"; : > "$P/state/poll.log"
    on_read 2 "$3"
    poll_round
    chk "$1 → 不动" "$(hook_ran)/$(cxnow | sed "s#$CX_ID#旧对话#; s#,pending/human##")/$(( $(cxwrites) - w0 ))" "yes/alive/旧对话/doing/agent/0"
    has "$1 → 日志写了停手的原因" "$(plog)" "这一轮停手：$2"
    cp "$TMP/items.ok" "$GD/items.json"; cp "$TMP/labels.ok" "$GD/labels.json"; rm -f "$GD"/F_* "$GD"/jq_* "$GD"/hook_*
}
CHANGED="和刚才认定时不一样了"
still "PR 推了新提交" "$CHANGED" "$(hjq items.json ".[\"$CXPR\"].head.sha = \"2222222222222222222222222222222222222222\"")"
still "PR 改了目标分支" "$CHANGED" "$(hjq items.json ".[\"$CXPR\"].base.ref = \"dev\"")"
still "PR 被关闭" "$CHANGED" "$(hjq items.json ".[\"$CXPR\"].state = \"closed\"")"
still "PR 挂上 pending/human" "$CHANGED" "$(hjq labels.json ".[\"$CXPR\"] += [\"pending/human\"]")"
still "关联 issue 挂上 pending/human" "$CHANGED" "$(hjq labels.json ".[\"$N\"] += [\"pending/human\"]")"
still "PR 缺来源仓库字段" "读不全条目或关联条目" "echo 'del(.head.repo)' > jq_pulls_$CXPR"
still "关联 issue 读不到" "读不全条目或关联条目" "touch F_issues_$N"
# 人一直暂停着：每轮都不动，也不再重读条目；摘掉之后按新的提交重新判断、恢复
setlab "$N" pending/PR pending/human
setpr '.head.sha = "2222222222222222222222222222222222222222"'
c0="$(cat "$GD/count_issues_$CXPR")"; : > "$P/state/poll.log"
poll_round
chk "关联 issue 暂停着 → 不动、不重读条目" "$(cxnow)/$(( $(cat "$GD/count_issues_$CXPR") - c0 ))" "$CX_KEPT/0"
has "日志写明是谁挂着什么" "$(plog)" "这一轮停手：关联的 #$N 挂着 pending/human"
setlab "$N" pending/PR
poll_round
chk "人摘掉之后、提交也换过了 → 照常恢复" "$(cxretired)|$(cxnow)" "$CX_ID|gone//pending/review"

fi

if part_on 4; then
echo "【10】会话结束后、新对话派出去之前条目被暂停或读不到 → 不换标签、不派工；解除后接着做完"
cx_broken after-kill
w0="$(cxwrites)"
on_read 3 "$(hjq labels.json ".[\"$N\"] += [\"pending/human\"]")"
poll_round
chk "会话已结束、旧对话已停用，标签没动" "$(hook_ran)|$(cxretired)|$(cxnow)|$(( $(cxwrites) - w0 ))" "yes|$CX_ID|gone//doing/agent|0"
# 旧的自动恢复（会话不在就换标签、不看关联条目）不能接手：对话记录读不到时也一样
mv "$P/home/.codex" "$P/home/.codex.away"
poll_round
chk "还暂停着（对话记录也读不到）→ 再一轮仍不动" "$(cxnow)|$(( $(cxwrites) - w0 ))" "gone//doing/agent|0"
setlab "$N" pending/PR
poll_round
mv "$P/home/.codex.away" "$P/home/.codex"
chk "摘掉后只补换标签（一加一摘两次写入）" "$(cxnow)|$(( $(cxwrites) - w0 ))" "gone//pending/review|2"
comments() { jq -r --arg n "$CXPR" '(.[$n] // []) | length' "$GD/comments.json"; }
chk "没有留言" "$(comments)" 0
# 从停用旧对话到派工认领，关联条目上的暂停一直有效，不管标签停在哪一步。started = 起过几次会话
started() { launches | wc -l | tr -d ' '; }
PAUSE="$(hjq labels.json ".[\"$N\"] += [\"pending/human\"]")"
w0="$(cxwrites)"; : > "$P/state/poll.log"
setlab "$N" pending/PR pending/human
poll_round
chk "标签换完、还没派工时才暂停 → 不派工" "$(cxnow)|$(( $(cxwrites) - w0 ))|$(started)" "gone//pending/review|0|1"
has "　日志写明在等什么" "$(plog)" "本轮不派工（摘掉括号里的标签就继续）: pr#$CXPR（关联的 #$N 挂着 pending/human）"
# 一轮走到一半条目变了：这一轮第 k 次读 PR 之前执行命令，写入应停在那一步、没有新会话
stops() {   # <说明> <起始标签> <k> <命令> <停下时的标签> <已经写了几次> <日志里应有的原因>
    setlab "$CXPR" "$2"; setlab "$N" pending/PR; rm -f "$GD/F_issues_$N"
    w0="$(cxwrites)"; : > "$P/state/poll.log"
    on_read "$3" "$4"
    poll_round
    chk "$1 → 停在那一步、保护记录还在" "$(hook_ran)|$(cxnow | sed 's#,pending/human##')|$(( $(cxwrites) - w0 ))|$(started)|$(ls "$P/state/selfheal" | grep -c recover)" \
        "yes|gone//$5|$6|1|1"
    has "　日志写明原因" "$(plog)" "$7"
}
BOUND="绑定的 #$N 挂着 pending/human"; UNREAD="读不全条目或关联条目"; BOTH="doing/agent,pending/review"
# 派工认领：配提交身份 1 → 读条目 2 → 核对 3 → 加 doing/agent → 读回 4 → 核对 5 → 摘派工标签 → 读回 6 → 核对 7 → 起会话
stops "认领之前关联 issue 读不到" pending/review 1 "touch F_issues_$N" pending/review 0 "认领 #$CXPR：正在换新对话，$UNREAD"
stops "认领之前关联 issue 被暂停" pending/review 1 "$PAUSE" pending/review 0 "认领 #$CXPR：正在换新对话，$BOUND"
stops "认领写了一半关联 issue 读不到" pending/review 4 "touch F_issues_$N" "$BOTH" 1 "认领 #$CXPR：正在换新对话，$UNREAD"
stops "认领写了一半关联 issue 被暂停" pending/review 4 "$PAUSE" "$BOTH" 1 "认领 #$CXPR：正在换新对话，$BOUND"
stops "认领写完、起会话之前关联 issue 被暂停" pending/review 6 "$PAUSE" doing/agent 2 "起会话之前 #$CXPR：正在换新对话，$BOUND"
w0="$(cxwrites)"
poll_round; poll_round
chk "还暂停着 → 再两轮也不动" "$(cxnow)|$(( $(cxwrites) - w0 ))|$(started)" "gone//doing/agent|0|1"
# 不只看暂停：刚读到的条目要和这一步的依据整份一样
CHANGED_ITEM="条目变了（打开 / 合并状态、目标分支、提交、来源或标签）"
stops "认领第一次写之前读到 PR 推了新提交" pending/review 3 "$(hjq items.json ".[\"$CXPR\"].head.sha = \"2222222222222222222222222222222222222222\"")" \
    pending/review 0 "认领 #$CXPR：正在换新对话，$CHANGED_ITEM"
setpr '.head.sha = "1111111111111111111111111111111111111111"'
stops "起会话之前最后一次读到 PR 已关闭" pending/review 7 "$(hjq items.json ".[\"$CXPR\"].state = \"closed\"")" \
    doing/agent 2 "起会话之前 #$CXPR：正在换新对话，$CHANGED_ITEM"
setpr '.state = "open"'
setlab "$N" pending/PR
poll_round
chk "摘掉暂停 → 接着换回派工标签" "$(cxnow)|$(started)" "gone//pending/review|1"
# 派工一直失败、满次转人工：读条目 1 → 核对 2 → 留言 → 读条目 3 → 核对 4 → 加 pending/human …
echo DISPATCH_MAX_RETRIES=1 >> "$P/config"
mv "$P/state/prompts" "$P/state/prompts.away"; : > "$P/state/prompts"   # 建不出提示词：派工失败
stops "转人工留言之前关联 issue 被暂停" pending/review 1 "$PAUSE" pending/review 0 "转人工 #$CXPR：正在换新对话，$BOUND"
stops "转人工留言之后关联 issue 被暂停" pending/review 3 "$PAUSE" pending/review 1 "转人工 #$CXPR：正在换新对话，$BOUND"
setlab "$N" pending/PR
poll_round
chk "摘掉暂停 → 转人工做完（自己加的 pending/human 不算暂停）" "$(cxnow)" "gone//pending/human"
rm -f "$P/state/prompts"; mv "$P/state/prompts.away" "$P/state/prompts"
# 自动恢复换标签：基线 1 → 比对 2 → 核对 3 → 加派工标签 → 读回 4 → 核对 5 → 摘 doing/agent。没认领成的派工已经重写了
# 启动记录，这里还能接着换，靠的是「正在换新对话」那份记录
stops "换标签中途 PR 被暂停" doing/agent 4 "$(hjq labels.json ".[\"$CXPR\"] += [\"pending/human\"]")" "$BOTH" 1 "这一轮停手：换标签没做完"
stops "换标签中途关联 issue 读不到" doing/agent 4 "touch F_issues_$N" "$BOTH" 1 "这一轮停手：$UNREAD"
stops "换标签中途关联 issue 被暂停、摘标签的请求也失败" doing/agent 4 "$PAUSE; touch F_delete_labels" "$BOTH" 1 "这一轮停手：$BOUND"
rm -f "$GD/F_delete_labels"; w0="$(cxwrites)"
poll_round; poll_round
chk "请求恢复、还暂停着 → 再两轮也不派工" "$(cxnow)|$(( $(cxwrites) - w0 ))|$(started)" "gone//doing/agent,pending/review|0|1"
echo sleep > "$CTL/mode"; setlab "$N" pending/PR
poll_round
L="$(launches | tail -n 1)"
chk "摘掉暂停 → 派工、开的是新对话" "$(cxnow)|$(started)" "alive/${L#new:}/doing/agent|2"
chk "「正在换新对话」的记录删了" "$(ls "$P/state/selfheal" | grep -c recover)" 0

echo "【11】停用之后、结束会话之前被打断 → 下一轮接着做完，仍受同一套核对"
cx_broken interrupted
echo "$CX_ID" > "$P/state/agent-sessions/$N.codex.review.retired"; rm -f "$P/state/agent-sessions/$N.codex.review"
mkdir -p "$P/state/selfheal"; echo "$(cat "$(xdir)/$SESS.launch") $N codex review $CX_ID" > "$P/state/selfheal/$CXPR.recover"
setlab "$N" pending/PR pending/human
poll_round
chk "关联 issue 暂停着 → 会话留着、标签不动" "$(cxnow)" "alive//doing/agent"
setlab "$N" pending/PR
poll_round
chk "摘掉后结束会话、换回标签，停用名单不重复记" "$(cxretired)|$(cxnow)" "$CX_ID|gone//pending/review"

# 标签换回之后就是普通派工：这里不计次数，每次都起不来时由原来的次数上限转人工，不会一直循环
cx_broken never-starts
echo SELFHEAL_MAX_RETRIES=1 >> "$P/config"; touch "$CTL/fail-launch"
poll_round
chk "到达性 · 先换回派工标签" "$(cxnow)" "gone//pending/review"
rounds=0
while [ "$(lab "$CXPR")" != pending/human ] && [ "$rounds" -lt 8 ]; do poll_round; rounds=$((rounds + 1)); done
chk "派工每次都起不来 → 满次数转人工，留一条说明" "$(cxnow)|$(comments)" "gone//pending/human|1"
rm -f "$CTL/fail-launch"

echo "【12】不该动的"
cx_broken fresh-launch new-broken
NEW_CX="$(launches | tail -n 1)"; NEW_CX="${NEW_CX#new:}"
poll_round
chk "这次是新开的对话，同样的报错 → 不动" "$(cxretired)|$(cxnow)" "|alive/$NEW_CX/doing/agent"
cx_broken other-registered
echo "$OTHER" > "$P/state/agent-sessions/$N.codex.review"
poll_round
chk "登记已换成别的对话 → 不动" "$(cxretired)|$(cxnow)" "|alive/$OTHER/doing/agent"
echo "$CX_ID" > "$P/state/agent-sessions/$N.codex.review"
mkdir -p "$P/state/selfheal/$CXPR.recover"   # 「正在换新对话」的位置被目录占着：记不下
poll_round
chk "记不下「正在换新对话」→ 不停用、不结束会话" "$(cxretired)|$(cxnow)" "|$CX_KEPT"
rm -rf "$P/state/selfheal/$CXPR.recover"
mkdir -p "$P/state/agent-sessions/$N.codex.review.retired"   # 停用名单的位置被目录占着：写不进
poll_round
chk "停用名单写不进 → 会话不结束、登记保留" "$(cxnow)" "$CX_KEPT"
has "日志写明停用不了" "$(plog)" "这一轮停手：停用不了旧对话"
rmdir "$P/state/agent-sessions/$N.codex.review.retired"
poll_round
chk "　对照 · 名单能写了 → 同一条会话照常恢复" "$(cxretired)|$(cxnow)" "$CX_ID|gone//pending/review"
fi

report_counts "$pass" "$fail"
echo
echo "结果：$pass 通过 / $fail 失败"
[ "$fail" = 0 ]

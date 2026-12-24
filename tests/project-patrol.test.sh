#!/usr/bin/env bash
# kind: e2e
# parts: 2
# 定期跑项目自己的检查命令（GitHub#919）：PROJECT_PATROL_CMD / PROJECT_PATROL_INTERVAL_SECS。
#
# 跑法：bash tests/project-patrol.test.sh   （约 80 秒，分两段）
# 依赖：jq、python3。跑真实的 scripts/agent-poll.sh（假 gh、独立的 HOME 和环境），检查命令是真实子进程。
#
# 检查在后台跑，轮询返回时它可能还没结束：断言之前都用 wait_for 等到具体的结果，不靠固定的 sleep。
# 每条「没跑」的断言旁边都有一条同一份夹具下「确实跑了」的断言。
set -uo pipefail
# shellcheck source=lib/report.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/report.sh"
# shellcheck source=lib/parts.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/parts.sh"
# shellcheck source=lib/tmux-sandbox.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/tmux-sandbox.sh"
tmux_sandbox_start

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
W=$(mktemp -d) || exit 1
tmux_sandbox_own_dir "$W"
S="$W/state"; PROJ="$W/project"; CONF="$PROJ/cavil-loop.config"
mkdir -p "$S" "$PROJ" "$W/wt" "$W/bin" "$W/home"
POLL_LOG="$S/poll.log"; STAMP="$S/project-patrol.stamp"; OUT="$S/project-patrol.log"
TOKEN="ghp_$(printf 'a%.0s' $(seq 36))"

pass=0; fail=0
chk() {
    if [ "$2" = "$3" ]; then echo "  ✅ $1"; pass=$((pass+1))
    else echo "  ❌ $1 (期望 [$3]，实得 [$2])"; fail=$((fail+1)); fi
}
wait_for() {   # <最多几秒> <命令…>：成立就返回 0
    local end=$((SECONDS + $1)); shift
    while ! "$@" 2>/dev/null; do [ "$SECONDS" -lt "$end" ] || return 1; sleep 0.1; done
}
yes_if() { if "$@" 2>/dev/null; then echo yes; else echo no; fi; }
lines() { if [ -f "$1" ]; then wc -l < "$1" | tr -d ' '; else echo 0; fi; }
said() { if [ -f "$POLL_LOG" ]; then grep -cF -- "$1" "$POLL_LOG" || true; else echo 0; fi; }
has_said() { grep -qF -- "$1" "$POLL_LOG"; }
gone() { ! kill -0 "$1" 2>/dev/null; }
runs_are() { [ "$(lines "$W/runs")" -ge "$1" ]; }
# 看护进程放掉锁 = 这一次检查连同日志都收尾了
idle() { [ ! -e "$S/project-patrol.lock" ] || flock -n "$S/project-patrol.lock" true; }

cat > "$W/bin/gh" <<'GH'
#!/usr/bin/env bash
echo "$*" >> "$GH_CALLS"
case "$*" in
    *repos/example/patrol/issues*|*repos/example/patrol/pulls*) echo '[[]]' ;;
    "pr list"*"--json number --jq"*) echo '[]' ;;
esac
exit 0
GH
chmod +x "$W/bin/gh"
export PATH="$W/bin:$PATH"

conf() {   # <追加的配置行…>
    cat > "$CONF" <<CONF
REPO="example/patrol"
PROJECT_ROOT="$PROJ"
WORKTREE_BASE="$W/wt"
STATE_DIR="$S"
TMUX_PREFIX="patroltest"
BRANCH_PREFIX="feature/issue-"
SESSION_NAME_PREFIX="issue"
LABEL_PENDING_AGENT="pending/agent"
LABEL_PENDING_HUMAN="pending/human"
LABEL_AGENT_DOING="doing/agent"
POST_MERGE_RETROSPECTIVE=false
POLL_IDLE_PROBE=false
REQUESTER_BOT_WEBHOOK_KEY="webhook-secret"
export REQUESTER_BOT_WEBHOOK_KEY
CONF
    printf '%s\n' "$@" >> "$CONF"
}
poll() {   # [变量=值…]：真实地跑一轮，退出码和耗时留在 POLL_RC / POLL_SECS
    local t=$SECONDS
    POLL_RC=0
    tmux_sandbox_env_i HOME="$W/home" LANG=C.UTF-8 GH_CALLS="$W/gh.calls" \
        GH_TOKEN="$TOKEN" WRITE_GH_TOKEN="$TOKEN" PROJECT_GH_TOKEN=other-secret CODING_AGENT_CONFIG="$CONF" \
        "$@" timeout 60 bash "$REPO_DIR/scripts/agent-poll.sh" >/dev/null 2>&1 || POLL_RC=$?
    POLL_SECS=$((SECONDS - t))
}
fresh() { wait_for 20 idle; rm -rf "$S"; mkdir -p "$S"; rm -f "$W/runs" "$W/gh.calls" "$W/pid" "$W/child"; }
due() { rm -f "$STAMP"; }
RUN="echo run >> '$W/runs'"

if part_on 1; then
echo "【1】不设置 = 关：不写文件、GitHub 请求不变"
fresh; conf; poll
off_calls="$(cat "$W/gh.calls")"
chk "轮询正常结束" "$POLL_RC" 0
chk "没有任何 project-patrol.* 文件" "$(find "$S" -name 'project-patrol*' | wc -l | tr -d ' ')" 0
fresh; conf 'PROJECT_PATROL_CMD="  "'; poll
chk "只有空格也算没设" "$(find "$S" -name 'project-patrol*' | wc -l | tr -d ' ')" 0
fresh; conf "PROJECT_PATROL_CMD=\"$RUN\""; poll
chk "设了命令：同一份夹具确实跑了一次" "$(wait_for 10 runs_are 1; lines "$W/runs")" 1
chk "daemon 自己的 GitHub 请求和不设时逐条相同（且不是零条）" \
    "$([ -n "$off_calls" ] && [ "$(cat "$W/gh.calls")" = "$off_calls" ] && echo same)" same

echo "【2】没到间隔不跑，到了才跑；时间文件坏了照跑"
wait_for 10 idle; poll
chk "刚跑过，默认间隔内不再跑" "$(wait_for 10 idle; lines "$W/runs")" 1
echo $(($(date +%s) - 550)) > "$STAMP"; poll
chk "550 秒前跑过：不跑" "$(wait_for 10 idle; lines "$W/runs")" 1
echo $(($(date +%s) - 601)) > "$STAMP"; poll
chk "601 秒前跑过：跑" "$(wait_for 10 runs_are 2; lines "$W/runs")" 2
chk "时间文件换成了这次的开始时间" "$(yes_if test $(($(date +%s) - $(cat "$STAMP"))) -lt 60)" yes
n=2
for bad in "不是数字" "" "$(($(date +%s) + 9999))" 99999999999999999999; do
    wait_for 10 idle; printf '%s\n' "$bad" > "$STAMP"; poll; n=$((n + 1))
    chk "时间文件是 [${bad}]：照跑" "$(wait_for 10 runs_are $n; lines "$W/runs")" "$n"
done
wait_for 10 idle; rm -f "$STAMP"; mkdir "$STAMP"; poll; n=$((n + 1))
chk "时间文件写不进：照跑" "$(wait_for 10 runs_are $n; lines "$W/runs")" "$n"
chk "并记一行日志" "$(said '开始时间写不进')" 1
wait_for 10 idle; rmdir "$STAMP"
conf "PROJECT_PATROL_CMD=\"$RUN\"" 'PROJECT_PATROL_INTERVAL_SECS=30'
echo $(($(date +%s) - 40)) > "$STAMP"; poll; n=$((n + 1))
chk "间隔改成 30：40 秒前跑过也跑" "$(wait_for 10 runs_are $n; lines "$W/runs")" "$n"
for v in 0 abc 1234567890 -5; do
    wait_for 10 idle; conf "PROJECT_PATROL_CMD=\"$RUN\"" "PROJECT_PATROL_INTERVAL_SECS=\"$v\""
    : > "$POLL_LOG"
    echo $(($(date +%s) - 500)) > "$STAMP"; poll
    a="$(wait_for 10 idle; lines "$W/runs") $(said '按 600 秒算')"
    echo $(($(date +%s) - 601)) > "$STAMP"; poll
    chk "间隔写成 [${v}]：按 600 秒算，要跑时才说一次" "$a|$(wait_for 10 runs_are $((n + 1)); lines "$W/runs") $(said '按 600 秒算')" "$n 0|$((n + 1)) 1"
    n=$((n + 1))
done

echo "【3】轮询放慢、这一轮被跳过时照样按间隔跑"
fresh; conf "PROJECT_PATROL_CMD=\"$RUN\""
now=$(date +%s)
jq -n --argjson n "$now" '{next_due: ($n + 900), last_poll: $n, last_active: ($n - 700000), fail_streak: 0, fingerprint: "fp"}' > "$S/poll-pace.json"
poll
chk "这一轮确实被跳过：没有一条 GitHub 请求、没有开始轮询" "$(lines "$W/gh.calls") $(said 'poll start')" "0 0"
chk "检查跑了" "$(wait_for 10 runs_are 1; lines "$W/runs")" 1
wait_for 10 idle; poll
chk "下一轮仍被跳过，没到间隔：不跑" "$(wait_for 10 idle; lines "$W/runs") $(said 'poll start')" "1 0"
due; poll
chk "到了间隔：又跑，轮询仍是跳过" "$(wait_for 10 runs_are 2; lines "$W/runs") $(said 'poll start')" "2 0"

fi

if part_on 2; then
echo "【4】检查还在跑：轮询照常完成，下一轮拿得到锁，也不起第二份"
fresh; conf "PROJECT_PATROL_CMD=\"$RUN; echo \\\$\\\$ > '$W/pid'; while [ ! -e '$W/go' ]; do sleep 0.1; done\""
rm -f "$W/go"; poll
wait_for 10 test -s "$W/pid"
chk "轮询已正常完成，检查还活着" "$POLL_RC $(said 'poll start') $(yes_if kill -0 "$(cat "$W/pid")")" "0 1 yes"
due; poll
chk "下一轮照常轮询（没有「上一轮还没跑完」）" "$(said 'poll start') $(said '上一轮还没跑完')" "2 0"
chk "不起第二份，并记一行" "$(wait_for 10 has_said '上一份还没跑完，这次不起'; said '上一份还没跑完，这次不起') $(lines "$W/runs")" "1 1"
touch "$W/go"; wait_for 10 idle; due; poll
chk "它结束后照常再跑" "$(wait_for 10 runs_are 2; lines "$W/runs")" 2

echo "【5】超时：命令和子进程（含忽略 TERM 的）都停掉"
cat > "$PROJ/stuck.sh" <<EOS
trap '' TERM
echo \$\$ > '$W/pid'
bash -c 'trap "" TERM; echo \$\$ > "$W/child"; while :; do sleep 0.2; done' &
while :; do sleep 0.2; done
EOS
fresh; conf 'PROJECT_PATROL_CMD="bash stuck.sh"'; poll PROJECT_PATROL_TIMEOUT_SECS=2
wait_for 10 test -s "$W/child"
p="$(cat "$W/pid")"; c="$(cat "$W/child")"
chk "轮询不等它（用了 ${POLL_SECS} 秒）" "$POLL_RC $(said 'poll start')" "0 1"
chk "日志有超时一行" "$(wait_for 20 has_said '超过 2 秒没跑完，已结束'; said '超过 2 秒没跑完，已结束')" 1
chk "命令和它的子进程都不在了" "$(yes_if gone "$p") $(yes_if gone "$c")" "yes yes"
chk "不设测试用的变量时时限是 300 秒" "$(env -u PROJECT_PATROL_TIMEOUT_SECS python3 -B -c "
import sys; sys.path.insert(0, '$REPO_DIR/scripts'); import project_patrol; print(project_patrol.time_limit())")" 300
fresh; conf "PROJECT_PATROL_CMD=\"sleep 300 & echo \\\$! > '$W/child'\""; poll
wait_for 10 test -s "$W/child"; wait_for 10 idle
chk "命令正常退出、留下的子进程也停掉" "$(yes_if gone "$(cat "$W/child")")" yes
fresh; conf 'PROJECT_PATROL_CMD="bash stuck.sh"'; poll
wait_for 10 test -s "$W/child"; c="$(cat "$W/child")"
kill -TERM "$(ps -o ppid= -p "$(cat "$W/pid")" | tr -d ' ')"
chk "看护进程被停：先停掉命令再退出，并记一行" \
    "$(wait_for 20 has_said '看护进程收到信号 15'; said '看护进程收到信号 15') $(yes_if gone "$c")" "1 yes"

echo "【6】退出码 → 日志"
code() {   # <命令> [配置行]
    fresh; conf "PROJECT_PATROL_CMD=\"$1; \"" "${2:-}"; poll
    wait_for 10 test -e "$OUT"; wait_for 10 idle
    grep -F '项目检查' "$POLL_LOG" 2>/dev/null | sed -E 's/^\[[^]]*[+-][0-9:]+\] \[patroltest\] //; s/；命令的输出.*//'
}
chk "0：不写日志（确实跑完了）" "$(code 'echo fine')|$(cat "$OUT")" "|fine"
chk "0 + debug：写一行" "$(code true LOG_LEVEL=debug)" "项目检查：正常（退出码 0）"
chk "1：查出问题" "$(code 'exit 1')" "项目检查：查出问题（退出码 1），由检查命令自己负责开 issue"
chk "2：没跑完" "$(code 'exit 2')" "项目检查：没跑完（退出码 2）"
chk "127（命令找不到）：没跑完" "$(code no-such-command-919)" "项目检查：没跑完（退出码 127）"
chk "被信号结束：没跑完" "$(code 'kill -9 \$\$')" "项目检查：没跑完（信号 9）"
chk "非 0 的那行写着输出文件在哪" "$(said "命令的输出末尾在 $OUT")" 1
fresh; conf "PROJECT_PATROL_CMD=\"$RUN\"" "PROJECT_ROOT=\"$W/none\""; poll
chk "项目目录不在：记一行没跑起来" "$(wait_for 10 has_said '项目检查：没跑起来'; said '项目检查：没跑起来')" 1

echo "【7】命令看得到什么、输出怎么留"
fresh; conf "PROJECT_PATROL_CMD=\"env > '$W/env'; pwd > '$W/cwd'; echo t=\\\$GH_TOKEN; exit 1\""; poll
wait_for 10 test -e "$OUT"; wait_for 10 idle
chk "GH_TOKEN 是交给 worker 的那一把" "$(sed -n 's/^GH_TOKEN=//p' "$W/env")" "$TOKEN"
chk "当前目录是 PROJECT_ROOT" "$(cat "$W/cwd")" "$PROJ"
worker_path="$(tmux_sandbox_env_i HOME="$W/home" CODING_AGENT_CONFIG="$CONF" GH_TOKEN=x \
    bash -c 'source "$1/scripts/_lib.sh" 2>/dev/null; tmux_env_args | tr "\0" "\n" | sed -n "s/^PATH=//p"' _ "$REPO_DIR")"
chk "PATH 和交给 worker 的一样" "$(sed -n 's/^PATH=//p' "$W/env")" "$worker_path"
chk "别的机密都看不到（webhook 密钥、看板令牌、写令牌变量、内部变量）" \
    "$(grep -cE 'webhook-secret|other-secret|^WRITE_GH_TOKEN|^CAVIL_|^CODING_AGENT' "$W/env")" 0
chk "输出里的令牌已替换，文件只有本人可读" \
    "$(grep -c "$TOKEN" "$OUT") $(grep -c '^t=REDACTED-' "$OUT") $(stat -c %a "$OUT" 2>/dev/null || stat -f %Lp "$OUT")" "0 1 600"
cat > "$PROJ/big.py" <<EOS
import sys
# 令牌正好跨在末尾 64 KB 的切口上：只留下后半截时认不出它是令牌
sys.stdout.write('x' * 300000 + ' $TOKEN' + ' ' + 'y' * (65536 - 21) + '\n')
EOS
fresh; conf 'PROJECT_PATROL_CMD="python3 big.py"'; poll; wait_for 10 test -e "$OUT"; wait_for 10 idle
chk "输出很长：只留末尾 64 KB，切口上的令牌不留半截" \
    "$(wc -c < "$OUT" | tr -d ' ') $(grep -c 'aaaaaaaaaa' "$OUT") $(tail -c 5 "$OUT")" "65536 0 yyyy"

echo "【8】文档里「马上跑一次」的命令，中英文一致，照字面执行"
block() { awk '/<!-- project-patrol-now:begin -->/{f=1;next} /<!-- project-patrol-now:end -->/{f=0} f' "$1" | grep -v '^```'; }
zh="$(block "$REPO_DIR/docs/operations.zh.md")"
chk "两份命令块逐字相同、不为空" "$([ -n "$zh" ] && [ "$zh" = "$(block "$REPO_DIR/docs/operations.md")" ] && echo same)" same
fresh; conf "PROJECT_PATROL_CMD=\"$RUN; echo checked\""; poll; wait_for 10 runs_are 1; wait_for 10 idle
tmux_sandbox_env_i HOME="$W/home" bash -c "${zh//\/path\/to\/project/$PROJ}" >/dev/null 2>&1
chk "命令块执行成功" "$?" 0
poll
chk "下一轮就跑，不等间隔" "$(wait_for 10 runs_are 2; lines "$W/runs")" 2

fi

wait_for 20 idle
echo
echo "结果：$pass 通过 / $fail 失败"
report_counts "$pass" "$fail"
[ "$fail" = 0 ]

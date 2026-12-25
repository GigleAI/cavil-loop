#!/usr/bin/env bash
# kind: e2e
# iPhone / iPad 版「只给内部测试」开关的切换 —— GitHub#780（PR #795 复审第 1 轮问题 1）。
#
# 跑法：bash tests/mac-release-ios-mode.test.sh
# 依赖：bash、git、node（client/ 不用装依赖：app-store.mjs 只用 Node 自带模块）。不碰网络、不碰苹果：
# 每一轮都**真的**起 client/scripts/mac-release.sh round；它固定的 PATH 以 $HOME/.cargo/bin 打头，
# 假 HOME 里那一格放假的 stat（macOS 的 stat -f）、git（clone 成本仓库 client/ 的一份拷贝）、gh（发版
# 列表为空；Mac 自己的状态（mac-status.mjs，GitHub#826）另记一份，不算进这里的读写）和 node 外壳（handover.mjs 答「没有等 Mac 的草稿」，其余记下 ASC_TESTFLIGHT 后交给真 node，
# 所以 app-store.mjs 是真跑的）。
#
# 守的是：Mac 设置文件按 README 第 8 步写入的任何先后、任何中间状态，都不会有一轮按公开方式走——
#   · 只写了 IOS_TEAM_ID / IOS_APP_ID、还没写 IOS_TESTFLIGHT：这一段跳过并说明原因，app-store.mjs 一次都不起
#   · 写了 internal / public：plan 和 advance 都带着这个值起，并确实读了发版列表
#   · 写错的值：整轮拒绝，app-store.mjs 一次都不起
#   · 维护者 Mac 上还是 #791 时装的旧脚本（不认识这个设置、不传它）：主干上的新 app-store.mjs 拒绝运行，
#     不读发版列表、不碰 App Store Connect——不管设置里写没写 IOS_TESTFLIGHT
#   · 同一台 Mac 从头到尾按 client/app-store/README.md 第 8 步的字面走一遍（复审第 2 轮问题 1）：维护者的
#     真 git 仓库里先装 #791 时的脚本；照文档写三行设置 → 旧任务那一轮不公开；`git pull && bash
#     scripts/mac-release.sh install` 真的换上新脚本、重新登记 launchd；`status` 看得到内部方式那一轮；
#     写错值时 install 和那一轮都拒绝、已装的脚本和设置不被动；改回来接着走；删掉方式那行 → 下一轮跳过；
#     三行全删 → 回到「没设置」。launchctl / plutil 是记账的假程序（本机没有 launchd）
#   · 合并前已经写了 IOS_* 时的应急做法（复审问题 4、5）：不停进程，等它跑完再看。
#     只删设置行拦不住已经开始的那一轮（它照样起 app-store.mjs）；判断「这一轮还在不在」用
#     `pgrep -f <工作目录>`：能往苹果写东西的进程（那一轮本身、app-store.mjs、上传）命令行里都带这个
#     目录。那一轮停在 app-store.mjs 推进那一步时它列出两者；主进程被别人结束、推进那一步还活着时，
#     它仍列出推进那一步（只看主进程或锁会误判「已停」）；全部结束后它什么都不列，日志里看得到这一轮
#     做了什么；之后删了设置的下一轮不走 iPhone 那一段
set -uo pipefail
# shellcheck source=lib/report.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/report.sh"

TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(dirname "$TEST_DIR")"
OLD_COMMIT=4375de0f6addd2f35fb36292e15352ae91cf61f3   # main after #791: the iOS part without IOS_TESTFLIGHT

# Resolve macOS /var before comparing Node's file URLs with argv in the copied scripts.
SANDBOX=$(cd "$(mktemp -d)" && pwd -P)
trap '[ -n "${KEEP_SANDBOX:-}" ] && echo "SANDBOX=$SANDBOX" || rm -rf "$SANDBOX"' EXIT

# Portable in-place edit for the sandbox settings (BSD and GNU sed).
edit_config() { sed "$1" "$2" > "$2.new" && cat "$2.new" > "$2" && rm "$2.new"; }

pass=0
fail=0
chk() {
  if [ "$2" = "$3" ]; then pass=$((pass + 1)); echo "  ✅ $1"
  else fail=$((fail + 1)); echo "  ❌ $1：期望「$3」，实得「$2」"; fi
}

REAL_NODE="$(command -v node)"
[ -n "$REAL_NODE" ] || { echo "❌ 没有 node"; exit 1; }

# 旧脚本：#791 合并后主干上的 mac-release.sh
OLD_SCRIPT="$SANDBOX/old-mac-release.sh"
git -C "$REPO_DIR" show "$OLD_COMMIT:client/scripts/mac-release.sh" > "$OLD_SCRIPT" 2>/dev/null
chk "取到 #791 时的旧脚本" "$([ -s "$OLD_SCRIPT" ] && grep -q 'IOS_APP_ID' "$OLD_SCRIPT" && ! grep -q IOS_TESTFLIGHT "$OLD_SCRIPT" && echo yes || echo no)" yes

# 一个全新的「Mac」：假 HOME、假工具、设置文件
# $1 = 场景名；其余 = 设置文件里多写的行
mac() {
  local name="$1"; shift
  local h="$SANDBOX/$name"
  mkdir -p "$h/home/.cargo/bin" "$h/work" "$h/secret"
  local bin="$h/home/.cargo/bin"
  cat > "$bin/stat" <<'EOF'
#!/bin/bash
# macOS: stat -f %u = owner uid, stat -f %Lp = mode
case "$2" in %u) id -u ;; %Lp) echo 600 ;; *) exit 2 ;; esac
EOF
  cat > "$bin/git" <<'EOF'
#!/bin/bash
if [ "$1" = clone ]; then
  d="${@: -1}"; mkdir -p "$d/.git" "$d/client"; cp -R "$FAKE_SRC/client/scripts" "$d/client/"; exit 0
fi
exit 0
EOF
  cat > "$bin/gh" <<'EOF'
#!/bin/bash
# the Mac's own status (mac-status.mjs, GitHub#826) is counted apart: these checks are about app-store.mjs
if [ -n "${FAKE_GH_STATUS:-}" ]; then echo "$*" >> "$FAKE_LOG.gh-status"; else echo "$*" >> "$FAKE_LOG.gh"; fi
case "$*" in *releases*) echo '[[]]' ;; *) exit 1 ;; esac
EOF
  cat > "$bin/node" <<'EOF'
#!/bin/bash
case "$1" in
  */mac-status.mjs) export FAKE_GH_STATUS=1 ;;
  */handover.mjs)
    # FAKE_HOLD=desktop: the round stops here (settings already read, desktop part under way) until released
    if [ "${FAKE_HOLD:-}" = desktop ]; then : > "$FAKE_LOG.held"; while [ ! -e "$FAKE_LOG.release" ]; do sleep 0.1; done; fi
    echo null; exit 0 ;;
  */app-store.mjs)
    echo "ASC_TESTFLIGHT=${ASC_TESTFLIGHT-<unset>} $2" >> "$FAKE_LOG.node"
    # FAKE_HOLD=advance: the step that adds to groups and submits for review has started, and waits
    if [ "${FAKE_HOLD:-}" = advance ] && [ "$2" = advance ]; then : > "$FAKE_LOG.held"; while [ ! -e "$FAKE_LOG.release" ]; do sleep 0.1; done; fi ;;
esac
exec "$REAL_NODE" "$@"
EOF
  cat > "$bin/launchctl" <<'EOF'
#!/bin/bash
echo "$*" >> "$FAKE_LOG.launchctl"
case "$1" in print) echo "	state = waiting" ;; esac
exit 0
EOF
  cat > "$bin/plutil" <<'EOF'
#!/bin/bash
# -lint <plist>: the file must be there and every placeholder filled in
[ -s "$2" ] && ! grep -q '@[A-Z]*@' "$2"
EOF
  chmod +x "$bin"/*
  printf 'tok\n' > "$h/secret/token"
  printf 'not a key\n' > "$h/secret/key.p8"
  {
    echo 'SIGNING_IDENTITY="Developer ID Application: Test"'
    echo "GITHUB_TOKEN_FILE=\"$h/secret/token\""
    echo "NOTARY_KEY_FILE=\"$h/secret/key.p8\"" 'NOTARY_KEY_ID="KEY1"' 'NOTARY_ISSUER="iss"'
    echo "WORK_DIR=\"$h/work\""
    for l in "$@"; do echo "$l"; done
  } > "$h/config"
  chmod 600 "$h/config"
}

# 跑一轮；$1 = 场景名，$2 = 脚本 → 退出码，终端输出和日志合在 $SANDBOX/<场景>/round.log
round() {
  local h="$SANDBOX/$1" rc=0
  env -i HOME="$h/home" LANG=C.UTF-8 CAVIL_MAC_RELEASE_CONF="$h/config" FAKE_SRC="$REPO_DIR" \
    FAKE_LOG="$h/calls" REAL_NODE="$REAL_NODE" bash "$2" round >"$h/out.log" 2>&1 || rc=$?
  # a settings error stops before the round's own log file: it is on the terminal
  cat "$h/out.log" "$h/work/log/"20*.log > "$h/round.log" 2>/dev/null
  echo "$rc"
}
calls() { cat "$SANDBOX/$1/calls.$2" 2>/dev/null; }
logged() { grep -c -- "$2" "$SANDBOX/$1/round.log" 2>/dev/null || true; }

NEW="$REPO_DIR/client/scripts/mac-release.sh"
TEAM='IOS_TEAM_ID="27LTRF96FR"'
APP='IOS_APP_ID="6840923300"'

echo "== 新脚本：切换的每个中间状态"
mac none
chk "没写 IOS_*：这一轮跑完" "$(round none "$NEW")" 0
chk "没写 IOS_*：桌面那一段确实跑了" "$(logged none 'nothing waits for the Macs')" 1
chk "没写 IOS_*：iPhone / iPad 跳过" "$(logged none 'iPhone / iPad not set up')" 1
chk "没写 IOS_*：app-store.mjs 没起" "$(calls none node)" ""

mac half "$TEAM" "$APP"
chk "只写了团队和 App、没写方式：这一轮跑完（桌面不受影响）" "$(round half "$NEW")" 0
chk "只写了团队和 App：桌面那一段确实跑了" "$(logged half 'nothing waits for the Macs')" 1
chk "只写了团队和 App：跳过并说缺 IOS_TESTFLIGHT" "$(logged half 'IOS_TESTFLIGHT not set')" 1
chk "只写了团队和 App：app-store.mjs 没起（没有公开的一轮）" "$(calls half node)" ""
chk "只写了团队和 App：没读发版列表" "$(calls half gh)" ""

mac internal "$TEAM" "$APP" 'IOS_TESTFLIGHT="internal"'
chk "写了 internal：这一轮跑完" "$(round internal "$NEW")" 0
chk "写了 internal：plan 和 advance 都带着 internal 起" "$(calls internal node | tr '\n' '|')" "ASC_TESTFLIGHT=internal plan|ASC_TESTFLIGHT=internal advance|"
chk "写了 internal：app-store.mjs 确实读了发版列表" "$(calls internal gh | grep -c releases)" 2

mac public "$TEAM" "$APP" 'IOS_TESTFLIGHT="public"'
chk "写了 public：这一轮跑完" "$(round public "$NEW")" 0
chk "写了 public：plan 和 advance 都带着 public 起" "$(calls public node | tr '\n' '|')" "ASC_TESTFLIGHT=public plan|ASC_TESTFLIGHT=public advance|"

mac bad "$TEAM" "$APP" 'IOS_TESTFLIGHT="Internal"'
chk "写错的值：整轮拒绝" "$(round bad "$NEW")" 1
chk "写错的值：说清只能是 internal 或 public" "$(logged bad 'IOS_TESTFLIGHT is internal or public, not: Internal')" 1
chk "写错的值：app-store.mjs 没起" "$(calls bad node)" ""

echo "== 旧脚本（#791 时装在 Mac 上的那份）+ 主干上的新 app-store.mjs"
for case in old-half old-internal; do
  if [ "$case" = old-half ]; then mac "$case" "$TEAM" "$APP"; else mac "$case" "$TEAM" "$APP" 'IOS_TESTFLIGHT="internal"'; fi
  rc="$(round "$case" "$OLD_SCRIPT")"
  chk "${case}：iPhone / iPad 那一段失败退出" "$([ "$rc" != 0 ] && echo yes || echo no)" yes
  chk "${case}：确实起了 app-store.mjs，且旧脚本没传方式" "$(calls "$case" node | head -1)" "ASC_TESTFLIGHT=<unset> plan"
  chk "${case}：app-store.mjs 说缺 ASC_TESTFLIGHT" "$(logged "$case" 'ASC_TESTFLIGHT 没设')" 1
  chk "${case}：没读发版列表（什么都没上传、没提交）" "$(calls "$case" gh)" ""
done

echo "== 同一台 Mac：按 README 第 8 步的字面从旧安装切到内部方式，再退回"
L="$SANDBOX/life"
mac life
LH="$L/home"
lenv() { env -i HOME="$LH" LANG=C.UTF-8 CAVIL_MAC_RELEASE_CONF="$L/config" FAKE_SRC="$REPO_DIR" FAKE_LOG="$L/calls" REAL_NODE="$REAL_NODE" "$@"; }
# 维护者 Mac 上的仓库：真 git，origin 先是 #791 时的 client/scripts，之后多一个提交换成本分支的
G() { GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t GIT_CONFIG_GLOBAL=/dev/null git "$@"; }
mkdir -p "$L/up"
G init -q -b main "$L/up"
git -C "$REPO_DIR" archive "$OLD_COMMIT" client/scripts | tar -x -C "$L/up"
G -C "$L/up" add -A && G -C "$L/up" commit -qm old
G clone -q "$L/up" "$L/mac-repo"
rm -rf "$L/up/client/scripts" && cp -R "$REPO_DIR/client/scripts" "$L/up/client/"
G -C "$L/up" add -A && G -C "$L/up" commit -qm new
INSTALLED="$L/work/bin/mac-release.sh"
# launchd 跑的就是已装的那份：plist 里写的路径
lround() { rm -f "$L/work/log/"20*.log "$L/calls.node" "$L/calls.gh"; local rc=0; lenv bash "$INSTALLED" round >"$L/out.log" 2>&1 || rc=$?; cat "$L/out.log" "$L/work/log/"20*.log > "$L/round.log" 2>/dev/null; echo "$rc"; }
lhas() { grep -c -- "$1" "$L/round.log" 2>/dev/null || true; }

# 起点：#791 时装好的 Mac（还没写 iPhone 设置）
( cd "$L/mac-repo/client" && lenv bash scripts/mac-release.sh install ) >/dev/null 2>&1
chk "起点：装的是 #791 时的脚本" "$(cmp -s "$INSTALLED" "$OLD_SCRIPT" && echo same || echo diff)" same
chk "起点：launchd 登记了 plist" "$(grep -c '^bootstrap gui/' "$L/calls.launchctl")" 1

# 第 8 步第一段：写三行设置（还没装新脚本）
printf '%s\n' "$TEAM" "$APP" 'IOS_TESTFLIGHT="internal"' >> "$L/config"
rc="$(lround)"
chk "写好设置、旧脚本那一轮：iPhone 段失败退出（不公开）" "$([ "$rc" != 0 ] && echo yes || echo no)" yes
chk "旧脚本那一轮：新程序说缺方式" "$(lhas 'ASC_TESTFLIGHT 没设')" 1
chk "旧脚本那一轮：没读发版列表" "$(cat "$L/calls.gh" 2>/dev/null)" ""

# 第 8 步第二段：照字面 git pull && install
pull_rc=0
( cd "$L/mac-repo/client" && G pull -q && lenv bash scripts/mac-release.sh install ) >"$L/install.log" 2>&1 || pull_rc=$?
chk "git pull && install：退出 0" "$pull_rc" 0
chk "install 之后：已装的是新脚本" "$(cmp -s "$INSTALLED" "$REPO_DIR/client/scripts/mac-release.sh" && echo same || echo diff)" same
chk "install 之后：launchd 先退掉旧的、再登记一次" "$(grep -c '^bootout gui/' "$L/calls.launchctl")/$(grep -c '^bootstrap gui/' "$L/calls.launchctl")" 2/2
chk "install 之后：plist 指向已装的那份脚本" "$(grep -c "$INSTALLED" "$LH/Library/LaunchAgents/dev.gigle.cavil-mac-release.plist")" 1

rc="$(lround)"
chk "新脚本那一轮：跑完" "$rc" 0
chk "新脚本那一轮：plan / advance 带着 internal" "$(tr '\n' '|' < "$L/calls.node")" "ASC_TESTFLIGHT=internal plan|ASC_TESTFLIGHT=internal advance|"
chk "新脚本那一轮：确实读了发版列表" "$(grep -c releases "$L/calls.gh")" 2
# 核验：status 看得到这一轮
lenv bash "$INSTALLED" status > "$L/status.log" 2>&1
chk "status：看到内部方式那一轮" "$(grep -c '内部验证模式' "$L/status.log")" 1

# 写错值：install 和那一轮都拒绝，已装的脚本、设置原样
edit_config 's/^IOS_TESTFLIGHT=.*/IOS_TESTFLIGHT="Internal"/' "$L/config"
cp "$L/config" "$L/config.bad"
bad_rc=0; ( cd "$L/mac-repo/client" && lenv bash scripts/mac-release.sh install ) >/dev/null 2>&1 || bad_rc=$?
chk "写错值：install 拒绝" "$([ "$bad_rc" != 0 ] && echo yes || echo no)" yes
chk "写错值：install 没再动 launchd" "$(grep -c '^bootstrap gui/' "$L/calls.launchctl")" 2
chk "写错值：已装的仍是新脚本" "$(cmp -s "$INSTALLED" "$REPO_DIR/client/scripts/mac-release.sh" && echo same || echo diff)" same
chk "写错值：那一轮拒绝" "$(lround)" 1
chk "写错值：没起 app-store.mjs" "$(cat "$L/calls.node" 2>/dev/null)" ""
chk "写错值：设置文件没被改" "$(cmp -s "$L/config" "$L/config.bad" && echo same || echo diff)" same
edit_config 's/^IOS_TESTFLIGHT=.*/IOS_TESTFLIGHT="internal"/' "$L/config"
chk "改回 internal：下一轮又带着 internal 跑" "$(lround)/$(head -1 "$L/calls.node")" "0/ASC_TESTFLIGHT=internal plan"

# 退回：只删方式那行 → 跳过；三行全删 → 没设置
edit_config '/^IOS_TESTFLIGHT=/d' "$L/config"
chk "删掉方式那行：这一轮跑完" "$(lround)" 0
chk "删掉方式那行：跳过并说缺 IOS_TESTFLIGHT" "$(lhas 'IOS_TESTFLIGHT not set')" 1
chk "删掉方式那行：没起 app-store.mjs" "$(cat "$L/calls.node" 2>/dev/null)" ""
chk "删掉方式那行：桌面那一段照跑" "$(lhas 'nothing waits for the Macs')" 1
edit_config '/^IOS_TEAM_ID=/d; /^IOS_APP_ID=/d' "$L/config"
chk "三行全删：回到没设置" "$(lround)/$(lhas 'iPhone / iPad not set up')" "0/1"

echo "== 合并前已写了 IOS_*：不停进程，等那一轮（连同它起的子进程）都结束再看"
# 合并前的 main：那一轮 checkout 出来的也是 #791 时的 client/scripts（app-store.mjs 不要求方式）
OLD_TREE="$SANDBOX/old-tree"
mkdir -p "$OLD_TREE" && git -C "$REPO_DIR" archive "$OLD_COMMIT" client/scripts | tar -x -C "$OLD_TREE"
# $1 = 场景名，$2 = 停在哪（desktop / advance）→ 后台跑旧脚本一轮（检出的也是旧程序）并停在那里；打印它的进程号
hold_round() {
  local h="$SANDBOX/$1"
  rm -f "$h/calls.held" "$h/calls.release"
  # what launchd runs: the copy `install` put into the work folder
  mkdir -p "$h/work/bin" && cp "$OLD_SCRIPT" "$h/work/bin/mac-release.sh"
  env -i HOME="$h/home" LANG=C.UTF-8 CAVIL_MAC_RELEASE_CONF="$h/config" FAKE_SRC="$OLD_TREE" FAKE_HOLD="$2" \
    FAKE_LOG="$h/calls" REAL_NODE="$REAL_NODE" bash "$h/work/bin/mac-release.sh" round >/dev/null 2>&1 &
  local pid=$! i
  for i in $(seq 1 100); do [ -e "$h/calls.held" ] && break; sleep 0.1; done
  echo "$pid"
}
# the round was started inside $(...), so it is not this shell's child: `wait` cannot be used
gone() { local i; for i in $(seq 1 100); do kill -0 "$1" 2>/dev/null || return 0; sleep 0.1; done; return 1; }
# the check the maintainer runs: processes whose command line carries the work folder
busy() { pgrep -f "$SANDBOX/$1/work" | wc -l | tr -d ' '; }
settle() { local i; for i in $(seq 1 100); do [ "$(busy "$1")" = 0 ] && return 0; sleep 0.1; done; return 1; }
for case in hold-delete hold-advance hold-orphan; do mac "$case" "$TEAM" "$APP"; done

# 只删设置行：已经开始的那一轮照样走到 iPhone 那一段
pid="$(hold_round hold-delete desktop)"
chk "只删设置：这一轮确实停在了桌面那一段" "$([ -e "$SANDBOX/hold-delete/calls.held" ] && echo yes || echo no)" yes
edit_config '/^IOS_TEAM_ID=/d; /^IOS_APP_ID=/d' "$SANDBOX/hold-delete/config"
: > "$SANDBOX/hold-delete/calls.release"; gone "$pid"
chk "只删设置：这一轮仍起了 app-store.mjs 的 plan 和 advance（拦不住）" "$(tr '\n' '|' < "$SANDBOX/hold-delete/calls.node" 2>/dev/null)" "ASC_TESTFLIGHT=<unset> plan|ASC_TESTFLIGHT=<unset> advance|"

# 停在「加进群组、提交审核」那一步：检查命令看得到它还在跑；等它跑完，检查命令什么都不列，日志记下了这一轮
H="$SANDBOX/hold-advance"
pid="$(hold_round hold-advance advance)"
chk "推进那一步已开始：确实停在了 advance" "$(tail -1 "$H/calls.node" 2>/dev/null)" "ASC_TESTFLIGHT=<unset> advance"
chk "推进那一步已开始：检查命令列出那一轮和推进那一步（2 个）" "$(busy hold-advance)" 2
edit_config '/^IOS_TEAM_ID=/d; /^IOS_APP_ID=/d' "$H/config"
chk "推进那一步已开始：删了设置，检查命令仍列出 2 个（没停）" "$(busy hold-advance)" 2
: > "$H/calls.release"
chk "放行后：等到检查命令什么都不列" "$(settle hold-advance && echo empty || echo busy)" empty
chk "放行后：那一轮的主进程也已不在" "$(kill -0 "$pid" 2>/dev/null && echo alive || echo gone)" gone
chk "跑完之后：这一轮照常结束（日志里没有失败）" "$(grep -c '❌' "$H/work/log/"20*.log)" 0
rm -f "$H/calls.node" "$H/calls.gh"; rc=0
env -i HOME="$H/home" LANG=C.UTF-8 CAVIL_MAC_RELEASE_CONF="$H/config" FAKE_SRC="$OLD_TREE" FAKE_LOG="$H/calls" REAL_NODE="$REAL_NODE" bash "$OLD_SCRIPT" round >/dev/null 2>&1 || rc=$?
chk "删了设置之后的下一轮：照常跑完、iPhone 段跳过、没起 app-store.mjs" "$rc/$(grep -c 'iPhone / iPad not set up' "$H/work/log/"20*.log)/$(cat "$H/calls.node" 2>/dev/null)" "0/1/"

# 主进程被别人结束了、推进那一步还活着：只看主进程会误判「已停」，检查命令仍列出推进那一步
H="$SANDBOX/hold-orphan"
pid="$(hold_round hold-orphan advance)"
chk "主进程先结束：确实停在了 advance" "$(tail -1 "$H/calls.node" 2>/dev/null)" "ASC_TESTFLIGHT=<unset> advance"
kill "$pid" 2>/dev/null; gone "$pid"
chk "主进程先结束：主进程已不在" "$(kill -0 "$pid" 2>/dev/null && echo alive || echo gone)" gone
chk "主进程先结束：检查命令仍列出推进那一步（1 个）" "$(busy hold-orphan)" 1
: > "$H/calls.release"
chk "推进那一步跑完：检查命令什么都不列" "$(settle hold-orphan && echo empty || echo busy)" empty

echo
echo "结果：$pass 通过 / $fail 失败"
report_counts "$pass" "$fail"
[ "$fail" -eq 0 ]

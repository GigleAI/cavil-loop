#!/usr/bin/env bash
# kind: e2e
# iPhone / iPad 版「只给内部测试」开关的切换 —— GitHub#780（PR #795 复审第 1 轮问题 1）。
#
# 跑法：bash tests/mac-release-ios-mode.test.sh
# 依赖：bash、git、node（client/ 不用装依赖：app-store.mjs 只用 Node 自带模块）。不碰网络、不碰苹果：
# 每一轮都**真的**起 client/scripts/mac-release.sh round；它固定的 PATH 以 $HOME/.cargo/bin 打头，
# 假 HOME 里那一格放假的 stat（macOS 的 stat -f）、git（clone 成本仓库 client/ 的一份拷贝）、gh（发版
# 列表为空）和 node 外壳（handover.mjs 答「没有等 Mac 的草稿」，其余记下 ASC_TESTFLIGHT 后交给真 node，
# 所以 app-store.mjs 是真跑的）。
#
# 守的是：Mac 设置文件按 README 第 8 步写入的任何先后、任何中间状态，都不会有一轮按公开方式走——
#   · 只写了 IOS_TEAM_ID / IOS_APP_ID、还没写 IOS_TESTFLIGHT：这一段跳过并说明原因，app-store.mjs 一次都不起
#   · 写了 internal / public：plan 和 advance 都带着这个值起，并确实读了发版列表
#   · 写错的值：整轮拒绝，app-store.mjs 一次都不起
#   · 维护者 Mac 上还是 #791 时装的旧脚本（不认识这个设置、不传它）：主干上的新 app-store.mjs 拒绝运行，
#     不读发版列表、不碰 App Store Connect——不管设置里写没写 IOS_TESTFLIGHT
set -uo pipefail
# shellcheck source=lib/report.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/report.sh"

TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(dirname "$TEST_DIR")"
OLD_COMMIT=4375de0f6addd2f35fb36292e15352ae91cf61f3   # main after #791: the iOS part without IOS_TESTFLIGHT

SANDBOX=$(mktemp -d)
trap '[ -n "${KEEP_SANDBOX:-}" ] && echo "SANDBOX=$SANDBOX" || rm -rf "$SANDBOX"' EXIT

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
echo "$*" >> "$FAKE_LOG.gh"
case "$*" in *releases*) echo '[[]]' ;; *) exit 1 ;; esac
EOF
  cat > "$bin/node" <<'EOF'
#!/bin/bash
case "$1" in
  */handover.mjs) echo null; exit 0 ;;
  */app-store.mjs) echo "ASC_TESTFLIGHT=${ASC_TESTFLIGHT-<unset>} $2" >> "$FAKE_LOG.node" ;;
esac
exec "$REAL_NODE" "$@"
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
  chk "$case：iPhone / iPad 那一段失败退出" "$([ "$rc" != 0 ] && echo yes || echo no)" yes
  chk "$case：确实起了 app-store.mjs，且旧脚本没传方式" "$(calls "$case" node | head -1)" "ASC_TESTFLIGHT=<unset> plan"
  chk "$case：app-store.mjs 说缺 ASC_TESTFLIGHT" "$(logged "$case" 'ASC_TESTFLIGHT 没设')" 1
  chk "$case：没读发版列表（什么都没上传、没提交）" "$(calls "$case" gh)" ""
done

echo
echo "结果：$pass 通过 / $fail 失败"
report_counts "$pass" "$fail"
[ "$fail" -eq 0 ]

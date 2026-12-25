#!/usr/bin/env bash
# kind: e2e
# The Mac's own report on GitHub, the launcher, and a round that stops at its first failure — GitHub#826.
#
# 跑法：bash tests/mac-release-status.test.sh
# 依赖：bash、git、node（client/ 不用装依赖：mac-status.mjs 只用 Node 自带模块）。不碰网络、不碰苹果。
# 每个场景都**真的**跑 client/scripts/mac-release.sh（install / launch / round）：它固定的 PATH 以
# $HOME/.cargo/bin 打头，假 HOME 里那一格放 macOS 的工具（stat -f、codesign、xcrun、hdiutil、lipo、spctl、
# launchctl、plutil）、npm / npx（假构建：生成 tauri 的产物文件）、gh（一个记账的假 GitHub：发版列表、
# 建草稿、改正文）和 node 外壳（handover / dev-release 等交接和发布脚本换成记账；mac-status.mjs 和
# `node -p` 交给真 node）。git 是真的：GitHub 的地址经 url.insteadOf 指到沙箱里一个「上游」仓库，
# 构建检出和启动器的裸克隆都真的 clone / fetch / checkout。
#
# 守的是：
#   · 每一轮在 GitHub 上留状态：每进一步写一次「进行中 + 这一步」，结束写结果（已发出 / 没有要做的 /
#     失败 + 停在哪一步 + 退出码 + 去掉本机路径的日志尾巴）
#   · 一轮在第一条失败的命令处停下：签 dmg 失败不会接着去发布（改前的脚本会，见「改前对拍」）
#   · 公证最多等 NOTARY_TIMEOUT_SECS，超时这一轮失败
#   · 写状态失败不挡发布
#   · 上一轮还在构建时：下一轮（经启动器、取到了主干上的新脚本）只报告「上一轮还在跑」，构建目录的
#     提交和每个文件都不变；取主干失败、取到的脚本坏了，都用上次那份并在状态里说明
#   · 另一个启动器正在取脚本时，这一个直接退出；安装后定时任务跑的是 launch
set -uo pipefail
# shellcheck source=lib/report.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/report.sh"

TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(dirname "$TEST_DIR")"
REAL_NODE="$(command -v node)"
[ -n "$REAL_NODE" ] || { echo "❌ 没有 node"; exit 1; }
REAL_GIT="$(command -v git)"
REAL_PS="$(command -v ps)"
# Node's CLI guard compares file URLs with argv: macOS /var is a symlink to /private/var.
SANDBOX=$(cd "$(mktemp -d)" && pwd -P)
PIDS=()
cleanup() {
  local p
  for p in "${PIDS[@]}"; do kill "$p" 2>/dev/null; done
  [ -n "${KEEP_SANDBOX:-}" ] && echo "SANDBOX=$SANDBOX" || rm -rf "$SANDBOX"
}
trap cleanup EXIT

pass=0
fail=0
chk() {
  if [ "$2" = "$3" ]; then pass=$((pass + 1)); echo "  ✅ $1"
  else fail=$((fail + 1)); echo "  ❌ $1：期望「$3」，实得「$2」"; fi
}
G() { GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t GIT_CONFIG_GLOBAL=/dev/null "$REAL_GIT" "$@"; }
V=0.5.4-dev.900

# 上游：本分支的 client/scripts（两个要真 Mac 的检查换成桩）+ tauri.conf.json（取更新公钥）
upstream() {
  local up="$1" script="${2:-$REPO_DIR/client/scripts/mac-release.sh}"
  mkdir -p "$up/client/src-tauri"
  cp -R "$REPO_DIR/client/scripts" "$up/client/"
  cp "$script" "$up/client/scripts/mac-release.sh"
  cp "$REPO_DIR/client/src-tauri/tauri.conf.json" "$up/client/src-tauri/"
  printf '#!/bin/bash\nexit 0\n' > "$up/client/scripts/mac-open-check.sh"
  printf '#!/bin/bash\nexit 0\n' > "$up/client/scripts/mac-update-check.sh"
  G init -q -b main "$up"
  G -C "$up" add -A && G -C "$up" commit -qm base
}

# 一台「Mac」：$1 = 场景名，其余 = 设置文件里多写的行
mac() {
  local name="$1"; shift
  local h="$SANDBOX/$name"
  mkdir -p "$h/home/.cargo/bin" "$h/work" "$h/secret"
  upstream "$h/up"
  local bin="$h/home/.cargo/bin"
  cat > "$bin/stat" <<'EOF'
#!/bin/bash
case "$2" in %u) id -u ;; %Lp) echo 600 ;; *) exit 2 ;; esac
EOF
  cat > "$bin/node" <<'EOF'
#!/bin/bash
case "$1" in
  */handover.mjs)
    echo "handover $2" >> "$FAKE_LOG.calls"
    case "$2" in
      waiting) if [ -n "${FAKE_JOB:-}" ]; then echo "$FAKE_JOB"; else echo null; fi ;;
      fetch)
        d="$(sed -n 's/.*--dir \([^ ]*\).*/\1/p' <<<"$*")"; n="$(sed -n 's/.*--notes-out \([^ ]*\).*/\1/p' <<<"$*")"
        touch "$d/Cavil-Loop-$FAKE_VERSION-windows-x64.exe" "$d/Cavil-Loop-$FAKE_VERSION-windows-x64.exe.sig"; echo notes > "$n" ;;
    esac
    exit 0 ;;
  */dev-release.mjs) echo "PUBLISH $FAKE_VERSION" >> "$FAKE_LOG.calls"; exit 0 ;;
  */make-dmg.mjs) mkdir -p release; touch "release/Cavil-Loop-$FAKE_VERSION-$3.dmg"; exit 0 ;;
  */update-manifest.mjs|*/dev-version.mjs|*/release-version.mjs|*/size-gate.mjs) exit 0 ;;
esac
exec "$REAL_NODE" "$@"
EOF
  cat > "$bin/npx" <<'EOF'
#!/bin/bash
if [ "$1 $2 $5" = "tauri build --target" ]; then
  echo "npx build $6" >> "$FAKE_LOG.calls"
  # FAKE_HOLD=build: the round stops in its first build until released
  if [ "${FAKE_HOLD:-}" = build ]; then : > "$FAKE_LOG.held"; while [ ! -e "$FAKE_LOG.release" ]; do sleep 0.1; done; fi
  [ "${FAKE_FAIL:-}" = "build-$6" ] && { echo "error: build of $6 failed"; exit 1; }
  d="src-tauri/target/$6/release/bundle/macos"; mkdir -p "$d/Cavil Loop.app"
  echo "$6" > "$d/Cavil Loop.app.tar.gz"; echo sig > "$d/Cavil Loop.app.tar.gz.sig"
fi
exit 0
EOF
  cat > "$bin/codesign" <<'EOF'
#!/bin/bash
if [ "$1" = --force ]; then echo "codesign ${@: -1}" >> "$FAKE_LOG.calls"; [ "${FAKE_FAIL:-}" = codesign ] && { echo "codesign: errSecInternalComponent"; exit 1; }; fi
echo "Authority=Developer ID Application: Test"
exit 0
EOF
  cat > "$bin/xcrun" <<'EOF'
#!/bin/bash
if [ "$1 $2" = "notarytool submit" ]; then
  echo "notarize" >> "$FAKE_LOG.calls"
  [ -z "${FAKE_NOTARY_SLEEP:-}" ] || sleep "$FAKE_NOTARY_SLEEP"
  echo "  status: Accepted"
fi
exit 0
EOF
  cat > "$bin/hdiutil" <<'EOF'
#!/bin/bash
if [ "$1" = attach ]; then m="$(sed -n 's/.*-mountpoint \([^ ]*\).*/\1/p' <<<"$*")"; mkdir -p "$m/Cavil Loop.app/Contents/MacOS"; fi
exit 0
EOF
  printf '#!/bin/bash\necho arm64 x86_64\n' > "$bin/lipo"
  printf '#!/bin/bash\necho accepted\n' > "$bin/spctl"
  printf '#!/bin/bash\nexit 0\n' > "$bin/npm"
  # ps: the real one, unless FAKE_PS says it fails or answers nothing (a process list that cannot be read)
  printf '#!/bin/bash\ncase "${FAKE_PS:-}" in fail) exit 1 ;; empty) exit 0 ;; esac\nexec "%s" "$@"\n' "$REAL_PS" > "$bin/ps"
  printf '#!/bin/bash\necho "$*" >> "$FAKE_LOG.launchctl"\n[ "$1" = print ] && printf " state = running\\n"\nexit 0\n' > "$bin/launchctl"
  printf '#!/bin/bash\n[ -s "$2" ] && ! grep -q "@[A-Z]*@" "$2"\n' > "$bin/plutil"
  # the fake GitHub: the release list in one JSON file; writes may be refused (FAKE_GH_FAIL)
  cat > "$bin/gh" <<'EOF'
#!/usr/bin/env node
const fs = require('fs');
const f = process.env.FAKE_LOG + '.gh.json';
const st = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { releases: [], next: 1, writes: 0, reads: 0 };
const a = process.argv.slice(2);
const save = () => fs.writeFileSync(f, JSON.stringify(st));
const body = () => { const b = a.find((x) => x.startsWith('body=@')); return b ? fs.readFileSync(b.slice(6), 'utf8') : ''; };
if (a[0] === 'api' && a[1] === '-X') {
  if (process.env.FAKE_GH_FAIL) { process.stderr.write('HTTP 502\n'); process.exit(1); }
  st.writes++;
  if (a[2] === 'POST') st.releases.push({ id: st.next++, tag_name: a.find((x) => x.startsWith('tag_name=')).slice(9), draft: a.includes('draft=true'), published_at: null, body: body() });
  else if (a[2] === 'PATCH') st.releases.find((r) => r.id === Number(/(\d+)$/.exec(a[3])[1])).body = body();
  save();
  process.exit(0);
}
if (a[0] === 'api' && a.some((x) => x.includes('releases?per_page'))) { st.reads++; save(); process.stdout.write(JSON.stringify([st.releases])); process.exit(0); }
process.stderr.write('fake gh: ' + a.join(' ') + '\n');
process.exit(1);
EOF
  chmod +x "$bin"/*
  printf 'tok\n' > "$h/secret/token"
  printf 'key\n' > "$h/secret/update.key"
  printf 'not a key\n' > "$h/secret/key.p8"
  {
    echo 'SIGNING_IDENTITY="Developer ID Application: Test"'
    echo "GITHUB_TOKEN_FILE=\"$h/secret/token\""
    echo "UPDATE_KEY_FILE=\"$h/secret/update.key\""
    echo "WORK_DIR=\"$h/work\""
    for l in "$@"; do echo "$l"; done
  } > "$h/config"
  chmod 600 "$h/config"
}

# 在场景 $1 里跑 mac-release.sh；$2 = 脚本，其余 = 参数。额外的环境用 E=… 传（空格分开的 K=V）
run() {
  local name="$1" script="$2"; shift 2
  local h="$SANDBOX/$name" sha
  sha="$("$REAL_GIT" -C "$h/up" rev-parse HEAD)"
  # shellcheck disable=SC2086
  env -i HOME="$h/home" LANG=C.UTF-8 CAVIL_MAC_RELEASE_CONF="$h/config" FAKE_LOG="$h/log" REAL_NODE="$REAL_NODE" \
    GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0="url.${UPSTREAM_URL:-$h/up}.insteadOf" GIT_CONFIG_VALUE_0=https://github.com/GigleAI/cavil-loop.git \
    FAKE_VERSION="$V" FAKE_JOB="{\"tag\":\"client/v$V\",\"version\":\"$V\",\"sha\":\"$sha\",\"channel\":\"dev\"}" ${E:-} \
    bash "$script" "$@"
}
# the status draft's machine line → one field ('' when none)
st() { "$REAL_NODE" -e '
  const fs = require("fs"); const f = process.argv[1];
  const r = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")).releases.filter((x) => x.tag_name === "client/mac-status") : [];
  if (r.length !== 1) { console.log(r.length ? "many" : ""); process.exit(0); }
  const m = /<!-- cavil-mac-status v=1 (\{.*\}) -->\s*$/.exec(r[0].body);
  const v = m ? JSON.parse(m[1])[process.argv[2]] : "unreadable";
  console.log(v === undefined ? "" : v);' "$SANDBOX/$1/log.gh.json" "$2"; }
body() { "$REAL_NODE" -e 'const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).releases.find((x) => x.tag_name === "client/mac-status"); console.log(r ? r.body : "")' "$SANDBOX/$1/log.gh.json"; }
ghn() { "$REAL_NODE" -e 'const s = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); console.log(s[process.argv[2]])' "$SANDBOX/$1/log.gh.json" "$2" 2>/dev/null || echo 0; }
calls() { cat "$SANDBOX/$1/log.calls" 2>/dev/null | grep -c -- "$2" || true; }
daylog() { cat "$SANDBOX/$1/work/log/"20*.log 2>/dev/null; }
NEW="$REPO_DIR/client/scripts/mac-release.sh"

echo "== 一轮发出：状态从「进行中」到「已发出」"
mac ok
rc=0; run ok "$NEW" round >/dev/null 2>&1 || rc=$?
chk "这一轮跑完" "$rc" 0
chk "确实发布了（交给发布脚本）" "$(calls ok "PUBLISH $V")" 1
chk "状态：已发出" "$(st ok state)" done
chk "状态：版本" "$(st ok version)" "$V"
chk "状态：带结束时间" "$([ -n "$(st ok ended)" ] && echo yes || echo no)" yes
chk "每进一步写一次状态（选草稿、检出、两个构建、检查、发布）再加结束" "$(ghn ok writes)" 7
chk "状态是从没公开过的草稿" "$("$REAL_NODE" -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).releases[0]; console.log(r.draft===true&&r.published_at===null)' "$SANDBOX/ok/log.gh.json")" true

echo "== 没有等 Mac 的草稿：状态「没有要做的」"
mac idle
rc=0; E='FAKE_JOB=' run idle "$NEW" round >/dev/null 2>&1 || rc=$?
chk "这一轮跑完" "$rc" 0
chk "确实问过有没有草稿" "$(calls idle 'handover waiting')" 1
chk "状态：没有要做的" "$(st idle state)" nothing

echo "== 别的项目一直 running：旧 YIELD_TO 设置不挡 cavil 的发布"
mac independent 'YIELD_TO="ai.gigle.studybuddy-release.dev other.project"'
rc=0; run independent "$NEW" round >/dev/null 2>&1 || rc=$?
chk "这一轮跑完" "$rc" 0
chk "仍然查询草稿" "$(calls independent 'handover waiting')" 1
chk "仍然交给发布脚本一次" "$(calls independent PUBLISH)" 1
chk "状态：已发出" "$(st independent state)" done
chk "不查询其他项目的 launchd 状态" "$([ -s "$SANDBOX/independent/log.launchctl" ] && echo called || echo untouched)" untouched

# The same legacy setting and always-running fake launchctl must reproduce the old starvation.
BEFORE="$SANDBOX/before-independent/mac-release.sh"
mkdir -p "$(dirname "$BEFORE")"
"$REAL_GIT" -C "$REPO_DIR" show d23e091a44a80d66fbfc96011aaeb673d027ec17:client/scripts/mac-release.sh > "$BEFORE"
cp "$REPO_DIR/client/scripts/mac-status.mjs" "$(dirname "$BEFORE")/"
mac dependent 'YIELD_TO="ai.gigle.studybuddy-release.dev other.project"'
rc=0; run dependent "$BEFORE" round >/dev/null 2>&1 || rc=$?
chk "改前：让路也退出 0" "$rc" 0
chk "改前：没有查询草稿" "$(calls dependent 'handover waiting')" 0
chk "改前：没有发布" "$(calls dependent PUBLISH)" 0
chk "改前：状态跳过" "$(st dependent state)" skipped

echo "== 构建 x64 失败：停在那一步，状态带退出码和去掉本机路径的日志"
mac x64
rc=0; E='FAKE_FAIL=build-x86_64-apple-darwin' run x64 "$NEW" round >/dev/null 2>&1 || rc=$?
chk "这一轮失败" "$([ "$rc" != 0 ] && echo yes || echo no)" yes
chk "确实构建到了 x64" "$(calls x64 'npx build x86_64-apple-darwin')" 1
chk "没有发布" "$(calls x64 PUBLISH)" 0
chk "状态：失败" "$(st x64 state)" failed
chk "状态：停在构建 x64" "$(st x64 step)" "构建 x64"
chk "状态：退出码" "$(st x64 exit)" 1
chk "状态正文带日志尾巴" "$(body x64 | grep -c 'build of x86_64-apple-darwin failed')" 1
chk "日志尾巴里没有本机路径" "$(body x64 | grep -c "$SANDBOX")" 0

echo "== 签 dmg 失败：这一轮就停在那里，不会接着去发布"
mac sign
rc=0; E='FAKE_FAIL=codesign' run sign "$NEW" round >/dev/null 2>&1 || rc=$?
chk "这一轮失败" "$([ "$rc" != 0 ] && echo yes || echo no)" yes
chk "确实去签了 arm64 的 dmg" "$(calls sign "codesign release/Cavil-Loop-$V-arm64.dmg")" 1
chk "没有接着构建 x64" "$(calls sign 'npx build x86_64')" 0
chk "没有发布" "$(calls sign PUBLISH)" 0
chk "状态：停在构建 arm64" "$(st sign step)" "构建 arm64"

echo "== 改前对拍：同一场景跑主干上改前的脚本（GitHub#826 之前）"
OLD="$SANDBOX/old-mac-release.sh"
"$REAL_GIT" -C "$REPO_DIR" show e9d831aab8d0b78a826fc2a0ff36ab126825849f:client/scripts/mac-release.sh > "$OLD" 2>/dev/null
mac sign-old
rc=0; E='FAKE_FAIL=codesign' run sign-old "$OLD" round >/dev/null 2>&1 || rc=$?
chk "改前：签 dmg 失败后照样构建了 x64" "$(calls sign-old 'npx build x86_64')" 1
chk "改前：签 dmg 失败后照样去发布了" "$(calls sign-old PUBLISH)" 1
chk "改前：GitHub 上没有任何状态" "$(st sign-old state)" ""

echo "== 公证等太久：到上限就停，这一轮失败"
mac notary "NOTARY_KEY_FILE=\"$SANDBOX/notary/secret/key.p8\"" 'NOTARY_KEY_ID="K"' 'NOTARY_ISSUER="i"' 'NOTARY_TIMEOUT_SECS=2'
start=$(date +%s)
rc=0; E='FAKE_NOTARY_SLEEP=60' run notary "$NEW" round >/dev/null 2>&1 || rc=$?
took=$(( $(date +%s) - start ))
chk "这一轮失败" "$([ "$rc" != 0 ] && echo yes || echo no)" yes
chk "确实开始公证了" "$(calls notary notarize)" 1
chk "没有等满 60 秒（实际 ${took}s）" "$([ "$took" -lt 30 ] && echo yes || echo no)" yes
chk "日志说等过了上限" "$(daylog notary | grep -c 'waited longer than 2s')" 1
chk "状态：停在公证" "$(st notary step)" "公证 Cavil-Loop-$V-arm64.dmg"
chk "没有发布" "$(calls notary PUBLISH)" 0

echo "== 写状态失败：发布照常"
mac ghdown
rc=0; E='FAKE_GH_FAIL=1' run ghdown "$NEW" round >/dev/null 2>&1 || rc=$?
chk "这一轮跑完" "$rc" 0
chk "照样发布了" "$(calls ghdown PUBLISH)" 1
chk "日志说状态没写上（每一次）" "$(daylog ghdown | grep -c 'status was not written')" 7

echo "== 安静时段：状态「跳过」并写明原因"
mac quiet 'QUIET_HOURS="00:00-23:59"'
rc=0; run quiet "$NEW" round >/dev/null 2>&1 || rc=$?
chk "这一轮跑完" "$rc" 0
if [ "$(date +%H:%M)" != 23:59 ]; then
  chk "状态：跳过" "$(st quiet state)" skipped
  chk "状态：写明安静时段" "$(st quiet note)" "安静时段 00:00-23:59"
  chk "没有问草稿" "$(calls quiet handover)" 0
fi

echo "== 磁盘：过期的本应用构建单元被清掉，别的留着；空间不够就跳过（PR #823）"
# The units are real: a small crate with this app's package and library names and a build script, plus
# a dependency with one, built by the real cargo for the host and for an explicit target triple — the
# two shapes of target directory (target/<profile>, target/<triple>/<profile>). Built once, aged five
# days, then built again under a new version (as each Mac build stamps one), so two sets exist.
# Cargo put a unit in one of two places, by its version (mac-release.sh, above prune_target):
# <profile>/{build,.fingerprint,deps}/<name>-<hash> up to 1.99, <profile>/build/<package>/<hash>/
# from 1.100. The cargo at hand runs with its own default; when that is the old place, the same
# case runs again with the new one forced (cargo's -Zbuild-dir-new-layout), so both are tested.
REAL_CARGO="$(command -v cargo || true)"
chk "有 cargo（建真的构建单元要用）" "$([ -n "$REAL_CARGO" ] && echo yes || echo no)" yes
if [ -n "$REAL_CARGO" ]; then
  CR="$SANDBOX/crate"
  mkdir -p "$CR/src" "$CR/dep/src"
  printf 'fn main() { println!("cargo:rerun-if-changed=build.rs"); }\n' > "$CR/build.rs"
  cp "$CR/build.rs" "$CR/dep/build.rs"
  printf 'pub fn run() {}\n' > "$CR/src/lib.rs"
  printf 'fn main() { cavil_loop_client_lib::run(); other_dep::f(); }\n' > "$CR/src/main.rs"
  printf 'pub fn f() {}\n' > "$CR/dep/src/lib.rs"
  printf '[package]\nname = "other-dep"\nversion = "1.0.0"\nedition = "2021"\n' > "$CR/dep/Cargo.toml"
  crate_toml() {
    printf '[package]\nname = "cavil-loop-client"\nversion = "%s"\nedition = "2021"\n[[bin]]\nname = "cavil-loop-client"\npath = "src/main.rs"\n[lib]\nname = "cavil_loop_client_lib"\npath = "src/lib.rs"\ncrate-type = ["staticlib", "rlib"]\n[dependencies]\nother-dep = { path = "dep" }\n[workspace]\n' "$1" > "$CR/Cargo.toml"
  }
  # the host triple from the same cargo (an empty one would silently turn every path below into
  # target//debug and every check into a plain "no")
  HOST="$("$REAL_CARGO" -vV 2>/dev/null | sed -n 's/^host: //p')"
  chk "取到本机的架构名（cargo -vV 的 host 行）" "$([ -n "$HOST" ] && echo yes || echo "no: $("$REAL_CARGO" -vV 2>&1 | tr '\n' ' ')")" yes
  echo "    $("$REAL_CARGO" -V 2>&1), host ${HOST:-?}"
  # $1 = scenario, $2 = new (force the new place) or empty (cargo's default)
  cargo_in() {
    local t="$SANDBOX/$1/work/repo/client/src-tauri/target"; shift
    if [ "$CB_LAYOUT" = new ]; then
      __CARGO_TEST_CHANNEL_OVERRIDE_DO_NOT_USE_THIS=nightly CARGO_TARGET_DIR="$t" "$REAL_CARGO" -Zbuild-dir-new-layout "$@"
    else
      CARGO_TARGET_DIR="$t" "$REAL_CARGO" "$@"
    fi
  }
  cbuild() {
    cargo_in "$1" build -q --offline --manifest-path "$CR/Cargo.toml" 2>>"$SANDBOX/$1.cargo" &&
      cargo_in "$1" build -q --offline --manifest-path "$CR/Cargo.toml" --target "$HOST" 2>>"$SANDBOX/$1.cargo"
  }
  # the per-version units of package $2 (old place: names matching $3; new place: build/$2/<hash>)
  units() {
    find "$SANDBOX/$1/work/repo/client/src-tauri/target" |
      grep -E "/(build|\.fingerprint|deps)/$3[^/]*\$|/build/$2/[0-9a-f]{16}\$" | sort
  }
  APP='(cavil-loop-client-|cavil_loop_client-|cavil_loop_client_lib-|libcavil_loop_client_lib-)'
  # the build checkout as a round leaves it (a clone of the upstream), the Rust target directory inside
  disk_mac() {
    mac "$1"
    G clone -q "$SANDBOX/$1/up" "$SANDBOX/$1/work/repo"
    local rc=0
    crate_toml 0.0.1; cbuild "$1" || rc=$?
    units "$1" cavil-loop-client "$APP" > "$SANDBOX/$1.old"
    units "$1" other-dep "(other-dep-|other_dep-|libother_dep-)" > "$SANDBOX/$1.dep"
    cat "$SANDBOX/$1.old" "$SANDBOX/$1.dep" | while read -r u; do
      "$REAL_NODE" -e 'const t = Date.now()/1000 - 5*86400; require("fs").utimesSync(process.argv[1], t, t)' "$u"
    done
    crate_toml 0.0.2; cbuild "$1" || rc=$?
    chk "$1：两个版本、两种目录形状都构建成功" "$rc" 0
    [ "$rc" = 0 ] || sed 's/^/      cargo: /' "$SANDBOX/$1.cargo" | tail -20
    units "$1" cavil-loop-client "$APP" | comm -13 "$SANDBOX/$1.old" - > "$SANDBOX/$1.new"
  }
  gone() { local n=0 u; while read -r u; do [ -e "$u" ] || n=$((n + 1)); done < "$SANDBOX/$1.$2"; echo "$n"; }
  lines() { wc -l < "$SANDBOX/$1.$2" | tr -d ' '; }
  enough() { [ "$(lines "$1" "$2")" -ge "$3" ] && echo yes || echo no; }
  # a df that reports $2 KB free
  fake_df() {
    printf '#!/bin/bash\necho "Filesystem 1024-blocks Used Available Capacity Mounted"\necho "/dev/x 1 1 %s 1%%%% /"\n' "$2" > "$SANDBOX/$1/home/.cargo/bin/df"
    chmod +x "$SANDBOX/$1/home/.cargo/bin/df"
  }

  # $1 = scenario name; CB_LAYOUT says which place cargo uses
  prune_case() {
    local n="$1" rc
    disk_mac "$n"
    if [ "$(lines "$n" old)" -lt 4 ]; then
      # what cargo did make, so a place this test does not know shows up in the log, not as a bare "no"
      echo "    旧版本单元只找到 $(lines "$n" old) 个；目标目录里带 cavil / other 的条目："
      find "$SANDBOX/$n/work/repo/client/src-tauri/target" -maxdepth 6 \( -name '*cavil*' -o -name '*other*dep*' \) | sed "s|$SANDBOX/$n/work/repo/client/src-tauri/||; s/^/      /" | head -40
    fi
    chk "${n}：旧版本的单元有一批（不少于 4 个）" "$(enough "$n" old 4)" yes
    chk "${n}：两种目录形状里都有" "$(grep -q "/target/$HOST/debug/" "$SANDBOX/$n.old" && grep -q '/target/debug/' "$SANDBOX/$n.old" && echo yes || echo no)" yes
    chk "${n}：新版本另有一套单元（换了版本 = 换了编号）" "$(enough "$n" new 4)" yes
    chk "${n}：依赖也有过期单元" "$(enough "$n" dep 2)" yes
    fake_df "$n" 52428800
    rc=0; E='FAKE_JOB=' run "$n" "$NEW" round >/dev/null 2>&1 || rc=$?
    chk "${n}：这一轮跑完" "$rc" 0
    chk "${n}：过期的本应用单元全清掉了" "$(gone "$n" old)" "$(lines "$n" old)"
    chk "${n}：新版本的单元一个不少" "$(gone "$n" new)" 0
    chk "${n}：别的依赖的单元（同样过期）一个不少" "$(gone "$n" dep)" 0
    chk "${n}：空间够，照常问草稿" "$(calls "$n" 'handover waiting')" 1
    chk "${n}：状态「没有要做的」" "$(st "$n" state)" nothing
    rc=0; crate_toml 0.0.2; cbuild "$n" || rc=$?
    chk "${n}：清过之后 cargo 照常构建" "$rc" 0
  }

  CB_LAYOUT=''; prune_case prune
  if grep -qE '/build/cavil-loop-client/[0-9a-f]{16}$' "$SANDBOX/prune.old"; then
    echo "  ⏭ 这个 cargo 默认就把单元放在新位置，上面已经测过"
  else
    CB_LAYOUT=new; prune_case prune-new
    chk "prune-new：确实放在了新位置" "$(grep -cE '/build/cavil-loop-client/[0-9a-f]{16}$' "$SANDBOX/prune-new.old" | grep -qv '^0$' && echo yes || echo no)" yes
  fi
  CB_LAYOUT=''

  disk_mac low
  # 5 GB free before and after: the debug target goes, the round waits
  fake_df low 5242880
  rc=0; E='FAKE_JOB=' run low "$NEW" round >/dev/null 2>&1 || rc=$?
  chk "空间不够：这一轮照常结束" "$rc" 0
  chk "空间不够：调试构建整个删了" "$([ -e "$SANDBOX/low/work/repo/client/src-tauri/target/debug" ] && echo kept || echo gone)" gone
  chk "空间不够：指定架构的构建还在" "$([ -d "$SANDBOX/low/work/repo/client/src-tauri/target/$HOST/debug/build" ] && echo kept || echo gone)" kept
  chk "空间不够：没问草稿、没构建" "$(calls low handover)" 0
  chk "空间不够：状态「跳过」" "$(st low state)" skipped
  chk "空间不够：状态写明剩多少、门槛多少" "$(st low note)" "磁盘只剩 5 GB（不到 12 GB），这一轮不构建"
  chk "空间不够：日志说这一轮在等" "$(daylog low | grep -c 'only 5 GB free (< 12): this round waits')" 1
  chk "空间不够：锁放掉了" "$([ -e "$SANDBOX/low/work/round.lock" ] || [ -L "$SANDBOX/low/work/round.lock" ] && echo held || echo free)" free

  # free space that cannot be read: no check, nothing removed, the round goes on
  mac nodf
  G clone -q "$SANDBOX/nodf/up" "$SANDBOX/nodf/work/repo"
  mkdir -p "$SANDBOX/nodf/work/repo/client/src-tauri/target/debug/deps"
  printf '#!/bin/bash\necho "df: no such option" >&2\nexit 1\n' > "$SANDBOX/nodf/home/.cargo/bin/df"
  chmod +x "$SANDBOX/nodf/home/.cargo/bin/df"
  rc=0; E='FAKE_JOB=' run nodf "$NEW" round >/dev/null 2>&1 || rc=$?
  chk "空间读不出：这一轮跑完" "$rc" 0
  chk "空间读不出：照常问草稿" "$(calls nodf 'handover waiting')" 1
  chk "空间读不出：调试构建没动" "$([ -d "$SANDBOX/nodf/work/repo/client/src-tauri/target/debug/deps" ] && echo kept || echo gone)" kept
  chk "空间读不出：状态是这一轮的结果，不是跳过" "$(st nodf state)" nothing
fi

echo "== 安装：定时任务跑 launch，状态脚本装在旁边"
L=life
mac "$L" 'YIELD_TO="ai.gigle.studybuddy-release.dev other.project"'
LH="$SANDBOX/$L"
rc=0; ( cd "$REPO_DIR/client" && run "$L" scripts/mac-release.sh install ) >/dev/null 2>&1 || rc=$?
chk "安装成功" "$rc" 0
PL="$LH/home/Library/LaunchAgents/dev.gigle.cavil-mac-release.plist"
chk "plist 里跑的是 launch" "$(grep -c '<string>launch</string>' "$PL")" 1
chk "状态脚本装在旁边" "$([ -f "$LH/work/bin/mac-status.mjs" ] && echo yes || echo no)" yes
INST="$LH/work/bin/mac-release.sh"

echo "== 启动器：上一轮还在构建时取到主干上的新脚本，构建目录一点不动"
# 第一轮停在 arm64 的构建里
E='FAKE_HOLD=build' run "$L" "$INST" launch >/dev/null 2>&1 &
PIDS+=($!)
for _ in $(seq 1 300); do [ -e "$LH/log.held" ] && break; sleep 0.1; done
chk "第一轮停在构建里" "$([ -e "$LH/log.held" ] && echo yes || echo no)" yes
chk "第一轮由启动器取了主干上的脚本" "$(daylog "$L" | grep -c "took main's mac-release.sh")" 1
chk "状态：进行中、构建 arm64" "$(st "$L" state) $(st "$L" step)" "running 构建 arm64"
started="$(st "$L" started)"
snap() { local r="$LH/work/repo"; { "$REAL_GIT" -C "$r" rev-parse HEAD; "$REAL_GIT" -C "$r" status --porcelain --ignored; (cd "$r" && find . -path ./.git -prune -o -type f -print0 | sort -z | xargs -0 sha256sum); } | sha256sum; }
before="$(snap)"
# 主干上有了新脚本：这一轮一开始就说一句
sed 's/^round() {$/round() {\n  say "MARKER-NEW"/' "$LH/up/client/scripts/mac-release.sh" > "$LH/new.sh"
mv "$LH/new.sh" "$LH/up/client/scripts/mac-release.sh"
G -C "$LH/up" commit -qam new
rc=0; run "$L" "$INST" launch >/dev/null 2>&1 || rc=$?
chk "第二轮跑完" "$rc" 0
chk "第二轮跑的是主干上的新脚本" "$(daylog "$L" | grep -c MARKER-NEW)" 1
chk "第二轮报告上一轮还在跑" "$(daylog "$L" | grep -c 'a round or a build is still going')" 1
chk "构建目录的提交和每个文件都没变" "$(snap)" "$before"
chk "自身锁被占着时没有第二次查询草稿" "$(calls "$L" 'handover waiting')" 1
chk "自身锁被占着时没有发布" "$(calls "$L" PUBLISH)" 0
chk "状态：仍是进行中、构建 arm64，带上一轮的开始时间" "$(st "$L" state) $(st "$L" step) $(st "$L" started)" "running 构建 arm64 $started"
chk "状态：带「下一轮看到它还在」" "$([ -n "$(st "$L" seen)" ] && echo yes || echo no)" yes
# 取不到主干：用上次那份，构建目录照样不动
rc=0; UPSTREAM_URL="$SANDBOX/nowhere" run "$L" "$INST" launch >/dev/null 2>&1 || rc=$?
chk "取不到主干：这一轮照样跑完" "$rc" 0
chk "取不到主干：用的是上次取到的那份" "$(daylog "$L" | grep -c MARKER-NEW)" 2
chk "取不到主干：状态说明了" "$(st "$L" note)" "没取到主干上的脚本，用的是上次取到的那份"
chk "取不到主干：构建目录照样没变" "$(snap)" "$before"
: > "$LH/log.release"
wait "${PIDS[0]}"
chk "第一轮放开后发出" "$(st "$L" state)" done
chk "第一轮确实发布了" "$(calls "$L" PUBLISH)" 1

echo "== 启动器：主干上的脚本坏了，用上次那份"
printf 'if then\n' >> "$LH/up/client/scripts/mac-release.sh"
G -C "$LH/up" commit -qam broken
rc=0; E='FAKE_JOB=' run "$L" "$INST" launch >/dev/null 2>&1 || rc=$?
chk "这一轮照样跑完" "$rc" 0
chk "装着的还是上次那份（没有坏行）" "$(grep -c '^if then$' "$LH/work/main/mac-release.sh")" 0
chk "日志说没取到（取不到主干那次和这次）" "$(daylog "$L" | grep -c "could not be taken")" 2
chk "状态说明了" "$(st "$L" note)" "没取到主干上的脚本，用的是上次取到的那份"

echo "== 两把锁：只有活着的、确实是本脚本的进程才算占着；残留一律收掉，下一轮照常（PR #828 复审第 1 轮问题 1）"
# 一个「本脚本的进程」：命令行里带 mac-release.sh（真的那一轮就是 bash …/mac-release.sh round-now）
HOLD_SH="$SANDBOX/holder/mac-release.sh"
mkdir -p "$(dirname "$HOLD_SH")"
printf '#!/bin/bash\nsleep 60\n' > "$HOLD_SH"
LK="$LH/work/launcher.lock"
RK="$LH/work/round.lock"
# 一次启动：$1 = 场景说明；之前放好的锁是 $2 里的那一份。看它进没进取脚本、跑没跑这一轮，锁最后在不在
try_launch() {
  local what="$1" took0 runs0 w0 rc=0
  took0="$(daylog "$L" | grep -c "took main's mac-release.sh")"
  w0="$(ghn "$L" writes)"
  E='FAKE_JOB=' run "$L" "$INST" launch >/dev/null 2>&1 || rc=$?
  chk "${what}：退出码 0" "$rc" 0
  chk "${what}：进了取脚本" "$(( $(daylog "$L" | grep -c "took main's mac-release.sh") - took0 ))" 1
  chk "${what}：这一轮跑了（写了状态，结果「没有要做的」）" "$([ "$(ghn "$L" writes)" -gt "$w0" ] && st "$L" state)" nothing
  chk "${what}：两把锁都放掉了" "$([ -e "$LK" ] || [ -L "$LK" ] || [ -e "$RK" ] || [ -L "$RK" ] && echo left || echo gone)" gone
}
# 先把上游修好，取脚本能成功
G -C "$LH/up" revert --no-edit HEAD >/dev/null
chk "上游的坏脚本已撤回" "$(grep -c '^if then$' "$LH/up/client/scripts/mac-release.sh")" 0
dead_pid() { bash -c 'echo $$'; }
# an old-style directory without a pid file, older than a minute (the old script wrote it right after mkdir)
aged() { mkdir -p "$1"; "$REAL_NODE" -e 'const t = Date.now()/1000 - 120; require("fs").utimesSync(process.argv[1], t, t)' "$1"; }
aged "$LK"; try_launch "启动器锁是旧式的空目录、建好已过一分钟（建目录后、写编号前断电）"
mkdir -p "$LK"; echo 0 > "$LK/pid"; try_launch "旧式目录里编号是 0"
ln -s garbage "$LK"; try_launch "启动器锁指向读不懂的东西"
ln -s -- "-5" "$LK"; try_launch "启动器锁指向负数"
ln -s "$(dead_pid)" "$LK"; try_launch "启动器锁的主人已经退出"
sleep 60 & other=$!; PIDS+=("$other")
ln -s "$other" "$LK"; try_launch "启动器锁的编号活着，但不是本脚本的进程（重启后编号被别的程序用了）"
kill "$other" 2>/dev/null
aged "$RK"; try_launch "构建锁是旧式的空目录、建好已过一分钟"
ln -s "$(dead_pid)" "$RK"; try_launch "构建锁的主人已经退出"

bash "$HOLD_SH" & holder=$!; PIDS+=("$holder")
sleep 0.2
ln -s "$holder" "$LK"
w0="$(ghn "$L" writes)"; took0="$(daylog "$L" | grep -c "took main's mac-release.sh")"
rc=0; run "$L" "$INST" launch >/dev/null 2>&1 || rc=$?
chk "启动器锁被活着的本脚本进程占着：退出码 0" "$rc" 0
chk "启动器锁被占着：日志写明是哪个进程" "$(daylog "$L" | grep -c "another launcher (pid $holder) is fetching")" 1
chk "启动器锁被占着：没有取脚本" "$(( $(daylog "$L" | grep -c "took main's mac-release.sh") - took0 ))" 0
chk "启动器锁被占着：没有跑这一轮（没写状态）" "$(ghn "$L" writes)" "$w0"
chk "启动器锁被占着：锁原样留着，仍指向那个进程" "$(readlink "$LK")" "$holder"
kill "$holder" 2>/dev/null; wait "$holder" 2>/dev/null
try_launch "占着锁的进程退出后，下一轮"

bash "$HOLD_SH" & holder=$!; PIDS+=("$holder")
sleep 0.2
ln -s "$holder" "$RK"
printf 'started=2026-12-05T00:00:00Z\nstep=构建 x64\n' > "$LH/work/round.info"
rc=0; E='FAKE_JOB=' run "$L" "$INST" launch >/dev/null 2>&1 || rc=$?
chk "构建锁被活着的本脚本进程占着：退出码 0" "$rc" 0
chk "构建锁被占着：报告上一轮还在跑，带它的开始时间和步骤" "$(st "$L" state) $(st "$L" started) $(st "$L" step)" "running 2026-12-05T00:00:00Z 构建 x64"
chk "构建锁被占着：锁和进度原样留着" "$(readlink "$RK") $([ -f "$LH/work/round.info" ] && echo info)" "$holder info"
kill "$holder" 2>/dev/null; wait "$holder" 2>/dev/null
rm -f "$LH/work/round.info"
try_launch "构建锁的主人退出后，下一轮"

echo "== 锁的主人确认不了：锁原样留着、什么都不取，说明原因（PR #828 复审第 2 轮问题 1）"
# 一次启动，锁的主人确认不了：$1 = 说明，$2 = 哪把锁（L 启动器 / R 构建），其余是额外环境
unsure_launch() {
  local what="$1" which="$2" lk before took0 rc=0
  shift 2
  if [ "$which" = L ]; then lk="$LK"; else lk="$RK"; fi
  before="$(ls -ld "$lk" | awk '{print $1}') $(readlink "$lk" 2>/dev/null; cat "$lk/pid" 2>/dev/null)"
  took0="$(daylog "$L" | grep -c "took main's mac-release.sh")"
  local lines0; lines0="$(daylog "$L" | wc -l)"
  E="FAKE_JOB= $*" run "$L" "$INST" launch >/dev/null 2>&1 || rc=$?
  chk "${what}：退出码 0" "$rc" 0
  chk "${what}：锁原样留着" "$(ls -ld "$lk" | awk '{print $1}') $(readlink "$lk" 2>/dev/null; cat "$lk/pid" 2>/dev/null)" "$before"
  if [ "$which" = L ]; then
    chk "${what}：没有取脚本" "$(( $(daylog "$L" | grep -c "took main's mac-release.sh") - took0 ))" 0
    chk "${what}：日志说主人确认不了" "$(daylog "$L" | tail -n +$((lines0 + 1)) | grep -c 'launcher lock is not ours and its owner cannot be told')" 1
  else
    chk "${what}：日志说主人确认不了" "$(daylog "$L" | tail -n +$((lines0 + 1)) | grep -c 'checkout lock is not ours and its owner cannot be told')" 1
  fi
  chk "${what}：状态写「跳过」并说明确认不了" "$(st "$L" state) $(st "$L" note | grep -c '确认不了')" "skipped 1"
}
bash "$HOLD_SH" & holder=$!; PIDS+=("$holder")
sleep 0.2
ln -s "$holder" "$LK"
unsure_launch "启动器锁的主人活着，但进程信息读不出（ps 失败）" L FAKE_PS=fail
unsure_launch "启动器锁的主人活着，但进程信息是空的" L FAKE_PS=empty
w0="$(ghn "$L" writes)"
rc=0; E='FAKE_JOB=' run "$L" "$INST" launch >/dev/null 2>&1 || rc=$?
chk "进程信息恢复后：仍认出被占着（日志写明是哪个进程）" "$(daylog "$L" | tail -1 | grep -c "another launcher (pid $holder) is fetching")" 1
chk "进程信息恢复后：锁仍指向那个进程" "$(readlink "$LK")" "$holder"
chk "进程信息恢复后：没有跑这一轮" "$(ghn "$L" writes)" "$w0"
kill "$holder" 2>/dev/null; wait "$holder" 2>/dev/null
try_launch "这个主人真正退出后，下一轮"

bash "$HOLD_SH" & holder=$!; PIDS+=("$holder")
sleep 0.2
ln -s "$holder" "$RK"
printf 'started=2026-12-05T00:00:00Z\nstep=构建 x64\n' > "$LH/work/round.info"
before="$(snap)"
unsure_launch "构建锁的主人活着，但进程信息读不出" R FAKE_PS=fail
chk "构建锁的主人确认不了：构建目录的提交和每个文件都没变" "$(snap)" "$before"
chk "构建锁的主人确认不了：进度文件留着" "$([ -f "$LH/work/round.info" ] && echo yes)" yes
kill "$holder" 2>/dev/null; wait "$holder" 2>/dev/null
rm -f "$LH/work/round.info"
try_launch "构建锁的主人真正退出后，下一轮"

mkdir -p "$LK"; echo "$$" > "$LK/pid"; chmod 000 "$LK/pid"
if cat "$LK/pid" >/dev/null 2>&1; then
  echo "  ⏭ 以 root 运行，读不出文件这一组没法造出来"
else
  unsure_launch "旧式启动器锁里的主人编号读不出" L
fi
chmod 600 "$LK/pid"; rm -rf "$LK"
mkdir -p "$LK"; unsure_launch "旧式启动器锁里还没有主人编号、建好不到一分钟" L
rm -rf "$LK"
if [ "$(id -u)" != 0 ] && ! kill -0 1 2>/dev/null; then
  ln -s 1 "$LK"; unsure_launch "启动器锁指向别的用户的进程（是否还在读不出）" L
  rm -f "$LK"
fi
try_launch "这些锁收掉后，下一轮"

echo "== 回退：在 Mac 的仓库里按交人评论的字面装回改前的脚本，定时任务回到 round"
# 维护者 Mac 上的仓库：真 git，clone 自上游（上游此刻在本分支的脚本上）
RB="$LH/mac-repo"
G clone -q "$LH/up" "$RB"
G -C "$RB" fetch -q "$REPO_DIR" e9d831aab8d0b78a826fc2a0ff36ab126825849f 2>/dev/null
rc=0; ( cd "$RB" && G checkout -q FETCH_HEAD -- client/scripts && cd client && run "$L" scripts/mac-release.sh install && cd .. && G checkout -q HEAD -- client/scripts ) >/dev/null 2>&1 || rc=$?
chk "回退：命令全部成功" "$rc" 0
chk "回退：plist 里跑的是 round" "$(grep -c '<string>round</string>' "$PL")" 1
chk "回退：装着的是改前的脚本" "$(cmp -s "$INST" "$OLD" && echo same || echo diff)" same
chk "回退：Mac 上的仓库回到原样" "$(G -C "$RB" status --porcelain | wc -l | tr -d ' ')" 0
rc=0; E='FAKE_JOB=' run "$L" "$INST" round >/dev/null 2>&1 || rc=$?
chk "回退后：改前的脚本照样跑一轮" "$rc" 0

echo
echo "结果：$pass 通过 / $fail 失败"
report_counts "$pass" "$fail"
[ "$fail" -eq 0 ]

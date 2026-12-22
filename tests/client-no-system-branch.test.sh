#!/usr/bin/env bash
# kind: guard
# reads: repo
# 客户端窗口代码不自己认系统、认设备（GitHub#777）。
#
# 一套界面跑在 Mac / Windows / Linux 的桌面窗口、iPhone 和 iPad 上：用哪种布局只看窗口宽度
# （client/src/shared/layout.ts），是手指还是鼠标只看媒体查询 (pointer: coarse) / (hover: none)（样式表和 narrow.ts 的 fingerInput 问同一句），
# 这台设备有没有本机 daemon、能不能自我更新等只听外壳给的能力清单（crates/core/src/capabilities.rs）。
# 窗口代码里一旦按 navigator.userAgent / platform 之类分支，同一处改动在不同设备上就会走不同的路，
# 「一次修改多端可用」就破了，而且桌面上的测试看不出来。
#
# 检查：client/src 下的 .ts / .tsx 不许读 navigator.userAgent、navigator.platform、navigator.vendor、
# navigator.userAgentData、navigator.maxTouchPoints。确实要用的（目前只有键盘上是 ⌘ 还是 Ctrl）在
# 前一行或同一行写 `// os-ok: <理由>`，理由不能空。
# 另把检查器喂一份坏样例，它必须报出——证明「零命中」不是什么都没查。
#
#   bash tests/client-no-system-branch.test.sh
set -uo pipefail
# shellcheck source=lib/report.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/report.sh"

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
SANDBOX="$(mktemp -d)"
trap 'rm -rf "$SANDBOX"' EXIT

pass=0 fail=0
chk() {
    if [ "$2" = "$3" ]; then pass=$((pass + 1)); echo "  ✓ $1"
    else fail=$((fail + 1)); echo "  ✗ $1"; echo "      实得：$2"; echo "      应为：$3"; fi
}

# 每个命中一行「文件:行号: 原文」；豁免：同一行或上一行有 `// os-ok:` 加非空理由
scan() {
    python3 - "$@" <<'PY'
import re, sys
BAD = re.compile(r'\bnavigator\s*\.\s*(userAgent|platform|vendor|userAgentData|maxTouchPoints)\b')
OK = re.compile(r'//\s*os-ok:\s*\S')
for path in sys.argv[1:]:
    lines = open(path, encoding='utf-8').read().split('\n')
    for i, line in enumerate(lines):
        if BAD.search(line) and not OK.search(line) and not (i > 0 and OK.search(lines[i - 1])):
            print(f'{path}:{i + 1}: {line.strip()}')
PY
}

echo "── 1. 检查器认得出坏写法 ──"
cat > "$SANDBOX/bad.ts" <<'TS'
export const phone = /iPhone/.test(navigator.userAgent);
export const win = navigator.platform.startsWith('Win');
export const touch = navigator.maxTouchPoints > 0;
// os-ok:
export const emptyReason = navigator.vendor;
// os-ok: the keyboard's modifier key
export const kept = navigator.platform;
export const sameLine = navigator.userAgentData; // os-ok: an example with its reason
TS
out="$(cd "$SANDBOX" && scan bad.ts | cut -d: -f2 | tr '\n' ' ')"
chk "坏样例报出第 1、2、3、5 行（空理由不算豁免），有理由的两处不报" "$out" "1 2 3 5 "

echo "── 2. 客户端窗口代码里没有 ──"
mapfile -t files < <(cd "$REPO_DIR" && git ls-files -- 'client/src/*.ts' 'client/src/*.tsx' 'client/src/**/*.ts' 'client/src/**/*.tsx' | sort -u)
chk "扫描的文件数不为零（git ls-files 读到了）" "$([ "${#files[@]}" -gt 50 ] && echo ok || echo "${#files[@]}")" ok
found="$(cd "$REPO_DIR" && scan "${files[@]}")"
chk "client/src 不按系统 / 设备名分支（布局看 src/shared/layout.ts，手指看 CSS 媒体查询，设备能力看外壳的能力清单）" "$found" ""

echo
echo "通过 $pass，失败 $fail"
report_counts "$pass" "$fail"
[ "$fail" -eq 0 ]

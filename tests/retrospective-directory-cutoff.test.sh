#!/usr/bin/env bash
# kind: guard
# 目录经验开关与「只复盘开关生效后合并的 PR」（GitHub#168）。
#
# 跑法：bash tests/retrospective-directory-cutoff.test.sh（后面可写 python 用例名，只跑那几条，不跑自检）
# 依赖：python3、git、flock。不碰网络、不调模型、不碰真实项目：HOME 指向临时目录，gh / claude 是假的。
#
# 用例在 tests/retrospective_cutoff_test.py：每个用例都在 env -i 干净环境里跑真实入口
# scripts/post-merge-retrospective.sh（它 source _lib.sh、自己导出开关、再 exec python），
# 项目 origin 是本地 bare 仓库，推送是真推。单个文件的写 / 删失败从外面注入（sitecustomize），
# 不在被测代码里留测试开关。
set -uo pipefail
# shellcheck source=lib/report.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/report.sh"

TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SUITE="$TEST_DIR/retrospective_cutoff_test.py"
pass=0; fail=0
echo "── 用例（真实入口）──"
if out=$(QUIET=1 python3 "$SUITE" "$@" 2>&1); then
    echo "  ✅ $(printf '%s\n' "$out" | grep -E '^Ran ')"
    pass=$((pass+1))
else
    printf '%s\n' "$out" | tail -40
    echo "  ❌ 用例有红"
    fail=$((fail+1))
fi

# 自检（GitHub#939）：用例动手前要把假程序改名、换成会记录环境的替身。把这份检查再起一遍，从外面让其中
# 一次改名找不到文件 → 必须非零退出并说出是哪一步；同一条用例、准备正常时必须通过，才说明红是准备失败造成的。
if [ $# -eq 0 ]; then
    echo "── 自检：替身准备失败，整份会红 ──"
    site=$(mktemp -d "${TMPDIR:-/tmp}/retro-prep.XXXXXX") || exit 1
    trap 'rm -rf "$site"' EXIT
    cat > "$site/sitecustomize.py" <<'PY' || exit 1
import pathlib
rename = pathlib.Path.rename
def gone(self, target):
    if self.name == 'claude':
        self.unlink()
    return rename(self, target)
pathlib.Path.rename = gone
PY
    # selfcheck <说明> <期望退出码> <输出里必须有的一段> [环境变量]
    selfcheck() {
        local out rc=0
        out=$(env ${4:+"$4"} bash "${BASH_SOURCE[0]}" ModelCall 2>&1) || rc=$?
        if [ "$rc" -eq "$2" ] && [[ "$out" == *"$3"* ]]; then
            echo "  ✅ $1"; pass=$((pass+1))
        else
            echo "  ❌ $1（退出码 $rc）"; printf '%s\n' "$out" | tail -20 | sed 's/^/      /'; fail=$((fail+1))
        fi
    }
    selfcheck "准备正常：退出码 0，那一条用例真的跑了" 0 "✅ Ran 1 test"
    selfcheck "替身准备失败：退出码 1，说出是改名 claude 那一步" 1 "/bin/claude' -> '" "PYTHONPATH=$site"
fi

echo "通过 $pass，失败 $fail"
report_counts "$pass" "$fail"
[ "$fail" -eq 0 ]

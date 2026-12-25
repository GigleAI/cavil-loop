#!/usr/bin/env bash
# kind: guard
# 目录经验开关与「只复盘开关生效后合并的 PR」（GitHub#168）。
#
# 跑法：bash tests/retrospective-directory-cutoff.test.sh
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
if out=$(QUIET=1 python3 "$SUITE" 2>&1); then
    echo "  ✅ $(printf '%s\n' "$out" | grep -E '^Ran ')"
    pass=$((pass+1))
else
    printf '%s\n' "$out" | tail -40
    echo "  ❌ 用例有红"
    fail=$((fail+1))
fi

echo "通过 $pass，失败 $fail"
report_counts "$pass" "$fail"
[ "$fail" -eq 0 ]

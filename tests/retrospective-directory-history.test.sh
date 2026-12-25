#!/usr/bin/env bash
# kind: e2e
# 目录经验按目录存放，每个踩过坑的目录在自己的 AGENTS.md 里显示次数最多的 5 条（GitHub#927）。
#
# 跑法：bash tests/retrospective-directory-history.test.sh
# 依赖：python3、git、flock。不碰网络、不调模型、不碰真实项目：HOME 指向临时目录，gh / claude 是假的。
#
# 用例在 tests/retrospective_history_test.py。排名、存放位置、自动段的文字规则用固定输入直接断言；其余沿用
# tests/retrospective_cutoff_test.py 的沙箱，跑真实入口 scripts/post-merge-retrospective.sh，推送是真推，
# 看推上去的每一份文件、报告、模型收到的输入、任务文件和日志。
set -uo pipefail
# shellcheck source=lib/report.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/report.sh"

TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SUITE="$TEST_DIR/retrospective_history_test.py"
pass=0; fail=0

echo "── 用例（排名规则 + 真实入口）──"
if out=$(QUIET=1 python3 "$SUITE" 2>&1); then
    echo "  ✅ $(printf '%s\n' "$out" | grep -E '^Ran ')"
    pass=$((pass+1))
else
    printf '%s\n' "$out" | tail -60
    echo "  ❌ 用例有红"
    fail=$((fail+1))
fi

echo "通过 $pass，失败 $fail"
report_counts "$pass" "$fail"
[ "$fail" -eq 0 ]

#!/usr/bin/env bash
# kind: e2e
# 复盘报告的存放目录可配（GitHub#688）。
#
# 跑法：bash tests/retrospective-report-dir.test.sh
# 依赖：python3、git、flock、jq。不碰网络、不调模型、不碰真实项目：HOME 指向临时目录，gh / claude 是假的。
#
# 用例在 tests/retrospective_report_dir_test.py，沙箱和 tests/retrospective_cutoff_test.py 同一个：
# env -i 里跑真实入口 scripts/post-merge-retrospective.sh，项目 origin 是本地 bare 仓库，推送是真推。
# 正反例清单 tests/fixtures/repodir-cases.txt 同时过复盘入口和配置脚本的真实保存
# （客户端那一处在 client/test/unit/repodir.test.ts）。
set -uo pipefail
# shellcheck source=lib/report.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/report.sh"

TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SUITE="$TEST_DIR/retrospective_report_dir_test.py"
pass=0; fail=0
echo "── 用例（真实入口）──"
if out=$(env -u GIT_CONFIG_GLOBAL -u GIT_CONFIG_NOSYSTEM QUIET=1 python3 "$SUITE" 2>&1); then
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

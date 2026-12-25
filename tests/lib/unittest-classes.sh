# shellcheck shell=bash
# 把一个 python unittest 文件按类同时跑（最多 4 个），每个类记一条通过 / 失败到调用方的 $pass / $fail。
# 给每个用例都自带沙箱、类之间互不相干的慢套件用。类名从文件里列出来，不手写：新加的类不会漏跑。
# 单独成文件的原因：两个复盘套件共用，写法必须一样。

unittest_classes() {   # <suite.py>
    local suite="$1" dir classes class
    dir=$(mktemp -d)
    classes=$(python3 - "$suite" <<'PY'
import importlib.util, sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path(sys.argv[1]).parent))
spec = importlib.util.spec_from_file_location('suite', sys.argv[1])
suite = importlib.util.module_from_spec(spec)
spec.loader.exec_module(suite)
for name, value in vars(suite).items():
    if isinstance(value, type) and issubclass(value, unittest.TestCase) and value.__module__ == 'suite' \
            and unittest.defaultTestLoader.getTestCaseNames(value):
        print(name)
PY
    ) || classes=""
    if [ -z "$classes" ]; then
        echo "  ❌ 列不出 $suite 里的测试类"; fail=$((fail+1)); rm -rf "$dir"; return 0
    fi
    # shellcheck disable=SC2016
    printf '%s\n' "$classes" | QUIET=1 xargs -P 4 -I{} bash -c \
        'python3 "$1" "$3" >"$2/$3" 2>&1; echo $? >"$2/$3.rc"' _ "$suite" "$dir" {}
    for class in $classes; do
        if [ "$(cat "$dir/$class.rc" 2>/dev/null)" = 0 ]; then
            echo "  ✅ ${class}：$(grep -E '^Ran ' "$dir/$class")"; pass=$((pass+1))
        else
            tail -40 "$dir/$class"; echo "  ❌ ${class}：用例有红"; fail=$((fail+1))
        fi
    done
    rm -rf "$dir"
}

# shellcheck shell=bash
# 读 systemd 服务文件里一项设置真正生效的值（GitHub#959）。public-assets / remote-access 两个测试共用。
#
# unit_setting <文件> <段> <键>：照 systemd 的写法读——行首缩进、等号两边的空白、行尾反斜杠续行、# 和 ; 注释；
# 同名段可以出现多次，合在一起算；同一个键写了多次，最后一次生效。没有这个键、文件读不了：输出为空。
# 只用于后写覆盖先写的单值设置（Restart 这类），不用于会累加的（Environment 这类）。
unit_setting() {
    awk -v want="[$2]" -v key="$3" '
        function trim(s) { gsub(/^[ \t\r]+|[ \t\r]+$/, "", s); return s }
        {
            t = trim($0)
            if (t ~ /^[#;]/ || (t == "" && buf == "")) next      # 续行中间的注释行也跳过
            if (t ~ /\\$/) { buf = buf substr(t, 1, length(t) - 1) " "; next }
            t = trim(buf t); buf = ""
            if (t ~ /^\[.*\]$/) { on = (t == want); next }
            i = index(t, "=")
            if (on && i && trim(substr(t, 1, i - 1)) == key) v = trim(substr(t, i + 1))
        }
        END { print v }' "$1" 2>/dev/null
}

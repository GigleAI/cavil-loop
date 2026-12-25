#!/usr/bin/env bash
# Claude Code (claude CLI) driver。
#
# 文档：https://docs.claude.com/en/docs/claude-code
# 历史存放：~/.claude/projects/<encoded-cwd>/<uuid>.jsonl
# Busy 探测：见下方 AGENT_BUSY_RE（认 spinner 行的形状，不认具体措辞）
# 新起：claude -n <name> [--session-id <uuid>] [extra-flags] [--model <model>] "<prompt>"
# 续接：claude --resume <uuid> | --continue [extra-flags] --model <model 或探测到的当前默认> "<prompt>"
#
# 配置开关：CLAUDE_EXTRA_FLAGS（推荐 "--dangerously-skip-permissions"，否则卡权限弹窗）

# 支持按 session id 隔离 worker / review 两个角色的会话（见 _common.sh 的契约）。
AGENT_SESSION_ISOLATION=1

agent_bin() { echo "claude"; }

# claude 的历史目录名 = cwd 绝对路径里**每一个非字母数字字符**都换成 '-'。
# 2026-09-18 在 claude 2.1.276 上实测：
#   /tmp/tmp.dkIFgXhOk6/wt/issue-7            -> -tmp-tmp-dkIFgXhOk6-wt-issue-7
#   /tmp/.../enc.test_dir.v1/sub dir          -> -tmp-...-enc-test-dir-v1-sub-dir
# 共享的 encoded_cwd 只换 '/'，对带 '.' '_' 空格的 worktree 路径会指到一个根本
# 不存在的目录 —— 于是「这个 cwd 有没有历史」永远答否，每次派工都新起一条会话，
# 上下文一声不响地丢掉。
claude_encoded_cwd() {
    printf %s "$1" | tr -c 'A-Za-z0-9' '-'
}

# 会话记录在账号目录下：和 agent_account_dir 同一来源（CLAUDE_CONFIG_DIR，没设就是 ~/.claude）。
# 以前写死 ~/.claude，worker 用别的账号目录时「本次启动开工了没有」查错地方（代码复审第 1 轮问题 3）。
claude_session_dir() {
    echo "$(agent_account_dir)/projects/$(claude_encoded_cwd "$1")"
}

agent_has_history() {
    local cwd="$1"
    local dir
    dir="$(claude_session_dir "$cwd")"
    [ -d "$dir" ] && compgen -G "$dir/*.jsonl" > /dev/null 2>&1
}

# ── 会话隔离 ──
# claude 2.1.274 实测：
#   --session-id <uuid>  按指定 id 新建；**id 已存在会直接报错退出**，所以这里永远
#                        发随机 id，登记表才是权威，不去猜一个「算得出来」的 id。
#   --resume <uuid>      续那条；id 不存在报 No conversation found。
#   -n <name>            只是显示名，跟会话归属无关。
agent_session_new_id() { agent_session_new_uuid; }

agent_session_exists() {
    local cwd="$1" id="$2"
    [ -n "$id" ] && [ -f "$(claude_session_dir "$cwd")/${id}.jsonl" ]
}

# 历史文件名就是 session id；按 mtime 新→旧。
# （同目录下还有 memory/ 之类的子目录，所以只认 *.jsonl）
agent_session_list() {
    local cwd="$1" dir f
    dir="$(claude_session_dir "$cwd")"
    [ -d "$dir" ] || return 0
    compgen -G "$dir/*.jsonl" > /dev/null 2>&1 || return 0
    for f in $(ls -t "$dir"/*.jsonl 2>/dev/null); do
        basename "$f" .jsonl
    done
    return 0
}

# ── 可选 hook：用量上限（GitHub#341，接口见 _common.sh「用量上限」）──
# 屏幕规则在 scripts/usage_limit.py（claude 那一段），样本在 tests/fixtures/usage-limit/。
AGENT_USAGE_LIMIT=claude
# 用量额度跟着登录账号走，账号存在这个目录里：同一目录 = 同一个额度。
agent_account_dir() { printf '%s\n' "${CLAUDE_CONFIG_DIR:-$HOME/.claude}"; }
agent_session_record() {   # <cwd> <session_id> → 这条会话的记录文件（不保证存在）
    [ -n "${2:-}" ] || return 0
    printf '%s/%s.jsonl\n' "$(claude_session_dir "$1")" "$2"
}

# busy 判据。2026-07-29 实测 claude 2.1.220：
#   ✻ Waddling… (22m 31s · ↓ 30.4k tokens)     纯 thinking
#   * Wrangling… (20m 21s · ↓ 16.3k tokens)    glyph 不固定（✻ ✽ ✶ ✢ *，别指望它）
#   ⎿  Running… (4m 33s · timeout 10m)         工具执行中
# 老版本才是 "(5s · esc to interrupt)"——那个字串在 2.1.x 的 pane 里**整屏 0 命中**，
# 于是 busy 探测自 2026-07-10 起再没成功过一次（poll.log 里「agent 正在忙」最后
# 出现就是那天）。所以改认「省略号 + 括号 + 时长」这个跨版本稳定的形状，
# 同时保留旧字串向后兼容。
AGENT_BUSY_RE='esc to interrupt|…[[:space:]]*\([0-9]+[hms]'
# spinner 实测稳定落在倒数第 8 行（下面还有输入框 + 两行 footer），老的 tail -5
# 刚好够不着。给到 20 留余量；idle pane 整屏 0 命中，放宽不会引入误判。
AGENT_BUSY_TAIL=20
# 状态栏上的后台任务数，2026-12-25 实测 claude 2.1.358：
#   ⏵⏵ bypass permissions on · 1 shell · ↓ to manage
#   ⏵⏵ bypass permissions on · PR #90 · 1 shell, 1 monitor · ↓ to manage
# 只有 monitor、没有 shell 的样子没见过实际画面，不认。
AGENT_BACKGROUND_RE='·[[:space:]]+[0-9]+ shells?([^[:alnum:]]|$)'
# 输入框那一行以 ❯ 开头；空框里是一个不换行空格（见 default_inject_prompt）。设了它，画面里认不出
# 输入框时送字不算成功（GitHub#744）。
AGENT_INPUT_MARK='❯'

agent_is_busy() {
    local sess="$1"
    session_alive "$sess" || return 1
    agent_pane_is_busy "$sess"
}

agent_command_new() {
    local cwd="$1"   # 未直接用：tmux 已 -c "$cwd"，claude 自动 cwd
    local name="$2"
    local prompt_file="$3"
    local model_arg flags
    model_arg="$(worker_model_arg)"
    flags="${CLAUDE_EXTRA_FLAGS:-}"
    # WORKER_SESSION_ID 由 agent_launch_command 设：钉住这条会话的 id，
    # 之后同角色再派工才认得回来（不钉的话只能靠「最近一条」猜，就会串角色）。
    # 拼进 flags 而不是单开一个 %s 槽位：没有 id 时命令行要跟改版前逐字节一致，
    # 免得下游按字符串比对的测试 / 日志因为多一个空格就对不上。
    if [ -n "${WORKER_SESSION_ID:-}" ]; then
        flags="$(printf -- '--session-id %q' "$WORKER_SESSION_ID") $flags"
    fi
    # 项目让 claude 进 bypass 模式时，附上「已接受」的临时设置（GitHub#744，见下方 bypass 一节）。
    # 不进 bypass 模式时什么都不加，命令行跟改版前逐字节一致。
    flags="$flags$(claude_settings_arg "$(claude_bypass_settings_file "$cwd" "$prompt_file")")"
    # name 含 / # 等需要 shell-quote（worker_session_name 现在用 GigleAI/repo#42 风格）
    printf 'claude -n %q %s %s "$(cat %q)"' \
        "$name" \
        "$flags" \
        "$model_arg" \
        "$prompt_file"
}

# ── 续接时的默认模型 ──
# `claude --continue` / `--resume <id>` 不带 --model 会沿用这条会话**当初**的模型，
# 不看当前配置（2.1.293 实测：9 月开的会话今天新进程续接仍是 claude-opus-5，同机
# 新会话已是 claude-opus-5-5，#56）——长期开着的 issue 永远停在旧模型。所以续接
# 时要显式带上「现在新开一条会话会用的模型」。
#
# 这个值**问 claude 自己**，不在这里复刻它的选模型规则。复刻版在 #57 复审里连续
# 漏了三层（CLAUDE_EXTRA_FLAGS 里的 --settings / --model、相对路径、git worktree
# 的本地配置在主 checkout 根目录），每补一层都还有下一层；CLI 自己的解析才是唯一
# 不会漏的那份。做法：在 worker 的 cwd、用同一份 extra flags 起一个 `claude -p`，
# 读它 stream-json 的第一行 `system/init`——里面就是解析完的模型——然后立刻杀掉。
#   - ANTHROPIC_BASE_URL 指到本机不监听的端口：init 在请求之前就输出了，请求本身
#     只会连不上（2.1.293 实测：init 报 claude-haiku-5-5，之后只有 api_retry）
#   - --no-session-persistence：不落会话文件，否则下次 --continue 会续到这条探测
#   - --strict-mcp-config：不连 MCP server
#   - 不能用 --bare：它不读 OAuth，init 里的 model 直接是 null（实测）
# 读不到（超时 / 没装 / 输出不对 / extra flags 无法如实复现）→ 输出空，调用方
# 不追加 --model，维持老行为，poll 日志记一条原因。
CLAUDE_MODEL_PROBE_TIMEOUT="${CLAUDE_MODEL_PROBE_TIMEOUT:-20}"
CLAUDE_MODEL_PROBE_BASE_URL="${CLAUDE_MODEL_PROBE_BASE_URL:-http://127.0.0.1:9}"

_claude_probe_log() {
    if declare -F log >/dev/null 2>&1; then log "$@"; fi
    return 0
}

# 把 CLAUDE_EXTRA_FLAGS 按 bash 的规则拆成参数，结果放 _CLAUDE_FLAGS。只认这几样：
#   - 不加引号的 [A-Za-z0-9] 和 - _ = + . , : / @ %，空白分词
#   - 单引号：里面全按字面
#   - 双引号：里面不能有 $ ` \（有就拒绝——那是展开，不是字面）
#   - 词首不加引号的 `~` 或 `~/…`：展开成 ${HOME}（跟 bash 一样）
# 其他任何字符出现在引号外（\ $ ` * ? [ ] { } ( ) ; & | < > ! # 以及非词首的 ~、
# ~user …）都返回 1，原因放 _CLAUDE_SPLIT_WHY。宁可少探测，不能探测到和实际不同的参数。
_claude_split_flags() {
    local s="$1" n i=0 c word="" inw=0 j q
    _CLAUDE_FLAGS=()
    _CLAUDE_SPLIT_WHY=""
    n=${#s}
    while [ "$i" -lt "$n" ]; do
        c="${s:$i:1}"
        case "$c" in
            ' '|$'\t'|$'\n')
                if [ "$inw" = 1 ]; then _CLAUDE_FLAGS+=("$word"); word=""; inw=0; fi
                i=$((i + 1)) ;;
            "'")
                j=$((i + 1))
                while [ "$j" -lt "$n" ] && [ "${s:$j:1}" != "'" ]; do j=$((j + 1)); done
                [ "$j" -lt "$n" ] || { _CLAUDE_SPLIT_WHY="单引号不配对"; return 1; }
                word+="${s:$((i + 1)):$((j - i - 1))}"; inw=1; i=$((j + 1)) ;;
            '"')
                j=$((i + 1))
                while [ "$j" -lt "$n" ] && [ "${s:$j:1}" != '"' ]; do
                    case "${s:$j:1}" in
                        '$'|'`'|'\') _CLAUDE_SPLIT_WHY="双引号里有 \$ / 反引号 / 反斜杠"; return 1 ;;
                    esac
                    j=$((j + 1))
                done
                [ "$j" -lt "$n" ] || { _CLAUDE_SPLIT_WHY="双引号不配对"; return 1; }
                word+="${s:$((i + 1)):$((j - i - 1))}"; inw=1; i=$((j + 1)) ;;
            '~')
                q="${s:$((i + 1)):1}"
                if [ "$inw" = 0 ] && { [ -z "$q" ] || [ "$q" = / ] || [ "$q" = ' ' ] || [ "$q" = $'\t' ] || [ "$q" = $'\n' ]; }; then
                    word="$HOME"; inw=1; i=$((i + 1))
                else
                    _CLAUDE_SPLIT_WHY="含词首以外的 ~ 或 ~user"; return 1
                fi ;;
            [A-Za-z0-9]|-|_|=|+|.|,|:|/|@|%)
                word+="$c"; inw=1; i=$((i + 1)) ;;
            *)
                _CLAUDE_SPLIT_WHY="引号外含 shell 特殊字符 '$c'"; return 1 ;;
        esac
    done
    if [ "$inw" = 1 ]; then _CLAUDE_FLAGS+=("$word"); fi
    return 0
}

claude_default_model() {   # <cwd> [本次启动附上的临时设置文件]
    local cwd="$1" settings="${2:-}" a line model fifo pid _probe_fd
    local -a flags=()

    # 探测拿到的参数必须跟 worker 真正收到的逐个相同。worker 的命令是 tmux 用 bash
    # 跑的；这里不 eval，自己拆，而且只接受「bash 怎么拆一眼就确定」的写法：
    # 拿不准就放弃探测（不追加 --model）。复审 #57 连着抓到两处「自己拆的跟 bash
    # 不一样」（xargs 不展开 `~`；展开了又把 `\~` 也展开），所以不再逐个补，改成白名单。
    if ! _claude_split_flags "${CLAUDE_EXTRA_FLAGS:-}"; then
        _claude_probe_log "  ⚠️ CLAUDE_EXTRA_FLAGS ${_CLAUDE_SPLIT_WHY}，无法保证探测与实际启动的参数一致，续接不追加 --model"
        return 0
    fi
    flags=(${_CLAUDE_FLAGS[@]+"${_CLAUDE_FLAGS[@]}"})
    # 和真正的启动命令用同一份临时设置（它就是最后一个 --settings，项目自己的已经合并进去）
    [ -z "$settings" ] || flags+=(--settings "$settings")
    # extra flags 里已经写了 --model：它本来就会带进续接命令，别再叠一份
    for a in ${flags[@]+"${flags[@]}"}; do
        case "$a" in --model|--model=*) return 0 ;; esac
    done

    fifo="$(mktemp -u "${TMPDIR:-/tmp}/claude-model-probe.XXXXXX")"
    mkfifo "$fifo" || return 0
    (
        cd "$cwd" || exit 1
        # 不用 coreutils `timeout`：macOS 默认没有（复审 #57）。时限由下面的
        # read -t 管，到点由这里的 kill 收尾，只用 bash 自带的东西。
        exec env ANTHROPIC_BASE_URL="$CLAUDE_MODEL_PROBE_BASE_URL" \
            claude -p --no-session-persistence --strict-mcp-config \
                --output-format stream-json --verbose ${flags[@]+"${flags[@]}"} "model probe"
    ) < /dev/null > "$fifo" 2>/dev/null &
    pid=$!
    # init 不一定是第一行：项目有 SessionStart hook 时前面先有 hook_started /
    # hook_response（2.1.293 实测）。一直读到 init 或总时限用完；读到第一个
    # 非 system 事件（真 CLI 里 init 一定在它前面）也就不用再等了。
    model=""
    local deadline=$((SECONDS + CLAUDE_MODEL_PROBE_TIMEOUT)) left kind
    exec {_probe_fd}< "$fifo"
    while left=$((deadline - SECONDS)); [ "$left" -gt 0 ]; do
        IFS= read -r -t "$left" -u "$_probe_fd" line || break
        kind="$(printf '%s' "$line" | jq -r '"\(.type)/\(.subtype)"' 2>/dev/null)" || kind=""
        case "$kind" in
            system/init)
                model="$(printf '%s' "$line" | jq -r '.model | select(type == "string")' 2>/dev/null)" || model=""
                break ;;
            system/*) ;;
            *) break ;;
        esac
    done
    exec {_probe_fd}<&-
    kill "$pid" 2>/dev/null || true
    # 不理 TERM 的话 2 秒后补 KILL，免得 wait 把续接卡住
    local n=0
    while kill -0 "$pid" 2>/dev/null && [ "$n" -lt 20 ]; do sleep 0.1; n=$((n + 1)); done
    kill -9 "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
    rm -f "$fifo"
    if [ -z "$model" ]; then
        _claude_probe_log "  ⚠️ 探测不到 claude 当前默认模型，续接不追加 --model（沿用会话原模型）"
        return 0
    fi
    printf '%s' "$model"
}

agent_command_resume() {
    local cwd="$1"
    local name="$2"  # 未用：会话由 id / cwd 定位，不靠显示名
    local prompt_file="$3"
    local model_arg default_model settings flags
    model_arg="$(worker_model_arg)"
    settings="$(claude_bypass_settings_file "$cwd" "$prompt_file")"
    flags="${CLAUDE_EXTRA_FLAGS:-}$(claude_settings_arg "$settings")"
    if [ -z "$model_arg" ]; then
        default_model="$(claude_default_model "$cwd" "$settings")"
        [ -z "$default_model" ] || model_arg="$(printf -- '--model %q' "$default_model")"
    fi
    # 有 id 就续那一条。没有 id 只会出现在「本功能上线前留下的会话」这一种情况，
    # 那时才回落到 --continue（cwd 里最近的一条）。
    if [ -n "${WORKER_SESSION_ID:-}" ]; then
        printf 'claude --resume %q %s %s "$(cat %q)"' \
            "$WORKER_SESSION_ID" \
            "$flags" \
            "$model_arg" \
            "$prompt_file"
        return 0
    fi
    printf 'claude --continue %s %s "$(cat %q)"' \
        "$flags" \
        "$model_arg" \
        "$prompt_file"
}

# ── 可选 hook：目录信任（接口见 _common.sh「目录信任」）──
# worker 第一次在一个 claude 没见过的目录里起会话时，会弹：
#   "Quick safety check: Is this a project you created or one you trust?"
# **`--dangerously-skip-permissions` 不绕过它**（2.1.273 实测）。后果比秒退更难查：
# session 活着、dispatch 的秒退探测放行、issue 照常翻成 doing/agent，
# 但 worker 就挂在弹窗上一动不动——看日志一切正常，非 attach 进去不可能发现。
#
# 信任记录在 ~/.claude.json 的 projects["<绝对路径>"].hasTrustDialogAccepted。
# 确认框长这样（2.1.316 真机截屏，tests/fixtures/trust-dialog/claude-trust.txt）：
#    Quick safety check: Is this a project you created or one you trust? (…换行…)
#    ❯ No, exit
#      Yes, I trust this folder
#    Enter to confirm · Esc to cancel          ← 屏幕最后一行
# 认框看结构不看单个词：正常对话里引用这句话（修的就是这个功能时天天出现）不能被当成弹框。
# 「bypass permissions」确认框底栏一模一样，靠选项行区分开（它自己的结构见下方 bypass 一节）。
AGENT_TRUST_PROMPT_TITLE='Quick safety check: Is this a project you created or one you trust?'
AGENT_TRUST_PROMPT_OPTION_RE='^[[:space:]]*(❯[[:space:]]*)?([0-9]+\.[[:space:]]*)?Yes, I trust this folder[[:space:]]*$'
AGENT_TRUST_PROMPT_FOOTER_RE='^[[:space:]]*Enter to confirm · Esc to cancel[[:space:]]*$'

# claude 按哪个目录判断信任（2.1.316 隔离配置目录实测，GitHub#108）：
#   · git 里：只看 worktree **所属仓库**那一条——普通仓库是主 checkout 目录，
#     子模块是 <上层仓库>/.git/modules/<名字>。worktree 自己、worktree 上一级、
#     子模块的工作目录、再往上的公共祖先，单信任哪一条都照弹。
#   · 不在 git 里：才是「目录本身或任一上级」都算。
# 以前 setup.sh 写「worktree base」那一条以为能被继承，其实一次都没起过作用；
# 普通项目不弹，靠的是仓库根那条。子模块项目（arktool）就是这么漏出来的。
agent_trust_key() {
    local dir="$1" common
    if common="$(trust_git_common_dir "$dir")"; then
        case "$common" in
            */.git) dirname "$common" ;;
            *)      printf '%s\n' "$common" ;;
        esac
        return 0
    fi
    trust_physical_dir "$dir"
}

_claude_trust_verify() {   # <cfg> <key>...
    local cfg="$1" p; shift
    for p in "$@"; do
        jq -e --arg p "$p" '.projects[$p].hasTrustDialogAccepted == true' \
            "$cfg" >/dev/null 2>&1 || return 1
    done
}

_claude_trust_render() {   # <cfg> <out> <key>...
    local cfg="$1" out="$2" paths_json src; shift 2
    _claude_trust_verify "$cfg" "$@" && return 10
    paths_json="$(printf '%s\n' "$@" | jq -Rn '[inputs]')" || return 1
    if [ -e "$cfg" ]; then src="$(cat "$cfg")" || return 1; else src='{}'; fi
    # 读不动 / 不是合法 JSON / 顶层不是对象：拒绝，原文件一个字节都不动，宁可让人去点那个弹窗
    if printf '%s' "$src" | jq --argjson paths "$paths_json" '
            if type != "object" then error("not an object") else . end
          | reduce $paths[] as $p (.;
                .projects[$p].hasTrustDialogAccepted = true
              | .projects[$p].allowedTools = (.projects[$p].allowedTools // [])
            )' > "$out" 2>/dev/null \
       && jq -e 'has("projects")' "$out" >/dev/null 2>&1; then
        return 0
    fi
    echo "[claude driver] WARN: $cfg 不是合法 JSON 对象，不动它；worker 首次进新目录可能卡 trust 弹窗" >&2
    return 1
}

agent_trust_paths() {
    local cfg="${CLAUDE_JSON_PATH:-$HOME/.claude.json}"
    [ "$#" -gt 0 ] || return 0
    # 已经全信任就一个字节都不写，也不拿锁（只读）。真要写时锁里还会再判一次。
    _claude_trust_verify "$cfg" "$@" && return 0
    trust_config_locked_update "$cfg" _claude_trust_render _claude_trust_verify "$@"
}

# ── 可选 hook：bypass 模式的首次确认（GitHub#744，接口见 _common.sh「启动确认框」）──
# 带 --dangerously-skip-permissions（或 --permission-mode bypassPermissions）起 claude，而这个
# 账号从没接受过 bypass 模式时，先弹这个框（2.1.330 实测，tests/fixtures/trust-dialog/claude-bypass-modal.txt）：
#    WARNING: Claude Code running in Bypass Permissions mode
#    …
#    ❯ No, exit
#      Yes, I accept
#    Enter to confirm · Esc to cancel
# 默认项是退出：Esc（退出码 0）和「文字 + 回车」（退出码 1）都让 claude 退出——worker 停在框上
# 什么都没做，卡住检测的催促一来就把它关掉，self-heal 再重派，每半小时一圈。
AGENT_BYPASS_PROMPT_TITLE='WARNING: Claude Code running in Bypass Permissions mode'
AGENT_BYPASS_PROMPT_OPTION_RE='^[[:space:]]*(❯[[:space:]]*)?([0-9]+\.[[:space:]]*)?Yes, I accept[[:space:]]*$'
AGENT_BYPASS_PROMPT_FOOTER_RE="$AGENT_TRUST_PROMPT_FOOTER_RE"

# 「已接受」只声明在 daemon 起的这一条命令上，不写账号设置（~/.claude/settings.json 里的
# skipDangerousModePermissionPrompt 就是人点「Yes, I accept」时 claude 自己写的那一项，但那会让
# 整个账号以后都不再提示，方案复审第 1 轮否了）。claude 2.1.330 实测（方案评论里有可复跑的脚本）：
#   · --settings '{"skipDangerousModePermissionPrompt":true}' 单独一份 → 不弹框
#   · **只读最后一个 --settings**，前面的整个不读（指向不存在的文件都不报错）→ 项目自己写了
#     --settings 时必须把它的内容合进来，否则项目原有设置失效
#   · 值是 JSON 或文件路径；相对路径按 claude 的工作目录（worker 的 cwd）解析
# 合并结果写进提示词旁边的 <提示词>.settings.json（状态目录，700 目录里的 600 文件，条目清理时
# prompt_files_forget 删掉），不内联进命令行：项目设置里可能有 env / 令牌，命令行会进进程列表和日志。
CLAUDE_BYPASS_SETTING='skipDangerousModePermissionPrompt'

# 项目的启动参数让不让 claude 进 bypass 模式。返回 0 = 进；1 = 不进；2 = 判断不了（参数拆不确定）。
# 顺带记下最后一个 --settings 的值：_CLAUDE_LAST_SETTINGS（_CLAUDE_HAS_SETTINGS=1 表示有）。
claude_bypass_flags() {
    local a prev="" bypass=1
    _CLAUDE_LAST_SETTINGS=""; _CLAUDE_HAS_SETTINGS=0
    if ! _claude_split_flags "${CLAUDE_EXTRA_FLAGS:-}"; then
        case "${CLAUDE_EXTRA_FLAGS:-}" in
            *dangerously-skip-permissions*|*bypassPermissions*) return 2 ;;
        esac
        return 1
    fi
    for a in ${_CLAUDE_FLAGS[@]+"${_CLAUDE_FLAGS[@]}"}; do
        case "$prev" in
            --permission-mode) [ "$a" != bypassPermissions ] || bypass=0; prev=""; continue ;;
            --settings) _CLAUDE_LAST_SETTINGS="$a"; _CLAUDE_HAS_SETTINGS=1; prev=""; continue ;;
        esac
        case "$a" in
            --dangerously-skip-permissions|--permission-mode=bypassPermissions) bypass=0 ;;
            --settings=*) _CLAUDE_LAST_SETTINGS="${a#--settings=}"; _CLAUDE_HAS_SETTINGS=1 ;;
        esac
        prev="$a"
    done
    return "$bypass"
}

# 本次启动要附的临时设置文件：stdout 写路径；不需要或写不成时什么都不写（原因进 poll.log）。
# 写不成也不挡派工：起会话后认出确认框会转人工（agent_launch_trust_gate）。
claude_bypass_settings_file() {   # <cwd> <提示词文件>
    local cwd="$1" pf="${2:-}" rc=0 src json out tmp
    claude_bypass_flags || rc=$?
    case "$rc" in
        0) ;;
        2) _claude_probe_log "  ⚠️ CLAUDE_EXTRA_FLAGS ${_CLAUDE_SPLIT_WHY}，判断不了是否进 bypass 模式，不附「已接受 bypass 模式」的临时设置；若卡在确认框，起会话后会转人工"
           return 0 ;;
        *) return 0 ;;
    esac
    if [ -z "$pf" ]; then
        _claude_probe_log "  ⚠️ 没有提示词文件，不知道把 bypass 临时设置写在哪，不附"
        return 0
    fi
    json='{}'
    if [ "$_CLAUDE_HAS_SETTINGS" = 1 ]; then
        src="$_CLAUDE_LAST_SETTINGS"
        case "${src#"${src%%[![:space:]]*}"}" in
            '{'*) json="$src" ;;
            *)
                case "$src" in /*) ;; *) src="$cwd/$src" ;; esac
                if ! json="$(cat -- "$src" 2>/dev/null)"; then
                    _claude_probe_log "  ⚠️ 读不了项目启动参数里的设置文件 ${src}，不附 bypass 临时设置（附了会让项目这份设置失效）；若卡在确认框，起会话后会转人工"
                    return 0
                fi ;;
        esac
    fi
    out="$pf.settings.json"
    tmp="$(umask 077 && mktemp "$out.XXXXXX" 2>/dev/null)" || {
        _claude_probe_log "  ⚠️ 写不出 bypass 临时设置文件（${out}），不附；若卡在确认框，起会话后会转人工"
        return 0
    }
    if ! printf '%s' "$json" | jq -e --arg k "$CLAUDE_BYPASS_SETTING" \
            'if type == "object" then .[$k] = true else error("not an object") end' > "$tmp" 2>/dev/null; then
        rm -f "$tmp"
        _claude_probe_log "  ⚠️ 项目启动参数里的设置不是 JSON 对象，不附 bypass 临时设置（附了会让项目这份设置失效）；若卡在确认框，起会话后会转人工"
        return 0
    fi
    if ! mv -f "$tmp" "$out" 2>/dev/null; then
        rm -f "$tmp"
        _claude_probe_log "  ⚠️ 写不出 bypass 临时设置文件（${out}），不附；若卡在确认框，起会话后会转人工"
        return 0
    fi
    printf '%s' "$out"
}

# 有文件就产出「 --settings <文件>」（带前导空格，直接接在 extra flags 后面），没有就什么都不产出
claude_settings_arg() {
    [ -n "${1:-}" ] || return 0
    printf -- ' --settings %q' "$1"
}

# ── 可选 hook：本次启动是否真的开工了（GitHub#744，接口见 _common.sh「开工证据」）──
# 只认对话记录里的 user 消息带着本次启动提示词副本里的一次性标记：任务提交出去 claude 才写这条。
# 续接时旧记录文件一直都在，不能当证据——2.1.330 实测续接卡在确认框上，记录一个字节不变、
# 本次标记 0 次；点接受后才出现。记录最后一行可能正写到一半，逐行解析、坏行跳过。
# 返回 0 = 有；1 = 没有（含记录文件还不存在）；2 = 读不了
agent_session_has_tag() {   # <cwd> <session_id> <标记>
    local f v
    [ -n "${2:-}" ] && [ -n "${3:-}" ] || return 2
    f="$(agent_session_record "$1" "$2")"
    [ -n "$f" ] || return 2
    [ -e "$f" ] || return 1
    v="$(jq -nR --arg t "$3" '
        [inputs | fromjson? | select(type == "object" and .type == "user")
         | .message.content?
         | if type == "string" then . elif type == "array" then (map(.text? // "" | strings) | join("")) else "" end]
        | any(.[]; index($t) != null)' < "$f" 2>/dev/null)" || return 2
    case "$v" in
        true) return 0 ;;
        false) return 1 ;;
        *) return 2 ;;
    esac
}

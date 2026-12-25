#!/usr/bin/env bash
# drivers/_common.sh —— driver 加载器 + 给所有 driver 复用的工具函数。
# 由 _lib.sh source 进来；同时被 setup.sh 用于探测 worker 二进制名。

# ── Driver 接口契约 ──
# 每个 scripts/drivers/<name>.sh 必须实现下列五个函数：
#
#   agent_bin
#     stdout 写本 driver 对应的 CLI 可执行名。setup.sh 用它做 `command -v` 检查依赖、
#     以及把 worker 二进制所在目录拼进 systemd EnvironmentFile 的 PATH。
#
#   agent_has_history <cwd>
#     检查 cwd 是否有本 agent 的历史会话。返回 0 = 有；非 0 = 无。
#     dispatch 据此选 new vs resume 命令。
#
#   agent_is_busy <tmux_session>
#     检查 tmux session 里的 agent 是否正在 thinking / tool use。
#     返回 0 = busy；非 0 = idle / dead。
#     AGENT_BUSY_WHILE_ALIVE=1: noninteractive tasks cannot wait at an idle prompt;
#     stuck_sample uses its confirmed live worker pane instead of screen keywords.
#     daemon 的并发计数现在用 GitHub doing/agent label 真值（见 _lib.sh:list_active_workers）
#     不依赖这个；agent_is_busy 仍被 cleanup-issue.sh 用——cleanup 前确认 worker 不在跑。
#
#   agent_command_new <cwd> <session_name> <prompt_file>
#     stdout 写一行 shell 命令字符串：在 cwd 起一个全新 session，
#     启动时把 prompt_file 内容作为初始 prompt 喂进 agent。
#     该字符串会作为 `tmux new-session -d -s <ts> -c <cwd> "<cmd>"` 的命令参数被 tmux
#     shell 求值，所以可放 `"$(cat $prompt_file)"` 之类的延迟展开。
#
#   agent_command_resume <cwd> <session_name> <prompt_file>
#     stdout 写一行 shell 命令字符串：在 cwd 续接已有会话，并注入新一段 prompt。
#     某些 agent 没有 resume 概念 → driver 可让该函数 fallback 到 agent_command_new。
#
# 可选 override：
#
#   agent_inject_prompt <tmux_session> <prompt_file>
#     向已运行的 session 注入新一段 prompt（用户在 issue/PR comment 后 daemon 调起）。
#     默认实现 `default_inject_prompt`：tmux load-buffer + paste-buffer -p + Enter。
#     对大多数 chat-REPL CLI 通用；个别 agent 需 slash-command 切模式可在 driver 里重写。
#
#   ── 会话隔离（可选，三个一起实现才生效）──
#   同一个 agent 既当 worker 又当 review 时，两边共用一个 worktree，agent 自带的
#   「续接本目录最近一条会话」会让复审直接继承 worker 的上下文（反过来也一样）。
#   driver 实现下面三个函数并把 AGENT_SESSION_ISOLATION 置 1，daemon 就按
#   (work number, agent, 角色) 把会话分开记、分开续。
#   不实现也能跑：daemon 退化成「review 角色一律起全新会话」，worker 角色保持原样。
#
#   agent_session_new_id <cwd> <role>
#     stdout 写一个本次要**钉**的 session id（如 claude 的 --session-id）。
#     CLI 不支持启动时指定 id 就写空串——daemon 会改用启动后回捞（见 agent_session_list）。
#
#   agent_session_exists <cwd> <session_id>
#     返回 0 = 这条会话还在、可以 resume。
#
#   agent_session_list <cwd>
#     按「最近的在前」逐行写出这个 cwd 的会话 id。daemon 用它做两件事：
#     收养上线前的旧会话，以及给钉不了 id 的 CLI 回捞新会话的 id。
#     调用方可能只读前几行就关掉管道，实现要能容忍 SIGPIPE。
#
#   agent_session_started_with <cwd> <session_id> <prompt_file>   （置 AGENT_SESSION_PROOF=1）
#     返回 0 = 有证据表明这条会话就是「用这份 prompt 起的那次启动」建的。
#     钉不了 id 的 CLI 必须实现它，否则回捞只能靠「本次新出现的文件」这种弱判据——
#     别的角色回捞超时后，它的会话文件可能比我们自己的先落盘，于是「新出现」会把
#     别人的会话登记给我们。不实现的话 daemon 走保守路线：只有「候选唯一且此前没有
#     未解决的启动」才敢登记，否则宁可不登记。
#
#   ── 目录信任（可选，GitHub#108）──
#   有的 agent 第一次在没见过的目录里起会话会弹 folder-trust 确认框，而且
#   跳过权限确认的 flag 也不绕过它。弹框不让 session 秒退，worker 看着活着、其实
#   一动不动。下面三样配齐，daemon 每次起会话前都会先补记录，起完再看一眼有没有框。
#   没有目录信任概念的 agent 一样都不用实现——调用方会跳过。
#
#   agent_trust_key <dir>
#     stdout 写一行：在 dir 里起会话时，本 agent **实际按哪个目录**判断信任。
#     各家规则不一样、而且都不是「从上级目录继承」（2026-11 实测，见各 driver）：
#     git worktree 一般归到所属仓库，子模块又各有说法。不实现就按 dir 本身算。
#
#   agent_trust_paths <path>...
#     把这些目录（已经是 agent_trust_key 的结果）记成可信。
#     必须幂等：已经信任就一个字节都不写（那个文件通常正被活着的 agent 进程用着）。
#     写文件一律走下面的 trust_config_locked_update——多个项目的 daemon 共用同一份
#     配置文件，自己读改写会互相抹掉对方刚加的条目。
#
#   AGENT_TRUST_PROMPT_TITLE / AGENT_TRUST_PROMPT_OPTION_RE / AGENT_TRUST_PROMPT_FOOTER_RE
#     确认框的**结构**：屏幕最后一个非空行是框的底栏（FOOTER_RE），其上若干行里有一整行是
#     「信任」那个选项（OPTION_RE），框的标题（TITLE，定长字符串，允许折行）也在其中。
#     三样都设了，daemon 起完会话会看一眼屏幕：认出框就按启动失败转人工，不让 worker 挂着。
#     不能只认一个短语：会话里引用这句话（讨论的正是这个功能时）会被误杀（PR #110 复审实测）。
#     判定在 agent_trust_prompt_on_screen（本文件），拿真机截屏做夹具测。
#
#   入口统一是 agent_trust_dirs <dir>...（本文件），setup.sh 和每次派工都走它。
#
#   ── 启动确认框：bypass 模式（可选，GitHub#744）──
#   AGENT_BYPASS_PROMPT_TITLE / AGENT_BYPASS_PROMPT_OPTION_RE / AGENT_BYPASS_PROMPT_FOOTER_RE
#     「跳过权限确认」模式的首次确认框，结构的含义同上面三样。配齐后：起完会话认出它 → 转人工
#     （留言说的是 bypass 模式，不是目录信任）；往会话里送字之前认出它（或目录信任框）→ 一个键
#     都不按（这类框的默认项是退出，Esc 和回车都会把 agent 关掉）。判定在 agent_launch_dialog_kind。
#     怎么让框不出现是 driver 自己的事（claude：启动命令上附一份临时设置，见 claude.sh）。
#
#   ── 开工证据（可选，GitHub#744）──
#   agent_session_has_tag <cwd> <session_id> <标记>
#     返回 0 = 这条会话的记录里，有一条用户输入带着这个标记；1 = 没有（记录还不存在也算）；
#     2 = 读不了。实现了它，daemon 每次起会话都用附了一次性标记的提示词副本（agent_launch_prompt_copy），
#     self-heal 只在本次标记出现后才清零连续失败计数（selfheal_alive），这次没有记下标记也不清零。
#     续接时旧记录一直都在，所以不能拿「记录存在」当证据。不实现 = 会话活着就清零，和以前一样。
#
#   AGENT_INPUT_MARK（可选，GitHub#744）
#     输入框那一行开头的字符（claude：❯）。设了，default_inject_prompt 只在画面里确实认出这一行、
#     而且框里是空的时，才把「没看到在忙」算成已提交；没认出输入框 = 没送进去。不设 = 和以前一样
#     （按 ❯ 找，找不到也算已提交）——codex 的空输入框里有占位文字，不能按「框是空的」判。
#
#   ── 用量上限（可选，GitHub#341）──
#   包月订阅的 agent 有时段用量上限；撞上之后界面停在一条提示上，会话还活着、却不再干活。
#   下面三样配齐，daemon 才会认这个 agent 的上限提示（认出后：这个 agent 停派到解除时间，
#   被打断的条目留言并转人工）。不配 = 这个 agent 永远不会被判成撞上限，行为和以前一样。
#
#   AGENT_USAGE_LIMIT
#     scripts/usage_limit.py 里对应的屏幕规则名（现有 claude / codex）。新 agent 要先拿真实
#     截屏在那个脚本里加一段规则和样本，不能凭印象写。
#
#   agent_account_dir
#     stdout 写一行：这个 agent 的登录账号存在哪个目录。额度跟账号走，所以「暂停派工」按
#     (agent, 这个目录) 记，整台机器共用——同一账号的几个项目会一起撞上限。
#
#   agent_session_record <cwd> <session_id>
#     stdout 写这条会话的记录文件路径（找不到输出空）。daemon 用它核对「屏幕上那句提示不是
#     模型回复或工具输出打出来的」；记录读不到就什么都不做。
#
#   ── 派工说明追加段（可选，GitHub#917）──
#   AGENT_PROMPT_SECTION
#     prompts/ 下的一个文件名。设了，派给这个 agent 的每份说明（任何角色）都追加这个文件的全文，
#     整份替换了模板的项目也收得到。只放这个 agent 自己才需要知道的事（codex：长命令带终端跑）。

# ── 通用工具：encoded cwd ──
# 把 cwd 绝对路径里的 '/' 换成 '-'，作为本地历史目录名。
#
# ⚠️ 这只是**最小公约数**，不是哪家 CLI 的权威规则。claude 实测（2.1.276）连
# '.' '_' 空格等所有非字母数字字符都换成 '-'，光换 '/' 会在带点的路径上指到一个
# 不存在的目录——后果不是报错，是「查不到历史 → 每次派工都新起会话」，上下文
# 静默丢光。claude driver 因此自己实现了 claude_encoded_cwd。
# 加 driver 时请拿自己的 CLI 实测一遍，别默认这个够用。
encoded_cwd() {
    printf %s "$1" | tr / -
}

# 单次 dispatch 可通过 WORKER_MODEL 指定模型。返回 shell-quoted CLI 片段，
# 供支持 `--model` 的 driver 拼进 new / resume 命令；空值表示沿用 agent 默认模型。
worker_model_arg() {
    [ -n "${WORKER_MODEL:-}" ] || return 0
    printf -- '--model %q' "$WORKER_MODEL"
}

# ── busy 判据：单一来源 ──
# 以前 agent_is_busy（每个 driver 一份）和 default_inject_prompt 的状态机各写各的
# capture-pane，结果是 inject 那份写死了 claude 的关键字、对别的 driver 一律失效，
# 而且两边窗口大小能各自漂移。统一到这里，driver 只覆盖两个变量。
#
# ⚠️ capture-pane 收的是 **target-pane**，跟 target-session / target-window 语法不同：
# 它 **不支持** "=" 精确匹配前缀。写成 -t "=$sess" 在 tmux 3.4 上直接
# `can't find pane: =xxx` 恒失败 → 读到空串 → 状态机短路成恒 idle，
# 于是「注入后验证是否进 busy」永远不成立、每次派工都误判失败并杀掉活着的会话。
# 这里只能用裸 "$sess"。
AGENT_BUSY_RE="${AGENT_BUSY_RE:-esc to interrupt|…[[:space:]]*\([0-9]+[hms]}"
# 看 pane 末尾多少行。默认 5（footer 区，防 scrollback 历史误判）；
# 关键字越通用的 driver 越该保持小窗口，spinner 离底远的 driver 自行放大。
AGENT_BUSY_TAIL="${AGENT_BUSY_TAIL:-5}"

# pane 上出现「模态框」的特征。踩过的坑见 default_inject_prompt 第 1 步：
# 在 modal 里 paste 会灌进它的筛选框、Enter 的语义是「确认执行」而不是「提交 prompt」。
AGENT_MODAL_RE="${AGENT_MODAL_RE:-Esc to cancel|Enter to continue}"

# 上面三个判据在加载任何 driver 之前的取值。同一进程里换 driver 判画面时（卡住检测按
# 会话实际跑的 agent 取样，GitHub#339）先复位到这里：driver 只覆盖它关心的那几个，
# 不复位的话上一个 driver 放宽的窗口（claude 的 20 行）会留给下一个（codex 该是 5 行）。
_AGENT_BUSY_RE_BASE="$AGENT_BUSY_RE"
_AGENT_BUSY_TAIL_BASE="$AGENT_BUSY_TAIL"
_AGENT_MODAL_RE_BASE="$AGENT_MODAL_RE"
# 底部状态栏上「有后台任务在跑」的样子（可选，GitHub#929）。空 = 这个 agent 不认；要照真实画面写。
AGENT_BACKGROUND_RE=""
agent_screen_rules_reset() {
    AGENT_BUSY_RE="$_AGENT_BUSY_RE_BASE"
    AGENT_BUSY_TAIL="$_AGENT_BUSY_TAIL_BASE"
    AGENT_MODAL_RE="$_AGENT_MODAL_RE_BASE"
    AGENT_BACKGROUND_RE=""
}

# 画面四态判据，单一来源：注入（default_inject_prompt）和卡住检测（stuck_sample）都用它。
# 画面文本从 stdin 读（调用方已按 AGENT_BUSY_TAIL 截好），输出 modal / wait / busy / idle：
#   modal = 有模态框挡着（**绝不能 paste / Enter**）；wait = compaction / stop hook 等
#   分钟级中间态（别打扰）；busy = turn 在跑；idle = 真闲着。
agent_screen_state() {
    local t
    t=$(cat)
    # modal 判在最前：它比其余三种都更危险，误判成 idle 就会往弹窗里敲 Enter。
    if grep -qiE "$AGENT_MODAL_RE" <<<"$t"; then echo modal
    # wait 先于 busy 判：compaction 期间 spinner 同样在转，若先判 busy 会把
    # 「还在压缩、prompt 只是排队」误当成注入成功（c84e235 要修的正是这个）。
    elif grep -qiE "compacting|running stop hook" <<<"$t"; then echo wait
    elif grep -qiE "$AGENT_BUSY_RE" <<<"$t"; then echo busy
    else echo idle; fi
}

# 整屏从 stdin 读：状态栏（最后一个非空行）写着有后台任务 → 0。只认这一行：上方正文里的
# 「N shell still running」是上一轮结束时留下的字，任务结束后还在屏幕上。
agent_screen_background() {
    local t
    t=$(awk 'NF { last = $0 } END { print last }')
    [ -n "$AGENT_BACKGROUND_RE" ] && grep -qE "$AGENT_BACKGROUND_RE" <<<"$t"
}

agent_pane_tail() {
    tmux capture-pane -t "$1" -p 2>/dev/null | tail -"${AGENT_BUSY_TAIL}"
}

# 返回 0 = pane 呈现 busy 形态。不查 session 是否存在（调用方各自兜底）。
agent_pane_is_busy() {
    # -i：codex/opencode/cursor 原本就是 grep -qiE，保持不变；对 claude 那条无害
    agent_pane_tail "$1" | grep -qiE "$AGENT_BUSY_RE"
}

# ── 默认 prompt 注入 ──
# 三阶段：dismiss 残留 modal → paste prompt + Enter → verify-and-retry
# 避免之前常踩的"prompt 进了输入框但没 submit、worker 卡 doing/agent 假在跑"。
#
# 失败模式有几种：
#   1. claude 弹了 rate-session "How is Claude doing this session?" modal，Enter 被弹窗吃 dismiss
#   2. claude permission prompt / approval popup 接 Enter
#   3. claude 刚启动还没 ready，paste 进了但 Enter 时机不对
#   4. paste 还在处理（bracketed-paste 进度），Enter 抢跑
#
# 兜底：注入后等 + tail pane 看是否进 busy 状态（spinner 行在转 = prompt 真 submit，
# 判据见上方 AGENT_BUSY_RE）；没进 busy 就补 Enter，最多重试 N 次。
#
# 5. ⚠️ 自动 compaction / stop hook：worker 跑完超长 turn 后 context 顶满，
#    此刻恰是派工高峰。compaction 是分钟级阻塞操作——期间 footer 没有
#    "esc to interrupt"、Enter 只能排队、Escape 还会把 compaction 取消掉。
#    所以引入第三种 pane 状态 wait：检测到就"干等"（不发 Escape 不补 Enter），
#    等它消化完再走正常流程；只有真 idle 才快速失败。
default_inject_prompt() {
    local sess="$1"
    local prompt_file="$2"
    local buf

    # pane 四态：modal = 有模态框挡着（**绝不能 paste / Enter**）；busy = turn 在跑
    # （成功判据）；wait = compaction / stop hook 等分钟级中间态（别打扰）；
    # idle = 真闲着，可以清输入框然后灌 prompt。
    # 判据见 agent_screen_state（和卡住检测共用一份）。
    # 抓不到画面 = gone（窗格已经不在，或 tmux 读不了）：之后一个键都不按，算没送进去（GitHub#744）。
    # 以前抓屏失败时输出是空的、被当成 idle，再被当成「输入框已空 = 提交成功」——窗格早没了，
    # poll.log 照样写「已发催促」。
    _inject_pane_state() {
        local t
        t="$(tmux capture-pane -t "$sess" -p 2>/dev/null)" || { echo gone; return 0; }
        printf '%s\n' "$t" | tail -"${AGENT_BUSY_TAIL}" | agent_screen_state
    }
    _inject_gone() {
        echo "[default_inject_prompt] $sess 抓不到画面（窗格可能已经不在）→ 没送进去" >&2
        return 1
    }

    # 0. 若正处 compaction/stop-hook 中间态，先等它结束（默认最多 180s，可配）
    local max_wait="${INJECT_STATE_WAIT_SECS:-180}" waited=0 state
    while [ "$(_inject_pane_state)" = wait ] && [ "$waited" -lt "$max_wait" ]; do
        sleep 5; waited=$((waited + 5))
    done
    [ "$waited" -gt 0 ] && \
        echo "[default_inject_prompt] $sess 处于 compaction/stop-hook，等了 ${waited}s" >&2

    # 0b. 停在启动确认框（目录信任 / bypass 模式）上：这类框的默认项是退出，下面第 1 步的 Escape
    #     和第 2 步的 Enter 都会把 agent 关掉（claude 2.1.330 实测：Esc 退出码 0，文字 + 回车退出码 1）。
    #     一个键都不按，算没送进去；派工会退回重起程序，起会话后的识别负责转人工（GitHub#744）。
    local _screen _dialog
    _screen="$(tmux capture-pane -t "$sess" -p 2>/dev/null)" || { _inject_gone; return 1; }
    if _dialog="$(printf '%s\n' "$_screen" | agent_launch_dialog_kind)"; then
        echo "[default_inject_prompt] $sess 停在启动确认框（${_dialog}）上，Esc / 回车都会让它退出 → 一个键都不按，没送进去" >&2
        return 1
    fi

    # 1. 退出挡路的 modal —— Escape 是安全的（实测对 idle pane 是 no-op）
    local mtries=0
    while [ "$(_inject_pane_state)" = modal ] && [ "$mtries" -lt 3 ]; do
        tmux send-keys -t "$sess" Escape
        sleep 0.5
        mtries=$((mtries + 1))
    done
    case "$(_inject_pane_state)" in
        modal)
            echo "[default_inject_prompt] $sess 卡在 modal，Escape ${mtries} 次退不出 → 放弃注入，交给 fallback resume" >&2
            return 1 ;;
        gone) _inject_gone; return 1 ;;
    esac

    # 1b. 清输入框 —— 仅当真 idle 时（busy 时按键会打断 thinking；wait 时会搅乱 compaction）
    #
    # ⚠️⚠️ 千万别用 C-u。历史上这里是 `send-keys C-u`，注释写着"清空输入框"——那是旧版
    # claude 的键位。**claude 2.1.220 把 Ctrl+U 绑成了 rewind / checkpoint 选择器**，
    # 按下去直接弹出「Enter to continue · Esc to cancel」的模态框。后果是整条注入链报废：
    # paste 灌进弹窗的筛选框、pane 永远等不到 spinner（状态机没判错，是我们把它推进去的）、
    # 5 次补 Enter 全喂给弹窗——而那里 Enter 的语义是「确认执行回滚」。tutor 上实测
    # 修好 busy 探测后失败率仍有 91%（10/11），根因就是这一个键。
    # 2026-07-29 在真 pane 上逐个试过：Escape 清不掉内容；C-w 只删一个词；
    # **C-a + C-k**（回行首 + 删到行尾）能清干净、空框重复按也安全、不弹任何窗。
    if [ "$(_inject_pane_state)" = idle ]; then
        tmux send-keys -t "$sess" C-a
        sleep 0.2
        tmux send-keys -t "$sess" C-k
        sleep 0.2
    fi

    # 2. paste prompt（bracketed paste 让 claude 当一段而不是逐行）
    buf=$(mktemp)
    cat "$prompt_file" > "$buf"
    if ! tmux load-buffer -t "$sess" "$buf" 2>/dev/null || ! tmux paste-buffer -t "$sess" -p 2>/dev/null; then
        rm -f "$buf"
        echo "[default_inject_prompt] $sess 粘贴失败（tmux 报错，窗格可能已经不在）→ 没送进去" >&2
        return 1
    fi
    rm -f "$buf"
    sleep 0.5   # 给 claude UI 处理 paste 的时间，防 Enter 抢跑

    # paste 本身也可能把 UI 带进 modal（内容被当成命令 / 筛选词）。发 Enter 前必须再确认一次：
    # 在 rewind 选择器里 Enter 是「确认回滚」，敲下去可能把 worker 已经做完的工作抹掉。
    case "$(_inject_pane_state)" in
        modal)
            echo "[default_inject_prompt] $sess paste 后进入 modal，拒绝发 Enter（避免误触 rewind）→ 交给 fallback resume" >&2
            tmux send-keys -t "$sess" Escape
            return 1 ;;
        gone) _inject_gone; return 1 ;;
    esac

    tmux send-keys -t "$sess" Enter 2>/dev/null || { _inject_gone; return 1; }

    # 3. verify：busy = 成功；wait = submit 触发了 pre-turn compaction，干等
    #    （消化完排队的 prompt 会自动开跑）；idle = 没 submit 上，补 Enter 最多 5 次
    local retries=0
    waited=0
    while :; do
        sleep 2
        state="$(_inject_pane_state)"
        case "$state" in
            busy) return 0 ;;
            gone) _inject_gone; return 1 ;;
            wait)
                waited=$((waited + 2))
                if [ "$waited" -ge "$max_wait" ]; then
                    echo "[default_inject_prompt] WARN: $sess compaction 等待超 ${max_wait}s 未结束" >&2
                    break
                fi
                ;;
            modal)
                # 补 Enter 的过程中弹窗跳出来了：立刻停手退出，绝不能继续敲。
                echo "[default_inject_prompt] WARN: $sess 补 Enter 期间出现 modal → 停止重试并 Escape 退出" >&2
                tmux send-keys -t "$sess" Escape
                break
                ;;
            idle)
                # 短 turn 的假阴性：prompt 提交出去了、claude 秒答完，等我们 2s 后第一次
                # 采样时 spinner 早没了 → 一路重试到放弃 → daemon 杀掉刚干完活的会话。
                # 判据：输入框空了 = prompt 已经离开输入框被 submit 掉（没提交上去的话
                # 内容还躺在 ❯ 那一行）。2026-07-29 实测，"请只回复 OK" 这种 4s 就跑完的
                # turn 正是这样被误判成失败的。
                # 两个坑都踩过，别改回去：
                #   1. 取**最后**一个 ❯。提交出去的消息在 pane 上同样以 ❯ 回显，
                #      grep -m1 会抓到那条回显（内容非空）而不是真正的输入框。
                #   2. 空输入框的占位是 **U+00A0 不换行空格**（字节 c2 a0），不是普通空格。
                #      C locale 下 [[:space:]] 不认它，不显式清掉就永远判「非空」。
                local _box _cap _line _mark="${AGENT_INPUT_MARK:-❯}"
                _cap="$(tmux capture-pane -t "$sess" -p 2>/dev/null)" || { _inject_gone; return 1; }
                # 输入框是以这个字符开头的那一行（前面可以有空白）；正文里恰好带这个字符的行不算（代码复审第 2 轮问题 2）
                _line=$(printf '%s\n' "$_cap" | tail -"${AGENT_BUSY_TAIL}" | while IFS= read -r _l; do
                            _l="${_l#"${_l%%[![:space:]]*}"}"
                            case "$_l" in "$_mark"*) printf '%s\n' "$_l" ;; esac
                        done | tail -1)
                if [ -z "$_line" ] && [ -n "${AGENT_INPUT_MARK:-}" ]; then
                    # driver 声明了输入框的样子、画面里却没有：不知道停在哪个界面，不按键、不算提交（GitHub#744）
                    retries=$((retries + 1))
                    [ "$retries" -ge 5 ] && { echo "[default_inject_prompt] WARN: $sess 画面里认不出输入框，不知道提示是否送达 → 没送进去" >&2; return 1; }
                    continue
                fi
                _box=$(printf '%s\n' "${_line#"$_mark"}" | sed 's/\xc2\xa0//g' | tr -d '[:space:]')
                if [ -z "$_box" ]; then
                    return 0
                fi
                retries=$((retries + 1))
                [ "$retries" -ge 5 ] && break
                # 没进 busy → prompt 还卡输入框 / Enter 被某个 modal 吃了 → 补 Enter
                tmux send-keys -t "$sess" Enter 2>/dev/null || { _inject_gone; return 1; }
                ;;
        esac
    done

    echo "[default_inject_prompt] WARN: $sess 仍未进 busy（idle 重试 $retries 次）；prompt 可能仍卡输入框" >&2
    echo "[default_inject_prompt]       手动检查：tmux capture-pane -t $sess -p | tail -20" >&2
    return 1
}

# ── 加载 driver ──
# 查找顺序（高 → 低）：
#   1. $PROJECT_ROOT/.agents/skills/cavil-loop/drivers/<name>.sh  ← 项目自定义
#      （改名前的 .agents/skills/coding-agent-work-loop/ 等旧目录同样认，新名优先；
#       目录顺序以 _names.sh 的 CAVIL_PROJECT_SKILL_DIRS 为准）
#   2. <skill>/scripts/drivers/<name>.sh                          ← 内置
# 项目级 override 让用户不 fork 整个 skill 也能加自家 driver。
source_driver() {
    local name="$1"
    local self_dir
    self_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
    # shellcheck source=../_names.sh
    source "$self_dir/../_names.sh"
    local candidates=() d
    for d in "${CAVIL_PROJECT_SKILL_DIRS[@]}"; do
        candidates+=("${PROJECT_ROOT:-}/$d/drivers/${name}.sh")
    done
    candidates+=("${self_dir}/${name}.sh")
    # 能力标志复位：同一进程里换 driver 时不能留着上一个 driver 的声明
    AGENT_SESSION_ISOLATION=0
    # Print-mode tasks have no idle prompt; screen text cannot establish liveness.
    AGENT_BUSY_WHILE_ALIVE=0
    AGENT_SESSION_PROOF=0
    # 注入用的是不是默认实现（往窗格里 paste）。driver 自己覆盖了注入（例如 cursor：
    # 不支持中途注入，直接删 session）时为 0，卡住检测据此不往这种会话里催促。
    AGENT_INJECT_DEFAULT=0
    # 目录信任是可选能力：上一个 driver 留下的实现会让新 driver 往别人的配置文件里写
    unset -f agent_trust_key agent_trust_paths 2>/dev/null || true
    AGENT_TRUST_PROMPT_TITLE=""; AGENT_TRUST_PROMPT_OPTION_RE=""; AGENT_TRUST_PROMPT_FOOTER_RE=""
    # bypass 模式确认框、开工证据同理（GitHub#744）
    AGENT_BYPASS_PROMPT_TITLE=""; AGENT_BYPASS_PROMPT_OPTION_RE=""; AGENT_BYPASS_PROMPT_FOOTER_RE=""
    AGENT_INPUT_MARK=""
    unset -f agent_session_has_tag 2>/dev/null || true
    # 用量上限同理（GitHub#341）：没声明的 driver 不能沿用上一个 driver 的规则和账号目录
    AGENT_USAGE_LIMIT=""
    unset -f agent_account_dir agent_session_record 2>/dev/null || true
    # 派工说明追加段同理（GitHub#917）：换成别的 agent 后不能还带着上一个的
    AGENT_PROMPT_SECTION=""
    for d in "${candidates[@]}"; do
        if [ -f "$d" ]; then
            # shellcheck disable=SC1090
            source "$d"
            # driver 没自己 override 注入 → 用默认
            if ! declare -f agent_inject_prompt > /dev/null; then
                agent_inject_prompt() { default_inject_prompt "$@"; }
                AGENT_INJECT_DEFAULT=1
            fi
            # 会话隔离的默认实现：什么都不知道。AGENT_SESSION_ISOLATION 保持 0，
            # daemon 于是只保证「review 角色起全新会话」，不做按 id 的续接。
            declare -f agent_session_new_id > /dev/null || agent_session_new_id() { echo ""; }
            declare -f agent_session_exists > /dev/null || agent_session_exists() { return 1; }
            declare -f agent_session_list   > /dev/null || agent_session_list() { return 0; }
            declare -f agent_session_started_with > /dev/null || agent_session_started_with() { return 1; }
            # 强制校验必填函数都在
            local fn
            for fn in agent_bin agent_has_history agent_is_busy \
                      agent_command_new agent_command_resume; do
                if ! declare -f "$fn" > /dev/null; then
                    echo "[cavil-loop] ERROR: driver '$name' 缺少函数 $fn ($d)" >&2
                    return 1
                fi
            done
            return 0
        fi
    done
    echo "[cavil-loop] ERROR: 找不到 driver '$name'" >&2
    echo "  内置 driver 在 $self_dir/" >&2
    echo "  项目级 driver 路径：\$PROJECT_ROOT/.agents/skills/cavil-loop/drivers/<name>.sh" >&2
    return 1
}

# ── 目录信任：各 driver 共用的工具（GitHub#108）──

# 目录的物理绝对路径（解开软链接）。agent 自己拿到的 cwd 就是物理路径，
# git 吐出来的也是，所以信任记录的 key 一律用这个形状。
trust_physical_dir() {
    (cd "$1" 2>/dev/null && pwd -P)
}

# dir 所在 git 仓库的「公共 git 目录」（物理绝对路径）；不在 git 里就什么都不写、返回 1。
#   普通仓库的主 checkout / 它的 worktree → <仓库>/.git
#   子模块（及其 worktree）               → <上层仓库>/.git/modules/<名字>
#   bare 仓库的 worktree                  → <bare 仓库目录>
trust_git_common_dir() {
    local dir="$1" c
    c="$(git -C "$dir" rev-parse --git-common-dir 2>/dev/null)" || return 1
    [ -n "$c" ] || return 1
    # 相对路径是相对 dir 的
    (cd "$dir" 2>/dev/null && cd "$c" 2>/dev/null && pwd -P)
}

# dir 所在 worktree 的顶层目录（物理绝对路径）
trust_git_toplevel() {
    local t
    t="$(git -C "$1" rev-parse --show-toplevel 2>/dev/null)" || return 1
    [ -n "$t" ] || return 1
    trust_physical_dir "$t"
}

# 文件真实路径：内核以「写、不存在就建」方式打开 <path> 时，实际会落到的那个普通文件。
# 走法和内核一样：从根开始逐个路径分量解析，遇到软链接就把链接内容接到剩余分量前面，
# `..` 对**已解析的物理目录**取上一级（所以「目录链接/../文件」落在链接目标的上一级）。
# 配置文件常被 dotfiles 仓库软链进来：直接 mv 到软链上会把链接换成普通文件，所以要写真实文件；
# 同一个真实文件不管从哪个别名进来都得出同一路径——共享锁的位置也靠它。
#
# 内核会拒绝的，这里一律拒绝（返回 1、不写任何东西），绝不把非法路径「化简」成另一个可写路径：
#   · 已存在的非目录被当目录穿过（`普通文件/..`、`普通文件/x`、`文件/`）  → 内核 ENOTDIR
#   · 还不存在的东西后面跟 `/` 或 `/.`（要求它是目录，但它不存在）        → EISDIR / ENOENT
#   · 链接超过 40 层 / 成环、链接读不出                                      → ELOOP 等
#   · 最终目标已存在但不是普通文件（目录、设备…）                            → EISDIR 等
#   · 不存在的目录后面又跟 `..`                                                → ENOENT
# 唯一比内核宽的一处是有意的：路径**没经过任何软链接**、末尾若干级目录还不存在时
# （codex 从没跑过，~/.codex 还没建），只要后面不再有 `..`，就把这些目录建出来——这是「首次写配置」。
# 经过了软链接的路径不放宽：链接指进一个不存在的目录，内核打不开，我们也不替人建。
# PR #110 三轮复审都出在这里：先 `cd` 逻辑路径再 `pwd -P`；见到 `..` 就删上一级而不看它是不是目录。
# 测试拿内核的真实打开结果对拍（tests/agent-trust-paths.test.sh「真实路径」一节），不拿字符串化简对拍。
# 只用 readlink（不带 -f，Linux / macOS 都有），不依赖 python。
trust_real_file() {
    local path="$1" resolved="" c t n=0 d missing=0
    local -a queue more
    [ -n "$path" ] || return 1
    case "$path" in /*) ;; *) path="$(pwd -P)/$path" ;; esac
    IFS=/ read -r -a queue <<< "$path"
    # 原路径以 / 结尾：最后一个分量必须是目录，而我们要的是文件 → 内核会拒，这里也拒
    case "$path" in */) queue+=(.) ;; esac
    while [ "${#queue[@]}" -gt 0 ]; do
        c="${queue[0]}"; queue=("${queue[@]:1}")
        case "$c" in
            '') continue ;;
            .)  # 「x/.」和结尾的「x/」都要求 x 是目录：
                #   x 已存在 → 必须是目录（否则 ENOTDIR）；
                #   x 还不存在 → 内核不会替你把它建成目录（ENOENT / EISDIR），拒绝。
                #   绝不能把这个要求丢掉、把 x 当成普通文件建出来（PR #110 复审第 2 轮）
                [ "$missing" = 0 ] || return 1
                [ -z "$resolved" ] || [ -d "$resolved" ] || return 1
                continue ;;
            ..) [ "$missing" = 0 ] || return 1                     # 不存在的目录后面跟 ..：ENOENT
                [ -z "$resolved" ] || [ -d "$resolved" ] || return 1
                resolved="${resolved%/*}"; continue ;;
        esac
        # 要往下走一级，当前已解析部分必须是目录（根除外）
        if [ "$missing" = 0 ] && [ -n "$resolved" ] && [ ! -d "$resolved" ]; then return 1; fi
        if [ "$missing" = 0 ] && [ -L "$resolved/$c" ]; then
            n=$((n + 1)); [ "$n" -le 40 ] || return 1
            t="$(readlink "$resolved/$c")" || return 1
            [ -n "$t" ] || return 1
            case "$t" in /*) resolved="" ;; esac
            IFS=/ read -r -a more <<< "$t"
            case "$t" in */) more+=(.) ;; esac
            queue=(${more[@]+"${more[@]}"} ${queue[@]+"${queue[@]}"})
        elif [ "$missing" = 0 ] && [ -e "$resolved/$c" ]; then
            resolved="$resolved/$c"
        else
            missing=1                                             # 这一级起都不存在：只能是待建的目录 / 文件
            resolved="$resolved/$c"
        fi
    done
    [ -n "$resolved" ] || return 1
    if [ -e "$resolved" ] || [ -L "$resolved" ]; then
        [ -f "$resolved" ] && [ ! -L "$resolved" ] || return 1     # 已存在就必须是普通文件
    fi
    d="${resolved%/*}"; [ -n "$d" ] || d=/
    if [ ! -d "$d" ]; then
        [ "$missing" = 1 ] && [ "$n" = 0 ] || return 1   # 只给没经过链接的路径建目录
        mkdir -p "$d" 2>/dev/null || return 1
    fi
    [ -d "$d" ] || return 1
    printf '%s\n' "$resolved"
}

# 屏幕上是不是本 agent 的目录信任确认框。stdin = 整屏文字（tmux capture-pane -p）。
# 返回 0 = 是。判定看结构（见文件头「目录信任」）：最后一个非空行是底栏、其上有一整行
# 「信任」选项、标题也在这几行里。driver 没给齐三样 → 返回 1（不认、不误杀）。
agent_trust_prompt_on_screen() {
    _agent_dialog_on_screen "${AGENT_TRUST_PROMPT_TITLE:-}" "${AGENT_TRUST_PROMPT_OPTION_RE:-}" "${AGENT_TRUST_PROMPT_FOOTER_RE:-}"
}
# 同上，认的是 bypass 模式的首次确认框（GitHub#744，见文件头「启动确认框」）
agent_bypass_prompt_on_screen() {
    _agent_dialog_on_screen "${AGENT_BYPASS_PROMPT_TITLE:-}" "${AGENT_BYPASS_PROMPT_OPTION_RE:-}" "${AGENT_BYPASS_PROMPT_FOOTER_RE:-}"
}
_agent_dialog_on_screen() {   # <标题> <选项行正则> <底栏正则>；stdin = 整屏文字
    [ -n "$1" ] && [ -n "$2" ] && [ -n "$3" ] || { cat >/dev/null; return 1; }
    local tail_lines last
    tail_lines="$(grep -v '^[[:space:]]*$' | tail -n "${AGENT_TRUST_PROMPT_TAIL:-25}")"
    last="$(printf '%s\n' "$tail_lines" | tail -n 1)"
    printf '%s\n' "$last" | grep -qE "$3" || return 1
    printf '%s\n' "$tail_lines" | grep -qE "$2" || return 1
    printf '%s\n' "$tail_lines" | tr -s '[:space:]' ' ' | grep -qF "$1"
}
# 屏幕上是不是一个启动确认框：stdout 写 trust（目录信任）/ bypass（bypass 模式），返回 0；都不是返回 1。
agent_launch_dialog_kind() {   # stdin = 整屏文字
    local screen
    screen="$(cat)"
    if printf '%s\n' "$screen" | agent_trust_prompt_on_screen; then echo trust; return 0; fi
    if printf '%s\n' "$screen" | agent_bypass_prompt_on_screen; then echo bypass; return 0; fi
    return 1
}

trust_fingerprint() {
    if [ -e "$1" ]; then cksum < "$1"; else echo absent; fi
}

# ── Folder-trust records and the trust dialog: rules moved from the root AGENTS.md (GitHub#658); read before changing ──
# Folder-trust records and the trust dialog (GitHub#108: `agent_trust_key` / `agent_trust_paths` /
# `AGENT_TRUST_PROMPT_*` in the drivers, `trust_config_locked_update` / `agent_trust_dirs` in
# `drivers/_common.sh`, `agent_prepare_trust` / `agent_launch_trust_gate` in `_lib.sh`, setup step 1b)
# → `tests/agent-trust-paths.test.sh` (~50 s). The dialog is
# recognized by its structure on real screen captures (`tests/fixtures/trust-dialog/`), never by one
# phrase — a conversation quoting it must not get killed. Which directory an agent trusts by was
# measured on the real CLIs, not inferred — neither inherits trust from a parent inside a git repo,
# and submodules differ per agent; change a rule only after re-measuring. Every write to
# `~/.claude.json` / `~/.codex/config.toml` goes through the shared per-file lock: each project's poll
# lock is its own, and two unlocked writers silently drop each other's entries
#
# 在「按配置文件划分」的共享锁里改一份配置文件。driver 的 agent_trust_paths 都走这里。
#
#   trust_config_locked_update <cfg> <render_fn> <verify_fn> <key>...
#     render_fn <cfg> <out> <key>...  把要写的新内容写进 out。
#                                     返回 0 = out 是新内容；10 = 不用写（都已信任）；
#                                     其他 = 拒绝（文件读不懂、格式不对……），原文件不动
#     verify_fn <cfg> <key>...        返回 0 = 这些 key 都已信任
#   返回 0 = 都已信任（本来就是或刚写好）；1 = 没写成；2 = 等锁超时
#
# 为什么要锁：同一台机器上几个项目的 daemon 共用一个 ~/.claude.json / ~/.codex/config.toml，
# 但各项目的轮询锁互不相见。两边同时「读 → 合并 → 原子替换」，后替换的那个会把
# 先写的条目抹掉，两边都报成功（复审用真实写入函数复现过）。原子替换只保证不出半截文件，
# 防不了这个。
#
# 锁的位置只由配置文件的真实路径决定，跟项目、新旧安装名、状态目录都无关——
# 正是「各锁各的」才出的事。持锁之后才读文件、判断、生成新内容；锁外的判断一概不用。
#
# 正在跑的 claude / codex 和人手工编辑不认这把锁。对它们做到的是：替换前再比一次内容指纹，
# 变了就丢掉这次结果重读重来（最多 3 次）；替换后读回核对。**保证不了的**：最后一次比对到
# 替换之间那一瞬有人写入，那次写入会被覆盖；对方按自己的旧副本整体写回，也会冲掉我们刚写的。
# 后者下次派工会再补，真卡在框上时由起会话后的弹框识别转人工。
trust_config_locked_update() {
    local cfg="$1" render="$2" verify="$3"; shift 3
    local real lockdir lock fd try before after tmp r rc=1

    if ! real="$(trust_real_file "$cfg")"; then
        echo "[trust] WARN: $cfg 不是一个能写的配置文件路径（软链接成环、穿过了不是目录的东西、目标不是普通文件或目录建不出），不写" >&2
        return 1
    fi
    lockdir="${CAVIL_TRUST_LOCK_DIR:-$HOME/.local/state/cavil-loop-trust-locks}"
    mkdir -p "$lockdir" || { echo "[trust] WARN: 建不了锁目录 ${lockdir}，不写 $real" >&2; return 1; }
    lock="$lockdir/$(printf '%s' "$real" | cksum | cut -d' ' -f1).lock"
    exec {fd}>>"$lock" || { echo "[trust] WARN: 打不开锁文件 ${lock}，不写 $real" >&2; return 1; }
    if ! flock -w "${TRUST_LOCK_WAIT_SECS:-10}" "$fd"; then
        exec {fd}>&-
        echo "[trust] WARN: 等 $real 的锁超过 ${TRUST_LOCK_WAIT_SECS:-10}s，本次不写" >&2
        return 2
    fi
    # 持锁后再解析一次：等锁期间链接被人改指别处，锁护着的就不是我们要写的那个文件了
    if declare -f trust_test_after_lock >/dev/null; then trust_test_after_lock "$cfg"; fi
    local again
    if ! again="$(trust_real_file "$cfg")" || [ "$again" != "$real" ]; then
        flock -u "$fd"; exec {fd}>&-
        echo "[trust] WARN: $cfg 在等锁期间改指到了别处（${again:-解析失败}），本次不写" >&2
        return 1
    fi

    for try in 1 2 3; do
        before="$(trust_fingerprint "$real")"
        tmp="$(mktemp "${real}.XXXXXX")" || { rc=1; break; }
        # mktemp 出来是 600；替换后保留原文件的权限位（GNU stat / BSD stat 两种写法）
        if [ -e "$real" ]; then
            chmod "$(stat -c %a "$real" 2>/dev/null || stat -f %Lp "$real" 2>/dev/null || echo 600)" "$tmp" 2>/dev/null || true
        fi
        r=0; "$render" "$real" "$tmp" "$@" || r=$?
        if [ "$r" = 10 ]; then rm -f "$tmp"; rc=0; break; fi
        if [ "$r" != 0 ]; then rm -f "$tmp"; rc=1; break; fi
        # 测试用的插桩点：模拟「不认锁的写入者」恰好在这时改了文件
        if declare -f trust_test_before_replace >/dev/null; then trust_test_before_replace "$real"; fi
        after="$(trust_fingerprint "$real")"
        if [ "$before" != "$after" ]; then
            rm -f "$tmp"
            echo "[trust] $real 在生成新内容期间被别的进程改了，重读重来（第 $try 次）" >&2
            rc=3
            continue
        fi
        mv -f "$tmp" "$real" || { rm -f "$tmp"; rc=1; break; }
        if "$verify" "$real" "$@"; then
            echo "[trust] 已写入 ${real}：$*" >&2
            rc=0
        else
            echo "[trust] WARN: 写入 $real 后读回没找到自己的记录（可能刚被别的进程整体写回）" >&2
            rc=1
        fi
        break
    done
    if [ "$rc" = 3 ]; then
        echo "[trust] WARN: $real 连续 3 次在写入前被别的进程改动，本次不写" >&2
        rc=1
    fi
    flock -u "$fd"
    exec {fd}>&-
    return "$rc"
}

# 统一入口：在这些目录里起会话之前调用。setup.sh 和每次派工都走这里。
# stdout 每行一个实际记成可信的 key；返回 0 = 都已信任；3 = 本 agent 没有目录信任概念；
# 其他 = 没写成（原因在 stderr）。
agent_trust_dirs() {
    declare -f agent_trust_paths >/dev/null || return 3
    local d k x dup keys=()
    for d in "$@"; do
        if declare -f agent_trust_key >/dev/null; then
            k="$(agent_trust_key "$d")" || k=""
        else
            k="$(trust_physical_dir "$d")" || k=""
        fi
        if [ -z "$k" ]; then
            echo "[trust] WARN: 算不出 $d 的信任目录" >&2
            continue
        fi
        dup=0
        for x in ${keys[@]+"${keys[@]}"}; do [ "$x" = "$k" ] && dup=1; done
        [ "$dup" = 1 ] || keys+=("$k")
    done
    [ "${#keys[@]}" -gt 0 ] || return 1
    agent_trust_paths "${keys[@]}" || return $?
    printf '%s\n' "${keys[@]}"
}

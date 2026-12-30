#!/usr/bin/env bash
set -euo pipefail

# Take the shared side before resolving the executing inode. Cleanup takes the
# exclusive side, so it cannot remove an old release in the resolve→lease gap.
# shellcheck source=_names.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_names.sh"
# 运行记录（GitHub#344）：一进来就留一行「已启动」，这样「完全没跑起来」和「跑了没事做」分得开。
# 主轮询加载完配置后会删掉它，留下来的都是没走到那一步的。写不成不影响这一轮。
# shellcheck source=_runlog.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_runlog.sh" 2>/dev/null || true
if declare -F runlog_entry_mark >/dev/null; then runlog_entry_mark; fi
DEPLOY_CONF="${CAVIL_DEPLOY_CONF:-$(cavil_deploy_conf)}"
[ ! -f "$DEPLOY_CONF" ] || { set -a; . "$DEPLOY_CONF"; set +a; }
DEPLOY_ROOT="${CAVIL_DEPLOY_ROOT:-$HOME/.agents/releases/cavil-loop}"
if [ -f "$DEPLOY_ROOT/.deploy.lock" ]; then exec {GLOBAL_FD}<>"$DEPLOY_ROOT/.deploy.lock"; flock -s "$GLOBAL_FD"; fi
# /proc points at the inode bash is currently executing, even if the stable link switches.
SELF="$(readlink "/proc/$$/fd/255" 2>/dev/null || readlink -f "${BASH_SOURCE[0]}")"
SELF_DIR="$(dirname "$SELF")"
CODING_AGENT_RELEASE_ROOT="$(dirname "$SELF_DIR")"
if [ "$(basename "$(dirname "$CODING_AGENT_RELEASE_ROOT")")" = releases ] && [ -f "$CODING_AGENT_RELEASE_ROOT/.inuse" ]; then
    exec {LEASE_FD}<>"$CODING_AGENT_RELEASE_ROOT/.inuse"; flock -s "$LEASE_FD"
    export CODING_AGENT_RELEASE_LEASE_FD="$LEASE_FD"

    # Rollout bridge: the deployer from the preceding release cannot know how
    # to install this release's new durable launchers. The first new poll runs
    # while holding the shared deploy lock and seeds them before dispatching a
    # worker, so that worker's later token-usage call is safe as well.
    ENTRY_ROOT="$DEPLOY_ROOT/entrypoints"
    if [ ! -f "$ENTRY_ROOT/poll-entry.sh" ] && [ -f "$CODING_AGENT_RELEASE_ROOT/scripts/release-entry.sh" ]; then
        mkdir -p "$ENTRY_ROOT/drivers/token-usage" "$ENTRY_ROOT/weekly-report"
        ENTRY_TMP=$(mktemp "$ENTRY_ROOT/.release-entry.XXXXXX")
        cp "$CODING_AGENT_RELEASE_ROOT/scripts/release-entry.sh" "$ENTRY_TMP"
        chmod +x "$ENTRY_TMP"
        mv "$ENTRY_TMP" "$ENTRY_ROOT/release-entry.sh"
        ln -sfn release-entry.sh "$ENTRY_ROOT/poll-entry.sh"
        for driver in "$CODING_AGENT_RELEASE_ROOT"/scripts/drivers/token-usage/*.sh; do
            [ -f "$driver" ] || continue
            ln -sfn ../../release-entry.sh "$ENTRY_ROOT/drivers/token-usage/$(basename "$driver")"
        done
        ln -sfn ../release-entry.sh "$ENTRY_ROOT/weekly-report/run.sh"
    fi
fi
[ -z "${GLOBAL_FD:-}" ] || { flock -u "$GLOBAL_FD"; eval "exec ${GLOBAL_FD}>&-"; }
export CODING_AGENT_RELEASE_ROOT

# 定时任务的单元链接改回稳定入口、把因此消失的定时任务拉起来（GitHub#109）。放在这里而不只
# 放在部署器里：这里每轮都跑，而且跑的总是**当前版本**——升级那一轮做切换和删旧版本的是旧版
# 部署器，紧接着跑到这里的已经是新版本，本项目自己被删断的定时任务也在这一轮修回。
# 修复自己出任何问题都不能挡住本轮轮询。
if [ "$(uname -s)" = Linux ] && [ -f "$CODING_AGENT_RELEASE_ROOT/scripts/repair-unit-links.sh" ]; then
    bash "$CODING_AGENT_RELEASE_ROOT/scripts/repair-unit-links.sh" 2>&1 | sed 's/^/[cavil-loop] /' >&2 || true
fi

# 远程入口（GitHub#533）：它是常驻进程，代码在启动时读进内存，部署 / 更新只换磁盘上的文件。这里每轮
# 比一次「入口在跑的代码」和「磁盘上的代码」，有证据不一样才重启（只重启正在运行的，有退避和上限，
# 和开 / 关远程入口共用一把锁），服务文件还是旧的重启设置就换掉（GitHub#959）。没开过远程入口的机器只做一次文件存在检查。出任何问题都不能挡住本轮轮询。
if [ -f "$CODING_AGENT_RELEASE_ROOT/scripts/remote-access.sh" ]; then
    bash "$CODING_AGENT_RELEASE_ROOT/scripts/remote-access.sh" auto-restart 2>&1 | sed 's/^/[cavil-loop] /' >&2 || true
fi

# 公网资产目录的对外服务（GitHub#613）：常驻进程，严格模式要它重启一次才用上新代码。这里每轮问一次：
# 服务没在严格模式、或在跑的代码不是磁盘上的，就切换（重启 + 当场核验，失败退回老规则，有退避和上限，
# 持锁）。没装这项服务的机器（没有它的配置文件）只做一次文件存在检查。出任何问题都不能挡住本轮轮询。
if [ "$(uname -s)" = Linux ] && [ -f "$CODING_AGENT_RELEASE_ROOT/scripts/public-assets/switch.sh" ] \
   && [ -f "$(cavil_public_assets_conf)" ]; then
    bash "$CODING_AGENT_RELEASE_ROOT/scripts/public-assets/switch.sh" --auto 2>&1 | sed 's/^/[cavil-loop] /' >&2 || true
fi

# 改名前的旧安装（GigleAI/cavil-loop#71）：任何一个项目的这一轮都顺手把本机空闲的旧项目迁到
# 新名字。必须在 agent-poll.sh 之前——它一 source _lib.sh 就会 mkdir 配置里的状态目录，
# 迁到一半时会在旧位置凭空建出一个空目录。迁移自己出任何问题都不能挡住本轮轮询。
# macOS 不在这里迁：LaunchAgent 要靠重跑 setup.sh 重新生成。
# 旧项目都迁完之后，旧预览的搬迁和删旧入口也由这里接着做（条件见 _names.sh 的 cavil_legacy_leftovers）。
if [ "$(uname -s)" = Linux ] && cavil_legacy_leftovers \
   && [ -f "$CODING_AGENT_RELEASE_ROOT/scripts/migrate-legacy.sh" ]; then
    MIGRATED="$(bash "$CODING_AGENT_RELEASE_ROOT/scripts/migrate-legacy.sh" --all || true)"
    # 刚迁的正是本项目：这一轮是旧后台任务起的，让位给已经接手的新任务（它 30 秒内会跑第一轮）。
    if [ -n "${CODING_AGENT_CONFIG:-}" ] && printf '%s\n' "$MIGRATED" | cut -f3 | grep -qxF "$CODING_AGENT_CONFIG"; then
        exit 0
    fi
fi
# 本项目迁到一半（进度文件在、写着本项目的配置）：这一轮不跑主轮询。主轮询一加载配置就会
# 在配置里写的状态目录位置 mkdir——状态目录已经搬走、配置还没改过来的那一刻，它会在旧位置
# 建出一个空目录，用空状态把历史评论重新派一遍。等迁移（下一轮、任何一个项目的轮询）补完。
# 旧环境文件已经不在的进度文件是收尾没做完的残留，不算。
#
# 光看一眼进度文件不够：看的时候迁移还没开始，看完之后主轮询读了旧配置，迁移这时把目录
# 搬走，主轮询照样在旧位置重建。所以「看进度文件 → 主轮询拿到本项目的轮询锁」这一整段
# 持着全机迁移锁的**共享**一侧：迁移要拿排他一侧才能开始，这段期间开始不了；主轮询拿到
# 自己的轮询锁后立刻放掉（agent-poll.sh），之后迁移再来，会因为轮询锁被占而等下一轮。
# 只在本机还有旧安装 / 迁移没收尾时才有这把锁，全新装的机器不受影响。
if compgen -G "$CAVIL_LEGACY_CONFIG_HOME/*.conf" >/dev/null || compgen -G "$CAVIL_CONFIG_HOME/migration/*.inprogress" >/dev/null; then
    mkdir -p "$CAVIL_CONFIG_HOME"
    exec {MIGRATE_GATE_FD}>>"$CAVIL_CONFIG_HOME/.migrate.lock"
    if ! flock -s -w 120 "$MIGRATE_GATE_FD"; then
        echo "[cavil-loop] 有迁移一直没结束（等了 120 秒），这一轮跳过" >&2
        exit 0
    fi
    export CAVIL_MIGRATE_GATE_FD="$MIGRATE_GATE_FD"
fi
if [ -n "${CODING_AGENT_CONFIG:-}" ]; then
    for MIG_PROGRESS in "$CAVIL_CONFIG_HOME"/migration/*.inprogress; do
        [ -f "$MIG_PROGRESS" ] || continue
        [ -f "$CAVIL_LEGACY_CONFIG_HOME/$(basename "$MIG_PROGRESS" .inprogress).conf" ] || continue
        if grep -qxF "CFG=$CODING_AGENT_CONFIG" "$MIG_PROGRESS"; then
            echo "[cavil-loop] 本项目正在迁到新名字（${MIG_PROGRESS}），这一轮跳过；进度见 $CAVIL_STATE_HOME/migrate.log" >&2
            exit 0
        fi
    done
fi
# 告诉主轮询「这一轮是调度器起的」（GitHub#289：配置缺项的提示 issue 只在这时开）。只给 exec 的这一个进程；
# agent-poll.sh 一开头就收起并 unset，派出去的 worker 拿不到——CODING_AGENT_RELEASE_ROOT 会被 worker
# 继承，不能拿它当这个判据。
CAVIL_SCHEDULED_POLL=1 exec bash "$CODING_AGENT_RELEASE_ROOT/scripts/agent-poll.sh" "$@"

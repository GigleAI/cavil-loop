#!/usr/bin/env python3
"""定期跑的项目检查命令：看护进程（GitHub#919）。只由 _lib.sh 的 project_patrol_tick 启动。

单独成文件的原因：macOS 没有 timeout，进程组 + 时限用 Python 标准库写最短。

规则（改之前先读；测试 tests/project-patrol.test.sh）
  · 前台这一步只等到后台进程自成会话就返回，轮询不等检查跑完。先脱离再返回：launchd 在主进程退出时会
    结束同一进程组里剩下的进程。
  · 后台进程关掉继承来的全部句柄：留着轮询锁的句柄，下一轮会以为上一轮没结束；留着 stderr，等它关闭的
    调用方会一直等。
  · 同一时刻只跑一份：锁由看护进程持有，不传给命令——否则命令遗留的进程一直占着锁，检查从此不再跑。
  · 不管命令怎么结束，返回前都停掉它的整个进程组：先 TERM，5 秒后还在就 KILL。主动另开会话的进程不在组里，
    停不到（文档里写明）。
  · 命令的环境按白名单新建，不是从现有环境里删：以后多出来的机密默认就传不进去。
  · 命令的输出只留末尾 64 KB，过令牌替换之后才落盘；替换失败就不写原文。poll.log 里只写固定文字、
    退出码和输出文件的路径。

输入全部走环境变量（令牌、命令不进命令行参数）：CAVIL_PATROL_CMD / _TOKEN / _ROOT / _STATE_DIR / _LOG_FILE /
_LOG_PREFIX / _DEBUG；时限可用 PROJECT_PATROL_TIMEOUT_SECS 缩短，只给测试用，不是配置项。
"""
import datetime
import errno
import fcntl
import os
import select
import signal
import subprocess
import sys
import time

TIMEOUT_SECS = 300
GRACE_SECS = 5
KEEP_BYTES = 64 * 1024
CUT_BYTES = 1024   # 截断处可能切在一个令牌中间（最长 255 字节）：多留这么多，替换完再切掉
REDACT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'redact_tokens.py')

ENV_NAMES = ('HOME', 'USER', 'LOGNAME', 'SHELL', 'PATH', 'LANG', 'TZ', 'TMPDIR', 'XDG_RUNTIME_DIR', 'GH_CONFIG_DIR',
             'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy',
             'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY')

stop_signal = 0


def setting(name):
    return os.environ.get('CAVIL_PATROL_' + name, '')


def log(msg):
    """和 _lib.sh 的 log() 同一种行。这里只写固定文字、数字和路径，没有要脱敏的内容。"""
    line = f"[{datetime.datetime.now().astimezone().isoformat(timespec='seconds')}] [{setting('LOG_PREFIX')}] 项目检查：{msg}\n"
    with open(setting('LOG_FILE'), 'a', encoding='utf-8') as f:
        f.write(line)


def time_limit():
    raw = os.environ.get('PROJECT_PATROL_TIMEOUT_SECS', '')
    return int(raw) if raw.isascii() and raw.isdigit() and 0 < int(raw) < TIMEOUT_SECS else TIMEOUT_SECS


def command_env():
    env = {k: v for k, v in os.environ.items() if k in ENV_NAMES or k.startswith('LC_')}
    if setting('TOKEN'):
        env['GH_TOKEN'] = setting('TOKEN')
    return env


def group_alive(proc):
    proc.poll()   # 收掉已退出的 bash，不然它的残留条目会让整组一直「还在」
    try:
        os.killpg(proc.pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        pass      # 有进程在，只是发不了信号
    return True


def stop_group(proc):
    """停掉命令的整个进程组；返回组里是不是已经没有进程。"""
    for sig in (signal.SIGTERM, signal.SIGKILL):
        if not group_alive(proc):
            return True
        try:
            os.killpg(proc.pid, sig)
        except (ProcessLookupError, PermissionError):
            pass
        end = time.monotonic() + GRACE_SECS
        while group_alive(proc) and time.monotonic() < end:
            time.sleep(0.05)
    return not group_alive(proc)


class Tail:
    """不停地读走命令的输出（不读它会卡在写满的管道上），只记住末尾一段。"""

    def __init__(self, fd):
        self.fd, self.data, self.cut, self.open = fd, b'', False, True
        os.set_blocking(fd, False)

    def read(self, wait):
        """最多等 wait 秒；读到东西返回 True。"""
        if not self.open:
            time.sleep(wait)
            return False
        if not select.select([self.fd], [], [], wait)[0]:
            return False
        try:
            chunk = os.read(self.fd, 65536)
        except BlockingIOError:
            return False
        if not chunk:
            self.open = False
            return False
        self.data += chunk
        if len(self.data) > KEEP_BYTES + CUT_BYTES:
            self.data, self.cut = self.data[-(KEEP_BYTES + CUT_BYTES):], True
        return True

    def save(self, path):
        done = subprocess.run([sys.executable, '-I', REDACT, 'filter'], input=self.data,
                              stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        text = done.stdout[-KEEP_BYTES:] if self.cut else done.stdout
        if done.returncode:
            text = '[令牌替换失败，这次的输出已丢弃]\n'.encode()
        tmp = f'{path}.{os.getpid()}'
        with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), 'wb') as f:
            f.write(text)
        os.replace(tmp, path)


def run():
    lock = os.open(os.path.join(setting('STATE_DIR'), 'project-patrol.lock'), os.O_RDWR | os.O_CREAT, 0o600)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError as e:
        if e.errno not in (errno.EWOULDBLOCK, errno.EAGAIN, errno.EACCES):
            raise
        log('上一份还没跑完，这次不起')
        return
    limit = time_limit()
    end = time.monotonic() + limit
    proc = subprocess.Popen(['bash', '-c', setting('CMD')], cwd=setting('ROOT'), env=command_env(),
                            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                            start_new_session=True)
    tail = Tail(proc.stdout.fileno())
    timed_out = False
    while proc.poll() is None and not stop_signal:
        if time.monotonic() >= end:
            timed_out = True
            break
        tail.read(0.1)
    stopped = stop_group(proc)
    # 只收已经在管道里的。另开会话的进程可能还拿着写端、一直写，所以有上限，也不等它关
    drain_end = time.monotonic() + 1
    while tail.read(0) and time.monotonic() < drain_end:
        pass

    out = os.path.join(setting('STATE_DIR'), 'project-patrol.log')
    try:
        tail.save(out)
        where = f'；命令的输出末尾在 {out}'
    except OSError as e:
        where = f'；命令的输出没能存下来（{e.strerror}）'
    rc = proc.returncode
    if stop_signal:
        log(f'没跑完（看护进程收到信号 {stop_signal}，已停掉命令）{where}')
    elif timed_out:
        log(f'超过 {limit} 秒没跑完，已结束{where}')
    elif rc == 1:
        log(f'查出问题（退出码 1），由检查命令自己负责开 issue{where}')
    elif rc:
        log(f'没跑完（{f"退出码 {rc}" if rc > 0 else f"信号 {-rc}"}）{where}')
    elif setting('DEBUG'):
        log('正常（退出码 0）')
    if not stopped:
        log(f'⚠️ 命令的进程组 {proc.pid} 停不干净，仍有进程在')


def on_signal(num, _frame):
    global stop_signal
    stop_signal = num


def main():
    ready_r, ready_w = os.pipe()
    if os.fork():
        os.close(ready_w)
        os.read(ready_r, 1)   # 后台进程自成会话之后才返回
        return
    os.setsid()
    for sig in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(sig, on_signal)
    null = os.open(os.devnull, os.O_RDWR)
    for fd in (0, 1, 2):
        os.dup2(null, fd)
    os.closerange(3, 1024)   # 轮询锁、上面的管道，以及调用方留下的其他句柄
    try:
        run()
    except Exception as e:   # 后台没有 stderr：不记下来就是悄悄不跑
        log(f'没跑起来（{type(e).__name__}：{getattr(e, "strerror", None) or "看护进程出错"}）')


if __name__ == '__main__':
    main()

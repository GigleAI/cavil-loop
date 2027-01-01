#!/usr/bin/env python3
"""暂停记录（状态文件的 .dispatch_hold["<编号>"]）的唯一读写入口（GitHub#938）。

只由 _lib.sh 的 dispatch_hold_* 调用；什么时候写、什么时候删的规矩在那边 DISPATCH_HOLD_PY 上方。

为什么单独一个程序，不在 _lib.sh 里用 jq 拼：读、核对、改、落盘要在一个进程里做完，只给一个答案。拼起来的写法里，
中间某一步出错会变成空串，被当成「没有记录」或「删掉记录」，条目没人确认就开工（PR #966）。

用法：dispatch_hold.py <状态文件> <动作> …
做成了才打印下面写的那一行、退出 0；其余任何情况都退出非 0，文件保持原样。调用方只认预期的那一行。

  scan                          none ｜ held <编号> …
  open <编号> new|replace       ok ｜ exists（已经有一份；replace = 人在终端直接派，旧的作废）
  next <编号> <现在>            <no|unknown|yes> <记号> ｜ slow（试满 FAST_TRIES 次，离上次不到 SLOW_SECS 秒）
  take <编号> <现在> <unknown|yes>   ok（占一次次数，同时记下留言状态）
  posted <编号>                 ok（留言确认发出）
  drop <编号>                   ok（没有这一条也算）
"""
import json
import os
import re
import sys
import tempfile
import uuid

FAST_TRIES = 10
SLOW_SECS = 3600
NUMBER = re.compile(r"[1-9][0-9]*")


def load(path):
    """状态文件必须恰好是一个 JSON 对象，dispatch_hold（有的话）必须是「编号 → 记录」的对象。
    编号只认 GitHub 的写法（正整数、没有前导零）：认不出是哪一条停着 = 不知道谁停着，整份算读不出。"""
    with open(path, encoding="utf-8") as f:
        state = json.load(f)
    if not isinstance(state, dict):
        raise ValueError("state is not an object")
    holds = state.get("dispatch_hold", {})
    if not isinstance(holds, dict) or not all(NUMBER.fullmatch(k) for k in holds):
        raise ValueError("bad dispatch_hold")
    return state, holds


def count(v):
    return type(v) is int and v >= 0


def record(holds, n):
    """这一条的记录：必须恰好四个字段，取值互相对得上。"""
    r = holds[n]
    if not isinstance(r, dict) or set(r) != {"token", "posted", "tries", "at"}:
        raise ValueError("bad fields")
    if not (isinstance(r["token"], str) and re.fullmatch(r"[0-9A-Za-z-]+", r["token"]) and count(r["tries"]) and count(r["at"])):
        raise ValueError("bad values")
    if r["tries"] == 0:
        ok = r["posted"] == "no" and r["at"] == 0
    else:
        ok = r["posted"] in ("unknown", "yes") and r["at"] > 0
    if not ok:
        raise ValueError("fields contradict")
    return r


def save(path, state, holds):
    """写临时文件、落盘、改名，再读回来核对。中途出错时原文件不变。"""
    if holds:
        state["dispatch_hold"] = holds
    else:
        state.pop("dispatch_hold", None)   # 一条都没有时文件和没有这个功能时一样
    fd, tmp = tempfile.mkstemp(prefix=os.path.basename(path) + ".", dir=os.path.dirname(path) or ".")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(state, f, ensure_ascii=False, indent=2)
            f.write("\n")
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise
    if load(path)[0] != state:
        raise ValueError("read back differs")


def run(path, op, *a):
    if op == "open" and not os.path.lexists(path):   # 还没轮询过：agent-poll.sh 开头也这样补，缺的字段它会补齐
        save(path, {}, {})
    state, holds = load(path)
    if op == "scan":
        return " ".join(["held", *holds]) if holds else "none"
    n = a[0]
    if not NUMBER.fullmatch(n):
        raise ValueError("bad number")
    if op == "open":
        if a[1] not in ("new", "replace"):
            raise ValueError("bad mode")
        if n in holds and a[1] == "new":
            return "exists"
        holds[n] = {"token": str(uuid.uuid4()), "posted": "no", "tries": 0, "at": 0}
    elif op == "drop":
        if n not in holds:
            return "ok"
        del holds[n]
    else:
        r = record(holds, n)
        if op == "next":
            now = int(a[1])
            if r["tries"] >= FAST_TRIES and 0 <= now - r["at"] < SLOW_SECS:
                return "slow"
            return r["posted"] + " " + r["token"]
        if op == "take":
            if a[2] not in ("unknown", "yes"):
                raise ValueError("bad posted")
            r.update(tries=r["tries"] + 1, at=max(int(a[1]), 1), posted=a[2])
        elif op == "posted":
            r["posted"] = "yes"
        else:
            raise ValueError("bad action")
        record(holds, n)
    save(path, state, holds)
    return "ok"


if __name__ == "__main__":
    try:
        answer = run(*sys.argv[1:])
    except Exception as e:  # 读不出、不成形、写不进、参数不对：对调用方都是同一件事——不知道
        sys.exit("dispatch_hold: %s" % e)
    print(answer)

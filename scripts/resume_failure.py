#!/usr/bin/env python3
"""认「这条对话本身续不上」：程序退出时的屏幕（GitHub#738），或程序没退出时的对话记录（GitHub#969）。

用法：resume_failure.py <agent>  < 屏幕文字
      resume_failure.py <agent> --record <对话记录文件> --after <这次启动的记号文件>
输出：认出时一行「<类别>\t<一句白话原因>」；认不出、读不出什么都不输出。退出码 0；用法不对 2。

为什么要有：续接的对话里记着一些本机已经不认的东西（换掉的模型供应商、删掉的对话文件）时，
CLI 一打开就报错退出。重试多少次都一样，只有换一条新对话才能接着干。
daemon 在 worker 退出时存下最后一屏（scripts/agent-exit-screen.sh），自动恢复和派工脚本拿它问这里。

规则只按真实截屏写，样本在 tests/fixtures/resume-failure/（README 写了每张怎么来的）。
没有样本的情况（对话文件损坏等）不写匹配：认不出就照旧重试、用完次数后交人。
只看最后一个非空行，而且报错必须从行首开始（CLI 自己打出的形状：`Error: …` / `ERROR: …` / `No conversation …`）：
三张真实截屏里，报错都是程序退出前打出的最后一行。上文里、后面还跟着别的输出、或在行中间出现的同样文字
（例如 agent 在说明里引用了一句旧报错，之后又因别的原因退出）都不算。
调用方另外先核对这次启动确实以非 0 退出（_lib.sh 的 agent_exit_resume_verdict），这里只看屏幕。

第二种输入给「报完错停在输入框、不退出」的情况用（调用方是 _lib.sh 的 broken_resume_seen）。这时不看屏幕：
Codex 在 80 列的窗格里自己换行，错误码被拆成两行（tests/fixtures/resume-failure/codex-encrypted-content.screen），
而且分不清是 CLI 报错还是 agent 引用了这句话。它自己写的对话记录里这是单独一种记录。只认记录的**最后一行**：
一行写完整的 task_complete，带的错误码在 RECORD_RULES 里，时间晚于这次启动（早于的是上一次启动留下的）。
后面又有了新记录、最后一行没写完、哪一样读不出，都算认不出。
"""
import datetime
import json
import os
import re
import sys


# (类别, 规则, 原因)。原因是给人看的固定句子，会写进 GitHub 评论：不能带屏幕上的任何原文。
RULES = {
    "codex": [
        ("provider-gone",
         re.compile(r'^Error: .*("type":"modelProviderNotConfigured"|uses model provider .{1,80}, which is no longer configured)'),
         "这条对话记着的模型供应商已不在本机 codex 的配置里，codex 拒绝续接这条对话"),
        ("session-missing",
         re.compile(r"^ERROR: No saved session found with ID \S+"),
         "codex 找不到这条对话的记录"),
    ],
    "claude": [
        ("session-missing",
         re.compile(r"^No conversation found with session ID: \S+"),
         "claude 找不到这条对话的记录"),
    ],
}


# 对话记录里的错误码 → (类别, 原因)。同样只按真实记录写，样本是 codex-encrypted-content.jsonl
RECORD_RULES = {
    "codex": {
        "invalid_encrypted_content":
            ("content-unreadable", "codex 旧对话里的加密内容已经解不开，每次续接都会被上游接口拒绝"),
    },
}
TAIL_BYTES = 1 << 20   # 只读文件末尾这么多；最后一行比这还长就算认不出


def last_line(path):
    """文件最后一个写完整的行；最后一行没写完（不以换行结尾）或太长 → None。"""
    with open(path, "rb") as f:
        size = f.seek(0, os.SEEK_END)
        start = max(0, size - TAIL_BYTES)
        f.seek(start)
        data = f.read()
    if not data.endswith(b"\n"):
        return None
    head, sep, line = data[:-1].rpartition(b"\n")
    return line if sep or start == 0 else None


def classify_record(agent, path, launch_path):
    rules = RECORD_RULES.get(agent)
    if not rules:
        return None
    try:
        launched = os.stat(launch_path).st_mtime
        rec = json.loads(last_line(path) or b"null")
        if rec["type"] != "event_msg" or rec["payload"]["type"] != "task_complete":
            return None
        hit = rules.get(json.loads(rec["payload"]["error"]["message"])["error"]["code"])
        at = datetime.datetime.strptime(rec["timestamp"], "%Y-%m-%dT%H:%M:%S.%fZ")
        at = at.replace(tzinfo=datetime.timezone.utc).timestamp()
    except (OSError, ValueError, KeyError, TypeError):
        return None
    return hit if at > launched else None


def classify(agent, text):
    rules = RULES.get(agent)
    if not rules:
        return None
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    if not lines:
        return None
    for kind, rx, reason in rules:
        if rx.match(lines[-1]):
            return kind, reason
    return None


def main(argv):
    if len(argv) == 6 and argv[1] and argv[2] == "--record" and argv[4] == "--after":
        hit = classify_record(argv[1], argv[3], argv[5])
    elif len(argv) == 2 and argv[1]:
        hit = classify(argv[1], sys.stdin.buffer.read().decode("utf-8", "replace"))
    else:
        print("用法：resume_failure.py <agent> < 屏幕文字，"
              "或 resume_failure.py <agent> --record <对话记录文件> --after <启动记号文件>", file=sys.stderr)
        return 2
    if hit:
        print(f"{hit[0]}\t{hit[1]}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))

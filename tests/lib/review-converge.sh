#!/usr/bin/env bash
# 「和改动前的拼装逐字节一致」那类对拍用的过滤器（GitHub#621）。
#
# GitHub#621 起，复审 prompt 每次都多一段「复审收敛规则」，项目主干上的 REVIEW.md 有 / 读不到时复审和 worker
# prompt 还多一段「本项目的审查标准」。这两段都是 compose_prompt_template 以 `\n\n---\n\n` 分隔追加的整段，
# 不归那些对拍管（它们守的是各自功能关着时不往 prompt 里加东西）。比之前先把这两段整段拿掉，其余逐字节保留：
# GitHub#941 起，worker 和复审 prompt 都多一段「测试写多少」，同样整段拿掉再比。
# GitHub#938 起，项目没有经验文件时也有一段「本项目暂无硬规则」，同样整段拿掉。
# GitHub#956 起，「本项目的附加要求」开头多一行「一次性交付」的例外，只拿掉那一行，项目原文不动。
#   strip_review_converge < 新拼的 prompt > 拿掉这几段之后
# 只认段首的这几个标题，别的段一个字节都不动；tests/review-converge.test.sh 断言各段的标题就是这几个。
strip_review_converge() {
    python3 -c '
import sys
s = sys.stdin.buffer.read().decode("utf-8", "surrogateescape")
sep = "\n\n---\n\n"
heads = ("# 复审收敛规则：首轮一次报全，之后只复核修复", "# 本项目的审查标准（仓库根目录 REVIEW.md）", "# 测试写多少\n",
         "# 项目复盘经验\n\n本项目暂无硬规则：")
parts = s.split(sep)
keep = [parts[0]] + [p for p in parts[1:] if not p.startswith(heads)]
mark = "> 只有一个例外：一次性交付测不测，"
def head_only(p):
    if not p.startswith("# 本项目的附加要求"): return p
    head, blank, rest = p.partition("\n\n> 上面是通用工作流")
    quote, gap, body = rest.partition("\n\n")
    quote = "\n".join(l for l in quote.split("\n") if not l.startswith(mark))
    return head + blank + quote + gap + body
keep = [head_only(p) for p in keep]
sys.stdout.buffer.write(sep.join(keep).encode("utf-8", "surrogateescape"))
'
}

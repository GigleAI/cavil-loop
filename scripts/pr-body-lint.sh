#!/usr/bin/env bash
# PR 正文版式的只读检查（GitHub#644）：worker 把要发出的 PR 正文写进本地文件，开 PR / 改正文之前先跑这一条。
#
# 用法：bash pr-body-lint.sh <正文文件>
#
# 只读这一个本地文件：不读 GitHub、不读项目配置、不写任何文件，也不打印正文里的文字。
# 输出：全部合格一行 `ok`；否则每个不合格项一行 `bad <码> <行号>`。码只有四种：
#   first-line         第一个块不是折叠区外的普通段落，或 daemon 列「同时在进行的工作」时从这份正文读出的摘要
#                      不是这一段第一行的那句（同一份规则：_concurrent_work_defs.sh 的 cw_first_sentence）
#   link-folded        关联行（Closes / Fixes / Resolves / Refs / Part of #N）在折叠块里
#   autopilot-summary  有托管总结段标记，但标记不成对、次序反了、不在折叠区外，或两个标记之间不是恰好三个折叠块
#   autopilot-conclusion  总结段的第一个折叠块之前没有合格的结论（GitHub#915）：要求只有普通段落、页面上看得见的
#                      第一段不以 ⚠️ 开头（那是注意事项；加粗、字符实体写的也算）；带 HTML、代码块围栏、标题时 daemon 不会把它提到前面，同样算没有。
#                      报这个码时 stderr 另说一句怎么写：升级时手里还是旧说明的 worker 不认识它。
#                      该写注意事项却没写、结论是空话，程序看不出来，由复审核对
# 「章节都在折叠块里、折叠块成对」不查（维护者在 PR #650 选了 B：只查与 daemon 规则对得上的项，章节折叠靠
# worker 自查和复审）；「几章挤进同一个折叠块」「改写时关联行被增删」要读懂内容或对比历史，也不判。
# 块和行内的种类都由 CommonMark 解析器认：仓库里已有的 markdown-it-py（tests/lib/vendor/，随发布一起带着），
# 不另写逐行的猜测——行内代码（跨行的也算）、代码块、HTML 注释里的标签、HTML 属性值里的字都不算折叠。
# 退出码：0 = 合格；1 = 不合格；2 = 用法错误、文件读不了或解析器加载不了（不输出 ok）。

# ── PR body layout: rules moved from the root AGENTS.md (GitHub#658); read before changing ──
# PR body layout (GitHub#644: the 「PR 正文版式」 section, byte-identical in `issue-comment.template.md` and
# `pr-comment.template.md`, placed before the hard-rule section; § A step 3 sends with `--body-file`;
# `scripts/pr-body-lint.sh` called as `${CAVIL_STEP_DIR}/pr-body-lint.sh`, registered in
# `skill-deploy.sh`, `release-entry.sh` and the step-dir all-or-none check in `_lib.sh`; the
# first-sentence rule moved to `scripts/_concurrent_work_defs.sh` so the check and the concurrent-work
# list read one rule) → `tests/pr-body-lint.test.sh` (~3 min on a loaded box; the real command on
# sample bodies, and the prompts written by the real dispatch scripts for new issue, issue comment,
# split sub-issue, PR comment and review). It checks four things only — the first sentence, link
# lines outside folds, the autopilot summary, its conclusion (GitHub#915) — and not whether every section is folded or folds are
# balanced (the maintainer's choice on PR #650, Q1 = B, after five review rounds each found a new form
# the fold judgement misread; the prompt asks the worker to check sections itself). Block and inline
# kinds come from the vendored CommonMark parser (`tests/lib/vendor/`, shipped with the release as
# part of the repository), never from line-by-line guesses: PR #650 review rounds 1–2 each found a
# form a hand-written scanner got wrong (inline code with a tag, also across a line break). Inside
# HTML, a tag is what the parser's own `HTML_TAG_RE` matches from each `<` (round 3: a `<details>`
# inside a quoted attribute value was read as a tag); one scanner (`Scan`) is fed every HTML block and
# every inline HTML / text token in document order, so comment and raw-text state carries across
# tokens (round 4: an inline `<textarea>…</textarea>` is three tokens), and the link-line check reads
# each line's visible text from that same scanner, HTML blocks included (round 4: `Closes #N` right
# under `<summary>` in one HTML block); the autopilot summary is judged on exactly what the daemon
# copies after the merge: the markers and the extraction live in one file,
# `scripts/_autopilot_summary.sh` (`autopilot_summary_extract`, used by `autopilot_merged_comment` and
# by the check), which finds a marker by its text on any line — so marker text inside a text box or
# inline code is rejected, because the daemon would start copying there (round 5); fold depth changes
# in one place, `Scan._tag` (an extra closing tag stops at zero, as in a browser), and the summary
# check is an allowlist: everything the scanner sees goes through one record, `Scan.seen` — every
# Markdown block except an HTML block, every non-text inline item, every HTML tag other than
# `<details>` / `</details>`, every non-blank text — so between the markers and outside the three
# folds only blanks, comments and fold tags themselves may appear (after the conclusion is cut off by the
# daemon's own `autopilot_summary_split`; a conclusion it would not cut stays and counts as other content), whether the other content is
# written in Markdown or HTML (post-narrowing review rounds 1–2: a fenced block, then `<hr>` / `<img>`
# slipped through a list of visible kinds), and the check imports the parser with bytecode writing
# off, so a release directory gains no `__pycache__`. The check reads only the local file — never
# GitHub, never the body text in its output — and opening / editing the PR keeps the existing `gh`
# steps: four design-review rounds on #644 found that letting the command send the request, adopt an
# existing PR or recover an unknown result each opened a new failure path unrelated to folding, so
# those were dropped (the maintainer's guidance on #644: GitHub text has an edit history,
# simultaneous-edit overwrites are not must-fix). The reviewer gets no layout gate (#644 Q1 = A):
# deciding whether the current body was written by the agent this round has no reliable evidence on
# GitHub
#
set -euo pipefail

usage() { echo "用法：bash $(basename "$0") <正文文件>" >&2; exit 2; }
[ $# -eq 1 ] || usage
f="$1"
[ -f "$f" ] && [ -r "$f" ] || { echo "读不了正文文件" >&2; exit 2; }

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=_concurrent_work_defs.sh
source "$here/_concurrent_work_defs.sh"
[ -f "$here/_autopilot_summary.sh" ] || { echo "找不到总结段截取规则（_autopilot_summary.sh）" >&2; exit 2; }
# shellcheck source=_autopilot_summary.sh
source "$here/_autopilot_summary.sh"
vendor="$here/../tests/lib/vendor"
[ -f "$vendor/markdown_it/__init__.py" ] || { echo "找不到 CommonMark 解析器（tests/lib/vendor/）" >&2; exit 2; }

body_summary=$(jq -Rsr "$CONCURRENT_WORK_JQ_DEFS"' cw_first_sentence' < "$f") || { echo "读不了正文文件" >&2; exit 2; }

PR_BODY_SUMMARY="$body_summary" PR_BODY_DEFS="$CONCURRENT_WORK_JQ_DEFS" PR_BODY_VENDOR="$vendor" PR_BODY_SUMMARY_LIB="$here/_autopilot_summary.sh" PR_BODY_MARK_BEGIN="$AUTOPILOT_SUMMARY_BEGIN" PR_BODY_MARK_END="$AUTOPILOT_SUMMARY_END" python3 -B - "$f" <<'PYEOF'
import os, re, subprocess, sys, unicodedata

# 只读：发布目录里的解析器不留字节码缓存（__pycache__），不靠调用方的环境
sys.dont_write_bytecode = True
sys.path.insert(0, os.environ["PR_BODY_VENDOR"])
try:
    from markdown_it import MarkdownIt
    from markdown_it.common.html_re import HTML_TAG_RE
except Exception:
    print("CommonMark 解析器加载不了", file=sys.stderr)
    sys.exit(2)

path = sys.argv[1]
try:
    raw = open(path, encoding="utf-8").read()
except (OSError, UnicodeDecodeError):
    print("读不了正文文件", file=sys.stderr)
    sys.exit(2)

text = raw.replace("\r\n", "\n").replace("\r", "\n")
lines = text.split("\n")
bad = []

BEGIN = os.environ["PR_BODY_MARK_BEGIN"]   # 标记只在 _autopilot_summary.sh 里写一份
END = os.environ["PR_BODY_MARK_END"]
LINK = re.compile(r"^\s*((close[sd]?|fix(e[sd])?|resolve[sd]?|refs?|part of)\b[^#\n]*#[0-9]+)", re.I)
TAG_NAME = re.compile(r"<(/?)([A-Za-z][A-Za-z0-9-]*)")
RAW_TEXT = ("script", "style", "textarea", "title")


# 折叠深度和「这一行的字处在第几层折叠里」都由同一个扫描器 Scan 按文档顺序算：HTML 块整段喂进去，
# 段落 / 标题里的行内 HTML 和文字按解析器给的次序逐个喂进去，扫描状态（在注释里、在原样文字元素里）
# 跨 token 保留——行内的 <textarea>、示例、</textarea> 是三个 token，中间那个照样算原样文字。
# 标签怎么算一个用解析器自己的写法（markdown_it.common.html_re.HTML_TAG_RE，行内 HTML 也是它认的）：
# 从每个 < 起整段匹配一个标签 / 注释 / 声明，属性值（引号里的也算）、注释里的字随整段跳过；
# 解析器的注释写法不收的注释（中间有 --）照浏览器到第一个 --> 为止，没关上的算到文末；
# script / style / textarea / title 里是原样文字，到它们的结尾标签为止。
# 「看得见」只有一个记录（seen）：总结段检查按白名单判——两个标记之间、三个折叠块外面只许有空白、注释和折叠标签
# 本身，Markdown 写的也好、HTML 写的也好，其余一切都算多出来的内容。行内代码、图片在文字记录里只留占位（行首是
# 这些的行不算关联行）。
# 正文扫描、关联行检查和托管总结段用的是同一串 token、同一个扫描器。
class Scan:
    def __init__(self):
        self.depth = 0
        self.mode = None       # None | "comment" | 原样文字元素名
        self.extra = 0         # 没有对应 <details> 的多余结尾标签个数
        self.pieces = {}       # 行号 → [(文字, 当时的深度)]，只收看得见的文字（关联行检查用）
        self.visible = []      # 除空白、注释、折叠标签本身以外的一切内容：(行号, 当时的深度)（总结段检查用）
        self.events = []       # 每个折叠标签：(行号, 是不是结尾标签, 处理后的深度)，按出现顺序

    def depth_before(self, line):
        """第 line 行开头时的折叠深度：它之前最后一个标签处理后的深度（同一条规则，见 _tag）"""
        d = 0
        for ln, _, after in self.events:
            if ln >= line:
                break
            d = after
        return d

    def text(self, s, line):
        if self.mode is None and s:
            self.pieces.setdefault(line, []).append((s, self.depth))
            if s.strip():
                self.seen(line)

    def seen(self, line):
        """记一处看得见的内容。只在这里记：Markdown 的块、行内内容和 HTML 的标签、文字都走这一个口子"""
        if self.mode is None:
            self.visible.append((line, self.depth))

    def _tag(self, closing, line):
        """深度只在这里变：开始标签加一；结尾标签减一，最低到零（多余的结尾标签照浏览器不关任何东西）"""
        if closing:
            if self.depth == 0:
                self.extra += 1
            self.depth = max(self.depth - 1, 0)
        else:
            self.depth += 1
        self.events.append((line, closing, self.depth))

    def html(self, h, line):
        """喂一段 HTML，line 是它第一个字所在的行"""
        pos = 0
        ln = lambda p: line + h.count("\n", 0, p)
        while pos < len(h):
            if self.mode == "comment":
                e = h.find("-->", pos)
                if e < 0:
                    return
                pos, self.mode = e + 3, None
                continue
            if self.mode is not None:
                e = re.compile(r"</" + self.mode + r"\s*>", re.I).search(h, pos)
                if e is None:
                    return
                pos, self.mode = e.end(), None
                continue
            lt = h.find("<", pos)
            seg = h[pos:] if lt < 0 else h[pos:lt]
            for k, part in enumerate(seg.split("\n")):
                self.text(part, ln(pos) + k)
            if lt < 0:
                return
            m = HTML_TAG_RE.match(h[lt:])
            if m is None:
                if h.startswith("<!--", lt):
                    pos, self.mode = lt + 4, "comment"
                else:
                    self.text("<", ln(lt))
                    pos = lt + 1
                continue
            t = m.group(0)
            name = TAG_NAME.match(t)
            if name:
                n = name.group(2).lower()
                if n == "details":
                    self._tag(name.group(1) == "/", ln(lt))
                else:
                    self.seen(ln(lt))   # 折叠标签以外的标签（<hr>、<img>、<span>……）都算看得见的内容
                    if n in RAW_TEXT and name.group(1) == "":
                        self.mode = n
            elif not t.startswith("<!--"):
                self.seen(ln(lt))       # 声明、处理指令等：注释以外都算
            pos = lt + len(t)


def walk(text):
    """解析一份正文，按文档顺序喂给一个新的扫描器；返回 (扫描器, 第一个块)"""
    sc = Scan()
    first_block = None  # 第一个不是纯注释的块：(token, 深度)
    tokens = MarkdownIt("commonmark").parse(text)
    for i, tok in enumerate(tokens):
        line = tok.map[0] + 1 if tok.map else None
        if tok.type == "html_block":
            content = tok.content
            only_comment = re.fullmatch(r"\s*(<!--[\s\S]*?-->\s*)+", content) is not None
            if first_block is None and not only_comment:
                first_block = (tok, sc.depth)
            sc.html(content, line)
            continue
        if tok.type == "inline":
            # 行号：在这段的原文里顺着找每个换行、行内 HTML、行内代码的位置（文字不含换行，不用找）
            src, cur, base = tok.content, 0, tok.map[0] + 1
            ln = lambda p, src=src, base=base: base + src.count("\n", 0, p)
            for ch in tok.children or []:
                if ch.type in ("softbreak", "hardbreak"):
                    o = src.find("\n", cur)
                    cur = o + 1 if o >= 0 else cur
                elif ch.type == "html_inline":
                    o = src.find(ch.content, cur)
                    o = cur if o < 0 else o
                    sc.html(ch.content, ln(o))
                    cur = o + len(ch.content)
                elif ch.type == "text":
                    sc.text(ch.content, ln(cur))
                elif ch.type == "code_inline":
                    o = src.find(ch.markup, cur)
                    o = cur if o < 0 else o
                    sc.text("\x00", ln(o))
                    e = re.compile(r"(?<!`)" + re.escape(ch.markup) + r"(?!`)").search(src, o + len(ch.markup))
                    cur = e.end() if e else o + len(ch.markup)
                elif not ch.type.endswith(("_open", "_close")):
                    sc.text("\x00", ln(cur))   # 图片等其他看得见的行内内容：占位，不当关联行
            continue
        if tok.type.endswith("_close"):
            continue
        if tok.map is not None:
            sc.seen(line)   # HTML 块以外的每个 Markdown 块（段落、标题、代码块、分隔线、列表、引用……）都看得见
        if first_block is None and tok.map is not None:
            first_block = (tok, sc.depth)
    return sc, first_block


sc, first_block = walk(text)

# 关联行：每一行看得见的文字从第一个非空字起拼起来，按那个字所在的折叠深度判
for ln, ps in sc.pieces.items():
    k = 0
    while k < len(ps) and not ps[k][0].strip():
        k += 1
    if k < len(ps) and ps[k][1] > 0 and LINK.match("".join(x for x, _ in ps[k:])):
        bad.append(("link-folded", ln))



def summary(s):
    r = subprocess.run(["jq", "-Rsr", os.environ["PR_BODY_DEFS"] + " cw_first_sentence"],
                       input=s, capture_output=True, text=True)
    if r.returncode != 0:
        print("摘要规则跑不了", file=sys.stderr)
        sys.exit(2)
    return r.stdout.rstrip("\n")


# 第一行：第一个块必须是折叠区外的普通段落，而且摘要规则从整份正文读出的正是它第一行那句
if first_block is None:
    bad.append(("first-line", 1))
else:
    tok, d = first_block
    ok_first = tok.type == "paragraph_open" and tok.level == 0 and d == 0
    if ok_first:
        body_sum = os.environ.get("PR_BODY_SUMMARY", "")
        ok_first = body_sum != "" and body_sum == summary(lines[tok.map[0]].strip() + "\n")
    if not ok_first:
        bad.append(("first-line", tok.map[0] + 1))

# 托管总结段：daemon 合并后照搬的那一段，就照 daemon 的同一条规则截（_autopilot_summary.sh 的
# autopilot_summary_extract：按字面找含标记的行，不管它在注释、文本框还是代码里）。要求：含开始标记的行、
# 含结束标记的行各恰好一行，先开后关，各自整行就是标记、在折叠区外；截出来的那段单独解析，恰好三个最外层折叠块、
# 成对，折叠块外面除了空白没有别的字。截出来的先照 daemon 的 autopilot_summary_split 切掉开头（结论和注意事项），
# 开头单独查：只许普通段落（表格是 GitHub 的扩展，解析时另外打开），第一段是结论、不是注意事项
mark_b = [i + 1 for i, l in enumerate(lines) if BEGIN in l]
mark_e = [i + 1 for i, l in enumerate(lines) if END in l]
if mark_b or mark_e:
    first_mark = min(mark_b + mark_e)
    ok_marks = (len(mark_b) == 1 and len(mark_e) == 1 and mark_b[0] < mark_e[0]
                and lines[mark_b[0] - 1].strip() == BEGIN and lines[mark_e[0] - 1].strip() == END
                and sc.depth_before(mark_b[0]) == 0 and sc.depth_before(mark_e[0]) == 0)
    if not ok_marks:
        bad.append(("autopilot-summary", first_mark))
    else:
        def cut(part):
            r = subprocess.run(["bash", "-c", 'set -o pipefail; source "$1" && autopilot_summary_extract | autopilot_summary_split "$2"',
                                "_", os.environ["PR_BODY_SUMMARY_LIB"], part], input=raw, capture_output=True, text=True)
            if r.returncode != 0:
                print("总结段截取规则跑不了", file=sys.stderr)
                sys.exit(2)
            return r.stdout
        lead = MarkdownIt("commonmark").enable("table").parse(cut("lead"))
        inl = [t for t in lead if t.type == "inline"]
        # 按页面上看得见的字判，不看源码（加粗、链接、字符实体写的 ⚠ 都算 ⚠）：每段去掉开头的空白和看不见的字符，
        # 整段看不见的跳过；GitHub 把 :warning: 显示成 ⚠️（行内代码里的不算）
        shown = []
        for t in inl:
            s = "".join(c.content.replace(":warning:", "\u26a0") if c.type == "text" else
                        c.content if c.type == "code_inline" else
                        " " if c.type in ("softbreak", "hardbreak") else "" for c in t.children or [])
            k = next((i for i, ch in enumerate(s) if unicodedata.category(ch)[0] not in "ZCM"), None)
            if k is not None:
                shown.append(s[k:])
        if (not shown or any(t.type not in ("paragraph_open", "inline", "paragraph_close") for t in lead)
                or any(c.type == "image" for t in inl for c in t.children or [])
                or shown[0].startswith("\u26a0")):
            bad.append(("autopilot-conclusion", mark_b[0]))
            print("总结段缺结论：在开始标记之后、第一个折叠块之前写一到三句结论（只用普通文字），"
                  "有注意事项接着写，每条单独一段、以 ⚠️ 开头", file=sys.stderr)
        ssc, _ = walk(cut("rest"))
        tops = sum(1 for _, closing, after in ssc.events if not closing and after == 1)
        stray = any(d == 0 for _, d in ssc.visible)
        if tops != 3 or ssc.depth != 0 or ssc.extra or stray:
            bad.append(("autopilot-summary", mark_b[0]))

if bad:
    seen = set()
    for code, ln in sorted(bad, key=lambda x: x[1]):
        if (code, ln) in seen:
            continue
        seen.add((code, ln))
        print(f"bad {code} {ln}")
    sys.exit(1)
print("ok")
PYEOF

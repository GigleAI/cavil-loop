#!/usr/bin/env python3
# ── After a PR is merged: what is still to be done, who does it (GitHub#656). Read before changing ──
#
# A PR body registers its follow-ups between `<!-- merge-followup:begin -->` / `<!-- merge-followup:end -->`
# (or `<!-- merge-followup:none -->` for "nothing after the merge"). After the merge the daemon posts on
# the issue the PR belongs to (its "target": the existing PR → work-number rule) one comment that lists
# every follow-up of that target that has not ended, hands the target to a human, and tells the external
# requester bot "需求已完成" only when the evidence says there is nothing left.
#
# This file holds the RULES only (no GitHub access, no state writes): the shell side in
# `scripts/_merge_followup.sh` reads GitHub, writes labels / comments through `gh_write`, and keeps the
# records in state.json (`merge_followup`). Every judgement the shell makes comes from one sub-command
# here, so the poller, the bot notice and the tests ask the same function:
#
#   parse <body> <marks> <section>   the one reading of a body → {s, items, raw}
#                                    s = list (valid list) | none (explicitly nothing) | silent (no marker) | bad
#   conclude  (stdin JSON)           the shared conclusion of one target + its fingerprint + the comment text
#   confirmations (stdin JSON)       exact action/file execution evidence from trusted pre-merge PR replies
#   ended     (stdin JSON)           which records ended (a maintainer closed the target after that PR's merge)
#   notice    (stdin JSON)           the bot's result comment for one PR (table 2), from the same conclusion
#   grant-authors / grant / handed-files (stdin JSON)  "授权自动合并 <编号>" replies on an autopilot PR (GitHub#837):
#                                    who wrote reply-shaped comments (their write access is looked up by the shell),
#                                    which reply is a valid authorization, and which files the loop's notes ever listed
#                                    as controlled — rules above `grant` below
#
# Reading rules (`parse`):
#   * a marker counts only on a line of its own, outside code fences, indented code blocks and quotes
#     (`body_section … alone`, the same awk the autopilot summary uses — `_autopilot_summary.sh`, whose
#     header has the indentation / list / fence rules)
#   * list  = exactly one begin, exactly one end after it, no none; between them only list items
#             (`- ` / `* ` / `1. `) and indented continuation lines, at least one item, every item has
#             non-empty `谁做：` `做什么：` `怎么触发：`
#   * none  = exactly one none, no begin / end;  silent = no marker at all;  bad = anything else
#   * bad keeps the original text: each begin up to its nearest end (else the next begin / the end of
#     the body), each unpaired end / none with 20 lines either side; at most 4000 characters
#
# Conclusion rules (`conclude`, table 1 of the design on GitHub#656):
#   * a record is open (still to be listed) unless it ended; a list / bad record is a follow-up; a record
#     whose body could not be read is "unconfirmed" and listed as such; an "ended: unknown" list is listed
#     with "无法确认之后维护者是否亲手关闭过"
#   * the comment lists every open follow-up record of the target, newest merge first, one section each
#   * an autopilot PR's conclusion and caveats (`autopilot.conclusion`, the unfolded head of its summary section,
#     cut by `autopilot_summary_split`) come right under the title; without them the comment and the fingerprint
#     are what they were before GitHub#915
#   * a valid list is shown as a table, one row per item (`_table`, GitHub#897); the PR body keeps the list
#     format. A bad / unreadable body stays text. The bot notice uses the same section
#   * the fingerprint is over everything the comment and the labels depend on (the items, not how they are laid out); a new fingerprint is a
#     new version, versions only grow
#
# Bot notice rules (`notice`, table 2): row 0 (the basis does not hold) is decided by the shell (it
# compares two fresh fingerprints); here rows 1–5 in order, first match wins; "需求已完成" only in row 4.
"""Rules for the merge follow-up hand-over (GitHub#656). See the header comment."""
import hashlib
import json
import re
import sys
from urllib.parse import unquote

RAW_LIMIT = 4000
CONTEXT = 20
FIELDS = ("谁做", "做什么", "怎么触发")
ITEM_RE = re.compile(r"^(?:[-*]|\d+\.)\s+(.*)$")


def _split(item):
    """the one split of an item → (text before the first label, {field: its whole text}), nothing dropped:
    a field runs from its label to the next label, so a `|` inside it (a shell pipe) stays. Only the one
    ｜ / | right before the next label is a separator; any other, at the end of the text too, is content.
    A field of nothing but separators and whitespace (tab, full-width space…) is empty. A label at the start or after ｜ / | wins over the same
    words inside another field's text; with no such place, its first occurrence counts."""
    found = []
    for f in FIELDS:
        label = r"(?:\*\*%s\s*[：:]\s*\*\*|%s\s*[：:])" % (f, f)
        m = re.search(r"(?:^|[｜|])\s*(%s)" % label, item) or re.search("(%s)" % label, item)
        if m:
            found.append((m.start(1), m.end(1), f))
    found.sort()
    out = {}
    for i, (_, end, f) in enumerate(found):
        if i + 1 < len(found):
            text = re.sub(r"[｜|]?\s*$", "", item[end:found[i + 1][0]], count=1).strip()
        else:
            text = item[end:].strip()
        out[f] = "" if re.fullmatch(r"[\s｜|]*", text) else text
    return (item[:found[0][0]].strip() if found else ""), out


def _field(item, name):
    return _split(item)[1].get(name, "")


def _items(section):
    """the list items of a section, or None when the section is not a clean list"""
    items, cur = [], None
    for line in section.split("\n"):
        if not line.strip():
            continue
        m = ITEM_RE.match(line)
        if m and not line[:1].isspace():
            if cur is not None:
                items.append(cur)
            cur = m.group(1).strip()
        elif line[:1].isspace() and cur is not None:
            cur += " " + line.strip()
        else:
            return None
    if cur is not None:
        items.append(cur)
    if not items:
        return None
    for it in items:
        if any(not _field(it, f) for f in FIELDS):
            return None
    return items


def _raw(lines, marks):
    """the original text around every counted marker, numbered, at most RAW_LIMIT characters"""
    n = len(lines)
    begins = [x for k, x in marks if k == "B"]
    used_ends, spans = set(), []
    for b in begins:
        end = next((x for k, x in marks if k == "E" and x > b and x not in used_ends), None)
        nb = next((x for x in begins if x > b), None)
        if end is not None and (nb is None or end < nb):
            used_ends.add(end)
            spans.append((b, end))
        elif nb is not None:
            spans.append((b, nb - 1))
        else:
            spans.append((b, n))
    for k, x in marks:
        if (k == "E" and x not in used_ends) or k == "N":
            spans.append((max(1, x - CONTEXT), min(n, x + CONTEXT)))
    spans.sort()
    merged = []
    for a, b in spans:
        if merged and a <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], b))
        else:
            merged.append((a, b))
    parts = []
    for i, (a, b) in enumerate(merged, 1):
        parts.append("（第 %d 段，正文第 %d–%d 行）\n%s" % (i, a, b, "\n".join(lines[a - 1:b])))
    text = "\n\n".join(parts)
    if len(text) > RAW_LIMIT:
        text = text[:RAW_LIMIT] + "\n…（已截断）"
    return text


def parse(body, marks_text, section):
    marks = []
    for line in marks_text.split("\n"):
        if line.strip():
            k, x = line.split()
            marks.append((k, int(x)))
    nb = sum(1 for k, _ in marks if k == "B")
    ne = sum(1 for k, _ in marks if k == "E")
    nn = sum(1 for k, _ in marks if k == "N")
    if not marks:
        return {"s": "silent", "items": [], "raw": ""}
    if nn == 1 and nb == 0 and ne == 0:
        return {"s": "none", "items": [], "raw": ""}
    lines = body.split("\n")
    if body.endswith("\n"):
        lines = lines[:-1]
    if nb == 1 and ne == 1 and nn == 0:
        b = next(x for k, x in marks if k == "B")
        e = next(x for k, x in marks if k == "E")
        if e > b:
            items = _items(section)
            if items is not None:
                return {"s": "list", "items": items, "raw": ""}
    return {"s": "bad", "items": [], "raw": _raw(lines, marks)}


# ── conclusion ─────────────────────────────────────────────────────────────────

def fingerprint(obj):
    return hashlib.sha256(json.dumps(obj, sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:16]


def confirmations(d):
    """Exact, standalone acknowledgements on this PR, by a human with write access.

    Never infer scope from proximity: a bare 已执行 can follow several SQL steps.
    File acknowledgements annotate only that file, never verification or the whole item.
    """
    rec = d["record"]
    result = {}
    if rec.get("s") != "list":
        return result
    actions = [_field(it, "做什么") for it in rec["items"]]
    files = [re.findall(r"`([^`\n]+)`", a) for a in actions]
    bots = {x.lower() for x in d.get("bots", [])}
    for c in d.get("comments", []):
        who = ((c.get("user") or {}).get("login") or "").lower()
        at, edited = c.get("created_at", ""), c.get("updated_at", "")
        if (not who or who in bots or (c.get("user") or {}).get("type") != "User"
                or d.get("writers", {}).get(who) is not True
                or not at or not edited or edited < at or edited >= rec.get("merged_at", "")
                or at >= rec.get("merged_at", "") or not c.get("html_url")):
            continue
        # Only blank lines around the reply are dropped: a leading space or tab can mean an indented
        # Markdown code block (an example of the reply, not the reply itself), so the line must start at column 0.
        body = re.sub(r"\A(?:[ \t]*\r?\n)+", "", c.get("body") or "").rstrip()
        match = re.fullmatch(r"已执行[：:][ \t]*(\S[^\n]*)", body)
        if not match:
            continue
        action = match[1].strip()
        full = [i for i, a in enumerate(actions) if a == action]
        path = action[1:-1] if action.startswith("`") and action.endswith("`") else ""
        partial = [i for i, fs in enumerate(files) if path and path in fs]
        candidates = full or partial
        if len(candidates) != 1:
            continue
        i = candidates[0]
        evidence = {"url": c["html_url"], "action": action, "full": bool(full)}
        if evidence not in result.setdefault(str(i), []):
            result[str(i)].append(evidence)
    return result


def _cell(text):
    """one table cell: a bare `|` would start a new column, in inline code too"""
    return re.sub(r"[\r\n]+", " ", text).replace("|", "\\|")


def _table(items, confirmed):
    """the follow-ups as a table (GitHub#897); 状态 only when a maintainer confirmed something before the merge"""
    head = ("序号",) + FIELDS + (("状态",) if confirmed else ())
    rows = [head, ("---",) * len(head)]
    for i, it in enumerate(items):
        lead, cells = _split(it)
        if lead:   # text written before the first label is part of the item: keep it, in front of what to do
            cells["做什么"] = lead + " " + cells["做什么"]
        row = [str(i + 1)] + [_cell(cells[f]) for f in FIELDS]
        if confirmed:
            row.append("<br>".join(
                "维护者[确认执行](%s)%s" % (e["url"], "，结果待核实" if e["full"] else
                                       "：%s；仅确认此动作，其余步骤与核验仍待确认" % _cell(e["action"]))
                for e in confirmed.get(str(i), [])) or "待确认")
        rows.append(row)
    return "\n".join("| %s |" % " | ".join(r) for r in rows)


def _section(rec):
    """one PR's section of the checklist comment"""
    pr = rec["pr"]
    head = "**PR #%s**（合并于 %s）" % (pr, rec.get("merged_at") or "?")
    notes = []
    if rec.get("ended") == "unknown":
        notes.append("无法确认之后维护者是否亲手关闭过本条目，清单照列")
    if rec.get("cleanup_skipped"):
        notes.append("合并扫描没有为这个 PR 清理本机工作区和会话，本机还剩什么请维护者自行确认")
    if rec.get("fb_note"):
        notes.append(rec["fb_note"])
    if rec.get("body") == "pending":
        text = "正文读不到，有没有待办无法确认。完整正文见 PR #%s，请核对。" % pr
    elif rec["s"] == "list":
        text = _table(rec["items"], rec.get("confirmations") or {})
    else:
        text = ("⚠️ 待办的写法不对，下面照搬正文里相关的原文，请人核实：\n\n```text\n%s\n```\n\n"
                "完整正文见 PR #%s，请核对是否还有未列出的待办。") % (rec.get("raw", "").replace("```", "ˋˋˋ"), pr)
    out = head + "\n\n" + text
    if notes:
        out += "\n\n" + "\n".join("> " + x for x in notes)
    return out


def conclude(d):
    """d = {target, kind: issue|pr, state: open|closed, superseded: bool, newest: <pr>,
             autopilot: {...} | null, labels: {human, done, agent}, records: [ ... ]}
    → {fp, cell, followups: bool, unconfirmed: bool, needs_comment: bool, reminder: bool, comment, covers}"""
    recs = sorted(d["records"], key=lambda r: (r.get("merged_at") or "", int(r["pr"])), reverse=True)
    open_recs = [r for r in recs if r.get("ended") != "yes"]
    fu = [r for r in open_recs if r.get("body") == "pending" or r["s"] in ("list", "bad")]
    unconfirmed = any(r.get("body") == "pending" or r["s"] == "bad" or r.get("ended") == "unknown" for r in fu)
    newest = next((r for r in recs if str(r["pr"]) == str(d["newest"])), recs[0] if recs else None)
    ap = d.get("autopilot")
    st = d["state"]
    L = d["labels"]
    tgt = d["target"]
    kind = d["kind"]
    if fu:
        cell = "followups"
    elif newest is not None and newest["s"] == "none":
        cell = "none"
    else:
        cell = "silent"
    # comment: an open target always gets one; a closed one only with follow-ups or an autopilot description
    needs_comment = st == "open" or bool(fu) or bool(ap)
    # reminder: a closed target keeps / gets pending/human when follow-ups are left, and a closed issue after an
    # autopilot merge (the PR itself, when it is the target, only with follow-ups — its other labels stay as before)
    # (only when the PR's own close keyword closed it — `ap.closes`; a target someone closed by hand just gets Done, as before)
    reminder = st == "closed" and (bool(fu) or (bool(ap) and kind == "issue" and bool(ap.get("closes"))))
    lines = []
    where = "本 issue " if kind == "issue" else "本 PR "
    if ap:
        lines.append("## ✅ 托管：已自动合并 PR #%s：%s" % (ap["pr"], ap.get("title", "")))
    elif fu:
        lines.append("## 已合并 PR #%s，还有 %d 个 PR 的待办没确认做完" % (d["newest"], len(fu)))
    elif cell == "none":
        lines.append("## 已合并 PR #%s，PR 写明合并后没有待办" % d["newest"])
    else:
        lines.append("## 已合并 PR #%s，PR 没写合并后有没有待办" % d["newest"])
    lines.append("")
    # the worker's conclusion and caveats come before anything else (GitHub#915); a PR without them has no such key
    if ap and ap.get("conclusion"):
        lines += [ap["conclusion"].strip(), ""]
    # 开着的 issue 交接后会挂上 Done（GitHub#854）；评论不承诺写标签的结果，只说返工时它会怎样
    redo = "（issue 上挂着的 `%s` 会在派工时自动摘掉）" % L["done"] if kind == "issue" and st == "open" else ""
    if fu:
        if st == "closed":
            todo = ("要人做的：%s已关闭，但下面的待办还没确认做完，挂着 `%s` 提醒。按清单逐项处理；全部做完后摘掉 `%s`。"
                    % (where, L["human"], L["human"]))
        else:
            todo = ("要人做的：按下面的清单逐项处理（谁做 / 做什么 / 怎么触发）；全部做完后关闭%s"
                    "（daemon 只在维护者亲手关闭之后才认为这些待办已结束）。" % where.rstrip())
            if redo:
                todo += "要返工就打 `%s`%s。" % (L["agent"], redo)
    elif st == "closed" and kind == "pr":
        todo = "本条不需要人做任何事；要撤回就在 GitHub 上 revert 这个 PR。"
    elif st == "closed" and not reminder:
        todo = "要人做的：%s已关闭（`%s`），不需要再做什么；要返工就重开%s、摘掉 `%s`、打 `%s`。" % (
            where, L["done"], where.rstrip(), L["done"], L["agent"])
    elif st == "closed":
        todo = ("要人做的：%s已随合并关闭，挂着 `%s` 提醒人看。看过满意就摘掉 `%s`（`%s` 留着）；要返工就重开%s、摘掉 `%s` 和 `%s`、打 `%s`。"
                % (where, L["human"], L["human"], L["done"], where.rstrip(), L["done"], L["human"], L["agent"]))
    elif ap:
        todo = "要人做的：看过之后满意就关闭%s；要返工就打 `%s`%s。" % (where.rstrip(), L["agent"], redo)
    elif cell == "none":
        todo = "PR 写明合并后没有待办。是否关闭%s由人决定；要返工就打 `%s`%s。" % (where, L["agent"], redo)
    else:
        todo = ("PR 没写合并后有没有待办。是否关闭%s由人决定；要 agent 整理还剩什么，就打 `%s`%s。"
                % (where, L["agent"], redo))
    if d.get("superseded"):
        todo += "（%s已挂着新一轮的流程标签，daemon 这次不动它的标签。）" % where
    if any(r.get("confirmations") for r in fu):
        todo += " 已确认执行的动作无需重做；其余步骤、核验结果和用户验收仍需确认。"
    lines.append(todo)
    if fu:
        lines.append("")
        lines.append("### 合并后还要做的事")
        for r in fu:
            lines.append("")
            lines.append(_section(r))
    if ap:
        lines.append("")
        lines.append(ap.get("desc", ""))
    covers = sorted({int(r["pr"]) for r in recs})
    conc = {"target": str(tgt), "kind": kind, "state": st, "cell": cell, "superseded": bool(d.get("superseded")),
            "reminder": reminder, "covers": covers,
            "fu": [{k: r.get(k) for k in ("pr", "s", "items", "raw", "body", "ended", "merged_at", "cleanup_skipped", "fb_note")
                         + (("confirmations",) if r.get("confirmations") else ())}
                   for r in fu],
            "newest": str(d["newest"]), "ap": ap or None}
    fp = fingerprint(conc)
    comment = "\n".join(lines).rstrip() + "\n"
    return {"fp": fp, "cell": cell, "followups": bool(fu), "unconfirmed": unconfirmed, "needs_comment": needs_comment,
            "reminder": reminder, "covers": covers, "comment": comment, "fu": conc["fu"]}


# ── "ended": a maintainer closed the target after the PR's merge ──────────────

def ended(d):
    """d = {events: [...] | null, merged: {<pr>: merged_at}, writers: {<login>: true|false|null}, bots: [login],
            closers: {<event node_id>: "none" | "PullRequest" | "Commit" | ... | null}}
    events = REST issue events (paged and joined). A close counts when it is strictly later than the merge
    (same second = unknown), was not done by a PR or a commit, by an account that is not the loop's or the
    bot's, with write access. "Not done by a PR or a commit" comes from the close event's GraphQL `closer`
    (`closers`, read by the shell for exactly these events) — the REST `commit_id` is empty when a PR merge
    closes an issue, so it cannot tell a merge close from a hand close; a closer that could not be read is
    unknown, never "by hand". → {<pr>: yes|no|unknown}"""
    out = {}
    evs = d.get("events")
    bots = {x.lower() for x in d.get("bots", []) if x}
    for pr, at in d["merged"].items():
        if evs is None or not at:
            out[pr] = "unknown"
            continue
        verdict = "no"
        for e in evs:
            if e.get("event") != "closed":
                continue
            t = e.get("created_at") or ""
            if not t:
                verdict = "unknown"
                continue
            if t[:19] < at[:19]:
                continue
            if t[:19] == at[:19]:
                if verdict == "no":
                    verdict = "unknown"
                continue
            if e.get("commit_id"):
                continue
            who = ((e.get("actor") or {}).get("login") or "").lower()
            if not who or who in bots:
                continue
            closer = (d.get("closers") or {}).get(e.get("node_id") or "")
            if closer is None:
                if verdict == "no":
                    verdict = "unknown"
                continue
            if closer != "none":
                continue
            w = d.get("writers", {}).get(who)
            if w is None:
                if verdict == "no":
                    verdict = "unknown"
                continue
            if w:
                verdict = "yes"
                break
        out[pr] = verdict
    return out


# ── the bot's result comment (table 2) ────────────────────────────────────────

def notice(d):
    """d = {pr, title, base, sha, conc: <conclude output>, own_s, own_ended, guard: bool,
            target_state, maintainer_closed: bool, correction: bool}
    → {row, done: bool, body}"""
    pr = d["pr"]
    c = d["conc"]
    own = d["own_s"]
    head = "PR #%s（%s）已合并进 `%s`，合并提交 `%s`。" % (pr, d.get("title", ""), d.get("base", "?"), (d.get("sha") or "?")[:12])
    if c["followups"]:
        row, title, text = 1, "## 已合并 PR #%s，需求还有待办" % pr, \
            head + "需求还有合并后的待办，由维护者处理。清单（与 issue 上的同一份）：\n\n" + "\n\n".join(_section(r) for r in c["fu"])
    elif d.get("guard"):
        row, title, text = 2, "## 已合并 PR #%s" % pr, head + "是否还有后续由维护者确认。"
    elif own == "silent":
        row, title, text = 3, "## 已合并 PR #%s" % pr, head + "PR 没写合并后有没有待办，是否还有后续由维护者确认。"
    elif (own == "none" or d.get("own_ended") == "yes") and d.get("target_state") == "closed" and d.get("maintainer_closed"):
        row, title, text = 4, "## 需求已完成：PR #%s 已合并" % pr, head + "合并后没有待办，维护者已关闭需求。这条需求到此完成。"
    else:
        row, title, text = 5, "## 已合并 PR #%s" % pr, head + "是否还有后续由维护者确认。"
    if d.get("correction"):
        title = "## 更正：上一条『需求已完成』不准确\n\n#" + title
    return {"row": row, "done": row == 4, "body": title + "\n\n" + text + "\n"}


# ── "授权自动合并 <编号>" (GitHub#837) ─────────────────────────────────────────────
# Same reply shape as 已执行 above: the whole comment is the sentence, starting at column 0 (an indented
# line is a code example), blank lines around it, a trailing 。/. and spaces around the code do not count.
GRANT_RE = re.compile(r"(?:授权自动合并|同意当前改动[，,][ \t]*解冲突后自动合并)[ \t]*([A-Za-z0-9]{6})[ \t]*[。.]?")
OFFER_RE = re.compile(r"<!-- cavil-loop:auth-offer pr=(\d+) code=([A-Z0-9]{6}) head=([0-9a-f]{40,64}) "
                      r"base=(\S+) mergebase=([0-9a-f]{40,64}) files=(\S*) -->")
HANDED_RE = re.compile(r"<!-- cavil-loop:paths-handover pr=(\d+) files=(\S*) -->")
TIME_RE = re.compile(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ")


def _login(x):
    return ((x or {}).get("login") or "").lower()


def _reply_code(c):
    body = re.sub(r"\A(?:[ \t]*\r?\n)+", "", c.get("body") or "").rstrip()
    m = GRANT_RE.fullmatch(body)
    return m[1].upper() if m else None


def _reply_ok(c, d):
    """reply-shaped, by a human account that is neither the loop nor a known bot, never edited"""
    u = c.get("user") or {}
    at, upd = c.get("created_at") or "", c.get("updated_at") or ""
    return (_reply_code(c) is not None and u.get("type") == "User" and _login(u)
            and _login(u) not in {b.lower() for b in d.get("bots", [])}
            and TIME_RE.fullmatch(at) is not None and upd == at)


def grant_authors(d):
    """the accounts whose write access `grant` needs (only authors of reply-shaped comments)"""
    seen = {}
    for c in d.get("comments", []):
        if _reply_ok(c, d):
            seen.setdefault(_login(c["user"]), c["user"].get("type"))
    return [{"login": k, "type": v} for k, v in sorted(seen.items())]


def _offers(d):
    me, out = d.get("me", "").lower(), []
    for c in d.get("comments", []):
        if not me or _login(c.get("user")) != me:
            continue
        for m in OFFER_RE.finditer(c.get("body") or ""):
            if m[1] != str(d.get("pr")):
                continue
            out.append({"code": m[2], "head": m[3], "base": unquote(m[4]), "mergebase": m[5],
                        "files": [unquote(x) for x in m[6].split(",") if x],
                        "at": c.get("created_at") or "", "id": c.get("id")})
    return out


def handed_files(d):
    """every file the loop account's notes on this PR ever listed as controlled: the files of each authorization
    offer and of each paths hand-over marker (written on every hand-over for controlled files, offer or not)"""
    me, out = d.get("me", "").lower(), set()
    for o in _offers(d):
        out.update(o["files"])
    for c in d.get("comments", []):
        if not me or _login(c.get("user")) != me:
            continue
        for m in HANDED_RE.finditer(c.get("body") or ""):
            if m[1] == str(d.get("pr")):
                out.update(unquote(x) for x in m[2].split(",") if x)
    return sorted(out)


def grant(d):
    """The latest reply R that satisfies conditions ①–⑤ of the design on GitHub#837 (⑥ — target branch and the
    scope replay — is the shell's, it needs git). Times are GitHub's, whole seconds; the daemon's own three writes
    of one hand-over (offer O → add pending/human → remove pending/merge) are ordered by event id, never by time:
      O's hand-over H = the first add of pending/human by the loop account at or after O's second;
      C (hand-over done) = the first removal of pending/merge by the loop account after H (by id), at its second.
      ① R is the whole sentence with a code, by a write-access human (not the loop, not a bot), never edited
      ② exactly one offer by the loop account carries R's code
      ③ C exists and R is strictly later than C's second
      ④ H is the loop account's last add of pending/human on the PR
      ⑤ after C's second (strictly) a human — not the loop account, not a bot — added a requeue label or removed
         pending/human (order against R does not matter)
    Same second = cannot tell = not satisfied. Several valid replies → the latest."""
    me = d.get("me", "").lower()
    bots = {b.lower() for b in d.get("bots", [])} | {me}
    H, M = d["human"], d["merge"]
    requeue, prefixes = set(d.get("requeue", [])), [x + "/" for x in d.get("requeue", []) if x]
    offers = _offers(d)
    evs = sorted((e for e in d.get("events", []) if e.get("event") in ("labeled", "unlabeled")
                  and isinstance(e.get("id"), int)), key=lambda e: e["id"])
    name = lambda e: ((e.get("label") or {}).get("name") or "")
    mine = lambda e: _login(e.get("actor")) == me
    adds_h = [e for e in evs if e["event"] == "labeled" and name(e) == H and mine(e)]
    last_h = adds_h[-1]["id"] if adds_h else None

    def handover(o):
        h = next((e for e in adds_h if (e.get("created_at") or "") >= o["at"]), None)
        if h is None:
            return None, None
        dq = next((e for e in evs if e["id"] > h["id"] and e["event"] == "unlabeled" and name(e) == M and mine(e)), None)
        return h, (max(h.get("created_at") or "", dq.get("created_at") or "") if dq else None)

    def released(c_at):
        for e in evs:
            a = e.get("actor") or {}
            if (e.get("created_at") or "") <= c_at or a.get("type") != "User" or _login(a) in bots:
                continue
            n = name(e)
            if e["event"] == "labeled" and (n in requeue or n == M or any(n.startswith(p) for p in prefixes)):
                return True
            if e["event"] == "unlabeled" and n == H:
                return True
        return False

    replies = sorted((c for c in d.get("comments", []) if _reply_ok(c, d)),
                     key=lambda c: (c["created_at"], c.get("id") or 0), reverse=True)
    why = []
    for r in replies:
        code, who = _reply_code(r), _login(r["user"])
        same = [o for o in offers if o["code"] == code]
        if len(same) != 1:
            why.append("回复里的编号 %s 对不上任何一份授权说明" % code if not same else "编号 %s 有不止一份说明" % code)
            continue
        if d.get("writers", {}).get(who) is not True:
            why.append("回复授权的 @%s 在仓库里没有写权限" % who)
            continue
        o = same[0]
        h, c_at = handover(o)
        if h is None or c_at is None:
            why.append("编号 %s 的回复发在那次交人做完之前" % code)
            continue
        if h["id"] != last_h:
            why.append("编号 %s 是更早一次交人的，最新一次交人给了新编号" % code)
            continue
        if not r["created_at"] > c_at:
            why.append("编号 %s 的回复和交人做完在同一秒或更早，分不出先后" % code)
            continue
        if not released(c_at):
            why.append("编号 %s 回复之后还没有人把 PR 重新放回队列" % code)
            continue
        return {"result": "grant", "offer": o,
                "reply": {"id": r.get("id"), "url": r.get("html_url") or "", "login": who, "at": r["created_at"]}}
    return {"result": "none", "why": why[0] if why else ""}


def main(argv):
    cmd = argv[1] if len(argv) > 1 else ""
    if cmd == "parse":
        with open(argv[2], encoding="utf-8", errors="replace") as f:
            body = f.read()
        with open(argv[3], encoding="utf-8") as f:
            marks = f.read()
        with open(argv[4], encoding="utf-8", errors="replace") as f:
            section = f.read()
        print(json.dumps(parse(body, marks, section), ensure_ascii=False))
        return 0
    if cmd in ("conclude", "ended", "notice", "confirmations"):
        d = json.load(sys.stdin)
        print(json.dumps({"conclude": conclude, "ended": ended, "notice": notice, "confirmations": confirmations}[cmd](d), ensure_ascii=False))
        return 0
    if cmd in ("grant", "grant-authors", "handed-files"):
        d = json.load(sys.stdin)
        print(json.dumps({"grant": grant, "grant-authors": grant_authors, "handed-files": handed_files}[cmd](d), ensure_ascii=False))
        return 0
    sys.stderr.write("usage: merge_followup.py parse|conclude|ended|notice|confirmations|grant|grant-authors|handed-files\n")
    return 64


if __name__ == "__main__":
    sys.exit(main(sys.argv))

#!/usr/bin/env python3
"""The one reader of an issue / PR's event record (GitHub#870).

    item_events.py [--slurp] <owner/repo> <number> <type>...      types: labeled unlabeled closed reopened merged assigned unassigned

GitHub's REST `issues/<n>/events` gives at most the *first* 310 events of an item and then stops — no error, no
`next` link (measured 2026-12-13 on every long item of two repositories, whatever `per_page`). Every daemon check
that asks "who last added / removed this label", "when was it closed" then reads stale history on a long item:
GigleTutor-Web#1959 never saw the maintainer's `autopilot` from 00:54 and stopped every round.

How this reads, and why each step is there:

1. REST, every page, exactly the call the callers made before (`gh api --paginate --slurp
   repos/<r>/issues/<n>/events`). Fewer than SHORT (300) events → that is the whole record: printed as it is,
   no GraphQL, ids as before. Almost every item ends here.
2. SHORT or more (possibly cut at the cap): GraphQL `timelineItems` asked for **one type at a time** — asking
   for two types in one connection is cut at the same 310 (measured), one type alone is not until that type
   itself passes 310. Each type is paged to its end.
3. Checks before any of it is used (any failure = "cannot tell", exit 2 with a one-line reason):
   - a type that fills the cap (310 measured, or REST's count if REST ever gives more) is cut too
     (GigleTutor-Web#774: 310 + 310) → "too long"; a complete record of 300–309 events of one type is not.
     No GraphQL count field is used: `totalCount` counts the whole timeline, `filteredCount` was wrong in batches;
   - every REST event of an asked type is in the GraphQL answer (same global id), and its fields agree (type,
     time, label, actor after the mapping below) — the mapping is proven on the part both answers share;
   - GraphQL has no numeric id. The tail's ids are decoded from the global id (GitHub calls it opaque, so this
     is a measured, not a promised, format: 974 of 974 REST events decoded to their own id). Every overlapping
     event must decode to its REST id, every tail event must decode at all;
   - tail ids are all greater than the REST maximum, and in id order the times never go backwards.
4. Output: the REST events followed by the tail (asked types only, id order), each tail event in REST's shape
   {id, node_id, event, created_at, actor:{login,type}|null, label:{name} (label events), assignee:{login,type} (assign events), commit_id}. Positions and
   id order of the asked types are therefore the real ones; other types after the cut stay missing, so a caller
   only looks at the types it asked for. `--slurp` prints `[events]` (one page) for callers written against
   `--paginate --slurp`.

Exit: 0 = complete; 1 = a read failed (nothing on stdout); 2 = read but cannot tell (stdout: one line saying
why, no values from GitHub, safe for a comment); 64 = usage. Tests: tests/item-events.test.sh.
"""
import base64
import json
import subprocess
import sys

SHORT = 300          # REST answered fewer → not cut (the cap measured is 310; 10 to spare)
CAP = 310            # the cap measured on every long item of two repositories (whatever per_page)
TYPES = {
    "labeled": ("LABELED_EVENT", "LabeledEvent", "label{name}"),
    "unlabeled": ("UNLABELED_EVENT", "UnlabeledEvent", "label{name}"),
    "closed": ("CLOSED_EVENT", "ClosedEvent", "closer{__typename ... on Commit{oid}}"),
    "reopened": ("REOPENED_EVENT", "ReopenedEvent", ""),
    "merged": ("MERGED_EVENT", "MergedEvent", "commit{oid}"),
    "assigned": ("ASSIGNED_EVENT", "AssignedEvent", "assignee{__typename ... on Actor{login}}"),
    "unassigned": ("UNASSIGNED_EVENT", "UnassignedEvent", "assignee{__typename ... on Actor{login}}"),
}
TOO_LONG = "#%s 的事件记录太长：GitHub 只给出最早的一段，其中「%s」这一类也已到上限，拿不到最新的记录"
MISMATCH = "#%s 的事件记录超过 GitHub 一次能给出的条数，补读到的最新记录和已读到的部分核对不上（%s）"
NAMES = {"labeled": "加标签", "unlabeled": "摘标签", "closed": "关闭", "reopened": "重开", "merged": "合并",
         "assigned": "指派", "unassigned": "取消指派"}


class Unsure(Exception):
    pass


class ReadFail(Exception):
    pass


def gh(args):
    r = subprocess.run(["gh"] + args, capture_output=True, text=True)
    if r.returncode != 0:
        raise ReadFail()
    try:
        return json.loads(r.stdout)
    except ValueError:
        raise ReadFail()


def _msgpack_ints(b):
    """A msgpack fixarray of non-negative ints → the list, else None."""
    if not b or not 0x90 <= b[0] <= 0x9F:
        return None
    i, vals = 1, []
    while i < len(b):
        t = b[i]
        if t <= 0x7F:
            vals.append(t); i += 1
        elif t in (0xCC, 0xCD, 0xCE, 0xCF):
            n = {0xCC: 1, 0xCD: 2, 0xCE: 4, 0xCF: 8}[t]
            if i + 1 + n > len(b):
                return None
            vals.append(int.from_bytes(b[i + 1:i + 1 + n], "big")); i += 1 + n
        else:
            return None
    return vals if vals and len(vals) == b[0] - 0x90 else None


def decode_id(node_id):
    """Numeric database id inside a global node id, or None.
    New format: <PREFIX>_<base64url(msgpack [.., id])>; legacy: base64("<len>:<TypeName><id>")."""
    if not isinstance(node_id, str) or not node_id:
        return None
    if "_" in node_id:
        p = node_id.split("_", 1)[1]
        try:
            vals = _msgpack_ints(base64.urlsafe_b64decode(p + "=" * (-len(p) % 4)))
        except (ValueError, TypeError):
            return None
        return vals[-1] if vals else None
    try:
        s = base64.b64decode(node_id + "=" * (-len(node_id) % 4), validate=True).decode("ascii")
    except (ValueError, UnicodeDecodeError):
        return None
    head, _, rest = s.partition(":")
    digits = ""
    while rest and rest[-1].isdigit():
        digits = rest[-1] + digits; rest = rest[:-1]
    if not head.isdigit() or not rest or not digits:
        return None
    return int(digits)


class BadNode(Exception):
    """A GraphQL node is missing something REST would have had (an account without a name or a known kind)."""


def account(a):
    """GraphQL account → REST's {login, type}. null stays null (a deleted account, REST says the same); anything
    else must carry a name and a kind REST also uses — a missing or unknown kind is not guessed as "User" (L36)."""
    if a is None:
        return None
    if not isinstance(a, dict) or not isinstance(a.get("login"), str) or not a["login"]:
        raise BadNode()
    t = a.get("__typename")
    if t not in ("User", "Bot", "Organization"):
        raise BadNode()
    login = a["login"]
    if t == "Bot" and not login.endswith("[bot]"):
        login += "[bot]"   # REST names GitHub App accounts "<name>[bot]", GraphQL without the suffix (measured)
    return {"login": login, "type": t}


def rest_shape(kind, node):
    e = {"id": None, "node_id": node.get("id"), "event": kind, "created_at": node.get("createdAt"),
         "actor": account(node.get("actor")), "commit_id": None}
    if kind in ("assigned", "unassigned"):
        # REST puts the assignee in `actor` too (the one who did it is `assigner`); GraphQL's actor is the assigner.
        # Measured on cavil-loop#780; the overlap check below holds the tail to the same mapping
        e["assignee"] = account(node.get("assignee"))
        e["assigner"], e["actor"] = e["actor"], e["assignee"]
    if kind in ("labeled", "unlabeled"):
        e["label"] = {"name": (node.get("label") or {}).get("name")}
    if kind == "closed":
        c = node.get("closer") or {}
        e["commit_id"] = c.get("oid") if c.get("__typename") == "Commit" else None
    if kind == "merged":
        e["commit_id"] = (node.get("commit") or {}).get("oid")
    return e


def graphql_type(repo, num, kind, stop_at):
    """All nodes of one type, paged to the end (stops early once stop_at is reached: that alone means cut)."""
    enum, typ, extra = TYPES[kind]
    owner, name = repo.split("/", 1)
    frag = "... on %s{id createdAt actor{__typename login} %s}" % (typ, extra)
    conn = "timelineItems(itemTypes:[%s],first:100,after:$after){pageInfo{hasNextPage endCursor} nodes{%s}}" % (enum, frag)
    parts = "... on PullRequest{%s}" % conn
    if kind != "merged":   # issues have no merge events; asking an Issue for MERGED_EVENT is a query error
        parts = "... on Issue{%s} %s" % (conn, parts)
    q = ("query($owner:String!,$name:String!,$number:Int!,$after:String){repository(owner:$owner,name:$name)"
         "{issueOrPullRequest(number:$number){__typename %s}}}" % parts)
    nodes, after = [], None
    for _ in range(stop_at // 100 + 3):
        args = ["api", "graphql", "-f", "query=" + q, "-f", "owner=" + owner, "-f", "name=" + name,
                "-F", "number=%d" % num]
        if after:
            args += ["-f", "after=" + after]
        d = gh(args)
        try:
            item = d["data"]["repository"]["issueOrPullRequest"]
        except (KeyError, TypeError):
            raise ReadFail()
        if not isinstance(item, dict):
            raise ReadFail()
        tl = item.get("timelineItems")
        if tl is None:
            if kind == "merged" and item.get("__typename") == "Issue":
                return []
            raise ReadFail()
        page = tl.get("nodes")
        info = tl.get("pageInfo") or {}
        if not isinstance(page, list) or not isinstance(info.get("hasNextPage"), bool):
            raise ReadFail()
        nodes += page
        if len(nodes) >= stop_at:
            return nodes
        if not info["hasNextPage"]:
            return nodes
        after = info.get("endCursor")
        if not after:
            raise ReadFail()
    raise ReadFail()


def same(rest, got):
    """Does the converted GraphQL event say what REST said? (the mapping is checked where both answers overlap)"""
    ra, ga = rest.get("actor") or {}, got.get("actor") or {}
    if (ra.get("login") or "").lower() != (ga.get("login") or "").lower():
        return False
    if (ra.get("type") or "") != (ga.get("type") or ""):
        return False
    if rest.get("created_at") != got.get("created_at"):
        return False
    if "label" in got and (rest.get("label") or {}).get("name") != got["label"]["name"]:
        return False
    if got["event"] in ("closed", "merged") and (rest.get("commit_id") or None) != got["commit_id"]:
        return False
    if "assignee" in got and ((rest.get("assignee") or {}).get("login") or "").lower() != \
            ((got["assignee"] or {}).get("login") or "").lower():
        return False
    return True


def complete(repo, num, flat, kinds):
    if len(flat) < SHORT:
        return flat
    if not kinds:
        raise Unsure(MISMATCH % (num, "调用方没说要哪几类事件"))
    if any(not isinstance(e, dict) for e in flat):
        raise Unsure(MISMATCH % (num, "已读到的记录形状不对"))
    ids = [e.get("id") for e in flat]
    if any(not isinstance(i, int) or isinstance(i, bool) for i in ids):
        raise Unsure(MISMATCH % (num, "已读到的事件缺编号"))
    rest_max = max(ids)
    tail = []
    # A type is cut when it fills the cap: REST's own count when REST went past the measured cap (the cap grew),
    # else the measured cap. A complete record of 300–309 events all of one type is not "too long" (code review
    # round 1). Accepted limit: if GitHub ever lowers the cap below 310, an item whose every event is of one type
    # and that fills the new cap is not caught here (the overlap checks below still hold).
    limit = max(len(flat), CAP)
    for kind in kinds:
        nodes = graphql_type(repo, num, kind, limit)
        if len(nodes) >= limit:
            raise Unsure(TOO_LONG % (num, NAMES[kind]))
        got = {}
        for n in nodes:
            if not isinstance(n, dict) or not isinstance(n.get("id"), str):
                raise Unsure(MISMATCH % (num, "补读的记录缺编号"))
            try:
                got[n["id"]] = rest_shape(kind, n)
            except BadNode:
                raise Unsure(MISMATCH % (num, "补读记录的账号信息不全"))
        for e in flat:
            if e.get("event") != kind:
                continue
            nid = e.get("node_id")
            if nid not in got:
                raise Unsure(MISMATCH % (num, "已读到的一条记录在补读结果里找不到"))
            if decode_id(nid) != e["id"] or not same(e, got[nid]):
                raise Unsure(MISMATCH % (num, "同一条记录两边内容不一致"))
            del got[nid]
        for nid, g in got.items():
            g["id"] = decode_id(nid)
            if g["id"] is None:
                raise Unsure(MISMATCH % (num, "认不出补读记录的编号"))
            if g["id"] <= rest_max or not isinstance(g["created_at"], str) or not g["created_at"]:
                raise Unsure(MISMATCH % (num, "补读记录的编号或时间不在已读部分之后"))
            tail.append(g)
    tail.sort(key=lambda e: e["id"])
    if len({e["id"] for e in tail}) != len(tail):
        raise Unsure(MISMATCH % (num, "补读记录编号重复"))
    for a, b in zip(tail, tail[1:]):
        if b["created_at"] < a["created_at"]:
            raise Unsure(MISMATCH % (num, "补读记录的编号和时间先后不一致"))
    return flat + tail


def main(argv):
    slurp = False
    if argv[:1] == ["--slurp"]:
        slurp, argv = True, argv[1:]
    if len(argv) < 2 or "/" not in argv[0] or not argv[1].isdigit() or any(k not in TYPES for k in argv[2:]):
        sys.stderr.write("usage: item_events.py [--slurp] <owner/repo> <number> <type>...\n")
        return 64
    repo, num, kinds = argv[0], int(argv[1]), list(dict.fromkeys(argv[2:]))
    try:
        pages = gh(["api", "--paginate", "--slurp", "repos/%s/issues/%d/events" % (repo, num)])
        if not isinstance(pages, list) or any(not isinstance(p, list) for p in pages):
            raise ReadFail()
        flat = [e for p in pages for e in p]
        out = complete(repo, num, flat, kinds)
    except ReadFail:
        return 1
    except Unsure as u:
        print(str(u))
        return 2
    print(json.dumps([out] if slurp else out, ensure_ascii=False, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

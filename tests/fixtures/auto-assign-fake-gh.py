#!/usr/bin/env python3
"""tests/auto-assign.test.sh 用的假 gh：带状态的最小 GitHub，只够轮询派工跑通 + 自动指派要读写的几条。

世界状态 $FAKE_GH_DIR/world.json：
  {
    "repo": "acme/widget",
    "tokens": {"<GH_TOKEN 的值>": "<身份名>"},        没列出的值算 "other"
    "logins": {"<身份名>": "<login>"},                  `gh api user` 按调用身份回答
    "items": {"<n>": {"kind": "issue"|"pr", "state": "open"|"closed", "user": "<login>", "utype": "User"|"Bot",
                      "assignees": [...], "body": "...", "created_at": "...", "labels": [...],
                      "parent": "<parent_issue_url>"|null, "deleted": true?,
                      "head_ref", "head_sha", "head_repo", "base", "merged": bool,
                      "drop_issue": ["body", ...], "drop_pull": ["body", "head.repo", ...],   回答里拿掉这些字段
                      "patch_issue": {...}, "patch_pull": {...}}},   回答里顶层字段换成这些值（造空串、编号对不上）
    "unassignable": ["<login>", ...],                   指派时 GitHub 不接受的账号（照常回 201，只是不加）
    "events": {"<n>": [{"id", "event", "label": {"name"}?, "assignee": {"login"}?, "actor": {"login", "type"}|null}]},
                                                        条目的事件（等人段读，GitHub#839）；指派成功时自动追加 assigned 事件，
    "no_assign_events": bool,                           …除非这个为真（模拟事件记录晚到）
    "next_event": n,                                    下一个事件编号
    "users": {"<login>": "User"|"Bot"|...|null},        `users/<名字>` 的回答（null = 不带 type 字段）；没列出的 404
    "repo_labels": [...]?,                              仓库标签列表；不给 = 所有条目标签的并集
    "faults": [{"path": "<不带查询串的路径>", "method": "GET"?, "times": n?, "apply": bool?}],   命中 = HTTP 502，
                                                        times 省略 = 一直；apply = 写入照做、回话丢了（先改世界再回 502）；
                                                        q = 只命中查询串里含这段的请求
    "hooks":  [{"path": "...", "nth": k, "jq": "<改 world 的 jq 过滤器>"}]     第 k 次 GET 这个路径前先改世界
  }
每次调用往 calls.log 追一行：`<METHOD> <路径（带查询串）> token=<身份>`；写入另加 `WRITE ...`。
"""
import json
import os
import re
import subprocess
import sys
import time

D = os.environ["FAKE_GH_DIR"]
WP = os.path.join(D, "world.json")
with open(WP) as f:
    W = json.load(f)
REPO = W.get("repo", "acme/widget")
WHO = W.get("tokens", {}).get(os.environ.get("GH_TOKEN", ""), "other")


def save():
    with open(WP + ".tmp", "w") as f:
        json.dump(W, f, ensure_ascii=False, indent=1)
    os.replace(WP + ".tmp", WP)


def logline(s):
    with open(os.path.join(D, "calls.log"), "a") as f:
        f.write(s + "\n")


args = sys.argv[1:]
jq = None
method = None
fields = []
path = None
slurp = False
i = 1 if args and args[0] == "api" else 0
while i < len(args):
    a = args[i]
    if a == "--jq":
        jq = args[i + 1]; i += 2; continue
    if a in ("-X", "--method"):
        method = args[i + 1]; i += 2; continue
    if a in ("-f", "-F", "--raw-field", "--field"):
        fields.append(args[i + 1]); i += 2; continue
    if a in ("-H", "--header", "--repo", "--cache", "--hostname"):
        i += 2; continue
    if a == "--slurp":
        slurp = True
    if a.startswith("-"):
        i += 1; continue
    if path is None:
        path = a
    i += 1


def emit(obj, rc=0):
    if slurp and isinstance(obj, list):
        obj = [obj]
    s = json.dumps(obj, ensure_ascii=False)
    if jq:
        r = subprocess.run(["jq", "-r", jq], input=s, text=True, capture_output=True)
        sys.stdout.write(r.stdout)
        sys.exit(r.returncode or rc)
    sys.stdout.write(s)
    sys.exit(rc)


def http_fail(code, msg):
    sys.stderr.write(f"gh: {msg} (HTTP {code})\n")
    sys.exit(1)


if not args or args[0] != "api":
    logline("CLI " + " ".join(args[:3]))
    emit([])

m_ = (method or ("POST" if fields else "GET")).upper()
bare, _, query = (path or "").partition("?")
q = dict(kv.partition("=")[::2] for kv in query.split("&") if kv)
if m_ == "GET":
    q.update(kv.partition("=")[::2] for kv in fields)
logline(f"{m_} {path} token={WHO}")

# 钩子：第 k 次 GET 这个路径之前先改世界
if m_ == "GET":
    cnt = W.setdefault("_gets", {})
    cnt[bare] = cnt.get(bare, 0) + 1
    for h in W.get("hooks", []):
        if h["path"] == bare and h["nth"] == cnt[bare]:
            r = subprocess.run(["jq", h["jq"]], input=json.dumps(W), text=True, capture_output=True, check=True)
            W = json.loads(r.stdout)
            W["_gets"] = cnt
    save()

APPLY_THEN_FAIL = False
for fl in W.get("faults", []):
    if fl["path"] == bare and fl.get("method", "GET") == m_ and fl.get("times", -1) != 0 \
            and fl.get("q", "") in query:
        if fl.get("times", -1) > 0:
            fl["times"] -= 1
            save()
        if fl.get("apply"):
            APPLY_THEN_FAIL = True
            break
        http_fail(502, "Bad Gateway")

if path == "user":
    login = W.get("logins", {}).get(WHO)
    if not login:
        http_fail(401, "Bad credentials")
    emit({"login": login})

ITEMS = W.setdefault("items", {})


def dropped(v, paths):
    for p_ in paths:
        *head, last = p_.split(".")
        d = v
        for k in head:
            d = d.get(k, {})
        d.pop(last, None)
    return v


def issue_view(n, single=False):
    x = ITEMS[str(n)]
    v = {"number": int(n), "title": f"item {n}", "state": x.get("state", "open"),
         "user": {"login": x["user"], "type": x.get("utype", "User")},
         "assignees": [{"login": a} for a in x.get("assignees", [])],
         "labels": [{"name": l} for l in x.get("labels", [])],
         "body": x.get("body", ""), "created_at": x["created_at"], "updated_at": x.get("updated_at", x["created_at"])}
    if x.get("parent"):
        v["parent_issue_url"] = x["parent"]
    if x.get("kind") == "pr":
        v["pull_request"] = {"url": f"https://api.github.com/repos/{REPO}/pulls/{n}"}
    if single:   # 只改单条读取的回答，列表照常（列表里编号对不上会变成另一条）
        v.update(x.get("patch_issue", {}))
    return dropped(v, x.get("drop_issue", []))


if m_ == "GET" and bare == f"repos/{REPO}":
    emit({"full_name": REPO})

def paged(rows):
    per, page = int(q.get("per_page", 30)), int(q.get("page", 1))
    return rows[(page - 1) * per: page * per]


if m_ == "GET" and bare == f"repos/{REPO}/labels":
    names = W.get("repo_labels")
    if names is None:
        names = sorted({l for x in ITEMS.values() for l in x.get("labels", [])})
    emit(paged([{"name": l} for l in names]))

m = re.fullmatch(rf"repos/{re.escape(REPO)}/issues/(\d+)/events", bare)
if m and m_ == "GET":
    if m.group(1) not in ITEMS:
        http_fail(404, "Not Found")
    emit(paged(sorted(W.get("events", {}).get(m.group(1), []), key=lambda e: e["id"])))

m = re.fullmatch(r"users/([^/]+)", bare)
if m and m_ == "GET":
    t = {k.lower(): (k, v) for k, v in W.get("users", {}).items()}.get(m.group(1).lower())
    if t is None:
        http_fail(404, "Not Found")
    emit({"login": t[0]} if t[1] is None else {"login": t[0], "type": t[1]})   # null = 回答里没有 type 字段

if m_ == "GET" and bare == f"repos/{REPO}/issues":
    live = [n for n, x in ITEMS.items()]
    if q.get("state") == "all" and q.get("labels") and q.get("sort") != "created":
        from urllib.parse import unquote
        lab = unquote(q["labels"])
        emit(paged([issue_view(n) for n in sorted(live, key=int)
                    if not ITEMS[n].get("deleted") and lab in ITEMS[n].get("labels", [])]))
    if q.get("sort") == "created":
        rows = sorted((int(n) for n in live), reverse=True)
        per, page = int(q.get("per_page", 30)), int(q.get("page", 1))
        emit([issue_view(n) for n in rows[(page - 1) * per: page * per]])
    lab = q.get("labels", "").replace("%2F", "/")
    rows = [issue_view(n) for n in sorted(live, key=int)
            if ITEMS[n].get("state", "open") == "open" and not ITEMS[n].get("deleted")
            and ITEMS[n].get("kind") != "pr" and (not lab or lab in ITEMS[n].get("labels", []))]
    emit(rows)

m = re.fullmatch(rf"repos/{re.escape(REPO)}/(issues|pulls)/(\d+)", bare)
if m and m_ == "GET":
    n = m.group(2)
    x = ITEMS.get(n)
    if x is None or x.get("deleted"):
        http_fail(404, "Not Found")
    if m.group(1) == "issues":
        emit(issue_view(n, single=True))
    if x.get("kind") != "pr":
        http_fail(404, "Not Found")
    emit(dropped({"number": int(n), "state": x.get("state", "open"), "merged": x.get("merged", False),
                  "body": x.get("body", ""), "user": {"login": x["user"]},
                  "head": {"ref": x.get("head_ref", ""), "sha": x.get("head_sha", "0" * 40),
                           "repo": (None if x.get("head_repo", REPO) is None
                                    else {"full_name": x.get("head_repo", REPO)})},
                  "base": {"ref": x.get("base", "main")}, **x.get("patch_pull", {})}, x.get("drop_pull", [])))

m = re.fullmatch(rf"repos/{re.escape(REPO)}/issues/(\d+)/assignees", bare)
if m and m_ == "POST":
    n = m.group(1)
    who = [kv.partition("=")[2] for kv in fields if kv.startswith("assignees[]=")]
    x = ITEMS.get(n)
    if x is None:
        http_fail(404, "Not Found")
    for w in who:
        logline(f"WRITE assign #{n} {w} token={WHO}")
        if w not in W.get("unassignable", []) and w not in x.setdefault("assignees", []):
            x["assignees"].append(w)
            W["clock"] = W.get("clock", 0) + 1   # 指派会刷新条目的更新时间
            x["updated_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(1767225600 + W["clock"]))
            if not W.get("no_assign_events"):
                eid = W.get("next_event", 1000); W["next_event"] = eid + 1
                W.setdefault("events", {}).setdefault(n, []).append(
                    {"id": eid, "event": "assigned", "assignee": {"login": w},
                     "actor": {"login": W.get("logins", {}).get(WHO, "?"), "type": "User"}})
    save()
    if APPLY_THEN_FAIL:
        http_fail(502, "Bad Gateway")
    emit(issue_view(n))

emit([] if m_ == "GET" else {})

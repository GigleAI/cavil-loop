#!/usr/bin/env python3
"""A stateful fake of the `gh api` calls cavil-loop's poller makes (GitHub#114 tests).

Invoked as `gh` (via a tiny wrapper on PATH). State lives in $FAKE_GH_DIR:

  items.json      {"<n>": {kind: issue|pr, ...GitHub fields...}}   labels are kept separately
  labels.json     {"<n>": ["label", ...]}
  events.json     {"<n>": [ {event, label:{name}, actor:{login,type}} ]}   id 按位置补（写了 "id": null 的不补）
  comments.json   {"<n>": [ {id, body, user:{login}, created_at} ]}
  now             （可选）写了就是 daemon 写入的时间（评论 / 事件 / 更新时间），不写用真实时间
  perms.json      {"<login>": "admin|write|read|none"}
  files.json      {"<pr>": [ {filename, previous_filename?, status?} ]}   PR 详情的 changed_files 默认按它算（items 里可另写，
                  "__missing__" = 缺这个字段）；raw_pulls_<n>_files 文件 = 原样当作文件列表的响应（GitHub#337）。
                  没写 status 的记录照真实 GitHub 补上（有旧路径 renamed，没有 modified）；要测缺 status 用 raw_ 文件
  checks.json     {"<sha>": {"check_runs": [...], "statuses": [...]}}
  trees.json      {"<sha>": {"<path>": <bytes> | <tree entry without name>}}  GraphQL `cavilLessons` (GitHub#811): each
                  `d<i>: object(expression: "<sha>:<dir>")` gets the entries listed under that dir (a number = a regular
                  file of that size); no entry under a dir = null. F_graphql_lessons fails it; raw_graphql_lessons = verbatim answer
  edits.json      {"<pr>": [ {editedAt, deletedAt, diff, editor?} ]}  正文修改历史，倒序（GraphQL userContentEdits；
                  查询里写 issueOrPullRequest 时 issue 的也按编号从这里取，GitHub#391）
  review_comments.json / reviews.json  {"<pr>": [...]}  PR 行内评论 / review（GitHub#391；没有 = 空）
  perms.json 里写 "__404__" = 这个账号不存在
  users.json      {"<login>": {id, type, login?} | "__404__"}  GET users/<login>（GitHub#699）；没写的账号给固定编号、类型 User，
                  login 默认就是请求的账号名（写了就原样给，测「回来的账号对不上」）
                  items 里的 assignees 原样带进 issue
  blocked_by.json {"<n>": [<n>, ...]}  原生「Blocked by」关系（GitHub#157）；"<owner/repo>#<n>" 是别的仓库的条目
  subs.json       {"<n>": [<n> | "<owner/repo>#<n>", ...]}  子项（GitHub#233）：/issues/N/sub_issues 和 sub_issues_summary
  items 里的 parent_issue_url 原样带进 issue（GitHub#233）；repos/<owner>__<repo>/ 子目录 = 另一个仓库的同一套状态
  calls.log       one line per call: "gh <argv...>"
  me              login of the token (default loop-bot)
  merge_closes    (GitHub#461) present = merging a PR closes the issues its body closes (completed) + a "closed" event

Failure injection: a file F_<key> makes matching reads fail with HTTP 502 (F403_<key>: a
permission 403, F403rl_<key>: a rate-limit 403 — GitHub#243) (key = path with
'/' -> '_', e.g. F_issues_7_events).  F_merge_<code> makes the merge endpoint fail with that code;
F_post_comment / F_post_labels / F_delete_labels make those writes fail (F_post_comment_lost: the comment
is created but the call reports failure; hook_POST_issues_<n>_comments_<k> / hook_after_POST_issues_<n>_comments_<k>
run right before / after the k-th comment on item n — GitHub#382; Flost_post_labels / Flost_delete_labels: the
label write takes effect and the caller still gets a failure — GitHub#341; Fnostatus_post_labels: the same with a
connection error and no HTTP status — GitHub#854; F504msg_post_labels: nothing added, a 504 whose message mentions
"HTTP 404"; hook_fail_<key> runs right before an injected F403rl_<key> write refusal; `-i` prints the status line
first on stdout, for errors too); F_post_label_<name> fails
adding just that label, F_post_label_noop_<name> answers success without adding it; F_user fails `gh api user`.
tokens.log records the GH_TOKEN each call ran with.
CI 失败报告（GitHub#345）用到的几样，只在对应文件 / 请求出现时才起作用：
  runs.json        {"<workflow 文件>": [ {id, created_at, status, conclusion, head_sha, head_branch, event,
                   run_attempt, html_url, display_title, attempt1?: {status, conclusion}} ]}
                   列表按 branch / event / created=A..B 筛，带 page 时按 per_page 分页；total_count 是真实条数，
                   但和真接口一样最多只给前 FAKE_GH_RUNS_CAP（默认 1000）条
  jobs.json        {"<run id>": [ {id, name, conclusion, html_url, steps:[{name, conclusion}]} ]}
  annotations.json {"<job id>": [ {annotation_level, title, message} ]}
  joblogs.json     {"<job id>": "原始日志文本"}
  commit_pulls.json {"<sha>": [<PR 编号>…]}   commits/<sha>/pulls
  repo_labels.json ["label", …]  有这个文件时，labels/<名字> 只认里面列出的（没有 = 都存在）
  FAKE_GH_TIMELINE=1 时，经本程序发的评论、加摘标签、开关 issue 按发生顺序记进 timeline.json，
  issues/<n>/timeline 按这个顺序返回（评论是 event=commented）；me_type 文件 = 当前账号的类型（默认 User）
  issues 列表带 state= / creator= 参数时按它筛（不带时照旧只给 open）
  F429_<key>：这个读返回 429（F429q_<key>：只对带 creator= 的列表请求）；F_<方法>_<key> / F403rl_<方法>_<key>：这个写失败 / 被限流
  （key 同上；摘标签的 key 不带标签名：DELETE_issues_<n>_labels）；Fpage_<key>_<页码>：只让这一页失败
Hooks: hook_<key>_<k> (a shell script) runs right before the k-th GET of that path is served;
hook_<POST|DELETE>_issues_<n>_labels_<k> runs right before the k-th label add / remove on item n,
hook_after_POST_issues_<n>_labels_<k> right after the k-th label add took effect;
used to change GitHub between the daemon's check and its re-read.
jq_<key> (GitHub#382): a jq filter applied to the answer of GET pulls/<n> / issues/<n> (drop a field, set an
unknown state word). done_POST_issues_<n>_labels_<k> appears once the k-th label add on item n is fully saved —
a test that kills the caller mid-request waits for it instead of sleeping.
"""
import json, os, subprocess, sys, time

D = os.environ["FAKE_GH_DIR"]
REPO = os.environ.get("FAKE_GH_REPO", "example/ap")


def p(name):
    return os.path.join(D, name)


def load(name, default):
    try:
        with open(p(name)) as f:
            return json.load(f)
    except FileNotFoundError:
        return default


def save(name, data):
    tmp = p(name + ".tmp")
    with open(tmp, "w") as f:
        json.dump(data, f)
    os.replace(tmp, p(name))


def now_iso():
    # 文件 now 里写了时间就用它（测「同一秒」这类按 GitHub 时间判先后的规则，GitHub#837）
    try:
        v = open(p("now")).read().strip()
        if v:
            return v
    except FileNotFoundError:
        pass
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def me():
    try:
        return open(p("me")).read().strip() or "loop-bot"
    except FileNotFoundError:
        return "loop-bot"


argv = sys.argv[1:]


def _logged(args):
    # 记的是实际发给 GitHub 的内容：`-F 键=@文件`（真 gh 读文件内容当值）记成 `-f 键=<文件内容>`。
    # GitHub#426 起大正文经临时文件传，文件名每次不同；展开后和改动前的 `-f 键=<正文>` 逐字节相同，
    # 「调用和改动前一样」的对拍比的仍是发出去的内容
    out, k = [], 0
    while k < len(args):
        a = args[k]
        if a == "-F" and k + 1 < len(args):
            key, _, v = args[k + 1].partition("=")
            if v.startswith("@") and os.path.isfile(v[1:]):
                with open(v[1:], encoding="utf-8") as fh:
                    out += ["-f", key + "=" + fh.read()]
                k += 2; continue
        out.append(a); k += 1
    return out


_log_argv = _logged(argv)
with open(p("calls.log"), "a") as f:
    f.write("gh " + " ".join(_log_argv) + "\n")
# 每次调用用的是哪把令牌（GitHub#190：daemon 的写入走写入身份），单独记一份，不改 calls.log 的格式
with open(p("tokens.log"), "a") as f:
    f.write(os.environ.get("GH_TOKEN", "") + " gh " + " ".join(_log_argv) + "\n")


def fail(msg, code=1):
    # -i / --include（GitHub#854）：和真 gh 一样，错误回复的状态行也印在 stdout 第一行。状态码取自错误文本末尾的
    # 「(HTTP NNN)」或开头的「HTTP NNN:」；连接错误一类没有状态码的不印
    if globals().get("include"):
        import re as _re
        m = _re.search(r"\(HTTP (\d{3})\)\s*$", msg) or _re.match(r"HTTP (\d{3})\b", msg)
        if m:
            sys.stdout.write("HTTP/2.0 %s Injected\n\n" % m.group(1))
    sys.stderr.write(msg + "\n")
    sys.exit(code)


def list_cmd():
    # `gh issue list` / `gh pr list`（GitHub#159 的测试才打开：FAKE_GH_LISTS=1；不开时照旧返回 []，
    # 托管测试的调用与结果不受影响）。只实现轮询用到的那几种：--state open|closed|merged、--label、
    # --search "is:closed is:unmerged …"、--limit、--jq。按编号倒序（≈ 真接口按创建时间倒序）。
    what, opts, k = argv[0], {}, 2
    while k < len(argv):
        if argv[k].startswith("--") and k + 1 < len(argv):
            opts[argv[k]] = argv[k + 1]; k += 2
        else:
            k += 1
    its, lbs = load("items.json", {}), load("labels.json", {})
    out = []
    for n in sorted(its, key=int, reverse=True):
        it = its[n]
        if it["kind"] != what:
            continue
        merged = bool(it.get("merged"))
        state = "closed" if merged else it.get("state", "open")
        want = opts.get("--state", "open")
        search = opts.get("--search", "")
        if "is:unmerged" in search:
            if not (state == "closed" and not merged):
                continue
        elif want == "merged":
            if not merged:
                continue
        elif want != state:
            continue
        ls = lbs.get(n, [])
        if "--label" in opts and opts["--label"] not in ls:
            continue
        out.append({"number": int(n), "title": it.get("title", "t"),
                    "headRefName": it.get("head", {}).get("ref", ""),
                    # 合并后交接（GitHub#656）读的几项：正文（items 里写 "body": null = 正文字段异常）、合并时间、
                    # 合并提交、目标分支、分支最新提交
                    "body": it["body"] if "body" in it else "",
                    "mergedAt": it.get("merged_at") or ("2026-01-01T00:00:00Z" if merged else None),
                    "mergeCommit": {"oid": it.get("merge_commit_sha") or "m" * 40} if merged else None,
                    "baseRefName": it.get("base", {}).get("ref", "main"),
                    "headRefOid": it.get("head", {}).get("sha", ""),
                    "headRepository": {"name": (it.get("head", {}).get("repo", {}).get("full_name") or REPO).split("/")[-1]},
                    "headRepositoryOwner": {"login": (it.get("head", {}).get("repo", {}).get("full_name") or REPO).split("/")[0]},
                    "labels": [{"name": l} for l in ls],
                    "stateReason": (it.get("state_reason") or "").upper(),
                    "updatedAt": it.get("updated_at", "2026-01-01T00:00:00Z")})
    out = out[:int(opts.get("--limit", "30"))]
    txt = json.dumps(out)
    if "--jq" in opts:
        r = subprocess.run(["jq", "-r", opts["--jq"]], input=txt, capture_output=True, text=True)
        sys.stdout.write(r.stdout)
        sys.exit(r.returncode)
    print(txt)
    sys.exit(0)


if not argv or argv[0] != "api":
    if os.environ.get("FAKE_GH_LISTS") == "1" and len(argv) > 1 and argv[0] in ("issue", "pr") \
            and argv[1] == "list":
        list_cmd()
    # gh pr list / gh issue list etc.: nothing
    print("[]")
    sys.exit(0)

method, jqexpr, paginate, slurp, path = "GET", None, False, False, None
include = False
fields = {}
labels_add = []
i = 1
while i < len(argv):
    a = argv[i]
    if a in ("-X", "--method"):
        method = argv[i + 1]; i += 2; continue
    if a == "--jq":
        jqexpr = argv[i + 1]; i += 2; continue
    if a == "--paginate":
        paginate = True; i += 1; continue
    if a == "--slurp":
        slurp = True; i += 1; continue
    if a in ("-i", "--include"):
        include = True; i += 1; continue
    if a == "--input":   # 真 gh：--input 文件 = 请求体（GitHub#610 往返记录按文件传正文）
        with open(argv[i + 1], encoding="utf-8") as fh:
            fields.update(json.load(fh))
        i += 2; continue
    if a in ("-f", "-F"):
        k, _, v = argv[i + 1].partition("=")
        if a == "-F" and v.startswith("@"):   # 真 gh：-F key=@文件 读文件内容当值（GitHub#426：大正文经文件传）
            with open(v[1:], encoding="utf-8") as fh:
                v = fh.read()
        if k == "labels[]":
            labels_add.append(v)
        else:
            fields[k] = v
        i += 2; continue
    if path is None and not a.startswith("-"):
        path = a
    i += 1

# 别的仓库（GitHub#233：跨仓库的父 issue / 前置）：$FAKE_GH_DIR/repos/<owner>__<repo>/ 存在时，
# 发往那个仓库的请求就用那个目录里的同一套状态文件（calls.log / tokens.log 仍记在主目录）
if path and path.startswith("repos/"):
    _seg = path.split("?")[0].split("/")
    if len(_seg) >= 3 and (_seg[1] + "/" + _seg[2]).lower() != REPO.lower():
        _od = os.path.join(D, "repos", _seg[1] + "__" + _seg[2])
        if os.path.isdir(_od):
            D = _od
            REPO = _seg[1] + "/" + _seg[2]

items = load("items.json", {})
labels = load("labels.json", {})


def other_items(repo):
    """另一个仓库的 (items, 目录)；没有这个仓库的目录 → ({}, None)"""
    if repo.lower() == REPO.lower():
        return items, D
    root = os.environ["FAKE_GH_DIR"]
    od = os.path.join(root, "repos", repo.replace("/", "__"))
    if repo.lower() == os.environ.get("FAKE_GH_REPO", "example/ap").lower():
        od = root
    if not os.path.isdir(od):
        return {}, None
    try:
        with open(os.path.join(od, "items.json")) as fh:
            return json.load(fh), od
    except FileNotFoundError:
        return {}, od


def sub_refs(n):
    """subs.json {"<父号>": [<子号> | "owner/repo#<子号>", ...]} → [(仓库, 子号)]"""
    out = []
    for s in load("subs.json", {}).get(str(n), []):
        if isinstance(s, str) and "#" in s:
            r, _, sn = s.partition("#")
            out.append((r, sn))
        else:
            out.append((REPO, str(s)))
    return out


def sub_state(repo, sn):
    its, _ = other_items(repo)
    it = its.get(str(sn))
    return None if it is None else it.get("state", "open")


QUERY = {}
if path and "?" in path:
    from urllib.parse import parse_qsl
    QUERY = dict(parse_qsl(path.split("?", 1)[1], keep_blank_values=True))


def paged(lst):
    """带 page 参数时按 per_page 切一页；不带时原样（--paginate 的调用方拿全部）"""
    if "page" not in QUERY:
        return lst
    size = int(QUERY.get("per_page") or 30)
    pg = int(QUERY.get("page") or 1)
    return lst[(pg - 1) * size:pg * size]


def me_type():
    try:
        return open(p("me_type")).read().strip() or "User"
    except FileNotFoundError:
        return "User"


def tl_add(n, entry):
    if os.environ.get("FAKE_GH_TIMELINE") != "1":
        return
    tl = load("timeline.json", {})
    tl.setdefault(str(n), []).append(entry)
    save("timeline.json", tl)


def key_of(path):
    return path.replace("repos/" + REPO + "/", "").replace("/", "_")


def view(n):
    it = dict(items[str(n)])
    kind = it.pop("kind")
    it["number"] = int(n)
    it["labels"] = [{"name": l} for l in labels.get(str(n), [])]
    if kind == "pr":
        it.setdefault("state", "open")
        it.setdefault("merged", False)
        # 已合并的 PR 和真接口一样总有合并提交与合并时间（夹具没写就补上；和列表里给的是同一个值）
        if it["merged"]:
            it.setdefault("merge_commit_sha", "m" * 40)
            it.setdefault("merged_at", "2026-01-01T00:00:00Z")
        # GitHub#337：PR 详情自报的改动文件数。夹具没写就按 files.json 算；写成 "__missing__" = 这个字段缺失
        if it.get("changed_files") == "__missing__":
            del it["changed_files"]
        elif "changed_files" not in it:
            it["changed_files"] = len(load("files.json", {}).get(str(n), [{"filename": "scripts/x.sh"}]))
    return kind, it


def as_issue(n):
    kind, it = view(n)
    out = {k: it[k] for k in ("number", "state", "state_reason", "labels", "title", "body", "user", "assignees", "updated_at", "created_at") if k in it}
    out.setdefault("title", "t")
    out.setdefault("updated_at", "2026-01-01T00:00:00Z")
    out["pull_request"] = {"url": "x", "merged_at": it.get("merged_at") or ("2026-01-01T00:00:00Z" if it.get("merged") else None)} if kind == "pr" else None
    out["repository_url"] = "https://api.github.com/repos/" + REPO
    if "parent_issue_url" in it:
        out["parent_issue_url"] = it["parent_issue_url"]
    refs = sub_refs(n)
    if refs:
        sts = [sub_state(r, sn) for r, sn in refs]
        out["sub_issues_summary"] = {"total": len(refs), "completed": sum(1 for s in sts if s == "closed")}
    if kind == "pr" and it.get("merged"):
        out["state"] = "closed"
    return out


def emit(data, pages=False):
    # pages: data is a list that GitHub would paginate; --slurp wraps pages in an outer array
    if pages and slurp:
        data = [data]
    txt = json.dumps(data)
    if include:
        sys.stdout.write("HTTP/2.0 200 OK\n\n")
    if jqexpr:
        r = subprocess.run(["jq", "-r", jqexpr], input=txt, capture_output=True, text=True)
        sys.stdout.write(r.stdout)
        if r.returncode:
            fail(r.stderr)
    else:
        print(txt)
    sys.exit(0)


def touch(n):
    # GitHub 上打 / 摘标签会刷新条目的 updated_at（在 cavil-loop#128 上实测）
    its = load("items.json", {})
    if str(n) in its:
        its[str(n)]["updated_at"] = now_iso()
        save("items.json", its)


def append_event(n, ev, name):
    evs = load("events.json", {})
    # 已合并 PR 上读的时候补出来的「加上」事件（见 GET …/events）只在标签挂着时出现；真 GitHub 摘掉标签后那条事件还在。
    # 摘之前先把它落进记录（同一个编号、同一个时间），摘完之后读到的事件和真接口一样
    if ev == "unlabeled":
        _it = load("items.json", {}).get(str(n), {})
        _have = any(e.get("event") == "labeled" and e.get("label", {}).get("name") == name for e in evs.get(str(n), []))
        if _it.get("kind") == "pr" and _it.get("merged") and not os.path.exists(p("nosynth_" + str(n))) and not _have:
            import zlib as _z
            evs.setdefault(str(n), []).append(
                {"id": 100 + _z.crc32(name.encode()) % 4000, "event": "labeled", "label": {"name": name},
                 "actor": {"login": "maint", "type": "User"}, "created_at": "2026-01-01T00:00:00Z"})
    # 不存 id：读的时候统一按位置补（见 GET …/events），这样夹具手写的记录和 daemon 写出来的记录
    # 编号先后与发生先后一致，和真 GitHub 一样（GitHub#382：交人的写前核对按编号认先后）
    evs.setdefault(str(n), []).append(
        {"event": ev, "label": {"name": name},
         "actor": {"login": me(), "type": me_type()}, "created_at": now_iso()})
    save("events.json", evs)
    tl_add(n, {"event": ev, "label": {"name": name}, "actor": {"login": me(), "type": me_type()},
               "created_at": now_iso()})


if path == "user":
    if os.path.exists(p("F_user")):
        fail("HTTP 502: injected failure (user)")
    emit({"login": me()})

if path == "graphql" and "cavilLessons" in fields.get("query", ""):
    # 托管合并检查读候选经验文件所在目录的 git 树（GitHub#811），见文件头 trees.json
    if os.path.exists(p("F_graphql_lessons")):
        fail("HTTP 502: injected failure (graphql lessons)")
    if os.path.exists(p("raw_graphql_lessons")):
        sys.stdout.write(open(p("raw_graphql_lessons")).read())
        sys.exit(0)
    _repo = {}
    for _k, _v in fields.items():
        if not (_k.startswith("e") and _k[1:].isdigit()):
            continue
        _sha, _, _dir = _v.partition(":")
        _ents = []
        for _path, _spec in sorted(load("trees.json", {}).get(_sha, {}).items()):
            if _path.rpartition("/")[0] != _dir:
                continue
            _e = {"mode": 33188, "type": "blob", "object": {"byteSize": _spec}} if isinstance(_spec, int) else dict(_spec)
            _e["name"] = _path.rpartition("/")[2]
            _ents.append(_e)
        _repo["d" + _k[1:]] = {"entries": _ents} if _ents else None
    emit({"data": {"repository": _repo}})

def events_cap():
    """events_cap 文件（GitHub#870）：写了 N = 真 GitHub 的「REST 事件接口只给最早的 N 条」（真值 310）；
    同时打开单类 GraphQL 时间线查询（每类同样最多 N 条），事件的 node_id 按真格式由编号编出。没有这个文件一切照旧"""
    try:
        return int(open(p("events_cap")).read().strip())
    except (FileNotFoundError, ValueError):
        return None


_NODE_PREFIX = {"labeled": "LE", "unlabeled": "UNLE", "closed": "CE", "reopened": "REE", "merged": "ME",
                "assigned": "AE", "unassigned": "UAE"}


def real_node_id(kind, eid):
    """真 GitHub 的全局编号形状：<前缀>_<base64url(msgpack [0, 仓库号, 条目号, 事件编号])>（在真响应上核对过）"""
    import base64 as _b
    b = bytes([0x94, 0x00, 0xCE]) + (1119906756).to_bytes(4, "big") + bytes([0xCF]) + (6895497077).to_bytes(8, "big") \
        + bytes([0xCF]) + int(eid).to_bytes(8, "big")
    return _NODE_PREFIX.get(kind, "X") + "_" + _b.urlsafe_b64encode(b).decode().rstrip("=")


def node_id_of(e):
    if "node_id" in e:
        return e["node_id"]
    if events_cap() is not None and isinstance(e.get("id"), int):
        return real_node_id(e.get("event"), e["id"])
    if e.get("event") == "closed":
        return "CE_%s" % e["id"]
    return None


def rest_events(n):
    """条目 n 的全部事件（REST 形状，没截断）"""
    # 真接口的每个事件都带递增的 id；夹具没写 id 的按位置补上（写了 "id": null 的原样保留，测「缺编号」）
    evl = [dict(e) for e in load("events.json", {}).get(n, [])]
    # 和真 GitHub 一样：挂着的每个标签都有一条「加上」它的事件，合并的 PR 有一条 merged 事件（GitHub#656）。夹具没写的
    # 在这里补：补的「加上」排在最前（时间 2026-01-01），补的 merged 按合并时间插在对应位置。放了 nosynth_<n> 文件的
    # 条目不补（测「事件缺失」）
    # 记下的事件先按位置编号（和以前一样），补出来的事件用按标签名算的固定编号：标签集合变了编号也不会挪
    for i, e in enumerate(evl):
        if "id" not in e:
            e["id"] = 5000 + i
    _it = items.get(n, {})
    # 只给已合并的 PR 补（issue 和打开的 PR 照旧：别的测试靠「挂着却没有事件」测判不了）
    if _it.get("kind") == "pr" and _it.get("merged") and not os.path.exists(p("nosynth_" + n)):
        _have = {e.get("label", {}).get("name") for e in evl if e.get("event") == "labeled"}
        import zlib as _z
        _syn = [{"id": 100 + _z.crc32(l.encode()) % 4000, "event": "labeled", "label": {"name": l},
                 "actor": {"login": "maint", "type": "User"}, "created_at": "2026-01-01T00:00:00Z"}
                for l in labels.get(n, []) if l not in _have]
        evl = _syn + evl
        if not any(e.get("event") == "merged" for e in evl):
            _mt = _it.get("merged_at") or "2026-01-01T00:00:00Z"
            _k = len(evl)
            for _j, _e in enumerate(evl):
                if (_e.get("created_at") or "") > _mt:
                    _k = _j; break
            evl.insert(_k, {"id": 4999, "event": "merged", "actor": {"login": "maint", "type": "User"}, "created_at": _mt})
    for i, e in enumerate(evl):
        if "id" not in e:
            e["id"] = 5000 + i
        if "node_id" not in e and node_id_of(e):
            e["node_id"] = node_id_of(e)
    return evl


if path == "graphql" and "timelineItems(itemTypes:[" in fields.get("query", ""):
    # 单类时间线（GitHub#870 item_events.py）：events_cap 打开时才有。事件取自 rest_events（和 REST 同一份），
    # 每类最多 events_cap 条，每页 100 条，游标是偏移量。F_graphql_timeline 让这类读取失败；
    # gql_drop_<n> 文件里的编号（每行一个）不出现在回答里，gql_patch_<n> 文件 = {编号: 要改的字段}（测「两边不一致」）
    import re as _re
    if os.path.exists(p("F_graphql_timeline")) or events_cap() is None:
        fail("HTTP 502: injected failure (graphql timeline)")
    q = fields["query"]
    kind = {"LABELED_EVENT": "labeled", "UNLABELED_EVENT": "unlabeled", "CLOSED_EVENT": "closed",
            "REOPENED_EVENT": "reopened", "MERGED_EVENT": "merged", "ASSIGNED_EVENT": "assigned",
            "UNASSIGNED_EVENT": "unassigned"}[_re.search(r"itemTypes:\[(\w+)\]", q).group(1)]
    n = str(fields.get("number"))
    if n not in items:
        emit({"data": {"repository": {"issueOrPullRequest": None}}})
    typ = "PullRequest" if items[n]["kind"] == "pr" else "Issue"
    if typ == "Issue" and kind == "merged":
        emit({"data": {"repository": {"issueOrPullRequest": {"__typename": "Issue"}}}})
    def _drops():
        try:
            return {int(x) for x in open(p("gql_drop_" + n)).read().split()}
        except FileNotFoundError:
            return set()
    patch = load("gql_patch_" + n, {})
    def _acct(a):
        if not a:
            return None
        lg, t = a.get("login", ""), a.get("type", "User")
        return {"__typename": t, "login": lg[:-5] if t == "Bot" and lg.endswith("[bot]") else lg}
    nodes = []
    for e in rest_events(n):
        if e.get("event") != kind or e.get("id") in _drops():
            continue
        nd = {"id": node_id_of(e), "createdAt": e.get("created_at"), "actor": _acct(e.get("actor"))}
        if kind in ("labeled", "unlabeled"):
            nd["label"] = {"name": (e.get("label") or {}).get("name")}
        if kind == "closed":
            nd["closer"] = ({"__typename": "Commit", "oid": e["commit_id"]} if e.get("commit_id") else e.get("closer"))
        if kind == "merged":
            nd["commit"] = {"oid": e.get("commit_id")}
        if kind in ("assigned", "unassigned"):
            nd["assignee"] = _acct(e.get("assignee"))
            nd["actor"] = _acct(e.get("assigner") or e.get("actor"))
        nd.update(patch.get(str(e.get("id")), {}))
        nodes.append(nd)
    nodes = nodes[:events_cap()]
    off = int(fields.get("after") or 0)
    page = nodes[off:off + 100]
    more = off + 100 < len(nodes)
    emit({"data": {"repository": {"issueOrPullRequest": {"__typename": typ, "timelineItems": {
        "pageInfo": {"hasNextPage": more, "endCursor": str(off + 100) if more else None}, "nodes": page}}}}})

if path == "graphql" and "ClosedEvent" in fields.get("query", ""):
    # 关闭事件是谁关的（GitHub#656）：node(id) → ClosedEvent.closer。events.json 里事件的 "closer" 原样给出
    # （{"__typename": "PullRequest"} / {"__typename": "Commit"} / 没写 = null，即人亲手关）；节点号是 REST 事件的
    # node_id（没写的按 "CE_<id>" 补，和 GET …/events 补的 id 一致）。F_graphql_closer 让这类读取失败
    if os.path.exists(p("F_graphql_closer")):
        fail("HTTP 502: injected failure (graphql closer)")
    nid = fields.get("id", "")
    found = None
    for _n, _evl in load("events.json", {}).items():
        for _i, _e in enumerate(_evl):
            _e = dict(_e); _e.setdefault("id", 5000 + _i)
            if node_id_of(_e) == nid and _e.get("event") == "closed":
                found = _e
    if found is None:
        emit({"data": {"node": None}})
    # "closer_shape": "missing" = 回答里缺 closer 字段；"notype" = closer 是对象却没有类型名（测「回答不完整」）
    shape = found.get("closer_shape")
    if shape == "missing":
        emit({"data": {"node": {"__typename": "ClosedEvent"}}})
    if shape == "notype":
        emit({"data": {"node": {"__typename": "ClosedEvent", "closer": {}}}})
    emit({"data": {"node": {"__typename": "ClosedEvent", "closer": found.get("closer")}}})

if path == "graphql":
    # PR 正文的修改历史（GitHub#142）：edits.json {"<pr>": [ {editedAt, deletedAt, diff}, ... ]}，按时间倒序，
    # 和真接口一样；没有这一项 = 正文从没改过（历史为空）。F_graphql / F_graphql_<pr> 让读取失败；
    # FAKE_GH_EDIT_PAGE 控制每页几条（测分页）；F_graphql_nocursor_<pr> 让还有下一页时不给游标。
    n = fields.get("number", "")
    if os.path.exists(p("F_graphql")) or os.path.exists(p("F_graphql_" + n)):
        fail("HTTP 502: injected failure (graphql)")
    cnt_file = p("count_graphql_" + n)
    c = int(open(cnt_file).read()) + 1 if os.path.exists(cnt_file) else 1
    open(cnt_file, "w").write(str(c))
    hook = p("hook_graphql_%s_%d" % (n, c))
    if os.path.exists(hook):
        subprocess.run(["bash", hook], check=False, stdin=subprocess.DEVNULL, timeout=30)
    edits = load("edits.json", {}).get(n, [])
    size = int(os.environ.get("FAKE_GH_EDIT_PAGE", "100"))
    start = int(fields.get("after") or 0)
    nodes = edits[start:start + size]
    more = start + size < len(edits)
    cursor = str(start + size) if more and not os.path.exists(p("F_graphql_nocursor_" + n)) else None
    # GitHub#391：外部内容保护按 issueOrPullRequest 读（issue 和 PR 的正文都要），节点里带 editor
    where = "issueOrPullRequest" if "issueOrPullRequest" in fields.get("query", "") else "pullRequest"
    emit({"data": {"repository": {where: {"userContentEdits": {
        "pageInfo": {"hasNextPage": more, "endCursor": cursor}, "nodes": nodes}}}}})

if path and path.startswith("users/") and method == "GET":
    # 账号信息（GitHub#699，提交署名要账号的数字编号）：users.json {"<login>": {id, type}}；没写的账号按名字
    # 算一个固定编号、类型 User；"__404__" = 账号不存在。F_users_<login> 让这一次读取失败
    _lg = path.split("/")[1].split("?")[0]
    if os.path.exists(p("F_users_" + _lg)):
        fail("HTTP 502: injected failure (users/" + _lg + ")")
    _u = load("users.json", {}).get(_lg)
    if _u == "__404__":
        fail("gh: Not Found (HTTP 404)")
    import zlib as _z
    _u = dict(_u or {})
    _u.setdefault("id", 100000 + _z.crc32(_lg.encode()) % 900000)
    _u.setdefault("type", "User")
    _u.setdefault("login", _lg)
    emit(_u)

if path is None or not path.startswith("repos/" + REPO):
    emit([])

rel = path[len("repos/" + REPO):].lstrip("/").split("?")[0]
parts = rel.split("/") if rel else []
key = key_of(path.split("?")[0])

if method == "GET":
    if os.path.exists(p("F_" + key)):
        fail("HTTP 502: injected failure (" + key + ")")
    # GitHub#243：F403_<key> = 无权读（不是限流）；F403rl_<key> = 限流的 403
    if os.path.exists(p("F403_" + key)):
        fail("gh: Resource not accessible by personal access token (HTTP 403)")
    if os.path.exists(p("F403rl_" + key)):
        fail("gh: API rate limit exceeded for user ID 1. (HTTP 403)")
    if os.path.exists(p("F429_" + key)):
        fail("gh: Too Many Requests (HTTP 429)")
    # F429q_<key>：只让带 creator= 的那种列表请求返回 429（主轮询自己的快照请求不带，不受影响）
    if "creator" in QUERY and os.path.exists(p("F429q_" + key)):
        fail("gh: Too Many Requests (HTTP 429)")
    if "page" in QUERY and os.path.exists(p("Fpage_%s_%s" % (key, QUERY["page"]))):
        fail("HTTP 502: injected failure (%s page %s)" % (key, QUERY["page"]))
    cnt_file = p("count_" + key)
    c = int(open(cnt_file).read()) + 1 if os.path.exists(cnt_file) else 1
    open(cnt_file, "w").write(str(c))
    hook = p("hook_%s_%d" % (key, c))
    if os.path.exists(hook):
        subprocess.run(["bash", hook], check=False, stdin=subprocess.DEVNULL, timeout=30)
        items = load("items.json", {})
        labels = load("labels.json", {})

    if parts == ["issues"] and ("state" in QUERY or "creator" in QUERY):
        want = QUERY.get("state", "open")
        # labels=：只有测试放了 filter_labels 文件时才按它筛（GitHub#569；不放时照旧不筛，别的测试不受影响）
        want_labels = [l for l in QUERY.get("labels", "").split(",") if l] if os.path.exists(p("filter_labels")) else []
        out = []
        for n in sorted(items, key=int):
            a = as_issue(n)
            if want != "all" and a["state"] != want:
                continue
            if want_labels and not all(l in [x["name"] for x in a.get("labels", [])] for l in want_labels):
                continue
            if "creator" in QUERY and (a.get("user") or {}).get("login") != QUERY["creator"]:
                continue
            out.append(a)
        emit(paged(out), pages=True)
    if parts == ["issues"]:
        emit([as_issue(n) for n in sorted(items, key=int)
              if as_issue(n)["state"] == "open"], pages=True)
    # ── CI 失败报告（GitHub#345）──
    if len(parts) == 4 and parts[:2] == ["actions", "workflows"] and parts[3] == "runs":
        runs = load("runs.json", {}).get(parts[2])
        if runs is None:
            fail("HTTP 404: Not Found")
        lo, _, hi = QUERY.get("created", "").partition("..")
        sel = [r for r in runs
               if (not QUERY.get("branch") or r.get("head_branch") == QUERY["branch"])
               and (not QUERY.get("event") or r.get("event") == QUERY["event"])
               and (not lo or r["created_at"] >= lo) and (not hi or r["created_at"] <= hi)]
        sel.sort(key=lambda r: (r["created_at"], r["id"]), reverse=True)
        cap = int(os.environ.get("FAKE_GH_RUNS_CAP", "1000"))
        emit({"total_count": len(sel), "workflow_runs": paged(sel[:cap])})
    if len(parts) >= 3 and parts[:2] == ["actions", "runs"]:
        run = None
        for rs in load("runs.json", {}).values():
            for r in rs:
                if str(r["id"]) == parts[2]:
                    run = dict(r)
        if run is None:
            fail("HTTP 404: Not Found")
        if len(parts) == 3:
            run.pop("attempt1", None)
            emit(run)
        if len(parts) == 5 and parts[3] == "attempts":
            if parts[4] == "1":
                run.update(run.pop("attempt1", None) or {})
                run["run_attempt"] = 1
            run.pop("attempt1", None)
            emit(run)
        if len(parts) == 6 and parts[3] == "attempts" and parts[5] == "jobs":
            jobs = load("jobs.json", {}).get(parts[2], [])
            emit({"total_count": len(jobs), "jobs": paged(jobs)})
    if len(parts) == 3 and parts[0] == "check-runs" and parts[2] == "annotations":
        emit(paged(load("annotations.json", {}).get(parts[1], [])), pages=True)
    if len(parts) == 4 and parts[:2] == ["actions", "jobs"] and parts[3] == "logs":
        txt = load("joblogs.json", {}).get(parts[2])
        if txt is None:
            fail("HTTP 404: Not Found")
        sys.stdout.write(txt)
        sys.exit(0)
    if not parts:
        # 仓库本身（GitHub#461 读默认分支）：default_branch 文件写别的分支名，没有 = main
        _db = open(p("default_branch")).read().strip() if os.path.exists(p("default_branch")) else "main"
        emit({"full_name": REPO, "default_branch": _db})
    if len(parts) == 3 and parts[0] == "commits" and parts[2] == "pulls":
        out = []
        for n in load("commit_pulls.json", {}).get(parts[1], []):
            kind, it = view(n)
            it.setdefault("merge_commit_sha", parts[1])
            it.setdefault("merged_at", "2026-01-01T00:00:00Z" if it.get("merged") else None)
            out.append(it)
        emit(paged(out), pages=True)
    # 仓库的标签列表（GitHub#569）：label_ids.json {"名字": 编号}；没有这个文件时照旧落到末尾的空列表
    if parts == ["labels"] and os.path.exists(p("label_ids.json")):
        emit(paged([{"id": i, "name": nm} for nm, i in sorted(load("label_ids.json", {}).items(), key=lambda x: x[1])]), pages=True)
    if len(parts) == 2 and parts[0] == "labels":
        from urllib.parse import unquote as _unq
        known = load("repo_labels.json", None)
        if known is not None and _unq(parts[1]) not in known:
            fail("gh: Not Found (HTTP 404)")
        emit({"name": _unq(parts[1])})
    if len(parts) == 3 and parts[0] == "issues" and parts[2] == "timeline":
        cm = {c["id"]: c for c in load("comments.json", {}).get(parts[1], [])}
        out = []
        for e in load("timeline.json", {}).get(parts[1], []):
            if e.get("event") == "commented":
                c = cm.get(e["id"])
                if c:
                    out.append({"event": "commented", "id": c["id"], "body": c["body"], "user": c["user"],
                                "actor": c["user"], "created_at": c["created_at"]})
            else:
                out.append(e)
        emit(paged(out), pages=True)
    if parts == ["pulls"]:
        out = []
        for n in sorted(items, key=int):
            kind, it = view(n)
            if kind == "pr" and it.get("state") == "open" and not it.get("merged"):
                # head=<owner>:<分支>（GitHub#610）：只给这个分支的 PR
                if "head" in QUERY and QUERY["head"].split(":", 1)[-1] != it.get("head", {}).get("ref", ""):
                    continue
                out.append(it)
        emit(out, pages=True)
    # GitHub#382：jq_<key> 文件里的 jq 表达式套在这次 PR / issue 详情的响应上（删字段、改成不认识的状态词），
    # 模拟「读到了、但响应不完整」
    def shaped(data):
        f = p("jq_" + key)
        if not os.path.exists(f):
            return data
        r = subprocess.run(["jq", "-c", open(f).read()], input=json.dumps(data), capture_output=True, text=True)
        return json.loads(r.stdout)
    if len(parts) == 2 and parts[0] == "pulls":
        if parts[1] not in items or items[parts[1]]["kind"] != "pr":
            fail("HTTP 404: Not Found")
        emit(shaped(view(parts[1])[1]))
    if len(parts) == 2 and parts[0] == "issues":
        if parts[1] not in items:
            fail("HTTP 404: Not Found")
        emit(shaped(as_issue(parts[1])))
    if len(parts) == 3 and parts[0] == "issues" and parts[2] == "events":
        evl = rest_events(parts[1])
        if events_cap() is not None:
            evl = evl[:events_cap()]
        emit(evl, pages=True)
    if len(parts) == 3 and parts[0] == "issues" and parts[2] == "comments":
        emit(paged(load("comments.json", {}).get(parts[1], [])), pages=True)
    if len(parts) == 3 and parts[0] == "issues" and parts[2] == "sub_issues":
        out = []
        for r, sn in sub_refs(parts[1]):
            st = sub_state(r, sn)
            if st is not None:
                out.append({"number": int(sn), "state": st, "repository_url": "https://api.github.com/repos/" + r})
        emit(out, pages=True)
    if len(parts) == 3 and parts[0] == "issues" and parts[2] == "parent":
        url = (items.get(parts[1]) or {}).get("parent_issue_url")
        if not url:
            fail("HTTP 404: Not Found")
        seg = url.split("/")
        emit({"number": int(seg[-1]), "repository_url": "/".join(seg[:-2])})
    if len(parts) == 4 and parts[0] == "issues" and parts[2] == "dependencies" and parts[3] == "blocked_by":
        out = []
        for b in load("blocked_by.json", {}).get(parts[1], []):
            if isinstance(b, str) and "#" in b:
                other, _, bn = b.partition("#")
                out.append({"number": int(bn), "state": "open", "html_url": "https://github.com/%s/issues/%s" % (other, bn),
                            "repository_url": "https://api.github.com/repos/" + other})
            elif str(b) in items:
                out.append(as_issue(b))
        emit(out, pages=True)
    if len(parts) == 3 and parts[0] == "pulls" and parts[2] == "files":
        # GitHub#337：raw_pulls_<n>_files 里的内容原样当作这次响应（缺页、坏形状、不是 JSON）
        if os.path.exists(p("raw_" + key)):
            sys.stdout.write(open(p("raw_" + key)).read())
            sys.exit(0)
        _fs = load("files.json", {}).get(parts[1], [{"filename": "scripts/x.sh"}])
        # 真实 GitHub 每条都带 status（GitHub#849）：夹具省略时照它补，记录本身不改
        _fs = [dict(r, status=("renamed" if r.get("previous_filename") else "modified"))
               if isinstance(r, dict) and "status" not in r else r for r in _fs]
        emit(_fs, pages=True)
    if len(parts) == 3 and parts[0] == "pulls" and parts[2] in ("comments", "reviews"):
        # GitHub#391：review_comments.json（行内评论）/ reviews.json，{"<pr>": [...]}；没有 = 空
        emit(load(("review_comments" if parts[2] == "comments" else "reviews") + ".json", {}).get(parts[1], []), pages=True)
    if len(parts) == 3 and parts[0] == "collaborators" and parts[2] == "permission":
        perm = load("perms.json", {}).get(parts[1], "read")
        if perm == "__404__":   # GitHub#391：账号不存在（已删除）
            fail("gh: %s is not a user (HTTP 404)" % parts[1])
        emit({"permission": perm, "user": {"login": parts[1]}})
    if len(parts) == 3 and parts[0] == "commits" and parts[2] == "check-runs":
        c = load("checks.json", {}).get(parts[1], {})
        runs = c.get("check_runs", [])
        emit({"total_count": len(runs), "check_runs": runs}, pages=True)
    if len(parts) == 3 and parts[0] == "commits" and parts[2] == "status":
        c = load("checks.json", {}).get(parts[1], {})
        emit({"state": "success", "statuses": c.get("statuses", [])})
    emit([], pages=True)

# 写请求的失败 / 限流注入（GitHub#345）：F_<方法>_<key>、F403rl_<方法>_<key>；摘标签的 key 不带标签名
if method != "GET":
    _wkey = method + "_" + ("_".join(key.split("_")[:3]) if method == "DELETE" and len(parts) == 4 else key)
    if os.path.exists(p("F403rl_" + _wkey)):
        # hook_fail_<key>：这次注入的拒绝发出之前运行（GitHub#854：让紧接着的读回变得不完整）
        if os.path.exists(p("hook_fail_" + _wkey)):
            subprocess.run(["bash", p("hook_fail_" + _wkey)], check=False, stdin=subprocess.DEVNULL, timeout=30)
        fail("gh: You have exceeded a secondary rate limit. (HTTP 403)")
    if os.path.exists(p("F_" + _wkey)):
        fail("HTTP 500: injected write failure (" + _wkey + ")")

# 给仓库里的标签改名（GitHub#569）：PATCH labels/<名字> new_name=…，挂着它的条目跟着换名字。
# F_patch_label：422 拒绝（没改）；Fhold_patch_label：没回音、也没生效——请求记进 held_patch.json，测试之后
# 用 release_held() 再让它生效（模拟迟到）；Flost_patch_label：生效了但回音丢了。
def label_rename_apply(old, new):
    ids = load("label_ids.json", {})
    if old not in ids:
        return False
    if any(n.lower() == new.lower() and n != old for n in ids):
        return False
    ids[new] = ids.pop(old)
    save("label_ids.json", ids)
    lb = load("labels.json", {})
    for n in lb:
        lb[n] = [new if l == old else l for l in lb[n]]
    save("labels.json", lb)
    return True


if method == "PATCH" and len(parts) == 2 and parts[0] == "labels" and os.path.exists(p("label_ids.json")):
    from urllib.parse import unquote as _unq
    old, new = _unq(parts[1]), fields.get("new_name", "")
    if os.path.exists(p("F_patch_label")):
        fail("gh: Validation Failed (HTTP 422)")
    if os.path.exists(p("Fhold_patch_label")):
        held = load("held_patch.json", [])
        held.append({"from": old, "to": new})
        save("held_patch.json", held)
        fail("error connecting to api.github.com: context deadline exceeded")
    ids = load("label_ids.json", {})
    if old not in ids:
        fail("gh: Not Found (HTTP 404)")
    if not label_rename_apply(old, new):
        fail("gh: Validation Failed (HTTP 422)")
    if os.path.exists(p("Flost_patch_label")):
        fail("HTTP 502: injected lost response (label renamed)")
    emit({"id": ids[old], "name": new})

# 开 issue / 改 issue 状态（GitHub#289：配置提示 issue）。F_post_issue / F_patch_issue 让这两种写失败。
if method == "POST" and parts == ["issues"]:
    if os.path.exists(p("F_post_issue")):
        fail("HTTP 500: injected issue create failure")
    n = str(max([int(k) for k in items] + [0]) + 1)
    items[n] = {"kind": "issue", "state": "open", "state_reason": None, "title": fields.get("title", ""),
                "body": fields.get("body", ""), "user": {"login": me()}, "updated_at": now_iso(),
                "created_at": now_iso()}
    save("items.json", items)
    labels[n] = list(labels_add)
    save("labels.json", labels)
    emit({"number": int(n), "html_url": "https://github.com/%s/issues/%s" % (REPO, n)})

if method == "PATCH" and len(parts) == 2 and parts[0] == "issues":
    if os.path.exists(p("F_patch_issue")):
        fail("HTTP 500: injected issue update failure")
    if parts[1] not in items:
        fail("HTTP 404: Not Found")
    _was = items[parts[1]].get("state", "open")
    for k in ("state", "state_reason", "title", "body"):
        if k in fields:
            items[parts[1]][k] = fields[k]
    if fields.get("state") == "open" and os.environ.get("FAKE_GH_TIMELINE") == "1":
        items[parts[1]]["state_reason"] = "reopened"
    if "state" in fields and fields["state"] != _was:
        tl_add(parts[1], {"event": "closed" if fields["state"] == "closed" else "reopened",
                          "actor": {"login": me(), "type": me_type()}, "created_at": now_iso()})
    items[parts[1]]["updated_at"] = now_iso()
    save("items.json", items)
    emit(as_issue(parts[1]))

# 写之前的 hook（GitHub#233）：hook_<方法>_issues_<n>_labels_<k> 在对这个条目第 k 次加 / 摘标签之前运行，
# 用来模拟「上一个写请求已经完成、下一个还没发出时，人改了 GitHub」
if method in ("POST", "DELETE") and len(parts) >= 3 and parts[0] == "issues" and parts[2] == "labels":
    _wk = "%s_issues_%s_labels" % (method, parts[1])
    _wc = p("count_" + _wk)
    _c = int(open(_wc).read()) + 1 if os.path.exists(_wc) else 1
    open(_wc, "w").write(str(_c))
    _wh = p("hook_%s_%d" % (_wk, _c))
    if os.path.exists(_wh):
        subprocess.run(["bash", _wh], check=False, stdin=subprocess.DEVNULL, timeout=30)
        items = load("items.json", {})
        labels = load("labels.json", {})

if method == "POST" and len(parts) == 3 and parts[0] == "issues" and parts[2] == "comments":
    if os.path.exists(p("F_post_comment")):
        fail("HTTP 500: injected comment failure")
    # GitHub#382：hook_POST_issues_<n>_comments_<k> 在这个条目第 k 次发评论之前运行，hook_after_POST_issues_<n>_comments_<k>
    # 在它已经生效之后运行；F_post_comment_lost = 评论已经发上去了、却向调用方报失败（响应丢了）
    _ck = "POST_issues_%s_comments" % parts[1]
    _cc = p("count_" + _ck)
    _c = int(open(_cc).read()) + 1 if os.path.exists(_cc) else 1
    open(_cc, "w").write(str(_c))
    _ch = p("hook_%s_%d" % (_ck, _c))
    if os.path.exists(_ch):
        subprocess.run(["bash", _ch], check=False, stdin=subprocess.DEVNULL, timeout=30)
    cm = load("comments.json", {})
    lst = cm.setdefault(parts[1], [])
    lst.append({"id": 1000 + sum(len(v) for v in cm.values()), "body": fields.get("body", ""),
                "user": {"login": me()}, "author_association": "COLLABORATOR", "created_at": now_iso()})
    save("comments.json", cm)
    tl_add(parts[1], {"event": "commented", "id": lst[-1]["id"]})
    _ah = p("hook_after_%s_%d" % (_ck, _c))
    if os.path.exists(_ah):
        subprocess.run(["bash", _ah], check=False, stdin=subprocess.DEVNULL, timeout=30)
    if os.path.exists(p("F_post_comment_lost")):
        fail("HTTP 502: injected: comment was created but the response was lost")
    emit({"id": lst[-1]["id"], "html_url": "https://github.com/%s/issues/%s#issuecomment-%s" % (REPO, parts[1], lst[-1]["id"])})

# 改一条评论的正文（GitHub#610 往返记录）：PATCH issues/comments/<id>。
# F_patch_comment = 明确失败、没改；F_patch_comment_lost = 已经改了、却向调用方报失败（响应丢了）；
# hook_PATCH_comment_<k> 在第 k 次改评论之前运行（模拟「核对通过之后、请求生效之前」GitHub 上有了变化）
if method == "PATCH" and len(parts) == 3 and parts[0] == "issues" and parts[1] == "comments":
    _pc = p("count_PATCH_comment")
    _k = int(open(_pc).read()) + 1 if os.path.exists(_pc) else 1
    open(_pc, "w").write(str(_k))
    _ph = p("hook_PATCH_comment_%d" % _k)
    if os.path.exists(_ph):
        subprocess.run(["bash", _ph], check=False, stdin=subprocess.DEVNULL, timeout=30)
    if os.path.exists(p("F_patch_comment")):
        fail("HTTP 500: injected comment edit failure")
    cm = load("comments.json", {})
    hit = None
    for n_, lst in cm.items():
        for c in lst:
            if str(c["id"]) == parts[2]:
                hit = (n_, c)
    if hit is None:
        fail("HTTP 404: Not Found")
    hit[1]["body"] = fields.get("body", "")
    hit[1]["updated_at"] = now_iso()
    save("comments.json", cm)
    if os.path.exists(p("F_patch_comment_lost")):
        fail("HTTP 502: injected: comment was edited but the response was lost")
    emit({"id": hit[1]["id"], "html_url": "https://github.com/%s/issues/%s#issuecomment-%s" % (REPO, hit[0], hit[1]["id"])})

if method == "POST" and len(parts) == 3 and parts[0] == "issues" and parts[2] == "labels":
    if os.path.exists(p("F_post_labels")):
        fail("HTTP 500: injected label failure")
    # F504msg_post_labels：没加上，回 504，错误正文里却提到 HTTP 404（GitHub#854：只能按状态行判断）
    if os.path.exists(p("F504msg_post_labels")):
        fail("gh: upstream described HTTP 404 (HTTP 504)")
    cur = labels.setdefault(parts[1], [])
    for l in labels_add:
        # F_post_label_<标签> 只让加这一个标签失败；F_post_label_noop_<标签> 返回成功却没加上（GitHub#190）
        if os.path.exists(p("F_post_label_" + l)):
            fail("HTTP 500: injected label failure (" + l + ")")
        if os.path.exists(p("F_post_label_noop_" + l)):
            continue
        if l not in cur:
            cur.append(l)
            append_event(parts[1], "labeled", l)
    save("labels.json", labels)
    touch(parts[1])
    # 这次写入已经全部落盘的记号（GitHub#382）：调用方被杀掉之后请求还在这里继续跑，测试等这个文件出现再看结果
    open(p("done_%s_%d" % (_wk, _c)), "w").write("1")
    # hook_after_POST_issues_<n>_labels_<k>：第 k 次加标签已经生效之后运行（GitHub#233）
    _ah = p("hook_after_POST_issues_%s_labels_%d" % (parts[1], _c))
    if os.path.exists(_ah):
        subprocess.run(["bash", _ah], check=False, stdin=subprocess.DEVNULL, timeout=30)
        cur = load("labels.json", {}).get(parts[1], [])
    if os.path.exists(p("Flost_post_labels")):
        fail("HTTP 502: injected lost response (labels were added)")
    # Fnostatus_post_labels：已经加上了、调用方却只拿到连接错误，没有状态码（GitHub#854）
    if os.path.exists(p("Fnostatus_post_labels")):
        fail("error connecting to api.github.com: context deadline exceeded")
    emit([{"name": l} for l in cur])

if method == "DELETE" and len(parts) == 4 and parts[0] == "issues" and parts[2] == "labels":
    from urllib.parse import unquote
    if os.path.exists(p("F_delete_labels")):
        fail("HTTP 500: injected label delete failure")
    name = unquote(parts[3])
    cur = labels.get(parts[1], [])
    if name not in cur:
        fail("HTTP 404: Label does not exist")
    cur.remove(name)
    labels[parts[1]] = cur
    save("labels.json", labels)
    append_event(parts[1], "unlabeled", name)
    touch(parts[1])
    if os.path.exists(p("Flost_delete_labels")):
        fail("HTTP 502: injected lost response (label was removed)")
    emit({})

if method == "PUT" and len(parts) == 3 and parts[0] == "pulls" and parts[2] == "merge":
    for code in ("405", "409", "403", "502"):
        if os.path.exists(p("F_merge_" + code)):
            fail("gh: Pull Request is not mergeable (HTTP %s)" % code)
    it = items[parts[1]]
    if fields.get("sha") and fields["sha"] != it.get("head", {}).get("sha"):
        fail("gh: Head branch was modified. Review and try the merge again. (HTTP 409)")
    it["merged"] = True
    it["state"] = "closed"
    it.setdefault("merged_at", now_iso())
    it.setdefault("merge_commit_sha", "m" * 40)
    save("items.json", items)
    _pe = load("events.json", {})
    _pe.setdefault(parts[1], []).append({"event": "merged", "actor": {"login": me(), "type": me_type()}, "created_at": now_iso()})
    save("events.json", _pe)
    # merge_closes 文件存在时（GitHub#461）：和真 GitHub 合进默认分支一样，正文里关闭关键词指向的本仓库 issue
    # 随合并关掉（state_reason = completed），并记一条 closed 事件。没有这个文件时照旧不动 issue
    if os.path.exists(p("merge_closes")):
        import re as _re
        _evs = load("events.json", {})
        for _m in _re.finditer(r"(?i)\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+#(\d+)", it.get("body") or ""):
            _n = _m.group(1)
            if _n in items and items[_n].get("kind") == "issue" and items[_n].get("state", "open") != "closed":
                items[_n]["state"] = "closed"
                items[_n]["state_reason"] = "completed"
                _evs.setdefault(_n, []).append({"event": "closed", "actor": {"login": me(), "type": me_type()},
                                                "commit_id": None, "closer": {"__typename": "PullRequest"},
                                                "created_at": now_iso()})
        save("items.json", items)
        save("events.json", _evs)
    # hook_after_PUT_pulls_<n>_merge（GitHub#656）：合并成功之后、响应返回之前运行——测试用它在「合并」和「同一轮里
    # 接着做的合并后交接」之间插一步（例如让交接这一轮读不到 issue）
    _mh = p("hook_after_PUT_pulls_%s_merge" % parts[1])
    if os.path.exists(_mh):
        subprocess.run(["bash", _mh], check=False, stdin=subprocess.DEVNULL, timeout=30)
    emit({"merged": True, "sha": "m" * 40})

emit({})

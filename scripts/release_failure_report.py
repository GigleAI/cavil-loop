#!/usr/bin/env python3
"""A workflow run failed → open an issue, or comment on the open one of the same kind (GitHub#285).

Two kinds of run report through here, each into its own issue (REPORT_KIND, GitHub#628):
  release            the `report failure` job of .github/workflows/release.yml (scheduled, tag push,
                     manual release, manual gate-only)
  client-nightly     the `report failure` job of .github/workflows/client.yml, the nightly
                     development build of the desktop client (GitHub#628)
The kinds differ only in the marker, the title and the wording; finding, re-reading and writing are
the same code. It only ever does one of two writes, and never touches an existing issue's labels:

  find     list this repo's open issues created by the CI account (`github-actions[bot]`) whose body
           carries MARKER; page by page, every item checked for the fields the judgement uses.
           Any page that fails or any item missing a field → "don't know": no write, exit 1.
  create   (0 found) read whether the dispatch label exists (404 → create without it, exit 1, so
           GitHub does not invent a same-named label; any other failure → no write), find again
           right before writing (still 0 → create, ≥1 → comment), one create request carrying
           title, body and the label; then read the issue back: label missing / unreadable → exit 1
           and say so ("issue #N created, dispatch label not on it"). Never patched up afterwards.
  comment  (≥1 found) the lowest number; re-read it right before writing and compare repository,
           number, open, creator, marker. Mismatch → find once more and go by that; still a
           mismatch → no write, exit 1. Its labels are neither read for the decision nor written.

All GitHub access goes through `gh api` (REST) with the job's token.

Input (environment):
  GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT (default 1), GITHUB_SERVER_URL,
  GITHUB_SHA, GITHUB_REF_NAME   as Actions sets them
  REPORT_KIND    release (default) or client-nightly; anything else → no write, exit 1
  EVENT          github.event_name
  GATE_ONLY      "true" for a manual gate-only run
  NEEDS          toJSON(needs) of the report job
  DISPATCH_LABEL the label that makes the daemon dispatch (default pending/agent)
  SELF_JOB       this job's name in the run's job list (default "report failure")
  SUMMARY_DIR    the gate summary's saved output (verify.md), when downloaded
  GITHUB_STEP_SUMMARY  where the one-line outcome is appended (optional)

Exit: 0 = nothing to report, or the report was written in full; 1 = anything else (see above).
"""
import json
import os
import re
import subprocess
import sys
import tempfile
import urllib.parse

CI_LOGIN = "github-actions[bot]"
PER_PAGE = 100
MAX_PAGES = 30
# Everything that differs between the kinds. The release kind's values are the ones this script
# always had, so its issues, comments and markers stay exactly as before.
KINDS = {
    "release": {
        "marker": "<!-- cavil-release-failure -->",
        "title": "Release 工作流运行失败（自动报告）",
        "noun": "发版",
        "workflow": "Release 工作流",
        "schedule": "定时（每周）",
        "manual": "手动发版",
        "hint": None,
        "plan_key": "plan",
    },
    "client-nightly": {
        "marker": "<!-- cavil-client-nightly-failure -->",
        "title": "客户端每晚开发版失败（自动报告）",
        "noun": "客户端每晚开发版",
        "workflow": "Client 工作流（每晚开发版）",
        "schedule": "定时（每晚）",
        "manual": "手动",
        # which sentence depends on where it failed (client_nightly_hint)
        "hint": None,
        "plan_key": "mode",
    },
}
KIND_NAME = os.environ.get("REPORT_KIND", "") or "release"
KIND = KINDS.get(KIND_NAME, KINDS["release"])
MARKER = KIND["marker"]
TITLE = KIND["title"]

REPO = os.environ.get("GITHUB_REPOSITORY", "")
RUN_ID = os.environ.get("GITHUB_RUN_ID", "")
ATTEMPT = os.environ.get("GITHUB_RUN_ATTEMPT", "") or "1"
SERVER = (os.environ.get("GITHUB_SERVER_URL", "") or "https://github.com").rstrip("/")
EVENT = os.environ.get("EVENT", "")
GATE_ONLY = os.environ.get("GATE_ONLY", "") == "true"
LABEL = os.environ.get("DISPATCH_LABEL", "") or "pending/agent"
SELF_JOB = os.environ.get("SELF_JOB", "") or "report failure"
RUN_URL = f"{SERVER}/{REPO}/actions/runs/{RUN_ID}" + (f"/attempts/{ATTEMPT}" if ATTEMPT != "1" else "")

problems = []  # every reason this job ends red, in order


def log(msg):
    sys.stderr.write(msg + "\n")


def red(msg):
    problems.append(msg)
    print(f"::error::{msg}")


class GhError(Exception):
    def __init__(self, status, detail):
        super().__init__(detail)
        self.status = status  # HTTP status when gh named one, else None
        self.detail = detail


def gh(method, path, payload=None):
    """One REST call. Returns the decoded JSON; raises GhError on any failure (non-zero exit,
    or output that is not JSON)."""
    cmd = ["gh", "api", "-X", method, path]
    tmp = None
    try:
        if payload is not None:
            fd, tmp = tempfile.mkstemp(prefix="release-failure-", suffix=".json")
            with os.fdopen(fd, "w") as f:
                json.dump(payload, f)
            cmd += ["--input", tmp]
        r = subprocess.run(cmd, capture_output=True, text=True)
    finally:
        if tmp:
            os.unlink(tmp)
    if r.returncode != 0:
        m = re.search(r"HTTP (\d{3})", r.stderr)
        raise GhError(int(m.group(1)) if m else None,
                      f"{method} {path}: exit {r.returncode}: {r.stderr.strip()[:300]}")
    try:
        return json.loads(r.stdout)
    except ValueError:
        raise GhError(None, f"{method} {path}: response is not JSON")


# ── what failed ────────────────────────────────────────────────────────────────

def read_needs():
    try:
        needs = json.loads(os.environ.get("NEEDS", "") or "null")
    except ValueError:
        needs = None
    if not isinstance(needs, dict) or not needs:
        return None
    return needs


def job_list():
    """This run attempt's jobs, or None when any page cannot be read whole."""
    jobs, page = [], 1
    while page <= MAX_PAGES:
        try:
            d = gh("GET", f"repos/{REPO}/actions/runs/{RUN_ID}/attempts/{ATTEMPT}/jobs?per_page={PER_PAGE}&page={page}")
        except GhError as e:
            log(f"job list: {e.detail}")
            return None
        got = d.get("jobs") if isinstance(d, dict) else None
        total = d.get("total_count") if isinstance(d, dict) else None
        if not isinstance(got, list) or not isinstance(total, int):
            return None
        for j in got:
            if not isinstance(j, dict) or not isinstance(j.get("name"), str) or not isinstance(j.get("steps", []), list):
                return None
        jobs += got
        if len(jobs) >= total or not got:
            return jobs if len(jobs) >= total else None
        page += 1
    return None


def failed_steps(job):
    return [s.get("name") or "?" for s in job.get("steps") or [] if isinstance(s, dict) and s.get("conclusion") == "failure"]


def job_section(needs, jobs):
    """Markdown lines for the job layer, plus the release-only sentence when it applies."""
    out = []
    if jobs is not None:
        jobs = [j for j in jobs if j.get("name") != SELF_JOB]
        out.append("| 任务 | 结论 | 失败的步骤 |")
        out.append("|---|---|---|")
        for j in jobs:
            concl = j.get("conclusion") or j.get("status") or "?"
            steps = "、".join(f"「{s}」" for s in failed_steps(j)) or "—"
            name = j["name"]
            if j.get("html_url"):
                name = f"[{name}]({j['html_url']})"
            mark = "❌ " if concl == "failure" else ""
            out.append(f"| {mark}{name} | {concl} | {steps} |")
    else:
        out.append("⚠️ 步骤明细读不到（本次运行的任务列表读取失败），下面只有各依赖任务的结果：")
        out.append("")
        out.append("| 任务 | 结论 |")
        out.append("|---|---|")
        for name, v in needs.items():
            res = v.get("result", "?") if isinstance(v, dict) else "?"
            out.append(f"| {'❌ ' if res == 'failure' else ''}`{name}` | {res} |")
    return out


# The client release's jobs in the release kind (GitHub#576): they neither wait for nor hold the
# daemon's release, so they never decide whether the daemon's release failed on its own.
CLIENT_JOBS = ("client-plan", "client")


def release_only_line(needs, jobs):
    """Gate passed, release failed → say where it failed."""
    res = {k: (v.get("result") if isinstance(v, dict) else None) for k, v in needs.items()}
    if res.get("release") != "failure":
        return None
    if any(r == "failure" for k, r in res.items() if k != "release" and k not in CLIENT_JOBS):
        return None
    steps = []
    if jobs is not None:
        for j in jobs:
            if j.get("name") == "release":
                steps = failed_steps(j)
    if steps:
        return "门禁已通过，发版在" + "、".join(f"『{s}』" for s in steps) + "失败。"
    return "门禁已通过，发版任务失败（步骤明细读不到）。"


def nightly_full_tests(needs):
    """The client-nightly kind only (GitHub#785): the nightly full UI tests (client.yml's e2e job) failed
    → (the sentence naming them, with the failed tests the job handed on), else None."""
    e2e = needs.get("e2e") if isinstance(needs.get("e2e"), dict) else None
    if KIND_NAME != "client-nightly" or not e2e or e2e.get("result") != "failure":
        return None
    failed = [l.strip() for l in str((e2e.get("outputs") or {}).get("failed") or "").splitlines() if l.strip()]
    head = ("完整界面测试红了（每晚在 main 最新提交上跑的那一套，和发版前跑的相同；它不挡开发版发布，"
            "但不修好，下一次客户端正式版发不出）。")
    if not failed:
        return head + "没取到红的是哪几项，见下表 `client full tests (Linux)` 那一行的失败步骤和日志。"
    return head + "红的是：\n\n" + "\n".join(f"- `{l}`" if not l.startswith("（") else f"- {l}" for l in failed)


def nightly_mac_check(needs):
    """The client-nightly kind only (GitHub#908): the check that the Mac published what it was handed
    (client.yml's mac-handover job) failed → (the sentence, with the lines the check handed on: which
    version, handed over when, what the Mac last said), else None. The lines are the check's own words,
    and only they say how long each version has waited, or that it cannot be told; nothing is worked out
    from the job log or from there being lines. None handed on (the release list could not be read, the
    job broke off) is said as such: nobody knows then whether anything waits."""
    job = needs.get("mac-handover") if isinstance(needs.get("mac-handover"), dict) else None
    if KIND_NAME != "client-nightly" or not job or job.get("result") != "failure":
        return None
    lines = [l.strip() for l in str((job.get("outputs") or {}).get("stale") or "").splitlines() if l.strip()]
    head = "「Mac 发布了交给它的版本」这项检查红了"
    if not lines:
        return (head + "，但没取到是哪一版、等了多久（可能是发版列表没读到，或检查没跑完），"
                "见下表 `the Mac published what it was handed` 那一行的日志。")
    return head + "（和测试、打包无关）。检查给出的情况：\n\n" + "\n".join(f"- {l}" for l in lines)


# What the hand-over step did, by the word `handover.mjs create` hands on as the dev-release job's output
# `handover`.
HANDOVER = {
    "create": "这次运行把开发版{v}交给了 Mac。",
    "fill": "这次运行把开发版{v}交给了 Mac。",
    "handed": "交接那一步运行时，开发版{v}已经交给过 Mac，没有再交一次。",
    "published": "交接那一步运行时，开发版{v}已经完整公开，没有再交一次。",
    "skip": "交接那一步运行时已经有更高的开发版公开，没有把开发版{v}交给 Mac。",
}


# The jobs a development build passes on Actions before the hand-over, in order. The Mac one is a trial:
# the Mac packages that get published are built on the maintainers' Mac.
BUILD_JOBS = (("test", "快速测试"), ("package", "Mac 版试打包"), ("package-windows", "Windows 版打包"), ("size", "体积检查"))
JOB_STATE = {"success": "已完成", "cancelled": "被取消、没有做完", "skipped": "没有运行"}


def nightly_build_line(needs):
    """What became of this night's development build when the check of the Mac is red and nothing on the
    build's way failed (GitHub#908). Each fact comes from the one source that proves it, and none is worked
    out from another (review rounds 1 to 3 on PR #964 each found one that was):
      a build was planned  the mode job's output `build`; not why not — the plan says no for several
                           reasons — and, when it says yes, not that anything was built
      each step was done   that job's own result (BUILD_JOBS)
      handed over or not   the hand-over step's own word. Without it only a job that never ran (skipped)
                           proves "not": a green one may have skipped, one cut off may have handed over
      public now or not    the release page (CLIENT_DEV_CHECK_RC); it does not tell which run's it is
    Only a plan that says no settles the rest: client.yml runs none of those jobs then."""
    def job(name):
        return needs.get(name) if isinstance(needs.get(name), dict) else {}

    build = (job("mode").get("outputs") or {}).get("build")
    if build == "false":
        return "这次运行没有构建、也没有交出开发版，原因见 `client build mode` 任务的日志。"
    v = os.environ.get("CLIENT_DEV_VERSION", "").strip()
    line = os.environ.get("CLIENT_DEV_CHECK", "").strip() or "没有结果"
    rc = os.environ.get("CLIENT_DEV_CHECK_RC", "").strip()
    states = {}
    for name, label in BUILD_JOBS:
        states.setdefault(JOB_STATE.get(job(name).get("result"), "没取到结果"), []).append(label)
    steps = "；".join("、".join(labels) + state for state, labels in states.items()) + "。"
    plan = ("开发版{v}这次安排了构建：" if build == "true"
            else "没取到开发版{v}这次有没有安排构建（见 `client build mode` 任务的日志）。各步的结果：")
    dev = job("dev-release")
    did = HANDOVER.get((dev.get("outputs") or {}).get("handover")) or (
        "交给 Mac 那一步没有运行（见下表），这次运行没有把开发版{v}交给 Mac。" if dev.get("result") == "skipped"
        else "没取到交给 Mac 那一步的结果（见下表），这次运行有没有把开发版{v}交给 Mac 不知道。")
    now = ("没取到这次的版本号，它现在有没有公开不知道。" if not v
           else f"`{v}` 现在已经完整公开（核对结果：{line}）。" if rc == "0"
           else f"`{v}` 现在还没有完整公开（核对结果：{line}）。" if rc == "1"
           else f"`{v}` 现在有没有完整公开读不出（核对结果：{line}）。")
    return (plan + steps + did).format(v=f" `{v}` " if v else "") + now


def client_nightly_hint(needs):
    """The client-nightly kind only (GitHub#628): what the failure means for installed apps, about the
    exact version this run tried to publish (CLIENT_DEV_VERSION, from the mode job) and where that
    version stands now (CLIENT_DEV_CHECK / _RC: `dev-release.mjs --check`, the publish step's own rule;
    0 complete, 1 not complete or not there, anything else cannot tell). Never about "the newest
    build": a run that failed before creating its release leaves the previous build as the newest one."""
    if KIND_NAME != "client-nightly":
        return KIND["hint"]
    full, mac = nightly_full_tests(needs), nightly_mac_check(needs)
    if mac and not any(isinstance(v, dict) and v.get("result") == "failure"
                       for k, v in needs.items() if k not in ("e2e", "mac-handover")):
        # nothing on the build's way failed (GitHub#908); every other case below is as it was
        return "\n\n".join(x for x in (full, mac, nightly_build_line(needs)) if x)
    others = [k for k, v in needs.items() if k != "e2e" and isinstance(v, dict) and v.get("result") == "failure"]
    if full and not others:
        # only the full tests are red (GitHub#785): the development build went its own way
        mode = needs.get("mode") if isinstance(needs.get("mode"), dict) else {}
        build = (mode.get("outputs") or {}).get("build")
        dev = (needs.get("dev-release") or {}).get("result") if isinstance(needs.get("dev-release"), dict) else None
        if build == "false":
            return full + "\n\n这一晚客户端比上一个开发版没有新改动，没有构建、也没有发布开发版；装着开发版的 App 不受影响。"
        if dev == "success":
            v = os.environ.get("CLIENT_DEV_VERSION", "").strip()
            return full + f"\n\n开发版{f' `{v}`' if v else ''}这一晚照常交给 Mac 发布（完整界面测试不挡开发版）。"
    rest = client_nightly_body(needs)
    return f"{full}\n\n{rest}" if full else rest


def client_nightly_body(needs):
    """client_nightly_hint's part about the development build this run tried to publish."""
    res = (needs.get("dev-release") or {}).get("result") if isinstance(needs.get("dev-release"), dict) else None
    where = ("失败在发布那一步。" if res == "failure"
             else "失败在发布之前（测试、打包或体积检查），发布那一步没有运行。")
    v = os.environ.get("CLIENT_DEV_VERSION", "").strip()
    line = os.environ.get("CLIENT_DEV_CHECK", "").strip()
    rc = os.environ.get("CLIENT_DEV_CHECK_RC", "").strip()
    retry = ("这一版还没公开时，下一晚（或在 Actions 页手动运行 Client 工作流、在 main 上勾「发开发版」）"
             "会重新构建，没有新的客户端改动也照常重试；已经公开、只是没带齐文件时，已公开的版本一律不改，"
             "等 main 上有新提交，下一次运行发一个更高的版本盖过它。")
    manual = (f"在本仓库的 `client/` 目录跑只读核对 `node scripts/dev-release.mjs --check {v or '<版本号>'}`"
              "（和发布、每晚判断同一条规则）：要带齐并上传完九个文件——Apple 芯片和 Intel 两种 Mac 各自的 `.dmg`、"
              "`.app.tar.gz` 及其 `.sig`（`-arm64.dmg`、`-arm64.app.tar.gz`、`-arm64.app.tar.gz.sig`、"
              "`-x64.dmg`、`-x64.app.tar.gz`、`-x64.app.tar.gz.sig`），Windows 的 `-windows-x64.exe` 及其 `.sig`，"
              "`latest.json`（页面上列着但大小为 0 的不算），并且这一版的标签要在发版记下的提交上。")
    if not v:
        return (where + "没取到这次要发的版本号（构建模式那一步没给出），不能判断发出了什么；"
                "打包没有完成就不会发出新版，装着开发版的 App 仍是上一版。" + manual)
    if rc == "0":
        # two separate facts (review round 4): where this run failed, and where the version stands now
        if res == "failure":
            return (where + f"这次要发的 `{v}` 现在已完整在发版页上（核对结果：{line or 'COMPLETE'}），"
                    "装着开发版的 App 能收到它；红的是交给 Mac 那一步本身（见下表失败的步骤），"
                    "不是这一版没发出，下一晚不会重发这一版。")
        return (where + f"这次要发的 `{v}` 现在已完整在发版页上（核对结果：{line or 'COMPLETE'}），"
                "是之前的运行发出的，不是这次；装着开发版的 App 能收到它，下一晚不会重发这一版。")
    if rc == "1":
        return (where + f"这次要发的 `{v}` 没有完整发出（核对结果：{line or 'INCOMPLETE'}）："
                "装着开发版的 App 收不到这一版，仍是上一版。" + retry)
    return (where + f"读不出这次要发的 `{v}` 现在的状态（核对结果：{line or '没有结果'}），"
            "不能判断是否已发出。" + manual)


def client_release_line(needs):
    """The release kind only: the client's release failed → say what that means (GitHub#576)."""
    if KIND_NAME != "release":
        return None
    res = {k: (needs.get(k).get("result") if isinstance(needs.get(k), dict) else None) for k in CLIENT_JOBS}
    tag = ((needs.get("client-plan") or {}).get("outputs") or {}).get("tag") if isinstance(needs.get("client-plan"), dict) else ""
    name = f"`{tag}`" if tag else ""
    if res["client-plan"] == "failure":
        return ("没能判断这次要不要出客户端正式版（读标签、发版列表或客户端改动时失败，见 `client release plan` 任务）；"
                "后台工具的发版不受它影响。")
    if res["client"] == "failure":
        return (f"客户端正式版{name}没发出：客户端的测试、打包或发版有一步失败（见上表 `client release / …` 各行）；"
                "后台工具的发版不受它影响。修好后，下一次每周发版在客户端有改动时会再出。")
    return None


def read_text(d, name):
    if not d:
        return None
    try:
        with open(os.path.join(d, name), encoding="utf-8") as f:
            return f.read()
    except OSError:
        return None


def shell_section():
    d = os.environ.get("SUMMARY_DIR", "")
    verify = read_text(d, "verify.md")
    if verify is None:
        return []
    out = ["### shell 测试单位", ""]
    lines = [l for l in verify.splitlines() if l.startswith("- ❌ ")]
    head = next((l for l in verify.splitlines() if l.startswith("## ")), "")
    out.append(f"四个分片的核对：{head[3:].strip() or '（没有结论行）'}")
    out += lines
    out.append("")
    return out


def trigger_text():
    if EVENT == "schedule":
        return KIND["schedule"]
    if EVENT == "push":
        return f"tag 推送（`{os.environ.get('GITHUB_REF_NAME', '')}`）"
    if EVENT == "workflow_dispatch":
        return "手动只跑门禁" if GATE_ONLY else KIND["manual"]
    return EVENT or "?"


def report_text(needs, jobs):
    sha = ""
    plan = needs.get(KIND["plan_key"])
    if isinstance(plan, dict):
        sha = (plan.get("outputs") or {}).get("sha") or ""
    sha_line = f"`{sha}`" if sha else f"`{os.environ.get('GITHUB_SHA', '?')}`（计划任务没给出受测提交，这是本次运行检出的提交）"
    lines = [
        f"- 运行：{RUN_URL}",
        f"- 触发：{trigger_text()}",
        f"- 受测提交：{sha_line}",
    ]
    if EVENT == "workflow_dispatch" and GATE_ONLY:
        lines.append("- 这是诊断运行（只跑门禁，不打 tag、不发版）")
    hint = client_nightly_hint(needs)
    if hint:
        lines += ["", hint]
    one = release_only_line(needs, jobs)
    if one:
        lines += ["", f"**{one}**"]
    client = client_release_line(needs)
    if client:
        lines += ["", f"**{client}**"]
    lines += ["", "### 各任务结果", ""] + job_section(needs, jobs) + [""]
    lines += shell_section()
    return "\n".join(lines).rstrip() + "\n"


# ── GitHub writes ──────────────────────────────────────────────────────────────

class Unknown(Exception):
    pass


def is_pr(it):
    return "pull_request" in it or "/pull/" in it.get("html_url", "")


def find():
    """Numbers of the open same-kind issues, ascending. Raises Unknown when the answer is not known."""
    found, page = [], 1
    creator = urllib.parse.quote(CI_LOGIN, safe="")
    while True:
        if page > MAX_PAGES:
            raise Unknown(f"列同类 issue 超过 {MAX_PAGES} 页，没有读完")
        try:
            items = gh("GET", f"repos/{REPO}/issues?state=open&creator={creator}&per_page={PER_PAGE}&page={page}")
        except GhError as e:
            raise Unknown(f"列同类 issue 第 {page} 页读取失败：{e.detail}")
        if not isinstance(items, list):
            raise Unknown(f"列同类 issue 第 {page} 页不是列表")
        for it in items:
            if not isinstance(it, dict):
                raise Unknown(f"列同类 issue 第 {page} 页有一条不是对象")
            miss = [k for k in ("number", "state", "user", "body", "html_url") if k not in it]
            if not miss and not (isinstance(it["user"], dict) and isinstance(it["user"].get("login"), str)):
                miss.append("user.login")
            if not miss and not isinstance(it["number"], int):
                miss.append("number")
            if miss:
                raise Unknown(f"列同类 issue 第 {page} 页有一条缺字段：{', '.join(miss)}")
            if is_pr(it) or it["state"] != "open" or it["user"]["login"] != CI_LOGIN:
                continue
            if MARKER in (it["body"] or ""):
                found.append(it["number"])
        if len(items) < PER_PAGE:
            return sorted(found)
        page += 1


def still_target(n):
    """Re-read issue n right before commenting; None when it still is the target, else why not."""
    try:
        it = gh("GET", f"repos/{REPO}/issues/{n}")
    except GhError as e:
        return f"重读 #{n} 失败：{e.detail}"
    if not isinstance(it, dict):
        return f"重读 #{n}：响应不是对象"
    repo_url = str(it.get("repository_url", ""))
    checks = [
        (repo_url.lower().endswith("/repos/" + REPO.lower()), "仓库不符"),
        (it.get("number") == n, "编号不符"),
        (it.get("state") == "open", "已不是打开状态"),
        (isinstance(it.get("user"), dict) and it["user"].get("login") == CI_LOGIN, "创建者不是 CI 账号"),
        (MARKER in (it.get("body") or ""), "正文里没有标记了"),
        (not is_pr(it), "是 PR"),
    ]
    bad = [why for ok, why in checks if not ok]
    return f"#{n}：" + "、".join(bad) if bad else None


def comment(n, others, report):
    body = f"## 又一次{KIND['noun']}运行失败\n\n" + report
    if others:
        body += "\n其余同类 issue：" + "、".join(f"#{o}" for o in others) + "\n"
    try:
        gh("POST", f"repos/{REPO}/issues/{n}/comments", {"body": body})
    except GhError as e:
        red(f"在 #{n} 下评论失败：{e.detail}")
        return
    print(f"已在同类 issue #{n} 下评论")
    summary(f"{KIND['noun']}失败已评论在 #{n}")


def create(report):
    try:
        gh("GET", f"repos/{REPO}/labels/{urllib.parse.quote(LABEL, safe='')}")
        with_label = True
    except GhError as e:
        if e.status != 404:
            red(f"读取派工标签 {LABEL} 失败，本次不写：{e.detail}")
            return
        with_label = False
    # the second look, right before writing
    try:
        again = find()
    except Unknown as e:
        red(f"新建前复查失败，本次不写：{e}")
        return
    if again:
        print(f"新建前复查找到同类 issue #{again[0]}，改为评论")
        do_comment(again, report, retried=True)
        return
    body = (MARKER + f"\n## {KIND['noun']}运行失败\n\n"
            f"这条 issue 由 {KIND['workflow']}自动创建。之后的{KIND['noun']}运行再失败，会作为评论追加在这里；"
            "关闭本 issue 后，下一次失败会新建一条。\n\n" + report)
    payload = {"title": TITLE, "body": body}
    if with_label:
        payload["labels"] = [LABEL]
    try:
        made = gh("POST", f"repos/{REPO}/issues", payload)
        n = made["number"]
        if not isinstance(n, int):
            raise KeyError
    except GhError as e:
        red(f"新建 issue 失败（不重试；若其实已建成，下一次运行会找到它并评论）：{e.detail}")
        return
    except (KeyError, TypeError):
        red("新建 issue 的响应里没有编号（不重试；若其实已建成，下一次运行会找到它并评论）")
        return
    print(f"已新建 issue #{n}")
    if not with_label:
        red(f"本仓库没有派工标签 {LABEL}：issue #{n} 已建、派工标签没打上，需维护者手动打 {LABEL}")
        summary(f"{KIND['noun']}失败已新建 #{n}（没有派工标签）")
        return
    try:
        back = gh("GET", f"repos/{REPO}/issues/{n}")
        names = [l.get("name") for l in back.get("labels") or [] if isinstance(l, dict)]
    except (GhError, AttributeError) as e:
        red(f"issue #{n} 已建、读回失败，派工标签是否打上不知道，需维护者核对并手动打 {LABEL}：{getattr(e, 'detail', e)}")
        summary(f"{KIND['noun']}失败已新建 #{n}（读回失败）")
        return
    if LABEL not in names:
        red(f"issue #{n} 已建、派工标签没打上，需维护者手动打 {LABEL}")
        summary(f"{KIND['noun']}失败已新建 #{n}（派工标签没打上）")
        return
    summary(f"{KIND['noun']}失败已新建 #{n}，已打 {LABEL}")


def do_comment(found, report, retried=False):
    n = found[0]
    why = still_target(n)
    if why is None:
        comment(n, found[1:], report)
        return
    if retried:
        red(f"写前重读不符，本次不写：{why}")
        return
    print(f"写前重读不符（{why}），重查一次")
    try:
        again = find()
    except Unknown as e:
        red(f"重查失败，本次不写：{e}")
        return
    if not again:
        create(report)
        return
    do_comment(again, report, retried=True)


def summary(line):
    p = os.environ.get("GITHUB_STEP_SUMMARY", "")
    if p:
        with open(p, "a", encoding="utf-8") as f:
            f.write(line + "\n")


def main():
    if not REPO or not RUN_ID:
        red("缺 GITHUB_REPOSITORY / GITHUB_RUN_ID")
        return 1
    if KIND_NAME not in KINDS:
        red(f"REPORT_KIND={KIND_NAME!r} 不认识（只认 {' / '.join(KINDS)}），本次不写")
        return 1
    needs = read_needs()
    if needs is None:
        red("NEEDS 读不出来（不是非空的 JSON 对象），不知道哪些任务失败，本次不写")
        return 1
    if not any(isinstance(v, dict) and v.get("result") == "failure" for v in needs.values()):
        print("没有失败的任务，不报告")
        return 0
    report = report_text(needs, job_list())
    try:
        found = find()
    except Unknown as e:
        red(f"{e}；不知道有没有同类 issue，本次不写")
        return 1
    if found:
        do_comment(found, report)
    else:
        create(report)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())

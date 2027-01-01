#!/usr/bin/env python3
"""Evaluate a workflow's own GitHub Actions expressions, and simulate which jobs of a run run
(GitHub#628: the client workflow's triggers, gates and concurrency are tested by evaluating what the
yml says, never by matching its text).

The expression language, the part workflows here use, with GitHub's semantics
(docs.github.com → "Evaluate expressions in workflows and actions"):
  literals      'string' ('' escapes a quote), numbers, true, false, null
  contexts      github.…, inputs.…, needs.<job>.result / .outputs.…, vars.…; `needs.*.result` is
                the list of every needed job's result; a missing property is null
  operators     ( ) ! && || == != < <= > >=   — && / || return an operand, not a boolean
  functions     always() cancelled() success() failure() contains(a, b) format(s, …)
  equality      strings compare ignoring case; operands of different types are compared as
                numbers (null → 0, true → 1, '' → 0, a non-numeric string → NaN, NaN equals nothing)
  falsy         false, 0, -0, '', null, NaN
A job `if` with no status function is `success() && (if)`; no `if` at all is `success()`.
`${{ … }}` around an expression is optional; a string with several `${{ … }}` in it is
interpolated (the concurrency group).

Anything outside this subset raises: a test must never pass because an expression was misread.

  python3 gha_expr.py simulate <workflow.yml> <scenario.json>
  → {"jobs": {job: "success" | "failure" | "skipped"}, "group": …, "cancel": …}
  scenario: {"github": {...}, "inputs": {...}, "vars": {...}, "cancelled": false,
             "results": {job: "failure", …}   # a job that runs ends with this instead of success
             "outputs": {job: {...}}}          # the outputs a job that runs gives its dependants

Running one job's steps (GitHub#877: which report the e2e job's "tests that failed" step reads is
tested by running that job's steps as the yml writes them):

  python3 gha_expr.py run-job <workflow.yml> <job> <scenario.json>
  → {"steps": {<id, else name>: {"outcome": "success" | "failure" | "skipped", "outputs": {...},
                                  "log": <the step's output, run steps only>}},
     "order": [<the same keys, in order>], "outputs": {<the job's outputs>}}
  scenario: {"github": …, "inputs": …, "vars": …, "secrets": …, "needs": {job: {"result": …, "outputs": {...}}},
             "workspace": <dir, the checkout>, "temp": <dir, runner.temp / $RUNNER_TEMP>,
             "steps": {<id, name or uses>: {"run": <command instead of the yml's>}
                                    | {"exit": <n>, "outputs": {...}}}}   # instead of running it

  Step-level status functions are not the job-level ones: success() / failure() look at this job's
  steps so far (a step that failed makes the job failed; a skipped step changes nothing), not at
  `needs`. A step `if` with no status function is `success() && (if)`; no `if` is `success()`.
  Contexts added: steps.<id>.outcome / .conclusion / .outputs.<name>, runner.temp, secrets.<name> (what
  the scenario gives; one it does not give is empty, as on GitHub). A `run` step runs
  its yml text as written — unless the scenario replaces its command (env, if and working directory
  still as written) or gives its exit code — in `bash -e` (`shell: bash`: `bash --noprofile --norc
  -eo pipefail`, GitHub's two default bash invocations), in defaults.run.working-directory / its own
  working-directory under `workspace`, with the workflow, job and step `env` evaluated, RUNNER_TEMP,
  GITHUB_WORKSPACE and GITHUB_OUTPUT set; its outputs are read back from GITHUB_OUTPUT (`name=value`
  and `name<<DELIM` … `DELIM`). A `uses` step is never run: the scenario gives its exit code, or it
  raises. continue-on-error, another shell, or a scenario entry naming no step raise too.
"""
import json
import math
import re
import sys

TOKEN = re.compile(r"\s*(?:(?P<str>'(?:[^']|'')*')|(?P<num>-?\d+(?:\.\d+)?)|(?P<op>&&|\|\||==|!=|<=|>=|[()!<>,])|(?P<id>[A-Za-z_][A-Za-z0-9_-]*(?:\.(?:[A-Za-z_*][A-Za-z0-9_-]*|\*))*))")


class ExprError(Exception):
    pass


def tokens(src):
    out, i = [], 0
    while i < len(src):
        if src[i:].strip() == "":
            break
        m = TOKEN.match(src, i)
        if not m or m.end() == i:
            raise ExprError(f"cannot read expression at {src[i:]!r}")
        i = m.end()
        kind = m.lastgroup
        out.append((kind, m.group(kind)))
    return out


def num(v):
    if v is None:
        return 0.0
    if isinstance(v, bool):
        return 1.0 if v else 0.0
    if isinstance(v, (int, float)):
        return float(v)
    if isinstance(v, str):
        s = v.strip()
        if s == "":
            return 0.0
        try:
            return float(s)
        except ValueError:
            return math.nan
    return math.nan


def truthy(v):
    if v is None or v is False or v == "":
        return False
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return not (v == 0 or math.isnan(v))
    return True


def equal(a, b):
    if isinstance(a, str) and isinstance(b, str):
        return a.lower() == b.lower()
    if type(a) is type(b) and not isinstance(a, (int, float, str)):
        return a == b
    x, y = num(a), num(b)
    return not math.isnan(x) and not math.isnan(y) and x == y


class Parser:
    def __init__(self, src, ctx):
        self.t = tokens(src)
        self.i = 0
        self.ctx = ctx

    def peek(self):
        return self.t[self.i] if self.i < len(self.t) else (None, None)

    def take(self, want=None):
        k, v = self.peek()
        if k is None or (want is not None and v != want):
            raise ExprError(f"expected {want!r}, got {v!r}")
        self.i += 1
        return k, v

    def parse(self):
        v = self.orx()
        if self.i != len(self.t):
            raise ExprError(f"left over: {self.t[self.i:]}")
        return v

    def orx(self):
        v = self.andx()
        while self.peek()[1] == "||":
            self.take()
            r = self.andx()
            v = v if truthy(v) else r
        return v

    def andx(self):
        v = self.cmp()
        while self.peek()[1] == "&&":
            self.take()
            r = self.cmp()
            v = r if truthy(v) else v
        return v

    def cmp(self):
        v = self.unary()
        while self.peek()[1] in ("==", "!=", "<", "<=", ">", ">="):
            _, op = self.take()
            r = self.unary()
            if op == "==":
                v = equal(v, r)
            elif op == "!=":
                v = not equal(v, r)
            else:
                x, y = num(v), num(r)
                v = {"<": x < y, "<=": x <= y, ">": x > y, ">=": x >= y}[op]
        return v

    def unary(self):
        if self.peek()[1] == "!":
            self.take()
            return not truthy(self.unary())
        return self.atom()

    def atom(self):
        k, v = self.take()
        if v == "(":
            r = self.orx()
            self.take(")")
            return r
        if k == "str":
            return v[1:-1].replace("''", "'")
        if k == "num":
            return float(v)
        if k == "id":
            if v in ("true", "false"):
                return v == "true"
            if v == "null":
                return None
            if self.peek()[1] == "(":
                self.take("(")
                args = []
                if self.peek()[1] != ")":
                    args.append(self.orx())
                    while self.peek()[1] == ",":
                        self.take()
                        args.append(self.orx())
                self.take(")")
                return self.call(v, args)
            return self.lookup(v)
        raise ExprError(f"unexpected {v!r}")

    def call(self, name, args):
        c = self.ctx
        if name == "always":
            return True
        if name == "cancelled":
            return bool(c.get("cancelled"))
        # inside a job's steps (run-job) the status is this job's so far, not its needs'
        if name == "success":
            if "job_status" in c:
                return not c.get("cancelled") and c["job_status"] == "success"
            return not c.get("cancelled") and all(n.get("result") == "success" for n in c.get("needs", {}).values())
        if name == "failure":
            if "job_status" in c:
                return c["job_status"] == "failure"
            return any(n.get("result") == "failure" for n in c.get("needs", {}).values())
        if name == "contains":
            hay, needle = args
            if isinstance(hay, list):
                return any(equal(x, needle) for x in hay)
            if isinstance(hay, str):
                return str(needle).lower() in hay.lower()
            return False
        if name == "format":
            s, rest = args[0], args[1:]
            return re.sub(r"\{(\d+)\}", lambda m: "" if rest[int(m.group(1))] is None else str(rest[int(m.group(1))]), s)
        raise ExprError(f"unknown function {name}()")

    def lookup(self, path):
        parts = path.split(".")
        known = ("github", "inputs", "needs", "vars", "env") + (("steps", "runner", "secrets") if "job_status" in self.ctx else ())
        if parts[0] not in known:
            raise ExprError(f"unknown context {parts[0]}")
        cur = [self.ctx.get(parts[0], {})]
        star = False
        for p in parts[1:]:
            nxt = []
            for x in cur:
                if p == "*":
                    star = True
                    nxt.extend(x.values() if isinstance(x, dict) else [])
                else:
                    nxt.append(x.get(p) if isinstance(x, dict) else None)
            cur = nxt
        return cur if star else cur[0]


def strip(expr):
    s = str(expr).strip()
    m = re.fullmatch(r"\$\{\{(.*)\}\}", s, re.S)
    return m.group(1) if m and "${{" not in m.group(1) else s


def evaluate(expr, ctx):
    return Parser(strip(expr), ctx).parse()


def interpolate(s, ctx):
    def one(m):
        v = evaluate(m.group(1), ctx)
        if v is None:
            return ""
        if isinstance(v, bool):
            return "true" if v else "false"
        if isinstance(v, float) and v.is_integer():
            return str(int(v))
        return str(v)
    return re.sub(r"\$\{\{(.*?)\}\}", one, str(s))


def value(v, ctx):
    """A yml value that may be a plain value, one expression, or a string with expressions in it."""
    if isinstance(v, bool) or v is None:
        return v
    s = str(v)
    m = re.fullmatch(r"\s*\$\{\{(.*?)\}\}\s*", s, re.S)
    if m and "${{" not in m.group(1):   # one expression; `${{ a }}-${{ b }}` is interpolated
        return evaluate(s, ctx)
    return interpolate(s, ctx) if "${{" in s else v


STATUS = re.compile(r"\b(always|cancelled|success|failure)\s*\(")


def job_if(cond, ctx):
    if cond is None:
        return Parser("success()", ctx).parse()
    src = strip(cond)
    if not STATUS.search(src):
        src = f"success() && ({src})"
    return truthy(Parser(src, ctx).parse())


def simulate(wf, sc):
    jobs = wf["jobs"]
    base = {"github": sc.get("github", {}), "inputs": sc.get("inputs", {}), "vars": sc.get("vars", {}), "env": {}}
    results, outputs, left = {}, {}, list(jobs)
    while left:
        progressed = False
        for jn in list(left):
            needs = jobs[jn].get("needs", [])
            needs = [needs] if isinstance(needs, str) else needs
            if any(n not in results for n in needs):
                continue
            ctx = dict(base, cancelled=sc.get("cancelled", False),
                       needs={n: {"result": results[n], "outputs": outputs.get(n, {})} for n in needs})
            if job_if(jobs[jn].get("if"), ctx):
                results[jn] = sc.get("results", {}).get(jn, "success")
                outputs[jn] = sc.get("outputs", {}).get(jn, {}) if results[jn] == "success" else {}
            else:
                results[jn] = "skipped"
                outputs[jn] = {}
            left.remove(jn)
            progressed = True
        if not progressed:
            raise ExprError(f"jobs whose needs never resolve: {left}")
    conc = wf.get("concurrency") or {}
    ctx = dict(base, cancelled=False, needs={})
    return {"jobs": results, "group": value(conc.get("group"), ctx), "cancel": value(conc.get("cancel-in-progress"), ctx)}


def step_outputs(path):
    """GITHUB_OUTPUT's two forms: `name=value` and `name<<DELIM` / lines / `DELIM`."""
    out, lines = {}, open(path, encoding="utf-8").read().split("\n")
    i = 0
    while i < len(lines):
        line = lines[i]
        i += 1
        if line == "":
            continue
        m = re.fullmatch(r"([^=<]+)<<(.+)", line)
        if m:
            body = []
            while i < len(lines) and lines[i] != m.group(2):
                body.append(lines[i])
                i += 1
            if i == len(lines):
                raise ExprError(f"GITHUB_OUTPUT: {m.group(1)} has no closing {m.group(2)}")
            i += 1
            out[m.group(1)] = "\n".join(body)
        elif "=" in line:
            k, v = line.split("=", 1)
            out[k] = v
        else:
            raise ExprError(f"GITHUB_OUTPUT: cannot read line {line!r}")
    return out


def env_of(block, ctx):
    return {k: "" if (v := value(x, ctx)) is None else ("true" if v is True else "false" if v is False else
            str(int(v)) if isinstance(v, float) and v.is_integer() else str(v)) for k, x in (block or {}).items()}


def run_job(wf, job_name, sc):
    import os
    import subprocess
    import tempfile
    job = wf["jobs"][job_name]
    ws, temp = sc["workspace"], sc["temp"]
    over = dict(sc.get("steps", {}))
    ctx = {"github": sc.get("github", {}), "inputs": sc.get("inputs", {}), "vars": sc.get("vars", {}),
           "needs": sc.get("needs", {}), "env": {}, "cancelled": False, "job_status": "success",
           "steps": {}, "runner": {"temp": temp}, "secrets": sc.get("secrets", {})}
    ctx["env"] = env_of(wf.get("env"), ctx)
    ctx["env"].update(env_of(job.get("env"), ctx))
    wdef = ((wf.get("defaults") or {}).get("run") or {})
    jdef = ((job.get("defaults") or {}).get("run") or {})
    result, order = {}, []
    for st in job.get("steps", []):
        key = st.get("id") or st.get("name") or st.get("uses")
        if key in result:
            raise ExprError(f"two steps called {key!r}")
        if "continue-on-error" in st:
            raise ExprError(f"step {key!r}: continue-on-error is not simulated")
        o = next((over.pop(k) for k in (st.get("id"), st.get("name"), st.get("uses")) if k and k in over), None)
        if job_if(st.get("if"), ctx):
            outputs, log, senv = {}, None, dict(ctx["env"])
            senv.update(env_of(st.get("env"), dict(ctx, env=senv)))
            if o is not None and "exit" in o:
                rc, outputs = int(o["exit"]), dict(o.get("outputs", {}))
            elif "uses" in st:
                raise ExprError(f"step {key!r} uses {st['uses']}: the scenario must give its exit code")
            else:
                cmd = o["run"] if o is not None and "run" in o else interpolate(st["run"], dict(ctx, env=senv))
                shell = st.get("shell", jdef.get("shell", wdef.get("shell")))
                if shell is None:
                    argv = ["bash", "-e"]
                elif shell == "bash":
                    argv = ["bash", "--noprofile", "--norc", "-eo", "pipefail"]
                else:
                    raise ExprError(f"step {key!r}: shell {shell!r} is not simulated")
                wd = st.get("working-directory", jdef.get("working-directory", wdef.get("working-directory", ".")))
                with tempfile.TemporaryDirectory() as d:
                    script, gout = os.path.join(d, "step.sh"), os.path.join(d, "output")
                    open(script, "w").write(cmd)
                    open(gout, "w").close()
                    env = dict(os.environ, **senv, RUNNER_TEMP=temp, GITHUB_WORKSPACE=ws, GITHUB_OUTPUT=gout, CI="true")
                    p = subprocess.run(argv + [script], cwd=os.path.join(ws, interpolate(wd, ctx)), env=env,
                                       stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
                    rc, log = p.returncode, p.stdout
                    outputs = step_outputs(gout)
            outcome = "success" if rc == 0 else "failure"
            if rc != 0:
                ctx["job_status"] = "failure"
            result[key] = {"outcome": outcome, "outputs": outputs}
            if log is not None:
                result[key]["log"] = log
        else:
            result[key] = {"outcome": "skipped", "outputs": {}}
        if st.get("id"):
            r = result[key]
            ctx["steps"][st["id"]] = {"outcome": r["outcome"], "conclusion": r["outcome"], "outputs": r["outputs"]}
        order.append(key)
    if over:
        raise ExprError(f"the scenario names steps the job does not have: {sorted(over)}")
    outs = env_of(job.get("outputs"), ctx)
    return {"steps": result, "order": order, "outputs": outs}


def main():
    import yaml
    if sys.argv[1:2] == ["simulate"]:
        wf = yaml.safe_load(open(sys.argv[2]))
        sc = json.load(open(sys.argv[3]))
        print(json.dumps(simulate(wf, sc), sort_keys=True))
    elif sys.argv[1:2] == ["run-job"]:
        wf = yaml.safe_load(open(sys.argv[2]))
        sc = json.load(open(sys.argv[4]))
        print(json.dumps(run_job(wf, sys.argv[3], sc), sort_keys=True, ensure_ascii=False))
    elif sys.argv[1:2] == ["eval"]:
        print(json.dumps(evaluate(sys.argv[2], json.loads(sys.argv[3]))))
    else:
        sys.exit("usage: gha_expr.py simulate <workflow.yml> <scenario.json> | run-job <workflow.yml> <job> <scenario.json> | eval <expr> <ctx json>")


if __name__ == "__main__":
    try:
        main()
    except ExprError as e:
        sys.exit(f"gha_expr: {e}")

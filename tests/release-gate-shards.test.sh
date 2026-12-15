#!/usr/bin/env bash
# kind: guard
# 发版闸（.github/workflows/release.yml 的 gate）和日常测试（.github/workflows/tests.yml 的 shard）
# 必须是同一种分法：片数相同、每片并发数（tests/run.sh 的 -j）相同；每个文件里矩阵的片数、
# 命令行 --shard K/N 的 N、任务名和步骤名里的 /N 也必须一致。
# GitHub#873：GitHub#495 把日常测试改成 8 片 × -j 3，发版闸还留在 4 片 × -j 2，测试越加越多，
# 12-14 的定时发版第 1 片跑满 30 分钟被掐断，9 个单位没跑，周发版没出。
# 为什么单独成文件：workflow-call-permissions 查的是「调用方给的权限够不够」，和「两份分片设置相同」
# 不是同一件事；这条只读两个工作流文件的文字，所以是 guard，提交前钩子（--kind guard）会跑它。
#
# 先对真实的两个文件跑检查（应通过），再对改过一处的临时副本各跑一次（应报出那一处）。
#
# 跑法：bash tests/release-gate-shards.test.sh
# 依赖：python3 + PyYAML（GitHub 的 ubuntu 运行器自带）。
set -uo pipefail
. "$(dirname "$0")/lib/report.sh"
cd "$(dirname "$0")/.."

out=$(python3 - .github/workflows/release.yml .github/workflows/tests.yml <<'PY'
import re, sys, yaml

def split_of(text, job_id, label):
    """→ (shards, jobs, problems) for one workflow's test job."""
    probs = []
    job = (yaml.safe_load(text).get("jobs") or {}).get(job_id)
    if not isinstance(job, dict):
        return None, None, [f"{label}: 没有任务 {job_id}"]
    shards = ((job.get("strategy") or {}).get("matrix") or {}).get("shard")
    if not isinstance(shards, list) or not shards:
        return None, None, [f"{label}: {job_id} 的 matrix.shard 不是非空列表"]
    n = len(shards)
    if shards != list(range(1, n + 1)):
        probs.append(f"{label}: matrix.shard 不是 1..{n}：{shards}")
    def denom(s, what):
        m = re.search(r"\$\{\{ *matrix\.shard *\}\}/(\d+)", s or "")
        if not m:
            probs.append(f"{label}: {what} 里没有 ${{{{ matrix.shard }}}}/N")
        elif int(m.group(1)) != n:
            probs.append(f"{label}: {what} 写的是 /{m.group(1)}，矩阵是 {n} 片")
    denom(job.get("name"), "任务名")
    runs = [st for st in job.get("steps") or [] if "tests/run.sh --ci" in str(st.get("run", ""))]
    if len(runs) != 1:
        return n, None, probs + [f"{label}: 跑 tests/run.sh --ci 的步骤有 {len(runs)} 个，应为 1 个"]
    st = runs[0]
    denom(st.get("name"), "步骤名")
    cmd = st["run"]
    m = re.search(r"--shard +\$\{\{ *matrix\.shard *\}\}/(\d+)", cmd)
    if not m:
        probs.append(f"{label}: 命令里没有 --shard ${{{{ matrix.shard }}}}/N")
    elif int(m.group(1)) != n:
        probs.append(f"{label}: 命令写的是 --shard …/{m.group(1)}，矩阵是 {n} 片")
    jm = re.findall(r"(?:^|\s)-j +(\d+)(?=\s|$)", cmd)
    if len(jm) != 1:
        return n, None, probs + [f"{label}: 命令里的 -j 有 {len(jm)} 个，应为 1 个"]
    return n, int(jm[0]), probs

def check(release_text, tests_text):
    rn, rj, probs = split_of(release_text, "gate", "release.yml")
    tn, tj, p2 = split_of(tests_text, "shard", "tests.yml")
    probs += p2
    if rn is not None and tn is not None and rn != tn:
        probs.append(f"片数不同：release.yml {rn}，tests.yml {tn}")
    if rj is not None and tj is not None and rj != tj:
        probs.append(f"-j 不同：release.yml {rj}，tests.yml {tj}")
    return probs, (rn, rj, tn, tj)

rel, tst = (open(p).read() for p in sys.argv[1:3])
probs, got = check(rel, tst)
print(f"INFO 真实文件：release.yml {got[0]} 片 × -j {got[1]}，tests.yml {got[2]} 片 × -j {got[3]}")
print(("OK" if not probs else "BAD") + " 真实的两个文件一致" + ("" if not probs else "：" + "；".join(probs)))
print(("OK" if None not in got else "BAD") + " 真实文件里片数和 -j 都读到了")

def sub(text, old, new):
    assert text.count(old) == 1, old
    return text.replace(old, new)

# 改过一处的副本：检查必须报出来（坏输入喂给真实检查，必须拒绝）。expect = 报告里应出现的字样
N = got[0]
J = got[1]
shards = "[" + ", ".join(str(k) for k in range(1, N + 1)) + "]"
more = "[" + ", ".join(str(k) for k in range(1, N + 2)) + "]"
cases = [
    ("只改 release.yml 的片数（矩阵、命令、任务名、步骤名一起改）",
     lambda r, t: (sub(sub(sub(sub(r, f"shard: {shards}", f"shard: {more}"),
                                   f"/{N} -j", f"/{N+1} -j"),
                           f"gate ${{{{ matrix.shard }}}}/{N}", f"gate ${{{{ matrix.shard }}}}/{N+1}"),
                   f"Tests, shard ${{{{ matrix.shard }}}}/{N}", f"Tests, shard ${{{{ matrix.shard }}}}/{N+1}"), t),
     "片数不同"),
    ("只改 tests.yml 的片数（矩阵、命令、任务名、步骤名一起改）",
     lambda r, t: (r, sub(sub(sub(sub(t, f"shard: {shards}", f"shard: {more}"),
                                  f"/{N} -j", f"/{N+1} -j"),
                              f"name: shard ${{{{ matrix.shard }}}}/{N}", f"name: shard ${{{{ matrix.shard }}}}/{N+1}"),
                          f"Run shard ${{{{ matrix.shard }}}}/{N}", f"Run shard ${{{{ matrix.shard }}}}/{N+1}")),
     "片数不同"),
    ("只改 release.yml 的 -j", lambda r, t: (sub(r, f"/{N} -j {J} ", f"/{N} -j {J+1} "), t), "-j 不同"),
    ("只改 tests.yml 的 -j", lambda r, t: (r, sub(t, f"/{N} -j {J} ", f"/{N} -j {J+1} ")), "-j 不同"),
    ("只改 release.yml 命令里的 N", lambda r, t: (sub(r, f"/{N} -j", f"/{N+1} -j"), t), "release.yml: 命令写的是"),
    ("只改 tests.yml 命令里的 N", lambda r, t: (r, sub(t, f"/{N} -j", f"/{N+1} -j")), "tests.yml: 命令写的是"),
    ("只改 release.yml 的矩阵", lambda r, t: (sub(r, f"shard: {shards}", f"shard: {more}"), t), "release.yml: 命令写的是"),
    ("只改 release.yml 任务名里的 N",
     lambda r, t: (sub(r, f"gate ${{{{ matrix.shard }}}}/{N}", f"gate ${{{{ matrix.shard }}}}/{N+1}"), t), "release.yml: 任务名"),
    ("去掉 release.yml 命令里的 -j", lambda r, t: (sub(r, f"/{N} -j {J} ", f"/{N} "), t), "release.yml: 命令里的 -j 有 0 个"),
]
for name, mut, expect in cases:
    try:
        r2, t2 = mut(rel, tst)
    except AssertionError as e:
        print(f"BAD 副本「{name}」造不出来（原文里找不到 {e}）")
        continue
    p, _ = check(r2, t2)
    hit = any(expect in x for x in p)
    print(("OK" if hit else "BAD") + f" 副本「{name}」被拦下：" + ("；".join(p) if p else "（没有报告）"))
PY
)
rc=$?
echo "$out"
PASS=$(grep -c '^OK ' <<<"$out")
FAIL=$(grep -c '^BAD ' <<<"$out")
[ "$rc" -eq 0 ] || { echo "检查脚本异常退出：$rc"; FAIL=$((FAIL + 1)); }
[ "$PASS" -ge 11 ] || { echo "通过的断言只有 $PASS 条，少于 11 条（检查没跑完）"; FAIL=$((FAIL + 1)); }
echo
echo "通过 $PASS，失败 $FAIL"
report_counts "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]

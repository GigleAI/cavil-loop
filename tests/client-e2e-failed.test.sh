#!/usr/bin/env bash
# kind: e2e
# 每晚完整测试红了，失败报告要写出「红的是哪几项」：网页版界面测试（Playwright on WebKit）和真实应用测试
# （WebDriver 驱动真正的桌面应用）两套都要（GitHub#877；之前只有网页版那套有，真实应用红了报告只能写「没取到」）。
#
# 做法：用 tests/lib/gha_expr.py 的 run-job 按 .github/workflows/client.yml 原文跑 `e2e` 任务的每一步——
# 步骤的 if、env、工作目录、任务输出都照 yml 原文求值；只把两套测试那两步的命令换成「把一份 Playwright 结果
# 文件复制到 $PLAYWRIGHT_JSON_OUTPUT_FILE，再以给定退出码结束」（写到哪由 yml 原文的 env 决定），构建 / 启动
# 自检一步和 uses 步骤给定退出码；「The UI tests that failed」那一步原样跑真实的
# `node scripts/full-tests.mjs failed`。所以 yml 里文件名对不上、条件写错、读错了那一份，这里都会红。
# 真实应用那一步另有两例原样跑 yml 里的命令（`xvfb-run -a npm run test:tauri -- --reporter=list,json`，
# 经 npm、scripts/with-tmp.mjs 到 playwright，复审第 1 轮问题 1）：只把最贵的两样换成 PATH 上的替身——
# xvfb-run（去掉 -a 直接执行后面的命令）和 playwright（照 Playwright 的规则：命令行的 --reporter 取代配置里的
# reporter，没给就用 -c 配置文件里写的；reporter 里有 json 才把一份夹具写到 $PLAYWRIGHT_JSON_OUTPUT_FILE，
# 再以给定退出码结束）。所以删掉 --reporter=list,json 或换掉 -c 那份配置，这两例会红。网页版那一步要先
# 构建界面（scripts/build.mjs 要装好的依赖），这里仍换掉命令。
#
# 用另一份工作流跑同样的断言（复核「改坏的工作流会红」时用）：CLIENT_E2E_WORKFLOW=<yml> bash tests/client-e2e-failed.test.sh
#
# 夹具 tests/fixtures/client-e2e-failed/{web,tauri}.json 是两份真实的 Playwright 1.64.1 JSON 结果：
# 各一个临时 spec（web：e2e/app.spec.ts，一个过、describe 'graph' 里一个红；tauri：tauri/real-window.spec.ts，
# 一个红、一个过），`PLAYWRIGHT_JSON_OUTPUT_FILE=<文件> playwright test -c <只有 testDir 的配置>
# --reporter=list,json` 生成，之后把本机路径换成 /work/client/…（不影响 full-tests.mjs 读的字段）。
#
# 跑法：bash tests/client-e2e-failed.test.sh
# 依赖：python3 + PyYAML、node（GitHub 的 ubuntu 运行器自带）。
set -uo pipefail
. "$(dirname "$0")/lib/report.sh"
REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
GHA="$REPO_DIR/tests/lib/gha_expr.py"
WF="${CLIENT_E2E_WORKFLOW:-$REPO_DIR/.github/workflows/client.yml}"
FIX="$REPO_DIR/tests/fixtures/client-e2e-failed"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
pass=0 fail=0

check() {   # <what> <got> <want>
    if [ "$2" = "$3" ]; then
        pass=$((pass + 1)); echo "  ✓ $1"
    else
        fail=$((fail + 1)); echo "  ✗ $1"; echo "      got:  $2"; echo "      want: $3"
    fi
}

WEB_LINE='app.spec.ts:4 graph › empty spot clears the selection'
TAURI_LINE='real-window.spec.ts:2 real app: sign in, sync, a change, then click a link in the discussion'
UNREADABLE='（Playwright 的结果文件读不到或看不懂，红的是哪几项见这个任务的日志）'

# the fixtures themselves: real reports, each naming one red test of its own suite
check "fixture web.json → its red test" "$(node "$REPO_DIR/client/scripts/full-tests.mjs" failed "$FIX/web.json")" "$WEB_LINE"
check "fixture tauri.json → its red test" "$(node "$REPO_DIR/client/scripts/full-tests.mjs" failed "$FIX/tauri.json")" "$TAURI_LINE"

echo "-- run-job itself, on a small workflow"
mkdir -p "$TMP/ws/sub" "$TMP/temp"
cat > "$TMP/mini.yml" <<'YML'
on: push
defaults:
  run:
    working-directory: sub
jobs:
  j:
    outputs:
      a: ${{ steps.one.outputs.a }}
      b: ${{ steps.one.outputs.b }}
      skipped: ${{ steps.plain.outputs.x }}
    steps:
      - uses: actions/checkout@v4
      - id: one
        run: |
          echo "a=1" >> "$GITHUB_OUTPUT"
          printf 'b<<EOF\nx\ny\nEOF\n' >> "$GITHUB_OUTPUT"
          pwd > "$RUNNER_TEMP/pwd"
      - id: green
        if: success()
        run: "true"
      - id: bad
        run: exit 3
      - id: plain
        run: echo "x=1" >> "$GITHUB_OUTPUT"
      - id: cond
        if: steps.bad.outcome == 'failure'
        run: "true"
      - id: onfail
        if: failure()
        run: "true"
      - id: always
        if: always()
        run: "true"
      - id: succ
        if: success()
        run: "true"
      - id: env
        if: always()
        env:
          X: ${{ steps.bad.outcome }}-${{ steps.plain.outcome }}
        run: test "$X" = failure-skipped
  pipe:
    steps:
      - id: plain
        run: false | true
      - id: bash
        shell: bash
        run: false | true
YML
mini() {   # <job> <scenario JSON> → $OUT, $RC
    printf '%s' "$2" > "$TMP/mini.json"
    OUT="$(python3 "$GHA" run-job "$TMP/mini.yml" "$1" "$TMP/mini.json" 2>&1)"; RC=$?
}
o() { jq -r "$1" <<<"$OUT"; }
mini j "{\"workspace\":\"$TMP/ws\",\"temp\":\"$TMP/temp\",\"steps\":{\"actions/checkout@v4\":{\"exit\":0}}}"
check "runs (exit 0)" "$RC" 0
check "step order as written" "$(o '.order | join(",")')" "actions/checkout@v4,one,green,bad,plain,cond,onfail,always,succ,env"
check "all green so far → success() steps run, no if = success()" "$(o '[.steps["actions/checkout@v4","one","green"].outcome] | join(",")')" "success,success,success"
check "a failing step → failure" "$(o '.steps.bad.outcome')" failure
check "after it: a step with no if, and success() — skipped" "$(o '[.steps.plain.outcome, .steps.succ.outcome] | join(",")')" "skipped,skipped"
check "… an if with no status function is success() && (…): skipped although true" "$(o '.steps.cond.outcome')" skipped
check "… failure() and always() run" "$(o '[.steps.onfail.outcome, .steps.always.outcome] | join(",")')" "success,success"
check "steps.<id>.outcome in env: failure / skipped" "$(o '.steps.env.outcome')" success
check "step outputs, both forms, and the job's outputs from them" "$(o '[.steps.one.outputs.a, .outputs.a, .outputs.b] | join("|")')" "1|1|x
y"
check "a skipped step's output → empty job output" "$(o '.outputs.skipped')" ""
check "defaults.run.working-directory under the workspace" "$(cat "$TMP/temp/pwd")" "$TMP/ws/sub"
mini j "{\"workspace\":\"$TMP/ws\",\"temp\":\"$TMP/temp\"}"
check "a uses step the scenario gives no result → refused" "$RC:$(grep -c 'scenario must give its exit code' <<<"$OUT")" "1:1"
mini j "{\"workspace\":\"$TMP/ws\",\"temp\":\"$TMP/temp\",\"steps\":{\"actions/checkout@v4\":{\"exit\":0},\"nope\":{\"exit\":0}}}"
check "a scenario naming a step the job lacks → refused" "$RC:$(grep -c 'does not have' <<<"$OUT")" "1:1"
mini j "{\"workspace\":\"$TMP/ws\",\"temp\":\"$TMP/temp\",\"steps\":{\"actions/checkout@v4\":{\"exit\":1}}}"
check "a uses step given exit 1 → failed, the next plain step skipped" "$(o '[.steps["actions/checkout@v4"].outcome, .steps.one.outcome] | join(",")')" "failure,skipped"
mini pipe "{\"workspace\":\"$TMP/ws\",\"temp\":\"$TMP/temp\"}"
check "no shell: bash -e (no pipefail); shell: bash → pipefail" "$(o '[.steps.plain.outcome, .steps.bash.outcome] | join(",")')" "success,failure"
check "outside run-job: steps context still unknown (eval refuses it)" "$(python3 "$GHA" eval "steps.ui.outcome" '{"needs":{}}' 2>&1 | grep -c 'unknown context steps')" 1
check "outside run-job: failure() still looks at needs" "$(python3 "$GHA" eval "failure()" '{"needs":{"a":{"result":"failure"}}}'):$(python3 "$GHA" eval "failure()" '{"needs":{"a":{"result":"success"}}}')" "true:false"

echo "-- client.yml's e2e job, its steps as written (GitHub#877)"
UI='UI tests (Playwright on WebKit, real window + real back end)'
SMOKE='The app itself on Linux (Tauri window + IPC + back end) starts'
TAURI='The real app over WebDriver (sign in, sync, a change, the shell'"'"'s link and navigation handlers)'
FAILED=failed   # "The UI tests that failed": a step with an id is keyed by it
UPLOAD='Upload screenshots'
# the stand-ins for the real-app step run as written (see the header)
mkdir -p "$TMP/bin"
cat > "$TMP/bin/xvfb-run" <<'SH'
#!/usr/bin/env bash
[ "${1:-}" = -a ] && shift
exec "$@"
SH
cat > "$TMP/bin/playwright" <<'SH'
#!/usr/bin/env bash
# Playwright's rule: --reporter on the command line replaces the config's reporters
printf '%s\n' "$PWD" "$@" > "$FAKE_PW_ARGS"
conf= rep=
while [ $# -gt 0 ]; do
    case "$1" in
        -c|--config) conf="$2"; shift ;;
        --reporter=*) rep="${1#--reporter=}" ;;
        --reporter) rep="$2"; shift ;;
    esac
    shift
done
[ -n "$rep" ] || rep="$(grep -o "\['[a-z]*'" "${conf:?no -c config}" | tr -d "['" | paste -sd, -)"
case ",$rep," in *,json,*) cp "$FAKE_PW_REPORT" "${PLAYWRIGHT_JSON_OUTPUT_FILE:?json reporter without an output file}" ;; esac
exit "${FAKE_PW_EXIT:-0}"
SH
chmod +x "$TMP/bin/xvfb-run" "$TMP/bin/playwright"
# The job's checkout: a copy of the client files these steps use, without node_modules — `npm run` puts
# client/node_modules/.bin ahead of PATH, so on a box with the client's packages installed the real
# Playwright would run instead of the stand-in.
WS="$TMP/checkout"
mkdir -p "$WS/client/test"
cp -r "$REPO_DIR/client/package.json" "$REPO_DIR/client/playwright.tauri.config.ts" "$REPO_DIR/client/scripts" "$WS/client/"
cp -r "$REPO_DIR/client/test/support" "$WS/client/test/"
# play <ui cmd> <smoke exit> <tauri cmd, or empty: run as written> → $OUT (the run-job result), $RC
play() {
    rm -rf "$TMP/rt" "$TMP/sys" "$TMP/pw-args"; mkdir -p "$TMP/rt" "$TMP/sys"
    jq -n --arg ws "$WS" --arg temp "$TMP/rt" --arg ui "$1" --arg sn "$SMOKE" --argjson smoke "$2" --arg tauri "$3" \
        '{github: {event_name: "schedule", ref: "refs/heads/main"}, inputs: {}, vars: {},
          needs: {mode: {result: "success", outputs: {sha: "0123"}}}, workspace: $ws, temp: $temp,
          steps: ({"actions/checkout@v4": {exit: 0}, "./.github/actions/client-setup": {exit: 0},
                  "actions/upload-artifact@v4": {exit: 0},
                  ui: {run: $ui}, ($sn): {exit: $smoke}} + (if $tauri == "" then {} else {tauri: {run: $tauri}} end))}' > "$TMP/e2e.json"
    OUT="$(PATH="$TMP/bin:$PATH" TMPDIR="$TMP/sys" FAKE_PW_ARGS="$TMP/pw-args" FAKE_PW_REPORT="$FIX/tauri.json" \
        python3 "$GHA" run-job "$WF" e2e "$TMP/e2e.json" 2>&1)"; RC=$?
}
k() { jq -r --arg s "$1" '.steps[$s].outcome' <<<"$OUT"; }
out_failed() { jq -r '.outputs.failed' <<<"$OUT"; }
# a test step: put a report where the yml says (or none), exit with the given code
rep() { echo "cp '$FIX/$1.json' \"\$PLAYWRIGHT_JSON_OUTPUT_FILE\"; exit $2"; }

play "$(rep web 0)" 0 "$(rep tauri 0)"
check "all green: runs" "$RC" 0
check "all green: every step but the failed-tests one succeeded, that one skipped" \
    "$(k ui),$(k "$SMOKE"),$(k tauri),$(k "$FAILED"),$(k "$UPLOAD")" "success,success,success,skipped,success"
check "all green: the job hands on no failed tests" "$(out_failed)" ""

play "$(rep web 1)" 0 "$(rep tauri 1)"
check "web red: start-up check and real app skipped" "$(k "$SMOKE"),$(k tauri)" "skipped,skipped"
check "web red: the failed-tests step did run" "$(k "$FAILED")" success
check "web red: the job hands on the web report's red test" "$(out_failed)" "$WEB_LINE"

play "$(rep web 0)" 0 "$(rep tauri 1)"
check "web green, real app red: the failed-tests step ran" "$(k tauri),$(k "$FAILED")" "failure,success"
check "web green, real app red: the job hands on the real app's red test, nothing of the web report" "$(out_failed)" "$TAURI_LINE"

play "$(rep web 0)" 1 "$(rep tauri 1)"
check "start-up check red: real app and failed-tests step skipped" "$(k "$SMOKE"),$(k tauri),$(k "$FAILED")" "failure,skipped,skipped"
check "start-up check red: no failed tests handed on (the report says it got none)" "$(out_failed)" ""

play "$(rep web 0)" 0 'exit 1'
check "real app red without a report: the failed-tests step ran" "$(k tauri),$(k "$FAILED")" "failure,success"
check "real app red without a report: says the report is unreadable, never the web one's tests" "$(out_failed)" "$UNREADABLE"

echo "-- the real-app step's own command, as written (npm → with-tmp.mjs → playwright; review round 1 problem 1)"
FAKE_PW_EXIT=1 play "$(rep web 0)" 0 ""
check "real app red, run as written: the test program was started with the tauri config" \
    "$(sed -n 1p "$TMP/pw-args" 2>/dev/null | sed "s#^$WS/##"):$(grep -cx -- 'playwright.tauri.config.ts' "$TMP/pw-args" 2>/dev/null)" "client:1"
check "real app red, run as written: step red, failed-tests step ran" "$(k tauri),$(k "$FAILED")" "failure,success"
check "real app red, run as written: its own report written and its red test handed on" "$(out_failed)" "$TAURI_LINE"
FAKE_PW_EXIT=0 play "$(rep web 0)" 0 ""
check "real app green, run as written: step green, nothing handed on" "$(k tauri),$(k "$FAILED"),$(out_failed)" "success,skipped,"
check "… its report was still written to its own file" "$(test -s "$TMP/rt/playwright-tauri.json" && echo yes)" yes

if [ "$fail" -gt 0 ] && [ -n "$OUT" ]; then echo "last run-job output:"; jq -r '.steps | to_entries[] | "\(.key): \(.value.outcome)\n\(.value.log // "" | .[-800:])"' <<<"$OUT" 2>/dev/null || echo "$OUT"; fi
report_counts "$pass" "$fail"
echo "pass=$pass fail=$fail"
[ "$fail" -eq 0 ]

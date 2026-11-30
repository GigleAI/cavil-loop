#!/usr/bin/env node
// The nightly full UI tests (GitHub#785): .github/workflows/client.yml's nightly run (and a manual
// run on main with "publish", which is the nightly run by hand) also runs the `e2e` job — the full
// tests a release runs (Playwright on WebKit + the real back end, the real app on Linux) — on main's
// tip, whether or not that night builds a development build. Before GitHub#785 they ran only weekly
// and before a release, so a client change that left a UI test behind was first seen when the week's
// client release failed (GitHub#694, #705, #783).
//
// Two commands, one per end of that job:
//
//   plan     run by the mode job: has this very commit already passed the full tests in a run of this
//            workflow (any trigger: an earlier night, the weekly run, a client/v* tag, a manual run)?
//              an earlier run of client.yml on this commit whose job `client full tests (Linux)`
//              (E2E_JOB) concluded success, in any attempt                      → skip ("full=false")
//              none                                                             → run
//              the run list or a run's job list cannot be read whole            → run ("can't tell")
//            Running when it cannot tell costs one extra run; skipping when it cannot tell could hide a
//            red commit. Runs of release.yml (its client release calls this workflow) are not looked
//            at: missing them only means running once more.
//              node scripts/full-tests.mjs plan --sha <commit> [--repo GigleAI/cavil-loop] [--self <run id>]
//              → full=true|false and full_why=<one line> to $GITHUB_OUTPUT (when set), why on stdout
//
//   failed   run by the e2e job after a red Playwright run: the tests that failed, one line each
//            (`file:line title`), from Playwright's JSON report; at most MAX_LINES, then "… N more".
//            A report it cannot read gives one line saying so (never an empty list for a red run).
//              node scripts/full-tests.mjs failed <report.json>
//              → the lines on stdout; with $GITHUB_OUTPUT also `failed<<…` (the job's output, read by
//                the nightly failure report: scripts/release_failure_report.py)
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** The e2e job's name in client.yml (`jobs.e2e.name`), as the run's job list shows it. */
export const E2E_JOB = 'client full tests (Linux)';
export const MAX_LINES = 30;
const FULL_SHA = /^[0-9a-f]{40}$/;

/**
 * The decision, from what was read. `runs` = this workflow's runs on the commit (array) or 'unreadable';
 * `jobsOf(id)` = that run's jobs (every attempt) or 'unreadable'; `self` = this run's id (never counted).
 * → { full, why }
 */
export function plan({ runs, jobsOf, self }) {
  if (!Array.isArray(runs)) return { full: true, why: '读不到这个提交上 Client 工作流的运行列表，不知道完整界面测试有没有通过过：照常跑' };
  let unreadable = 0;
  for (const r of runs) {
    if (String(r?.id) === String(self ?? '')) continue;
    const jobs = jobsOf(r?.id);
    if (!Array.isArray(jobs)) {
      unreadable++;
      continue;
    }
    if (jobs.some((j) => j?.name === E2E_JOB && j?.conclusion === 'success')) {
      return { full: false, why: `这个提交的完整界面测试已经在运行 ${r.id} 里通过：这次不再跑` };
    }
  }
  if (unreadable) return { full: true, why: `这个提交有 ${unreadable} 次运行的任务列表读不到，不知道完整界面测试有没有通过过：照常跑` };
  return { full: true, why: '这个提交还没有通过过完整界面测试：跑' };
}

/** Every page of a list endpoint, `key` of each page; throws when a read fails or a page is not a list. */
function readAll(path, key) {
  const out = execFileSync('gh', ['api', '--paginate', '--slurp', path], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const pages = JSON.parse(out);
  if (!Array.isArray(pages) || !pages.every((p) => Array.isArray(p?.[key]) && Number.isInteger(p?.total_count))) {
    throw new Error(`GitHub 返回的 ${key} 列表看不懂`);
  }
  const all = pages.flatMap((p) => p[key]);
  if (all.length < (pages[0]?.total_count ?? 0)) throw new Error(`${key} 列表没读全`);
  return all;
}

/**
 * The failed tests in a Playwright JSON report (its `suites` tree; a test is failed when its status is
 * `unexpected`) → lines `file:line title › …`, or null when the report cannot be read.
 */
export function failedTests(report) {
  if (!report || !Array.isArray(report.suites)) return null;
  const out = [];
  // a top-level suite is a file (its title is the file name, already in `spec.file`); below it, describe blocks
  const walk = (suite, path, top) => {
    const here = !top && suite?.title ? [...path, suite.title] : path;
    for (const spec of suite?.specs ?? []) {
      for (const t of spec?.tests ?? []) {
        if (t?.status !== 'unexpected') continue;
        const project = t.projectName ? `[${t.projectName}] ` : '';
        out.push(`${spec.file}:${spec.line} ${project}${[...here, spec.title].join(' › ')}`);
      }
    }
    for (const s of suite?.suites ?? []) walk(s, here, false);
  };
  for (const s of report.suites) walk(s, [], true);
  return out;
}

/** The lines the e2e job hands on: the failed tests, capped, or one line saying what could not be read. */
export function failedLines(text) {
  let report = null;
  try {
    report = JSON.parse(text);
  } catch {
    report = null;
  }
  const list = failedTests(report);
  if (list === null) return ['（Playwright 的结果文件读不到或看不懂，红的是哪几项见这个任务的日志）'];
  if (list.length === 0) return ['（Playwright 没有记下红的测试：可能是启动、构建或超时失败，见这个任务的日志）'];
  return list.length > MAX_LINES ? [...list.slice(0, MAX_LINES), `…另有 ${list.length - MAX_LINES} 项`] : list;
}

function main() {
  const a = process.argv.slice(2);
  const opt = (n) => {
    const i = a.indexOf(`--${n}`);
    return i >= 0 ? a[i + 1] : undefined;
  };
  if (a[0] === 'failed') {
    let text = '';
    try {
      text = readFileSync(a[1] ?? '', 'utf8');
    } catch {
      text = '';
    }
    const lines = failedLines(text);
    console.log(lines.join('\n'));
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `failed<<CAVIL_FAILED_EOF\n${lines.join('\n')}\nCAVIL_FAILED_EOF\n`);
    return;
  }
  if (a[0] !== 'plan') throw new Error('用法：full-tests.mjs plan --sha <提交> | failed <结果文件>');
  const repo = opt('repo') ?? 'GigleAI/cavil-loop';
  const sha = opt('sha');
  if (!FULL_SHA.test(sha ?? '')) throw new Error(`--sha 不是完整的提交号：${sha}`);
  let runs;
  try {
    runs = readAll(`repos/${repo}/actions/workflows/client.yml/runs?head_sha=${sha}&per_page=100`, 'workflow_runs');
  } catch (e) {
    console.log(`::warning::读运行列表失败：${String(e.stderr ?? e.message).trim()}`);
    runs = 'unreadable';
  }
  const jobsOf = (id) => {
    try {
      return readAll(`repos/${repo}/actions/runs/${id}/jobs?filter=all&per_page=100`, 'jobs');
    } catch (e) {
      console.log(`::warning::读运行 ${id} 的任务列表失败：${String(e.stderr ?? e.message).trim()}`);
      return 'unreadable';
    }
  };
  const r = plan({ runs, jobsOf, self: opt('self') ?? process.env.GITHUB_RUN_ID });
  console.log(`${r.full ? '跑' : '不跑'}完整界面测试：${r.why}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `full=${r.full}\nfull_why=${r.why.replace(/\n/g, ' ')}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (e) {
    console.log(`::error::${e.message}`);
    process.exit(1);
  }
}

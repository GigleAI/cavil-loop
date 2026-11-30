// The nightly full UI tests (GitHub#785, scripts/full-tests.mjs) — the real script, run the way the
// workflow runs it: `plan` against a fake `gh` that answers the run list and each run's job list (or
// fails), `failed` on a report written by a real Playwright run of a small spec file.
//
// Skipping is only allowed on positive evidence (this commit's full tests passed in an earlier run);
// anything it cannot read means "run".

import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempDir } from './helpers';
import { E2E_JOB, MAX_LINES } from '../../scripts/full-tests.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT = join(root, 'scripts', 'full-tests.mjs');
const SHA = 'c'.repeat(40);

// FAKE_RUNS: the run list's pages (JSON) or "fail"; FAKE_JOBS: { "<run id>": pages | "fail" }
const FAKE_GH = `#!/usr/bin/env node
const fs = require('fs');
fs.appendFileSync(process.env.FAKE_GH_CALLS, JSON.stringify(process.argv.slice(2)) + '\\n');
const path = process.argv[process.argv.length - 1];
const fail = () => { process.stderr.write('HTTP 502: Bad Gateway\\n'); process.exit(1); };
let m = path.match(/actions\\/runs\\/(\\d+)\\/jobs/);
if (m) {
  const j = JSON.parse(process.env.FAKE_JOBS || '{}')[m[1]];
  if (j === undefined || j === 'fail') fail();
  process.stdout.write(JSON.stringify(j));
  process.exit(0);
}
if (process.env.FAKE_RUNS === 'fail') fail();
process.stdout.write(process.env.FAKE_RUNS);
`;

function fakeGh() {
  const dir = tempDir();
  writeFileSync(join(dir, 'gh'), FAKE_GH);
  chmodSync(join(dir, 'gh'), 0o755);
  return dir;
}

const runsPage = (...ids: number[]) => [{ total_count: ids.length, workflow_runs: ids.map((id) => ({ id, head_sha: SHA })) }];
const jobsPage = (...jobs: [string, string | null][]) => [{ total_count: jobs.length, jobs: jobs.map(([name, conclusion]) => ({ name, conclusion })) }];

function plan(runs: unknown, jobs: Record<string, unknown>, sha = SHA) {
  const bin = fakeGh();
  const out = join(bin, 'out');
  writeFileSync(out, '');
  const calls = join(bin, 'calls');
  const r = spawnSync('node', [SCRIPT, 'plan', '--sha', sha, '--repo', 'o/r'], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, GITHUB_OUTPUT: out, GITHUB_RUN_ID: '900', FAKE_GH_CALLS: calls, FAKE_RUNS: typeof runs === 'string' ? runs : JSON.stringify(runs), FAKE_JOBS: JSON.stringify(jobs) },
  });
  const o = readFileSync(out, 'utf8');
  return {
    status: r.status,
    stdout: r.stdout,
    full: o.match(/^full=(.*)$/m)?.[1],
    why: o.match(/^full_why=(.*)$/m)?.[1] ?? '',
    calls: existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as string[]) : [],
  };
}

describe('full-tests plan: has this commit already passed the full tests?', () => {
  it('the job name it looks for is the e2e job of client.yml', () => {
    const wf = readFileSync(join(root, '..', '.github', 'workflows', 'client.yml'), 'utf8');
    expect(wf.match(/^ {2}e2e:\n {4}name: (.+)$/m)?.[1]).toBe(E2E_JOB);
  });

  it('an earlier run on this commit passed them → skip', () => {
    const r = plan(runsPage(900, 801), { 801: jobsPage(['client build mode', 'success'], [E2E_JOB, 'success']) });
    expect([r.status, r.full]).toEqual([0, 'false']);
    expect(r.why).toContain('801');
    // what it read: this workflow's runs on this commit (every page), and every attempt's jobs
    expect(r.calls[0]).toEqual(['api', '--paginate', '--slurp', `repos/o/r/actions/workflows/client.yml/runs?head_sha=${SHA}&per_page=100`]);
    expect(r.calls.some((c) => c.at(-1) === 'repos/o/r/actions/runs/801/jobs?filter=all&per_page=100')).toBe(true);
  });

  it('this very run is never asked (its own e2e job has not run yet)', () => {
    const r = plan(runsPage(900), {});
    expect([r.status, r.full]).toEqual([0, 'true']);
    expect(r.calls.some((c) => c.at(-1)?.includes('/runs/900/'))).toBe(false);
    expect(r.why).toContain('还没有通过过');
  });

  it('earlier runs where the full tests failed, were skipped or did not run → run', () => {
    const r = plan(runsPage(801, 802, 803), {
      801: jobsPage([E2E_JOB, 'failure']),
      802: jobsPage([E2E_JOB, 'skipped'], ['client quick tests (Linux)', 'success']),
      803: jobsPage([E2E_JOB, null]),
    });
    expect([r.status, r.full]).toEqual([0, 'true']);
    expect(r.calls.filter((c) => c.at(-1)?.includes('/jobs?')).length).toBe(3);
  });

  it('a job of another name that passed does not count (only the full tests)', () => {
    const r = plan(runsPage(801), { 801: jobsPage(['client quick tests (Linux)', 'success'], [`${E2E_JOB} x`, 'success']) });
    expect(r.full).toBe('true');
  });

  it('a pass in any attempt counts (a re-run that went green)', () => {
    const r = plan(runsPage(801), { 801: jobsPage([E2E_JOB, 'failure'], [E2E_JOB, 'success']) });
    expect(r.full).toBe('false');
  });

  it('the run list cannot be read → run', () => {
    const r = plan('fail', {});
    expect([r.status, r.full]).toEqual([0, 'true']);
    expect(r.why).toContain('读不到');
    expect(r.stdout).toContain('HTTP 502');
  });

  it('a run list cut short (fewer runs than its total) → run, even when a run listed passed', () => {
    const r = plan([{ total_count: 5, workflow_runs: [{ id: 801 }] }], { 801: jobsPage([E2E_JOB, 'success']) });
    expect(r.full).toBe('true');
  });

  it('one run whose jobs cannot be read, none passed → run, saying so', () => {
    const r = plan(runsPage(801, 802), { 801: 'fail', 802: jobsPage([E2E_JOB, 'failure']) });
    expect(r.full).toBe('true');
    expect(r.why).toContain('1 次运行的任务列表读不到');
  });

  it('one run unreadable, another passed → skip (the pass is positive evidence)', () => {
    const r = plan(runsPage(801, 802), { 801: 'fail', 802: jobsPage([E2E_JOB, 'success']) });
    expect(r.full).toBe('false');
  });

  it('a list GitHub answers in an unknown shape → run', () => {
    expect(plan([{ runs: [] }], {}).full).toBe('true');
    expect(plan(runsPage(801), { 801: [{ total_count: 1 }] }).full).toBe('true');
  });

  it('a commit that is not a full sha → fails, no decision', () => {
    const r = plan(runsPage(), {}, 'main');
    expect(r.status).toBe(1);
    expect(r.full).toBeUndefined();
  });
});

// A real Playwright run in a temp dir: the report the e2e job's step reads is Playwright's own.
function playwrightReport(spec: string) {
  const dir = tempDir();
  writeFileSync(join(dir, 'pw.config.mjs'), "export default { testDir: '.', workers: 1 };\n");
  const imp = join(root, 'node_modules', '@playwright', 'test', 'index.mjs');
  writeFileSync(join(dir, 'a.spec.mjs'), `import { test, expect } from ${JSON.stringify(imp)};\n${spec}\n`);
  const report = join(dir, 'report.json');
  spawnSync(join(root, 'node_modules', '.bin', 'playwright'), ['test', '-c', join(dir, 'pw.config.mjs'), '--reporter=list,json'], {
    encoding: 'utf8',
    env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_FILE: report, CI: '' },
  });
  return { dir, report };
}

function failed(file: string) {
  const out = join(dirname(file), 'gh-output');
  writeFileSync(out, '');
  const r = spawnSync('node', [SCRIPT, 'failed', file], { encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: out } });
  const m = readFileSync(out, 'utf8').match(/^failed<<(\S+)\n([\s\S]*?)\n\1\n$/);
  return { status: r.status, lines: r.stdout.trim().split('\n'), output: m?.[2].split('\n') };
}

describe('full-tests failed: which tests were red', () => {
  it('names each failed test (file:line, describe titles), not the passed or skipped ones', () => {
    const { report } = playwrightReport(`
test('passes', () => { expect(1).toBe(1); });
test.describe('group', () => { test.describe('inner', () => { test('fails inside', () => { expect(1).toBe(2); }); }); });
test('fails top', () => { expect(1).toBe(3); });
test.skip('skipped', () => {});
`);
    const r = failed(report);
    expect(r.status).toBe(0);
    expect(r.lines.sort()).toEqual(['a.spec.mjs:4 group › inner › fails inside', 'a.spec.mjs:5 fails top']);
    // the same lines as the job's output, which the nightly failure report quotes
    expect(r.output?.sort()).toEqual(r.lines);
  }, 60_000);

  it(`more than ${MAX_LINES} → the first ${MAX_LINES} and how many more`, () => {
    const { report } = playwrightReport(Array.from({ length: MAX_LINES + 3 }, (_, i) => `test('t${i}', () => { expect(${i}).toBe(-1); });`).join('\n'));
    const r = failed(report);
    expect(r.lines.length).toBe(MAX_LINES + 1);
    expect(r.lines.at(-1)).toBe('…另有 3 项');
  }, 60_000);

  it('a run that failed with no test red (nothing found) → one line saying so, never an empty list', () => {
    const { report } = playwrightReport('');
    const r = failed(report);
    expect(r.lines).toEqual(['（Playwright 没有记下红的测试：可能是启动、构建或超时失败，见这个任务的日志）']);
    expect(r.output).toEqual(r.lines);
  }, 60_000);

  it('no report (Playwright never got that far) or one it cannot read → one line saying so', () => {
    const dir = tempDir();
    expect(failed(join(dir, 'missing.json')).lines).toEqual(['（Playwright 的结果文件读不到或看不懂，红的是哪几项见这个任务的日志）']);
    writeFileSync(join(dir, 'bad.json'), '{"suites": ');
    expect(failed(join(dir, 'bad.json')).output).toEqual(['（Playwright 的结果文件读不到或看不懂，红的是哪几项见这个任务的日志）']);
  });
});

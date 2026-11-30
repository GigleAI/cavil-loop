// GitHub#778: the real app, started on a device, goes through a first use against the fake GitHub —
// sign in (the device flow, approved here on the fake), read a source, open 收件箱 — and reports
// one line (src/app/smoke.ts, `--smoke-test=signin:<owner/repo>`). Then it is started again and
// must find the sign-in kept, without a second device code.
//
// Where it runs (`CAVIL_DEVICE`):
//   ios      every simulator in CAVIL_IOS_DEVICES (comma-separated `udid=layout`, layout = the one the
//            device must show: narrow for an iPhone, wide for a full-screen iPad), the app installed
//            there as CAVIL_IOS_BUNDLE (scripts/ios-sim-check.sh does all of that, then runs this). The
//            credential must be kept in the keychain: after the runs the app's data folder (the cache,
//            the profile) must not contain the token anywhere.
//   linux    the desktop app built in src-tauri/target/debug (xvfb-run when there is no display), on a
//            profile in a temporary folder; Linux has no keychain, so test mode's credential file stands in
//            for it there (the second start then finds the sign-in kept the same way).
//
// Both use the app's own profile, not the start-up check's throwaway one: a kept credential is used only
// when the profile's trust list knows it (crates/core/src/engine.rs `start`).
//
// Not part of `npm test` (vitest.device.config.ts; it needs a built app): `npx vitest run -c vitest.device.config.ts`.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startFakeGitHub, type FakeGitHub } from '../fake-github/server';
import { DEFAULT_OAUTH_CLIENT_ID } from '../../src/shared/config';

const SOURCE = 'GigleAI/cavil-loop';
const LIMIT_MS = 240_000;
/** the longest one permission change on the simulator may take (applesimutils) */
const PERMIT_MS = 150_000;
const device = process.env.CAVIL_DEVICE ?? 'linux';

let fake: FakeGitHub;
let approve: ReturnType<typeof setInterval>;

beforeAll(async () => {
  // the app signs in with its own built-in Client ID, as a person's first start does
  fake = await startFakeGitHub({ oauthClientId: DEFAULT_OAUTH_CLIENT_ID });
  approve = setInterval(() => {
    for (const g of fake.state.grants) if (g.state === 'pending') g.state = 'approved';
  }, 100);
});
afterAll(async () => {
  clearInterval(approve);
  await fake?.close();
});

const testEnv = () => ({ CAVIL_CLIENT_TEST_MODE: '1', CAVIL_CLIENT_TEST_API: fake.api, CAVIL_CLIENT_TEST_WEB: fake.web });

interface Run {
  ok: boolean;
  line: string;
  output: string;
}

/**
 * start one program, wait for its CAVIL_SMOKE line (or the limit), stop it. `note`: another place the
 * line may appear (iOS: the app's own log file, src-tauri/src/lib.rs `smoke_note`), read every 500 ms.
 */
function runUntilLine(cmd: string, args: string[], env: NodeJS.ProcessEnv, stop?: () => void, note?: () => string, startMs?: number): Promise<Run> {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    let done = false;
    const finish = (r: Run) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (started) clearTimeout(started);
      if (poll) clearInterval(poll);
      stop?.();
      p.kill();
      resolve(r);
    };
    const all = () => `${output}${note ? `\n--- the app's own log ---\n${note()}` : ''}`;
    const check = () => {
      const text = all();
      const m = /^(CAVIL_SMOKE_(OK|FAIL)) .*$/m.exec(text);
      if (m) finish({ ok: m[2] === 'OK', line: m[0], output: text });
    };
    const look = (chunk: Buffer) => {
      output += chunk.toString();
      check();
    };
    const poll = note ? setInterval(check, 500) : null;
    // `startMs`: the app's own log must say it started by then, or this launch never got going
    const started = startMs
      ? setTimeout(() => {
          if (!/^start: /m.test(note?.() ?? '')) finish({ ok: false, line: NOT_STARTED, output: all() });
        }, startMs)
      : null;
    p.on('exit', () => poll && clearInterval(poll));
    p.stdout.on('data', look);
    p.stderr.on('data', look);
    p.on('exit', () =>
      setTimeout(() => {
        check();
        finish({ ok: false, line: '(no CAVIL_SMOKE line: the app exited)', output: all() });
      }, 1500),
    );
    const timer = setTimeout(() => {
      if (poll) clearInterval(poll);
      finish({ ok: false, line: '(no CAVIL_SMOKE line within the limit)', output: all() });
    }, LIMIT_MS);
  });
}

/** the simulator never got the app going (a white screen; seen on CI: the app's own log stays empty) */
const NOT_STARTED = '(the app did not start: its own log has no start line)';

const tail = (r: Run) => `${r.line}\n--- output (last 40 lines) ---\n${r.output.split('\n').slice(-40).join('\n')}`;

/** every file under `dir` whose bytes contain `needle` */
function filesContaining(dir: string, needle: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      const st = statSync(p, { throwIfNoEntry: false });
      if (!st) continue;
      if (st.isDirectory()) walk(p);
      else if (st.isFile() && readFileSync(p).includes(needle)) out.push(p);
    }
  };
  walk(dir);
  return out;
}

const same = (a: unknown, b: string) => typeof a === 'string' && a.toLowerCase() === b.toLowerCase();
const LABEL = 'pending/human';
/** the repository's issues on the fake */
const repoIssues = (): any[] => fake.state.repos.get(SOURCE.toLowerCase())!;
/** 收件箱's 待我处理 as the fake holds it: issues carrying the label, written by or assigned to the signed-in account */
function waitingOnAccount(): number {
  const me = fake.state.viewer;
  return repoIssues().filter((i) => i.labels.some((l: any) => (l.name ?? l) === LABEL) && (same(i.user?.login, me) || (i.assignees ?? []).some((a: any) => same(a.login, me)))).length;
}
/** one open issue without the label gets it and the account as assignee, updated now (as on GitHub); its number */
function labelForAccount(): number {
  const me = fake.state.viewer;
  const it = repoIssues().find((i) => i.state === 'open' && !i.pull_request && !i.labels.some((l: any) => (l.name ?? l) === LABEL));
  if (!it) throw new Error('the recording has no open issue without the label');
  it.labels = [...it.labels, { name: LABEL, color: 'ededed' }];
  it.assignees = [{ login: me }];
  it.assignee = { login: me };
  it.updated_at = new Date().toISOString();
  return it.number;
}

if (device === 'ios') {
  const bundle = process.env.CAVIL_IOS_BUNDLE ?? '';
  const devices = (process.env.CAVIL_IOS_DEVICES ?? '').split(',').filter(Boolean).map((d) => d.split('='));
  const simEnv = () => Object.fromEntries(Object.entries(testEnv()).map(([k, v]) => [`SIMCTL_CHILD_${k}`, v]));
  const container = (udid: string) => execFileSync('xcrun', ['simctl', 'get_app_container', udid, bundle, 'data'], { encoding: 'utf8' }).trim();
  /** one start of the app; a start the simulator never got going is tried once more (only that: any line the app wrote counts) */
  const launch = async (udid: string): Promise<Run> => {
    const first = await launchOnce(udid);
    if (first.line !== NOT_STARTED) return first;
    console.log(`${udid}: the app did not start, launching it once more`);
    return launchOnce(udid);
  };
  const launchOnce = (udid: string) => {
    const note = join(container(udid), 'tmp', 'cavil-smoke.log');
    rmSync(note, { force: true });
    return runUntilLine(
      'xcrun',
      ['simctl', 'launch', '--console-pty', '--terminate-running-process', udid, bundle, `--smoke-test=signin:${SOURCE}`],
      { ...process.env, ...simEnv() },
      () => {
        try {
          execFileSync('xcrun', ['simctl', 'terminate', udid, bundle], { stdio: 'ignore' });
        } catch {
          /* already gone */
        }
      },
      () => (existsSync(note) ? readFileSync(note, 'utf8') : '(none yet)'),
      90_000,
    );
  };

  describe('the iOS app on the simulator', () => {
    it('is given a bundle id and at least one device', () => {
      expect(bundle).not.toBe('');
      expect(devices.length).toBeGreaterThan(0);
    });
    for (const [udid, layout] of devices) {
      it(`${udid}: signs in, reads, shows 收件箱 (${layout} layout); a second start finds the sign-in in the keychain; the token is in no file of the app`, async () => {
        const grants = fake.state.grants.length;
        const first = await launch(udid);
        expect(first.ok, tail(first)).toBe(true);
        expect(first.line).toMatch(new RegExp(`signin=fresh; items=\\d+; inbox shown, layout=${layout}$`));
        expect(fake.state.grants.length).toBe(grants + 1);
        const token = fake.state.grants[fake.state.grants.length - 1].token;

        const second = await launch(udid);
        expect(second.ok, tail(second)).toBe(true);
        expect(second.line).toMatch(new RegExp(`signin=kept; items=\\d+; inbox shown, layout=${layout}$`));
        expect(fake.state.grants.length).toBe(grants + 1);

        const data = container(udid);
        expect(existsSync(data), data).toBe(true);
        expect(filesContaining(data, token)).toEqual([]);
      }, 2 * LIMIT_MS + 60_000);

      // GitHub#778: the app icon's number on a phone is 收件箱's 待我处理, and it needs the person's permission. Judged on
      // what the shell records in test mode for each setting (src-tauri/src/desktop.rs `badgeSet`): whether it asked
      // the person, how the setting ended, and the number the system holds on the icon afterwards (UIKit's own read,
      // not the number the app wished for). Permissions are set on the simulator the way a person sets them in
      // Settings, with applesimutils (scripts/ios-sim-check.sh installs it). The three steps run in this order on the
      // profile the starts above signed in and read on.
      const ui = (udid: string) => {
        const alerts = join(container(udid), 'tmp', 'cavil-alerts.jsonl');
        const t0 = Date.now();
        /** one line per step, with the seconds since the step began (a slow simulator shows where its time went) */
        const step = (what: string) => console.log(`${udid} +${Math.round((Date.now() - t0) / 1000)}s ${what}`);
        /** an outside command, without blocking the test's own time limit; it is ended after `ms` */
        const run = (cmd: string, args: string[], ms: number, env?: NodeJS.ProcessEnv) =>
          new Promise<void>((resolve, reject) => {
            execFile(cmd, args, { env, timeout: ms }, (err, _out, errText) => (err ? reject(new Error(`${cmd} ${args.join(' ')}: ${err.message} ${errText}`)) : resolve()));
          });
        const ops = () => (existsSync(alerts) ? readFileSync(alerts, 'utf8') : '');
        const sets = () =>
          ops()
            .split('\n')
            .filter(Boolean)
            .map((l) => JSON.parse(l))
            .filter((r) => r.op === 'badgeSet') as { count: number; asked: boolean; result: string; shown: number }[];
        const waitFor = async (what: string, ok: () => boolean, ms = 60_000) => {
          const until = Date.now() + ms;
          while (!ok()) {
            if (Date.now() > until) {
              const api = fake.log.slice(-15).map((l) => `${l.method} ${l.path} ${l.status}`).join('\n');
              throw new Error(`timed out waiting for ${what}; the shell's record:\n${ops()}\n--- the fake GitHub's last requests ---\n${api}`);
            }
            await new Promise((r) => setTimeout(r, 500));
          }
        };
        const env = { ...process.env, ...simEnv(), SIMCTL_CHILD_CAVIL_CLIENT_TEST_ALERTS_FILE: alerts, SIMCTL_CHILD_CAVIL_CLIENT_TEST_TICK_MS: '3600000' };
        // a permission change restarts the simulator's home screen (applesimutils): a launch meanwhile is refused,
        // so it is tried again for up to about 30 s
        const start = async () => {
          rmSync(alerts, { force: true });
          for (let i = 0; ; i++) {
            try {
              await run('xcrun', ['simctl', 'launch', '--terminate-running-process', udid, bundle], 60_000, env);
              step('app started');
              return;
            } catch (e) {
              if (i >= 10) throw e;
              await new Promise((r) => setTimeout(r, 3000));
            }
          }
        };
        const stop = async () => {
          await run('xcrun', ['simctl', 'terminate', udid, bundle], 30_000).catch(() => undefined);
        };
        // applesimutils restarts the home screen and can take minutes on a busy runner (seen: over 3 on an iPhone):
        // bounded, so a slow one fails this step here instead of running on into the next
        const permit = async (yes: boolean) => {
          await run('applesimutils', ['--byId', udid, '--bundle', bundle, '--setPermissions', `notifications=${yes ? 'YES' : 'NO'}`], PERMIT_MS);
          step(`notifications ${yes ? 'allowed' : 'not allowed'} in Settings`);
        };
        return { ops, sets, waitFor, env, start, stop, permit, run, step };
      };

      it(`${udid}: never decided, the icon number asks the person, and claims nothing while unanswered`, async () => {
        const u = ui(udid);
        // the recording's repository has no labelled item: one waits on the account, so the number is not just 0
        labelForAccount();
        const expected = waitingOnAccount();
        expect(expected).toBeGreaterThan(0);
        await u.start();
        try {
          await u.waitFor(`a setting of ${expected} (it waits up to a minute for each answer)`, () => u.sets().some((r) => r.count === expected), 200_000);
          // the system's question is on screen now (kept with the check's screenshots)
          // a picture only
          await u.run('xcrun', ['simctl', 'io', udid, 'screenshot', join('test-results', 'ios', `${udid}-asking.png`)], 30_000).catch(() => undefined);
          const sets = u.sets();
          expect(sets.some((r) => r.asked)).toBe(true);
          // nobody answered: no setting says it was set, and the system holds no such number
          expect(sets.every((r) => r.result === 'not-allowed')).toBe(true);
          expect(sets.find((r) => r.count === expected)!.shown).not.toBe(expected);
        } finally {
          await u.stop();
        }
      }, 5 * 60_000);

      it(`${udid}: not allowed in Settings, the app says so and does not ask again`, async () => {
        const u = ui(udid);
        await u.permit(false);
        const expected = waitingOnAccount();
        await u.start();
        try {
          await u.waitFor(`a setting of ${expected}`, () => u.sets().some((r) => r.count === expected));
          const r = u.sets().find((x) => x.count === expected)!;
          expect(r).toMatchObject({ asked: false, result: 'not-allowed' });
        } finally {
          await u.stop();
        }
      }, PERMIT_MS + 3 * 60_000);

      it(`${udid}: allowed, the system holds what waits on the account; back from the background it reads at once and the number follows`, async () => {
        const u = ui(udid);
        await u.permit(true);
        const expected = waitingOnAccount();
        await u.start();
        try {
          await u.waitFor(`the icon showing ${expected}`, () => u.sets().some((r) => r.count === expected && r.result === 'set' && r.shown === expected));
          u.step(`the icon shows ${expected}`);
          // to the background (another app in front); meanwhile an item gets the label and the account as assignee
          await u.run('xcrun', ['simctl', 'launch', udid, 'com.apple.Preferences'], 60_000);
          await u.waitFor('the app in the background', () => u.ops().includes('"op":"inactive"'), 30_000);
          u.step('in the background');
          labelForAccount();
          const before = fake.log.length;
          // back in front: the same running app, not a new start
          await u.run('xcrun', ['simctl', 'launch', udid, bundle], 60_000, u.env);
          await u.waitFor('the return reported', () => u.ops().includes('"op":"resumed"'), 30_000);
          u.step('back in front');
          await u.waitFor('a read after the return', () => fake.log.slice(before).some((l) => l.path.startsWith('/api/')), 20_000);
          u.step('read after the return');
          await u.waitFor(`the icon showing ${expected + 1}`, () => u.sets().some((r) => r.count === expected + 1 && r.result === 'set' && r.shown === expected + 1), 60_000);
          u.step(`the icon shows ${expected + 1}`);
        } finally {
          await u.stop();
        }
      }, PERMIT_MS + 6 * 60_000);

      // GitHub#779: the background reminder. iOS wakes the app in the background for about 30 s (its refresh task);
      // the window then runs one ordinary round and the shell completes the task (src-tauri/src/bg_refresh.rs). Measured
      // here: does the web engine of an app in the background run that round through, within the time iOS gives? Two
      // ways to wake it, both reported on one line (`BG_MEASURE …`):
      //   system  the system's own task, started through the debugger as Apple documents for testing
      //           (`_simulateLaunchForTaskWithIdentifier:`). Woken, the run must go through exactly as the stand-in's
      //           must; not woken is accepted only when the system answered the request "unavailable" (what simulators
      //           say) — reported as not verified, and a failing debugger command is reported apart from it
      //   proxy   test mode's stand-in (CAVIL_CLIENT_TEST_BG_PROXY_MS): UIKit's background time (also about 30 s), begun
      //           as the app leaves the front, the run started 5 s later — the same window code, the same shell code
      // The stand-in must have read, notified the item labelled before it and completed as finished, within that time;
      // its success never stands in for a system wake-up that failed.
      it(`${udid}: in the background, a wake-up runs one round — the item labelled meanwhile is notified, then the run is done`, async () => {
        const u = ui(udid);
        const records = () =>
          u
            .ops()
            .split('\n')
            .filter(Boolean)
            .map((l) => JSON.parse(l));
        const of = (op: string) => records().filter((r) => r.op === op);
        const measure: Record<string, unknown> = {};
        const background = async () => {
          await u.run('xcrun', ['simctl', 'launch', udid, 'com.apple.Preferences'], 60_000);
          await u.waitFor('the app in the background', () => u.ops().includes('"op":"inactive"'), 30_000);
        };
        /** what the shell recorded about the round of `run` and the item `key`: its end, how long, notified or not */
        const outcome = (run: number, key: string) => {
          const done = of('bgDone').find((r) => r.run === run);
          const expired = of('bgExpired').find((r) => r.run === run);
          const notified = of('notify').some((r) => r.alert?.key === key);
          return { done: done ? { finished: done.finished, open: done.open, ms: done.ms } : null, expired: expired ? { ms: expired.ms } : null, notified };
        };
        const issueKey = (n: number) => `${SOURCE.toLowerCase()}#${n}`;

        // -- system: the app as a person leaves it, then woken by the system's task
        await u.start();
        try {
          await u.waitFor('the start', () => of('start').length > 0 && of('badgeSet').length > 0, 120_000);
          const pid = of('start')[0].pid as number;
          // registered while launching (iOS compares the name with Info.ios.plist's list)
          expect(of('bgRegister')[0], u.ops()).toEqual({ op: 'bgRegister', error: null });
          await u.waitFor('the setting told to the shell', () => of('bgSchedule').length > 0, 60_000);
          const scheduleError: string | null = of('bgSchedule')[0].error ?? null;
          measure.systemSchedule = scheduleError ?? 'accepted';
          // BGTaskScheduler's "unavailable" (BGTaskSchedulerErrorCodeUnavailable = 1): the system will never wake the app
          // here — what simulators answer. Anything else (accepted, or another refusal) is not taken for "unsupported".
          const unavailable = scheduleError !== null && /BGTaskSchedulerErrorDomain error 1\b/.test(scheduleError);
          await background();
          await new Promise((r) => setTimeout(r, 5000));
          const labelled = labelForAccount();
          const before = fake.log.length;
          const id = `${bundle}.refresh`;
          let lldb = '';
          let lldbFailed = false;
          await new Promise<void>((resolve) =>
            execFile(
              'xcrun',
              // the debugger has no BackgroundTasks headers: the class is reached by name
              ['lldb', '--batch', '-p', String(pid), '-o', `expr -l objc -- (void)[[NSClassFromString(@"BGTaskScheduler") sharedScheduler] _simulateLaunchForTaskWithIdentifier:@"${id}"]`, '-o', 'process detach'],
              { timeout: 120_000 },
              (err, out, errText) => {
                const text = `${out}${errText}`;
                lldbFailed = Boolean(err) || /^\s*error:/m.test(text);
                lldb = `${err ? `(${err.message}) ` : ''}${text}`.split('\n').slice(-8).join(' | ');
                resolve();
              },
            ),
          );
          measure.systemDebugger = lldbFailed ? `failed: ${lldb}` : 'ran';
          const woke = await u
            .waitFor('a wake-up by the system', () => of('bgWake').some((r) => r.how === 'system'), 40_000)
            .then(() => true, () => false);
          if (woke) {
            // woken by the system: the run must go through — no failure here is covered by the stand-in below
            const run = of('bgWake').find((r) => r.how === 'system').run;
            await u.waitFor('the system run ended', () => of('bgDone').some((r) => r.run === run) || of('bgExpired').some((r) => r.run === run), 60_000);
            const o = { ...outcome(run, issueKey(labelled)), read: fake.log.slice(before).some((l) => l.path.startsWith('/api/')) };
            measure.system = o;
            console.log(`BG_MEASURE ${udid} system ${JSON.stringify(measure)}`);
            expect(o, u.ops()).toMatchObject({ expired: null, notified: true, read: true, done: { finished: true, open: true } });
            expect(o.done!.ms).toBeLessThan(30_000);
          } else if (unavailable) {
            // not verifiable on a simulator: said so, and only so (a debugger failure is reported apart, above)
            measure.system = 'not verified: the system answered "unavailable" (a simulator cannot run background refresh tasks)';
            console.log(`BG_MEASURE ${udid} system ${JSON.stringify(measure)}`);
          } else {
            measure.system = 'not woken although the system took the request';
            console.log(`BG_MEASURE ${udid} system ${JSON.stringify(measure)}`);
            throw new Error(`the system took the refresh request (${measure.systemSchedule}) but no wake-up came; debugger: ${measure.systemDebugger}\n${u.ops()}`);
          }
        } finally {
          await u.stop();
        }

        // -- proxy: the same run, held by UIKit's background time
        const env = { ...u.env, SIMCTL_CHILD_CAVIL_CLIENT_TEST_BG_PROXY_MS: '5000' };
        rmSync(join(container(udid), 'tmp', 'cavil-alerts.jsonl'), { force: true });
        await u.run('xcrun', ['simctl', 'launch', '--terminate-running-process', udid, bundle], 60_000, env);
        try {
          const expected = waitingOnAccount();
          await u.waitFor(`the first round (the icon at ${expected})`, () => of('badgeSet').some((r) => r.count === expected), 120_000);
          // labelled before the app leaves the front: no round runs until the wake-up (the beat is an hour here)
          const labelled = labelForAccount();
          const before = fake.log.length;
          await background();
          await u.waitFor('the stand-in wake-up', () => of('bgWake').some((r) => r.how === 'proxy') || of('bgProxy').length > 0, 30_000);
          expect(of('bgProxy'), u.ops()).toEqual([]);
          const run = of('bgWake').find((r) => r.how === 'proxy').run;
          await u.waitFor('the run ended', () => of('bgDone').some((r) => r.run === run) || of('bgExpired').some((r) => r.run === run), 60_000);
          const o = { ...outcome(run, issueKey(labelled)), read: fake.log.slice(before).some((l) => l.path.startsWith('/api/')) };
          measure.proxy = o;
          console.log(`BG_MEASURE ${udid} proxy ${JSON.stringify(measure)}`);
          expect(o, u.ops()).toMatchObject({ expired: null, notified: true, read: true, done: { finished: true, open: true } });
          expect(o.done!.ms).toBeLessThan(30_000);
        } finally {
          if (!measure.proxy) console.log(`BG_MEASURE ${udid} proxy ${JSON.stringify(measure)}`);
          await u.stop();
        }
      }, 10 * 60_000);
    }
  });
} else {
  const bin = join(__dirname, '../../src-tauri/target/debug/cavil-loop-client');
  describe('the desktop app on Linux', () => {
    it('signs in, reads, shows 收件箱; a second start finds the sign-in kept', async () => {
      expect(existsSync(bin), `${bin} (build it: cd src-tauri && cargo build -p cavil-loop-client)`).toBe(true);
      const dir = mkdtempSync(join(tmpdir(), 'cavil-first-use-'));
      try {
        const env = { ...process.env, ...testEnv(), CAVIL_CLIENT_USER_DATA: join(dir, 'profile'), CAVIL_CLIENT_TEST_CREDENTIAL_FILE: join(dir, 'cred') };
        const display = Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
        const [cmd, args] = display ? [bin, []] : ['xvfb-run', ['-a', bin]];
        const run = () => runUntilLine(cmd, [...args, `--smoke-test=signin:${SOURCE}`], env);
        // the smoke window is never shown, so its width says nothing about a person's window: either layout
        const first = await run();
        expect(first.ok, tail(first)).toBe(true);
        expect(first.line).toMatch(/signin=fresh; items=\d+; inbox shown, layout=(narrow|wide)$/);
        expect(fake.state.grants.length).toBe(1);
        const second = await run();
        expect(second.ok, tail(second)).toBe(true);
        expect(second.line).toMatch(/signin=kept; items=\d+; inbox shown, layout=(narrow|wide)$/);
        expect(fake.state.grants.length).toBe(1);
        // the credential is in its store only, not in the profile
        expect(filesContaining(join(dir, 'profile'), fake.state.grants[0].token)).toEqual([]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }, 2 * LIMIT_MS + 30_000);

    it('refuses the sign-in check unless test mode points both GitHub addresses at the loopback fake', async () => {
      expect(existsSync(bin), `${bin} (build it: cd src-tauri && cargo build -p cavil-loop-client)`).toBe(true);
      const bare = { ...process.env };
      for (const k of ['CAVIL_CLIENT_TEST_MODE', 'CAVIL_CLIENT_TEST_API', 'CAVIL_CLIENT_TEST_WEB']) delete bare[k];
      const cases: Array<[string, Record<string, string>]> = [
        ['test mode, both addresses missing', { CAVIL_CLIENT_TEST_MODE: '1' }],
        ['test mode, the web address missing', { CAVIL_CLIENT_TEST_MODE: '1', CAVIL_CLIENT_TEST_API: fake.api }],
        ['test mode, the API address missing', { CAVIL_CLIENT_TEST_MODE: '1', CAVIL_CLIENT_TEST_WEB: fake.web }],
        ['no test mode (github.com)', { CAVIL_CLIENT_TEST_API: fake.api, CAVIL_CLIENT_TEST_WEB: fake.web }],
      ];
      const display = Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
      const [cmd, args] = display ? [bin, []] : ['xvfb-run', ['-a', bin]];
      const before = fake.log.length;
      for (const [what, extra] of cases) {
        const dir = mkdtempSync(join(tmpdir(), 'cavil-first-use-'));
        try {
          const env = { ...bare, ...extra, LANG: 'en_US.UTF-8', CAVIL_CLIENT_USER_DATA: join(dir, 'profile'), CAVIL_CLIENT_TEST_CREDENTIAL_FILE: join(dir, 'cred') };
          const r = await runUntilLine(cmd, [...args, `--smoke-test=signin:${SOURCE}`], env);
          expect(r.ok, `${what}: ${tail(r)}`).toBe(false);
          expect(r.line, what).toMatch(/^CAVIL_SMOKE_FAIL .*(test mode|测试模式)/);
          // refused before any profile was opened
          expect(existsSync(join(dir, 'profile')), what).toBe(false);
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      }
      // nothing reached the fake either (and the real GitHub is never asked: the app quit first)
      expect(fake.log.length).toBe(before);
      // the same start with both loopback addresses does go through: the first test above
    }, 4 * 30_000);
  });
}

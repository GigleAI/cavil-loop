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
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startFakeGitHub, type FakeGitHub } from '../fake-github/server';
import { DEFAULT_OAUTH_CLIENT_ID } from '../../src/shared/config';

const SOURCE = 'GigleAI/cavil-loop';
const LIMIT_MS = 240_000;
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
/** one open issue without the label gets it and the account as assignee, updated now (as on GitHub) */
function labelForAccount(): void {
  const me = fake.state.viewer;
  const it = repoIssues().find((i) => i.state === 'open' && !i.pull_request && !i.labels.some((l: any) => (l.name ?? l) === LABEL));
  if (!it) throw new Error('the recording has no open issue without the label');
  it.labels = [...it.labels, { name: LABEL, color: 'ededed' }];
  it.assignees = [{ login: me }];
  it.assignee = { login: me };
  it.updated_at = new Date().toISOString();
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

      // GitHub#778: what the system does when the app leaves the foreground and comes back reaches the window: a read at
      // once (no timed beat comes for an hour here), and the icon's number is 收件箱's 待我处理 (the shell records every
      // number it sets in test mode, and still sets it). Runs on the profile the start above signed in and read on.
      it(`${udid}: back from the background it reads at once; the icon shows what waits on the account`, async () => {
        const alerts = join(container(udid), 'tmp', 'cavil-alerts.jsonl');
        rmSync(alerts, { force: true });
        const badges = () =>
          (existsSync(alerts) ? readFileSync(alerts, 'utf8') : '')
            .split('\n')
            .filter(Boolean)
            .map((l) => JSON.parse(l))
            .filter((r) => r.op === 'badge')
            .map((r) => r.count as number);
        const ops = () => (existsSync(alerts) ? readFileSync(alerts, 'utf8') : '');
        const waitFor = async (what: string, ok: () => boolean, ms = 60_000) => {
          const until = Date.now() + ms;
          while (!ok()) {
            if (Date.now() > until) throw new Error(`timed out waiting for ${what}; the shell's record:\n${ops()}`);
            await new Promise((r) => setTimeout(r, 500));
          }
        };
        const env = { ...process.env, ...simEnv(), SIMCTL_CHILD_CAVIL_CLIENT_TEST_ALERTS_FILE: alerts, SIMCTL_CHILD_CAVIL_CLIENT_TEST_TICK_MS: '3600000' };
        // the recording's repository has no labelled item: one waits on the account before the start, so the number
        // proved is not just the 0 every start sets first
        labelForAccount();
        const expected = waitingOnAccount();
        expect(expected).toBeGreaterThan(0);
        execFileSync('xcrun', ['simctl', 'launch', '--terminate-running-process', udid, bundle], { env, stdio: 'ignore' });
        try {
          await waitFor(`the icon number ${expected}`, () => badges().includes(expected));
          // to the background (another app in front); meanwhile an item gets the label and the account as assignee
          execFileSync('xcrun', ['simctl', 'launch', udid, 'com.apple.Preferences'], { stdio: 'ignore' });
          await waitFor('the app in the background', () => ops().includes('"op":"inactive"'), 30_000);
          labelForAccount();
          const before = fake.log.length;
          // back in front: the same running app, not a new start
          execFileSync('xcrun', ['simctl', 'launch', udid, bundle], { env, stdio: 'ignore' });
          await waitFor('the return reported', () => ops().includes('"op":"resumed"'), 30_000);
          await waitFor('a read after the return', () => fake.log.slice(before).some((l) => l.path.startsWith('/api/')), 20_000);
          await waitFor(`the icon number ${expected + 1}`, () => badges().includes(expected + 1), 30_000);
        } finally {
          try {
            execFileSync('xcrun', ['simctl', 'terminate', udid, bundle], { stdio: 'ignore' });
          } catch {
            /* already gone */
          }
        }
      }, 4 * 60_000);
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
  });
}

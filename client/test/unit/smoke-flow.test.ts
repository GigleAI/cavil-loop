// GitHub#778: the first use the simulator check goes through (src/app/smoke.ts) — the real
// controller, the real back end (Rust) as a child process, the fake GitHub over HTTP. The check on
// the simulator (scripts/ios-sim-check.sh) runs the same function inside the iOS app; here it is
// shown to sign in through the device flow, read the source and open 收件箱, and, started again on
// a kept credential, to say so instead of signing in a second time.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import type { Controller } from '../../src/app/controller';
import { signInFlow, smokeSource, type PageProbe } from '../../src/app/smoke';
import { SLICE_INBOX } from '../../src/data/inbox';
import { createController } from '../support/controller';
import { Cache } from '../support/cache';
import { FileStore } from '../support/credentials';
import { HarnessBackend } from '../support/harness';
import { startFakeGitHub, type FakeGitHub } from '../fake-github/server';
import { FIXTURE_NOW, tempDir } from './helpers';

const REPO = 'GigleAI/cavil-loop';

let fake: FakeGitHub;
let dir: string;
const caches: Cache[] = [];
const controllers: Controller[] = [];
const backends: HarnessBackend[] = [];

/** one start of the app on this profile and credential */
async function app(): Promise<Controller> {
  const cache = new Cache(join(dir, 'cache.sqlite'));
  caches.push(cache);
  const endpoints = { api: fake.api, web: fake.web };
  const b = new HarnessBackend({ db: join(dir, 'cache.sqlite'), endpoints, credentials: new FileStore(join(dir, 'cred')), now: () => FIXTURE_NOW });
  backends.push(b);
  const c = await createController({ backend: b, endpoints, now: () => FIXTURE_NOW, defaultClientId: fake.state.oauthClientId });
  controllers.push(c);
  return c;
}

/** the page as the views would show it: 收件箱 is shown once the view asks for the table's 收件箱 slice */
function probeOf(c: Controller): PageProbe {
  return {
    layout: () => 'narrow',
    inboxShown: () => c.getState().view.layout === 'table' && c.getState().view.table.slice === SLICE_INBOX,
  };
}

/** approve each device-code request as it arrives, as the simulator check does */
function approveGrants(): () => void {
  const t = setInterval(() => {
    for (const g of fake.state.grants) if (g.state === 'pending') g.state = 'approved';
  }, 20);
  return () => clearInterval(t);
}

beforeEach(async () => {
  fake = await startFakeGitHub();
  dir = tempDir();
});
afterEach(async () => {
  for (const c of controllers.splice(0)) c.stopTimer();
  await Promise.all(backends.splice(0).map((b) => b.close()));
  for (const c of caches.splice(0)) c.close();
  await fake.close();
});

describe('the simulator check flow', () => {
  it('signs in through the device flow, reads the source and opens 收件箱; a second start finds the sign-in kept', async () => {
    const stop = approveGrants();
    try {
      const first = await app();
      await first.start();
      const r = await signInFlow(first, REPO, probeOf(first), { stepMs: 20, timeoutMs: 30_000 });
      expect(r.ok, r.detail).toBe(true);
      expect(r.detail).toMatch(/^signin=fresh; items=\d+; inbox shown, layout=narrow$/);
      // it really went through GitHub: one device code, the token signed the reads
      expect(fake.state.grants).toHaveLength(1);
      expect(fake.log.some((l) => l.path.startsWith('/api/') && l.auth === `Bearer ${fake.state.grants[0].token}`)).toBe(true);
      expect(Number(/items=(\d+)/.exec(r.detail)![1])).toBeGreaterThan(0);
      first.stopTimer();

      const second = await app();
      await second.start();
      const again = await signInFlow(second, REPO, probeOf(second), { stepMs: 20, timeoutMs: 30_000 });
      expect(again.ok, again.detail).toBe(true);
      expect(again.detail).toMatch(/^signin=kept; /);
      // no second device code: the credential came back from the store
      expect(fake.state.grants).toHaveLength(1);
    } finally {
      stop();
    }
  });

  it('a sign-in nobody approves ends in a failure that says what it waited for, within its time', async () => {
    const c = await app();
    await c.start();
    let t = 0;
    const r = await signInFlow(c, REPO, probeOf(c), { stepMs: 1, timeoutMs: 2_000, now: () => t, sleep: async (ms) => void (t += ms * 50) });
    await c.cancelLogin();
    expect(r.ok).toBe(false);
    expect(r.detail).toMatch(/^signin=fresh; timed out waiting for the sign-in/);
  });

  it('the source the shell hands over must be owner/repo', () => {
    expect(smokeSource('GigleAI/cavil-loop')).toBe('GigleAI/cavil-loop');
    for (const bad of ['', 'GigleAI', 'a/b/c', 'a b/c', 'javascript:alert(1)']) expect(smokeSource(bad), bad).toBeNull();
  });
});

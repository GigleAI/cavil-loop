// GitHub#777: the window takes the shell's list of what this device can do (`Desktop.capabilities`,
// answered by src-tauri/crates/core/src/capabilities.rs) as it is — or, when there is no usable answer,
// as "not said" (null), which Settings show as before the list existed. A broken answer must never
// read as "this device cannot": that would hide the daemon sections on a desktop that has them.
// The controller runs on the real back end (Rust child process); only the shell is a stand-in.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { createController } from '../support/controller';
import type { Desktop, DesktopEvent } from '../../src/app/desktop';
import type { Capabilities } from '../../src/shared/types';
import { FileStore } from '../support/credentials';
import { HarnessBackend } from '../support/harness';
import { startFakeGitHub, type FakeGitHub } from '../fake-github/server';
import { tempDir } from './helpers';

let fake: FakeGitHub;
const backends: HarnessBackend[] = [];
beforeEach(async () => {
  fake = await startFakeGitHub();
});
afterEach(async () => {
  for (const b of backends.splice(0)) await b.close();
  await fake.close();
});

const PHONE: Capabilities = { localDaemon: false, launchAtLogin: false, selfUpdate: false, backgroundRefresh: true, remoteDaemon: false, inboxBadge: true, zoomKeys: false };
const MAC: Capabilities = { localDaemon: true, launchAtLogin: true, selfUpdate: true, backgroundRefresh: false, remoteDaemon: true, inboxBadge: false, zoomKeys: false };

/** a controller whose shell answers `capabilities` with `answer` (a function: called; 'absent': no such method) */
async function controllerWith(answer: unknown | 'absent' | (() => Promise<unknown>)) {
  const dir = tempDir();
  const endpoints = { api: fake.api, web: fake.web };
  const backend = new HarnessBackend({ db: join(dir, 'cache.sqlite'), endpoints, credentials: new FileStore(join(dir, 'cred')), opened: [] });
  backends.push(backend);
  let asked = 0;
  const desktop: Desktop = {
    notify: async () => ({ ok: true }),
    setBadge: async () => {},
    clearNotifications: async () => {},
    clearItemNotifications: async () => {},
    loginItem: async () => null,
    setLoginItem: async () => {},
    nextEvent: () => new Promise<DesktopEvent>(() => {}),
    updateStatus: async () => null,
    checkUpdate: async () => {},
    setAutoUpdate: async () => {},
    setUpdateChannel: async () => {},
    dismissUpdate: async () => {},
    dismissInstalledUpdate: async () => {},
    restartToUpdate: async () => {},
    closeWindow: async () => {},
    windowFrame: async () => ({ overlay: false, fullscreen: false }),
    startDrag: async () => {},
    toggleZoom: async () => {},
    ...(answer === 'absent'
      ? {}
      : {
          capabilities: async () => {
            asked++;
            return (typeof answer === 'function' ? await (answer as () => Promise<unknown>)() : answer) as Capabilities;
          },
        }),
  };
  const c = await createController({ backend, endpoints, now: () => Date.now(), defaultClientId: '', desktop });
  await c.start();
  // the shell is asked once at start; wait until that answer (or failure) has been taken
  if (answer !== 'absent') await expect.poll(() => asked).toBe(1);
  await new Promise((r) => setTimeout(r, 20));
  return { c, backend };
}

async function stateWith(answer: unknown | 'absent' | (() => Promise<unknown>)) {
  return (await controllerWith(answer)).c.getState().capabilities;
}

describe('the device capabilities the shell says', () => {
  it('a full answer is taken as it is — a phone\'s and a Mac\'s', async () => {
    expect(await stateWith(PHONE)).toEqual(PHONE);
    expect(await stateWith(MAC)).toEqual(MAC);
  });

  it('no usable answer is "not said" (null), never "cannot": absent, refused, a key missing, a key too many, not a yes / no, not an object', async () => {
    expect(await stateWith('absent')).toBeNull();
    expect(await stateWith(() => Promise.reject(new Error('no such command')))).toBeNull();
    const { remoteDaemon: _gone, ...missing } = PHONE;
    expect(await stateWith(missing)).toBeNull();
    expect(await stateWith({ ...PHONE, shortcuts: false })).toBeNull();
    expect(await stateWith({ ...PHONE, localDaemon: 'false' })).toBeNull();
    expect(await stateWith({ ...PHONE, selfUpdate: null })).toBeNull();
    for (const v of [null, undefined, 'ios', 1, [false, false, false, false, false]]) expect(await stateWith(v), JSON.stringify(v)).toBeNull();
  });
});

// GitHub#834: the window's own zoom keys step the level only where the shell says the window takes them. On macOS the
// 缩放 menu has already stepped for ⌘= (a second step from the window would skip a level); a phone does not zoom; a
// shell that says nothing is taken as "no". The step goes to the real back end, which keeps the level.
describe('the window\'s zoom keys (GitHub#834)', () => {
  const WINDOWS: Capabilities = { localDaemon: false, launchAtLogin: true, selfUpdate: true, backgroundRefresh: false, remoteDaemon: true, inboxBadge: false, zoomKeys: true };
  const level = async (b: HarnessBackend) => ((await b.call('zoom', { step: 'get' })) as { percent: number }).percent;

  it('where the window takes them: in / out / reset step the kept level, one press after another, in order', async () => {
    const { c, backend } = await controllerWith(WINDOWS);
    expect(c.getState().capabilities?.zoomKeys).toBe(true);
    expect(await level(backend)).toBe(100);
    await c.zoom('in');
    expect(await level(backend)).toBe(110);
    // three presses at once: each one a step of its own (none reads the level another is still writing)
    await Promise.all([c.zoom('in'), c.zoom('in'), c.zoom('in')]);
    expect(await level(backend)).toBe(175);
    await c.zoom('out');
    expect(await level(backend)).toBe(150);
    await c.zoom('reset');
    expect(await level(backend)).toBe(100);
    await c.zoom('out');
    expect(await level(backend)).toBe(90);
  });

  it('a Mac (its menu zooms), a phone, a shell that says nothing: no step; nor an unknown step where the window takes them', async () => {
    for (const answer of [MAC, PHONE, 'absent']) {
      const { c, backend } = await controllerWith(answer);
      await c.zoom('in');
      await c.zoom('reset');
      expect(await level(backend), JSON.stringify(answer)).toBe(100);
    }
    const { c, backend } = await controllerWith(WINDOWS);
    for (const s of ['get', 'sideways', '', null, 1]) await c.zoom(s);
    expect(await level(backend)).toBe(100);
    // the same controller does step on a real key afterwards: the refusals above were the step, not the setup
    await c.zoom('out');
    expect(await level(backend)).toBe(90);
  });
});

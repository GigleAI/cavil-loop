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

const PHONE: Capabilities = { localDaemon: false, launchAtLogin: false, selfUpdate: false, backgroundRefresh: false, remoteDaemon: false, inboxBadge: true };
const MAC: Capabilities = { localDaemon: true, launchAtLogin: true, selfUpdate: true, backgroundRefresh: false, remoteDaemon: true, inboxBadge: false };

/** a controller whose shell answers `capabilities` with `answer` (a function: called; 'absent': no such method) */
async function stateWith(answer: unknown | 'absent' | (() => Promise<unknown>)) {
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
  return c.getState().capabilities;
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

// GitHub#779: the background reminder's task name is written in two places that iOS compares — the app asks for
// `<bundle id>.refresh` at run time (src-tauri/src/apple.rs `refresh_id`), and src-tauri/Info.ios.plist lists the names
// the app may use (a name not listed is refused, and registering it at launch then fails). The bundle id is the iOS
// app's own (GitHub#780: tauri.ios.conf.json's `identifier`, which Tauri merges over tauri.conf.json for iOS builds
// only; the desktop app keeps its identifier — its data folder, keychain entries and Windows notification id use it). Also: the background mode iOS needs for the task to be woken at all. That the app's own
// name matches is shown on the simulator: registering a name the file does not list fails at launch, and
// test/device/first-use.test.ts requires the registration to have gone through.

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '../../src-tauri');
const plist = readFileSync(join(root, 'Info.ios.plist'), 'utf8');
const desktop: string = JSON.parse(readFileSync(join(root, 'tauri.conf.json'), 'utf8')).identifier;
const identifier: string = JSON.parse(readFileSync(join(root, 'tauri.ios.conf.json'), 'utf8')).identifier ?? desktop;

/** the strings of the array under `key` (the file is a flat dict of arrays of strings) */
function arrayOf(key: string): string[] {
  const m = new RegExp(`<key>${key}</key>\\s*<array>([\\s\\S]*?)</array>`).exec(plist.replace(/<!--[\s\S]*?-->/g, ''));
  return m ? [...m[1].matchAll(/<string>([^<]*)<\/string>/g)].map((x) => x[1]) : [];
}

describe('Info.ios.plist (GitHub#779)', () => {
  it('lists exactly the refresh task the app asks for: the bundle id + .refresh', () => {
    expect(identifier).toMatch(/^[a-z0-9.-]+$/);
    expect(arrayOf('BGTaskSchedulerPermittedIdentifiers')).toEqual([`${identifier}.refresh`]);
  });

  it('GitHub#780: the iPhone / iPad app has its own bundle id (the maintainer\'s), the desktop app keeps its own', () => {
    expect(identifier).toBe('ai.gigle.cavil.client.ios');
    expect(desktop).toBe('dev.luosky.cavil-loop.client');
  });

  it('asks for the background mode that lets iOS wake the app to refresh', () => {
    expect(arrayOf('UIBackgroundModes')).toEqual(['fetch']);
  });
});

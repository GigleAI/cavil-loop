// GitHub#779: the background reminder's task name is written in two places that iOS compares — the app asks for
// `<bundle id>.refresh` at run time (src-tauri/src/apple.rs `refresh_id`), and src-tauri/Info.ios.plist lists the names
// the app may use (a name not listed is refused, and registering it at launch then fails). The bundle id is
// tauri.conf.json's `identifier`. Also: the background mode iOS needs for the task to be woken at all. That the app's own
// name matches is shown on the simulator: registering a name the file does not list fails at launch, and
// test/device/first-use.test.ts requires the registration to have gone through.

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '../../src-tauri');
const plist = readFileSync(join(root, 'Info.ios.plist'), 'utf8');
const identifier: string = JSON.parse(readFileSync(join(root, 'tauri.conf.json'), 'utf8')).identifier;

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

  it('asks for the background mode that lets iOS wake the app to refresh', () => {
    expect(arrayOf('UIBackgroundModes')).toEqual(['fetch']);
  });
});

// The hand-over between the Client workflow and the Mac that signs (scripts/handover.mjs): which draft
// the Mac builds, and which ones the nightly run reports as waiting too long.
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { channelOf, createPlan, handedOver, stale, staleReport, waiting } from '../../scripts/handover.mjs';
import { devFiles, macFiles, windowsFiles } from '../../scripts/dev-release.mjs';
import { tempDir } from './helpers';
import { FAKE_GH } from './fake-gh-releases';

const SHA = 'a'.repeat(40);
const asset = (name: string) => ({ name, state: 'uploaded', size: 10, updated_at: '2026-11-25T10:00:00Z' });
/** these files, uploaded at `t` */
const up = (names: string[], t: unknown) => names.map((n) => ({ ...asset(n), updated_at: t }));
let id = 1;
/** a draft handed to the Mac: never public, on a full commit, both Windows files uploaded */
const draft = (v: string, over: Record<string, unknown> = {}) => ({
  id: id++,
  tag_name: `client/v${v}`,
  draft: true,
  prerelease: v.includes('-dev.'),
  published_at: null,
  target_commitish: SHA,
  created_at: '2026-11-25T10:00:00Z',
  assets: windowsFiles(v).map(asset),
  ...over,
});
const pub = (v: string) => ({ id: id++, tag_name: `client/v${v}`, draft: false, prerelease: v.includes('-dev.'), published_at: '2026-11-24T00:00:00Z', target_commitish: SHA, assets: devFiles(v).map(asset) });

describe('the hand-over to the Mac', () => {
  it('channels by version shape', () => {
    expect(channelOf('0.5.3-dev.683')).toBe('dev');
    expect(channelOf('0.5.3')).toBe('stable');
    for (const v of ['0.5', '0.5.3-rc.1', 'v0.5.3', '', '2026.11.01.1']) expect(channelOf(v), v).toBeNull();
  });

  it('a handed-over draft: never public, a full commit, both Windows files uploaded — anything else is not', () => {
    expect(handedOver([draft('0.5.3-dev.683')]).map((d) => d.tag)).toEqual(['client/v0.5.3-dev.683']);
    const not = [
      ['public', pub('0.5.3-dev.1')],
      ['was public once', draft('0.5.3-dev.2', { published_at: '2026-11-24T00:00:00Z' })],
      ['publish time unreadable', draft('0.5.3-dev.3', { published_at: undefined })],
      ['a branch name, not a commit', draft('0.5.3-dev.4', { target_commitish: 'main' })],
      ['Windows signature missing', draft('0.5.3-dev.5', { assets: [asset(windowsFiles('0.5.3-dev.5')[0])] })],
      ['Windows upload unfinished', draft('0.5.3-dev.6', { assets: windowsFiles('0.5.3-dev.6').map((n) => ({ name: n, state: 'starter', size: 0 })) })],
      ['not a client tag', draft('0.5.3-dev.7', { tag_name: 'release/v2026.11.01.1' })],
      ['not a version', draft('0.5.3-dev.8', { tag_name: 'client/vnext' })],
    ] as const;
    for (const [why, r] of not) expect(handedOver([r]), why).toEqual([]);
  });

  it('the Mac builds a release before any development build, the lowest release first', () => {
    const list = [draft('0.5.3-dev.690'), draft('0.6.1'), draft('0.6.0')];
    expect(waiting(list)?.tag).toBe('client/v0.6.0');
  });

  it('of the development drafts only the highest, and never one below the highest published build', () => {
    expect(waiting([draft('0.5.3-dev.683'), draft('0.5.3-dev.690'), draft('0.5.3-dev.685')])?.version).toBe('0.5.3-dev.690');
    // a published 691 makes every lower draft stale (dev-release.mjs deletes those)
    expect(waiting([pub('0.5.3-dev.691'), draft('0.5.3-dev.690')])).toBeNull();
    expect(waiting([pub('0.5.3-dev.680'), draft('0.5.3-dev.690')])?.version).toBe('0.5.3-dev.690');
    expect(waiting([])).toBeNull();
  });

  it('what it hands the Mac: the commit and the channel', () => {
    expect(waiting([draft('0.5.3-dev.683')])).toMatchObject({ tag: 'client/v0.5.3-dev.683', version: '0.5.3-dev.683', channel: 'dev', sha: SHA });
    expect(waiting([draft('0.6.0')])).toMatchObject({ channel: 'stable' });
  });

  // GitHub#908: 0.5.6 was handed over at 20:43 on a commit of 02:22; the check at 23:44 said 21 hours
  it('too long counts from the hand-over (the Windows files uploaded), never from the release\'s created_at, its commit\'s time', () => {
    const now = Date.parse('2026-12-20T23:44:00Z');
    const COMMIT = '2026-12-20T02:22:56Z';
    const at = (v: string, t: string) => draft(v, { created_at: COMMIT, assets: up(windowsFiles(v), t) });
    const list = [at('0.5.6', '2026-12-20T20:43:43Z'), at('0.5.7', '2026-12-20T10:43:43Z')];
    expect(stale(list, 12, now).map((d) => [d.version, d.at])).toEqual([['0.5.7', '2026-12-20T10:43:43Z']]);
    expect(stale(list, 14, now)).toEqual([]);
    const lines = staleReport(list, 12, now);
    expect(lines.filter((l) => l.includes('client/v'))).toEqual([expect.stringContaining('client/v0.5.7（aaaaaaa，交给 Mac 于 2026-12-20T10:43:43Z）交给 Mac 已经超过 12 小时')]);
  });

  it('the time of the hand-over, by what the draft holds; one that cannot be read counts as too long', () => {
    const now = Date.parse('2026-11-25T23:00:00Z');
    const [OLD, NEW] = ['2026-11-25T10:00:00Z', '2026-11-25T22:00:00Z'];
    const v = '0.5.3-dev.1';
    const [exe, sig] = windowsFiles(v);
    const mac = macFiles(v);
    const cases: [string, Record<string, unknown>, string | null][] = [
      ['both Windows files: the later upload', { assets: [...up([exe], OLD), ...up([sig], NEW)] }, NEW],
      ['files the Mac put in since do not restart the clock', { updated_at: NEW, assets: [...up([exe, sig], OLD), ...up(mac, NEW)] }, OLD],
      ['handed over again (the Windows files replaced): from the new upload', { assets: [...up(mac.slice(0, 1), OLD), ...up([exe, sig], NEW)] }, NEW],
      ['no Windows file: the first upload of any file', { updated_at: NEW, assets: [...up(mac.slice(0, 1), NEW), ...up(mac.slice(1, 2), OLD)] }, OLD],
      ['no file: the draft\'s last change', { updated_at: NEW, assets: [] }, NEW],
      ['no file, an old draft', { updated_at: OLD, assets: [] }, OLD],
      ['one Windows time unreadable: not guessed from the other', { updated_at: NEW, assets: [...up([exe], NEW), ...up([sig], undefined)] }, null],
      ['Windows times unreadable: not taken from the Mac\'s files', { updated_at: NEW, assets: [...up([exe, sig], 'soon'), ...up(mac, NEW)] }, null],
      ['no file and no time of the draft', { updated_at: undefined, assets: [] }, null],
      ['no list of files: not "no file"', { updated_at: NEW, assets: undefined }, null],
    ];
    for (const [why, over, at] of cases) {
      const d = draft(v, { created_at: NEW, ...over });
      expect(stale([d], 12, now).map((x) => x.at), why).toEqual(at === NEW ? [] : [at]);
      expect(stale([d], 0.5, now).map((x) => x.at), why).toEqual([at]);
    }
  });

  it('a time that cannot be read is red too, and the report says so instead of "too long"; next to a known one, each line says its own (GitHub#908)', () => {
    const now = Date.parse('2026-11-25T23:00:00Z');
    const unread = (v: string) => draft(v, { assets: up(windowsFiles(v), undefined) });
    const known = draft('0.5.3-dev.1'); // handed over 13 hours ago
    const NOT_KNOWN = 'client/v0.5.3-dev.2（aaaaaaa，交给 Mac 的时间读不出）还没发布，等了多久不知道';
    const KNOWN = 'client/v0.5.3-dev.1（aaaaaaa，交给 Mac 于 2026-11-25T10:00:00Z）交给 Mac 已经超过 12 小时还没发布';

    const only = staleReport([unread('0.5.3-dev.2')], 12, now);
    expect(only[0]).toContain('有开发版还没发出，等了多久不知道（交给 Mac 的时间读不出）');
    expect(only.at(-1)).toContain(NOT_KNOWN);
    expect(only.join('\n')).not.toMatch(/超过|小时|一直/);

    const both = staleReport([known, unread('0.5.3-dev.2')], 12, now);
    expect(both[0]).toContain('最早的 0.5.3-dev.1 已经交给 Mac 13 小时（不算 0.5.3-dev.2：交给 Mac 的时间读不出）');
    expect(both.filter((l) => l.includes('client/v'))).toEqual([expect.stringContaining(KNOWN), expect.stringContaining(NOT_KNOWN)]);

    // its Windows files gone and no time left to read: still not "too long"
    const broken = staleReport([draft('0.5.3-dev.2', { updated_at: undefined, assets: [] })], 12, now).at(-1);
    expect(broken).toContain(`${NOT_KNOWN}，而且交接文件不全`);
    expect(broken).not.toContain('超过');
  });

  it('too long also covers a never-public draft that is no longer a complete hand-over (GitHub#826), and says which it is', () => {
    const now = Date.parse('2026-11-25T23:00:00Z');
    const list = [
      draft('0.5.3-dev.1'),
      draft('0.5.3-dev.2', { assets: [asset('Cavil-Loop-0.5.3-dev.2-arm64.app.tar.gz.sig')] }),
      draft('0.5.3-dev.3', { published_at: '2026-11-24T00:00:00Z' }),
      pub('0.5.3-dev.4'),
      draft('0.5.3-dev.5', { tag_name: 'release/v2026.11.01.1' }),
    ];
    expect(stale(list, 12, now).map((d) => [d.version, d.handed])).toEqual([['0.5.3-dev.1', true], ['0.5.3-dev.2', false]]);
  });
});

// GitHub#776: a push run and the nightly run built the same commit; the Mac published what the push
// run handed over, and the nightly run's hand-over failed on "already public". Two green endings,
// judged apart: handed over (the Windows files on a draft of this commit) and out complete (every
// file of the whole build, the release and its tag on this commit).
const V = '0.5.3-dev.736';
const OTHER = 'b'.repeat(40);

describe('handing over a version another run already handed over or published (GitHub#776)', () => {
  it('the decision, from one release list', () => {
    const cases: [string, unknown[], string][] = [
      ['nothing of this version', [pub('0.5.3-dev.735')], 'create'],
      ['a higher build is out', [pub('0.5.3-dev.737')], 'skip'],
      ['out complete on this commit', [pub(V)], 'published'],
      ['out with the Windows files only', [{ ...pub(V), assets: windowsFiles(V).map(asset) }], 'refuse'],
      ['out without latest.json', [{ ...pub(V), assets: devFiles(V).filter((n) => n !== 'latest.json').map(asset) }], 'refuse'],
      ['out, a Mac file unfinished', [{ ...pub(V), assets: devFiles(V).map((n) => (n === macFiles(V)[0] ? { name: n, state: 'starter', size: 0 } : asset(n))) }], 'refuse'],
      ['out, a Mac file whose state cannot be read', [{ ...pub(V), assets: devFiles(V).map((n) => (n === macFiles(V)[0] ? { name: n, state: 'weird', size: 10 } : asset(n))) }], 'unknown'],
      ['out complete, recorded on another commit', [{ ...pub(V), target_commitish: OTHER }], 'refuse'],
      ['a draft that was public once', [draft(V, { published_at: '2026-11-24T00:00:00Z' })], 'refuse'],
      ['handed over on this commit', [draft(V)], 'handed'],
      ['handed over on another commit', [draft(V, { target_commitish: OTHER })], 'refuse'],
      ['a draft of this commit missing the Windows signature', [draft(V, { assets: [asset(windowsFiles(V)[0])] })], 'fill'],
    ];
    for (const [why, list, action] of cases) expect(createPlan(list, V, SHA).action, why).toBe(action);
  });
});

describe('the real create command against a fake gh (GitHub#776)', () => {
  const script = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'handover.mjs');
  function run(releases: unknown[], tags: string[], tagSha: Record<string, string> = {}) {
    const dir = tempDir();
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'gh'), FAKE_GH);
    chmodSync(join(bin, 'gh'), 0o755);
    const state = join(dir, 'state.json');
    writeFileSync(state, JSON.stringify({ releases, tags, tagSha, fail: [], calls: [], deleted: [], tagsDeleted: [], nextId: 5000, sha: SHA }));
    const out = join(dir, 'dist-release');
    mkdirSync(out);
    for (const f of windowsFiles(V)) writeFileSync(join(out, f), `${f} bytes`);
    writeFileSync(join(dir, 'notes.md'), '开发版\n');
    const said = join(dir, 'github-output');
    writeFileSync(said, '');
    const r = spawnSync(process.execPath, [script, 'create', '--version', V, '--sha', SHA, '--dir', out, '--notes-file', join(dir, 'notes.md'), '--repo', 'o/r'], {
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_GH_STATE: state, GITHUB_OUTPUT: said },
      encoding: 'utf8',
    });
    const calls = (JSON.parse(readFileSync(state, 'utf8')).calls as string[][]);
    // said: what it hands the failure report — every green ending has a word of its own (GitHub#908)
    return { code: r.status, out: r.stdout + r.stderr, calls, writes: calls.filter((c) => c[0] === 'release').map((c) => c[1]), said: readFileSync(said, 'utf8') };
  }
  const T = `client/v${V}`;

  it('out complete with its tag on this commit: green, nothing written', () => {
    const r = run([pub(V)], [T]);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('已经完整发出');
    expect(r.said).toBe('handover=published\n');
    expect(r.writes).toEqual([]);
    // the tag was really read
    expect(r.calls.some((c) => c[0] === 'api' && c[1].includes('/git/ref/tags/'))).toBe(true);
  });

  it('out with the Windows files only: red, nothing written', () => {
    const r = run([{ ...pub(V), assets: windowsFiles(V).map(asset) }], [T]);
    expect(r.code, r.out).toBe(1);
    expect(r.out).toContain(macFiles(V)[0]);
    expect(r.writes).toEqual([]);
  });

  it('out complete, its tag on another commit: red, nothing written', () => {
    const r = run([pub(V)], [T], { [T]: OTHER });
    expect(r.code, r.out).toBe(1);
    expect(r.out).toContain(OTHER);
    expect(r.said).toBe('');
    expect(r.writes).toEqual([]);
  });

  it('already handed over on this commit: green, the Windows files are not replaced', () => {
    const r = run([draft(V)], []);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('已经交过');
    expect(r.said).toBe('handover=handed\n');
    expect(r.writes).toEqual([]);
  });

  it('a higher development build came out meanwhile: green, nothing handed over, and it says so (GitHub#908)', () => {
    const r = run([pub('0.5.3-dev.737')], []);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('已经有更新的开发版 0.5.3-dev.737');
    expect(r.said).toBe('handover=skip\n');
    expect(r.writes).toEqual([]);
  });

  it('nothing of this version yet: the draft is created (the fake gh is really reached)', () => {
    const r = run([], []);
    expect(r.code, r.out).toBe(0);
    expect(r.writes).toEqual(['create']);
    expect(r.out).toContain('交给 Mac：草稿');
    expect(r.said).toBe('handover=create\n');
  });
});

// GitHub#826: the other two ways files go into a draft use the same putFiles as dev-release.mjs — a
// release published by the Mac (publish), and Actions putting its Windows files into a draft of this
// commit (create's fill) — and the nightly check lists drafts the Mac will never pick up again.
describe('publish, create and stale against a fake gh (GitHub#826)', () => {
  const script = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'handover.mjs');
  const bytes = (f: string) => `${f} bytes`;
  const dg = (t: string) => `sha256:${createHash('sha256').update(t).digest('hex')}`;
  const same = (n: string, i: number) => ({ id: 8000 + i, name: n, state: 'uploaded', size: bytes(n).length, digest: dg(bytes(n)) });
  function world(releases: unknown[], fail: string[], local: string[], tags: string[] = [], extra: Record<string, unknown> = {}) {
    const dir = tempDir();
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'gh'), FAKE_GH);
    chmodSync(join(bin, 'gh'), 0o755);
    const state = join(dir, 'state.json');
    writeFileSync(state, JSON.stringify({ releases, tags, tagSha: {}, fail, calls: [], deleted: [], tagsDeleted: [], nextId: 5000, sha: SHA, ...extra }));
    const out = join(dir, 'dist-release');
    mkdirSync(out);
    for (const f of local) writeFileSync(join(out, f), bytes(f));
    writeFileSync(join(dir, 'notes.md'), '开发版\n');
    const said = join(dir, 'github-output');
    const run = (args: string[]) => {
      writeFileSync(said, '');
      const r = spawnSync(process.execPath, [script, ...args, '--repo', 'o/r'], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_GH_STATE: state, CAVIL_UPLOAD_RETRY_MS: '0', GITHUB_OUTPUT: said }, encoding: 'utf8' });
      return { code: r.status, out: r.stdout + r.stderr, said: readFileSync(said, 'utf8') };
    };
    const read = () => JSON.parse(readFileSync(state, 'utf8')) as { releases: { tag_name: string; draft: boolean; assets: { name: string; digest?: string }[] }[]; calls: string[][] };
    return { run, read, out, notes: join(dir, 'notes.md') };
  }
  const uploads = (calls: string[][]) => calls.filter((c) => c[0] === 'release' && c[1] === 'upload').map((c) => c[3]);

  it('publish (a release): a Mac file that never goes up leaves the Windows files in the draft; the next round publishes it whole, never touching them', () => {
    const R = '0.6.0';
    const win = windowsFiles(R);
    const big = macFiles(R)[1];
    // a release's tag is pushed by the workflow before its draft is made (client.yml, job release)
    const w = world([draft(R, { assets: win.map(same) })], ['upload:' + big, 'upload:' + big, 'upload:' + big], devFiles(R), [`client/v${R}`]);
    const first = w.run(['publish', '--tag', `client/v${R}`, '--sha', SHA, '--dir', w.out]);
    expect(first.code).toBe(1);
    expect(first.out).toContain(`${big} 试了 3 次都没传上去`);
    let s = w.read();
    expect(s.releases[0].assets.filter((a) => win.includes(a.name)).map((a) => a.name).sort()).toEqual([...win].sort());
    expect(waiting(s.releases as never)?.tag).toBe(`client/v${R}`);
    const again = w.run(['publish', '--tag', `client/v${R}`, '--sha', SHA, '--dir', w.out]);
    expect(again.code, again.out).toBe(0);
    s = w.read();
    expect(s.releases[0].draft).toBe(false);
    expect(uploads(s.calls).filter((n) => win.includes(n))).toEqual([]);
    expect(s.releases[0].assets.map((a) => a.name).sort()).toEqual([...devFiles(R)].sort());
  });

  // PR #827 review round 1: both entries check the draft again before every write
  it('publish: the release draft published by someone else while the Mac uploads → no further upload, not edited', () => {
    const R = '0.6.0';
    const T = `client/v${R}`;
    // list reads in publish: 1 = its own check, 2 = putFiles before judging, 3 = before the first upload, 4 = before the second
    const w = world([draft(R, { assets: windowsFiles(R).map(same) })], [], devFiles(R), [T], { afterList: { 4: { tag: T, set: { draft: false, published_at: '2026-12-04T13:00:00Z' } } } });
    const r = w.run(['publish', '--tag', T, '--sha', SHA, '--dir', w.out]);
    expect(r.code).toBe(1);
    expect(r.out).toContain('已不是原来那份从没公开过的草稿');
    const s = w.read();
    expect(uploads(s.calls)).toHaveLength(1);
    expect(s.calls.filter((c) => c[0] === 'release' && c[1] === 'edit')).toEqual([]);
  });

  it("create's fill: the draft moved to another commit before the upload → nothing written", () => {
    const win = windowsFiles(V);
    // list reads in create: 1 = the plan, 2 = putFiles before judging
    const w = world([draft(V, { assets: [same(win[0], 0)] })], [], win, [], { afterList: { 2: { tag: `client/v${V}`, set: { target_commitish: OTHER } } } });
    const r = w.run(['create', '--version', V, '--sha', SHA, '--dir', w.out, '--notes-file', w.notes]);
    expect(r.code).toBe(1);
    expect(r.out).toContain('已不是原来那份从没公开过的草稿');
    expect(uploads(w.read().calls)).toEqual([]);
  });

  it.each([
    ['publish', (w: any) => ['publish', '--tag', 'client/v0.6.0', '--sha', SHA, '--dir', w.out], '0.6.0'],
    ['create', (w: any) => ['create', '--version', V, '--sha', SHA, '--dir', w.out, '--notes-file', w.notes], V],
  ] as const)('%s: a draft with no id → nothing written (review round 2)', (_, args, ver) => {
    const win = windowsFiles(ver);
    const d = draft(ver, { assets: ver === V ? [same(win[0], 0)] : win.map(same) }) as Record<string, unknown>;
    delete d.id;
    const w = world([d], [], ver === V ? win : devFiles(ver), ver === V ? [] : [`client/v${ver}`]);
    const r = w.run(args(w));
    expect(r.code).toBe(1);
    expect(r.out).toContain('发版编号不可用');
    expect(w.read().calls.filter((c) => c[0] === 'release')).toEqual([]);
  });

  it("create's fill (Actions): only the missing Windows signature goes in, the installer already there is left alone", () => {
    const win = windowsFiles(V);
    const w = world([draft(V, { assets: [same(win[0], 0)] })], [], win);
    const r = w.run(['create', '--version', V, '--sha', SHA, '--dir', w.out, '--notes-file', w.notes]);
    expect(r.code, r.out).toBe(0);
    expect(uploads(w.read().calls)).toEqual([win[1]]);
    expect(r.out).toContain('交给 Mac：草稿');
    expect(r.said).toBe('handover=fill\n');
  });

  it('stale: a draft that lost its Windows files is listed as one the Mac will not pick up; a fresh hand-over is not listed', () => {
    const old = draft('0.5.4-dev.757', { assets: up(['Cavil-Loop-0.5.4-dev.757-arm64.app.tar.gz.sig'], '2026-01-01T00:00:00Z') });
    const fresh = draft('0.5.4-dev.763', { assets: up(windowsFiles('0.5.4-dev.763'), new Date().toISOString()) });
    const w = world([old, fresh], [], []);
    const r = w.run(['stale', '--hours', '12']);
    expect(r.code).toBe(1);
    expect(r.out).toContain('client/v0.5.4-dev.757');
    expect(r.out).toContain('交接文件不全');
    expect(r.out).not.toContain('0.5.4-dev.763');
  });
});

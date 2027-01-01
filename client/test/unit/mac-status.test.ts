// What the maintainers' Mac reports of itself on GitHub (scripts/mac-status.mjs, GitHub#826), and the
// nightly check that reads it (scripts/handover.mjs staleReport). Before this, a Mac that stopped
// publishing left nothing on GitHub: 0.5.4-dev.763 / .764 waited complete for hours, and the nightly
// check only listed drafts one by one, calling the broken ones "covered by the next version".
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanTail, formatStatus, parseStatus, statusReport, STATUS_TAG, type MacStatus } from '../../scripts/mac-status.mjs';
import { staleReport, waiting } from '../../scripts/handover.mjs';
import { decide, devFiles, pruneCandidates, windowsFiles } from '../../scripts/dev-release.mjs';
import { latestBuild } from '../../scripts/dev-plan.mjs';
import { tempDir } from './helpers';
import { FAKE_GH } from './fake-gh-releases';

const SHA = 'a'.repeat(40);
const NOW = Date.parse('2026-12-05T08:00:00Z');
const hoursAgo = (n: number) => new Date(NOW - n * 3600_000).toISOString();
const up = (name: string) => ({ name, state: 'uploaded', size: 10 });
let id = 100;
/** a draft whose files went up at `handed`; created_at is its commit's time, always long ago (GitHub#908) */
const draft = (v: string, handed: string, files = windowsFiles(v)) => ({ id: id++, tag_name: `client/v${v}`, draft: true, prerelease: true, published_at: null, target_commitish: SHA, created_at: hoursAgo(40), assets: files.map((n) => ({ ...up(n), updated_at: handed })) });
const pub = (v: string, at: string) => ({ id: id++, tag_name: `client/v${v}`, draft: false, prerelease: true, published_at: at, target_commitish: SHA, created_at: at, assets: devFiles(v).map(up) });
const statusDraft = (s: MacStatus | string, over: Record<string, unknown> = {}) => ({ id: id++, tag_name: STATUS_TAG, draft: true, prerelease: false, published_at: null, target_commitish: 'main', created_at: hoursAgo(100), assets: [], body: typeof s === 'string' ? s : formatStatus(s, 'log line'), ...over });

// the release list on 2026-12-05 (the issue): 756 out, 757–761 lost their Windows files, 763 / 764 handed over and waiting
const broken = (v: string) => draft(v, hoursAgo(33), [`Cavil-Loop-${v}-arm64.app.tar.gz.sig`]);
const real = () => [pub('0.5.4-dev.756', hoursAgo(32)), broken('0.5.4-dev.757'), broken('0.5.4-dev.761'), draft('0.5.4-dev.763', hoursAgo(20)), draft('0.5.4-dev.764', hoursAgo(8))];

describe('the status format', () => {
  it('formats and reads back every field; the machine line is the last line', () => {
    const s: MacStatus = { state: 'failed', at: hoursAgo(1), step: '构建 x64', exit: 1, version: '0.5.4-dev.764', sha: SHA, started: hoursAgo(2), ended: hoursAgo(1), note: '没取到主干上的脚本，用的是上次取到的那份' };
    const body = formatStatus(s, 'a\n```\nb');
    expect(body.trimEnd().split('\n').pop()).toMatch(/^<!-- cavil-mac-status v=1 \{/);
    expect(body).toContain('失败（构建 x64），退出码 1');
    expect(body).not.toContain('```\nb'); // a fence in the log cannot close the block early
    expect(parseStatus(body)).toEqual({ ok: true, status: s });
  });

  it('anything else is not read as a status: no line, not JSON, an unknown state, a time that is not a time', () => {
    for (const body of ['', 'hello', '<!-- cavil-mac-status v=1 {nope} -->', formatStatus({ state: 'odd' as never, at: hoursAgo(1) }), formatStatus({ state: 'done', at: 'yesterday' }), formatStatus({ state: 'done', at: hoursAgo(1), started: 'x' })]) {
      expect(parseStatus(body).ok, body).toBe(false);
    }
  });

  it('the log tail loses the work directory, the home directory, the machine and the user name — whole words only', () => {
    const log = ['x', '/Users/tim/.local/share/cavil-mac-release/repo/client failed', 'cd /Users/tim/other', 'on tim-mini.local and tim-mini', 'timeline by tim'].join('\n');
    const t = cleanTail(log, { work: '/Users/tim/.local/share/cavil-mac-release', home: '/Users/tim', host: 'tim-mini.local', user: 'tim' });
    expect(t).toBe(['x', '<work>/repo/client failed', 'cd ~/other', 'on <mac> and <mac>', 'timeline by <user>'].join('\n'));
    expect(cleanTail(Array.from({ length: 50 }, (_, i) => `l${i}`).join('\n')).split('\n')).toHaveLength(30);
  });
});

describe('what the nightly check says of the Mac (never "stopped" without proof)', () => {
  const report = (status: unknown[]) => statusReport(status, NOW);
  it('a fresh status is said as it is', () => {
    expect(report([statusDraft({ state: 'failed', at: hoursAgo(1), step: '构建 x64', exit: 1, version: '0.5.4-dev.764' })])).toBe(`Mac 最后一次报告：${hoursAgo(1)}，失败，构建 x64，退出码 1，0.5.4-dev.764`);
  });
  it('no status, an unreadable one, two of them, a published one: not known', () => {
    expect(report([])).toMatch(/^Mac 运行情况未知：GitHub 上没有 Mac 状态记录/);
    expect(report([statusDraft('garbled')])).toMatch(/^Mac 运行情况未知：Mac 状态格式认不出/);
    expect(report([statusDraft({ state: 'done', at: hoursAgo(1) }), statusDraft({ state: 'done', at: hoursAgo(1) })])).toMatch(/^Mac 运行情况未知：有 2 个/);
    expect(report([statusDraft({ state: 'done', at: hoursAgo(1) }, { draft: false, published_at: hoursAgo(1) })])).toMatch(/^Mac 运行情况未知：.*不是从没公开过的草稿/);
  });
  it('an old status (its writes may have failed while the Mac worked on): not known, with the last known time — never "stopped"', () => {
    const r = report([statusDraft({ state: 'done', at: hoursAgo(3) })]);
    expect(r).toBe(`Mac 运行情况未知：Mac 状态最后一次更新是 ${hoursAgo(3)}（3 小时前），当时是「已发出」；可能没在跑，也可能状态写不上去`);
    expect(r).not.toMatch(/没在跑（|已停|停了/);
  });
  it('a round running long: may be stuck, or its status may not get through; a later round seeing it alive is said', () => {
    expect(report([statusDraft({ state: 'running', at: hoursAgo(1), started: hoursAgo(4), step: '公证 x.dmg' })])).toMatch(/^Mac 这一轮从 .* 开始已经 4 小时（进行中，公证 x\.dmg，最后更新 .*），可能卡住，也可能状态写不上去$/);
    // written 5 h ago by the round itself, seen alive by the next round 10 minutes ago: fresh, and said so
    const seen = report([statusDraft({ state: 'running', at: hoursAgo(0.1), seen: hoursAgo(0.1), started: hoursAgo(5), step: '构建 x64' })]);
    expect(seen).toContain('下一轮确认进程还在');
    expect(seen).toContain('可能卡住');
  });
});

describe('the nightly check as a whole (handover.mjs staleReport)', () => {
  it('the issue\'s list: one line on the whole line of builds first, then the Mac, then each draft; the broken ones are not promised away', () => {
    const lines = staleReport([...real(), statusDraft({ state: 'failed', at: hoursAgo(0.5), step: '构建 x64', exit: 1 })], 12, NOW);
    expect(lines[0]).toBe(`::error::Mac 一直没发出开发版：最新公开的是 0.5.4-dev.756（${hoursAgo(32)}），最早的 0.5.4-dev.763 已经交给 Mac 20 小时；在等 Mac 的：0.5.4-dev.763、0.5.4-dev.764`);
    expect(lines[1]).toBe(`::error::Mac 最后一次报告：${hoursAgo(0.5)}，失败，构建 x64，退出码 1`);
    expect(lines.slice(2).map((l) => /client\/v(\S+?)（/.exec(l)?.[1])).toEqual(['0.5.4-dev.757', '0.5.4-dev.761', '0.5.4-dev.763']);
    expect(lines.find((l) => l.includes('dev.757'))).toContain('前提是 Mac 能发出更高的版本');
    // the log tail is on the draft only: the nightly run's log is public
    expect(lines.join('\n')).not.toContain('log line');
  });
  it('a broken draft below a published build is said to go with the next publish; a fresh hand-over alone says nothing on the whole', () => {
    const lines = staleReport([broken('0.5.4-dev.757'), pub('0.5.4-dev.758', hoursAgo(1)), draft('0.5.4-dev.759', hoursAgo(2))], 12, NOW);
    expect(lines[0]).toMatch(/^::error::Mac 运行情况未知/);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('已有更高的版本发出，下次发布时会删掉它');
  });
  it('the line on the whole names the build handed over earliest, not the lowest version: a lower one may have been handed over again (GitHub#908)', () => {
    const lines = staleReport([pub('0.5.4-dev.756', hoursAgo(32)), draft('0.5.4-dev.763', hoursAgo(1)), draft('0.5.4-dev.764', hoursAgo(15))], 12, NOW);
    expect(lines[0]).toContain('最早的 0.5.4-dev.764 已经交给 Mac 15 小时；在等 Mac 的：0.5.4-dev.763、0.5.4-dev.764');
    expect(staleReport([draft('0.5.4-dev.763', '')], 12, NOW)[0]).toContain('等了多久不知道（交给 Mac 的时间读不出）');
  });
  it('nothing waits too long: no lines (the step stays green)', () => {
    expect(staleReport([pub('0.5.4-dev.756', hoursAgo(32)), draft('0.5.4-dev.763', hoursAgo(2)), statusDraft({ state: 'done', at: hoursAgo(9) })], 12, NOW)).toEqual([]);
  });
  it('the status draft is nobody else\'s: not picked for the Mac, not a build to publish over, not pruned, not a hidden build', () => {
    const list = [...real(), statusDraft({ state: 'done', at: hoursAgo(1) })];
    expect(waiting(list)?.version).toBe('0.5.4-dev.764');
    expect(waiting([statusDraft({ state: 'done', at: hoursAgo(1) })])).toBeNull();
    expect(decide(list, '0.5.4-dev.765', devFiles('0.5.4-dev.765')).action).toBe('create');
    expect(pruneCandidates(list, 10, '0.5.4-dev.765').map((c) => c.tag)).not.toContain(STATUS_TAG);
    expect(latestBuild(list, [])?.hidden?.tag).toBe('client/v0.5.4-dev.764');
  });
});

describe('writing the status against a fake gh (node scripts/mac-status.mjs write)', () => {
  const script = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'mac-status.mjs');
  function world(releases: unknown[], fail: string[] = []) {
    const dir = tempDir();
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'gh'), FAKE_GH);
    chmodSync(join(bin, 'gh'), 0o755);
    const state = join(dir, 'state.json');
    writeFileSync(state, JSON.stringify({ releases, tags: [], tagSha: {}, fail, calls: [], deleted: [], tagsDeleted: [], nextId: 5000, sha: SHA }));
    const log = join(dir, 'round.log');
    writeFileSync(log, `start\n${dir}/work/repo broke\n`);
    const run = (args: string[]) => {
      const r = spawnSync(process.execPath, [script, 'write', ...args, '--repo', 'o/r'], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_GH_STATE: state }, encoding: 'utf8' });
      return { code: r.status, out: r.stdout + r.stderr };
    };
    const read = () => JSON.parse(readFileSync(state, 'utf8')) as { releases: { tag_name: string; draft: boolean; published_at: string | null; body: string }[]; calls: string[][] };
    return { run, read, log, dir };
  }
  const writes = (calls: string[][]) => calls.filter((c) => c[0] === 'api' && c[1] === '-X').map((c) => c[2]);

  it('none yet → one never-public draft is made; the next write rewrites it, the log tail without the work directory', () => {
    const w = world([]);
    expect(w.run(['--state', 'running', '--step', '选草稿', '--started', hoursAgo(0)]).code).toBe(0);
    let s = w.read().releases.filter((r) => r.tag_name === STATUS_TAG);
    expect(s).toHaveLength(1);
    expect(s[0].draft).toBe(true);
    expect(s[0].published_at).toBeNull();
    expect(parseStatus(s[0].body)).toMatchObject({ ok: true, status: { state: 'running', step: '选草稿' } });
    const r = w.run(['--state', 'failed', '--step', '构建 x64', '--exit', '1', '--log-file', w.log, '--work', join(w.dir, 'work')]);
    expect(r.code, r.out).toBe(0);
    s = w.read().releases.filter((x) => x.tag_name === STATUS_TAG);
    expect(s).toHaveLength(1);
    expect(parseStatus(s[0].body)).toMatchObject({ ok: true, status: { state: 'failed', step: '构建 x64', exit: 1 } });
    expect(s[0].body).toContain('<work>/repo broke');
    expect(s[0].body).not.toContain(w.dir);
    expect(writes(w.read().calls)).toEqual(['POST', 'PATCH']);
  });

  it('a status release that is public, or two of them: nothing written, exit 1', () => {
    for (const rel of [[statusDraft({ state: 'done', at: hoursAgo(1) }, { draft: false, published_at: hoursAgo(1) })], [statusDraft('x'), statusDraft('y')]]) {
      const w = world(rel);
      const r = w.run(['--state', 'done']);
      expect(r.code).toBe(1);
      expect(r.out).toContain('不写状态');
      expect(writes(w.read().calls)).toEqual([]);
      // the list was really read: the refusal is a judgement, not a skipped step
      expect(w.read().calls.some((c) => c[0] === 'api' && c.some((x) => x.includes('releases?per_page')))).toBe(true);
    }
  });

  it('a list that cannot be read, or a write GitHub refuses: exit 1 with the reason (the round goes on regardless)', () => {
    const a = world([], ['list']);
    expect(a.run(['--state', 'done'])).toMatchObject({ code: 1 });
    expect(writes(a.read().calls)).toEqual([]);
    const b = world([], ['post']);
    const r = b.run(['--state', 'done']);
    expect(r.code).toBe(1);
    expect(r.out).toContain('写 Mac 状态失败');
  });

  it('a state that is not one of the five is refused before any read', () => {
    const w = world([]);
    expect(w.run(['--state', 'stopped']).code).toBe(1);
    expect(w.read().calls).toEqual([]);
  });
});

// The iPhone / iPad app on TestFlight and the App Store (scripts/app-store.mjs, GitHub#780): which build
// goes up, what is submitted where, and how Apple's refusals reach GitHub — against a fake App Store
// Connect (test/unit/fake-asc.ts), in-process and, for the command line, over loopback HTTP.
import { describe, expect, it } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { generateKeyPairSync, verify } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, chmodSync as chmodFile } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { advance, ascClient, ascToken, buildVerdict, itemMark, MARKER, plan, readOnly, report, REPORT_LABEL, reportText, shortVersion, targets, whatsNew } from '../../scripts/app-store.mjs';
import { devFiles } from '../../scripts/dev-release.mjs';
import { fakeFetch, serve, world, type AscWorld } from './fake-asc';
import { tempDir } from './helpers';

const here = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(here, '../../scripts/app-store.mjs');
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

const sha = (c: string) => c.repeat(40);
const asset = (name: string) => ({ name, state: 'uploaded', size: 10 });
let rid = 1;
/** a public, complete client release on GitHub */
const rel = (v: string, s: string, over: Record<string, unknown> = {}) => ({
  id: rid++,
  tag_name: `client/v${v}`,
  draft: false,
  prerelease: v.includes('-dev.'),
  published_at: '2026-11-29T00:00:00Z',
  target_commitish: s,
  body: `开发版\n\n### 更新内容\n\n- 收件箱里的 PR 跟着它的 issue\n- [链接](https://example.invalid) 去掉了`,
  assets: devFiles(v).map(asset),
  ...over,
});
const asc = (w: AscWorld) => ascClient({ fetch: fakeFetch(w) as any, token: () => 'tok' });
/** commit counts by commit (a release's build number); every commit has the iOS setup unless listed in `old` */
const repo = (counts: Record<string, number>, old: string[] = []) => ({ count: (s: string) => counts[s] ?? NaN, hasIos: (s: string) => !old.includes(s) });
const quiet = () => {
  const lines: string[] = [];
  return Object.assign((m: string) => void lines.push(m), { lines });
};

describe('which versions go out', () => {
  it('the App Store version string: the release a development build leads to, a release itself', () => {
    expect(shortVersion('0.5.3-dev.640')).toBe('0.5.3');
    expect(shortVersion('0.5.3')).toBe('0.5.3');
    for (const v of ['0.5', 'v0.5.3', '0.5.3-rc.1', '']) expect(shortVersion(v), v).toBeNull();
  });

  it('targets: the highest public complete development build and release, a release first', () => {
    const list = [
      rel('0.5.3-dev.640', sha('a')),
      rel('0.5.3-dev.650', sha('b')),
      rel('0.5.3-dev.660', sha('c'), { assets: devFiles('0.5.3-dev.660').slice(1).map(asset) }), // incomplete
      rel('0.5.3-dev.670', sha('d'), { draft: true, published_at: null }), // a draft
      rel('0.5.2', sha('e')),
      rel('0.5.1', sha('f')),
      { id: 99, tag_name: 'v2026.11.30', draft: false, prerelease: false, target_commitish: sha('9'), assets: [] }, // the daemon's
    ];
    const t = targets(list);
    expect(t.unsure).toEqual([]);
    expect(t.list.map((x) => [x.channel, x.version, x.sha])).toEqual([
      ['stable', '0.5.2', sha('e')],
      ['dev', '0.5.3-dev.650', sha('b')],
    ]);
    expect(t.list[1].notes).toBe('- 收件箱里的 PR 跟着它的 issue\n- 链接 去掉了');
  });

  it('a client release whose draft / pre-release flags cannot be read: nothing is decided', () => {
    expect(targets([rel('0.5.2', sha('e')), rel('0.5.3', sha('f'), { prerelease: undefined })]).unsure).toEqual(['client/v0.5.3']);
  });

  it("What's New: the 更新内容 section, plain, at most 4000 characters", () => {
    expect(whatsNew('x\n### 更新内容\n\n## a\n<!-- m -->\n- b')).toBe('a\n\n- b');
    expect(whatsNew('只有正文')).toBe('只有正文');
    expect(whatsNew(`### 更新内容\n${'长'.repeat(5000)}`)).toHaveLength(4000);
  });

  it('a build number on its train: present, to upload, superseded by a higher one, unknown', () => {
    const b = (id: string, version: unknown) => ({ id, attributes: { version } });
    expect(buildVerdict([b('1', '639'), b('2', '640')], 640)).toMatchObject({ state: 'present', build: { id: '2' } });
    expect(buildVerdict([b('1', '639')], 640)).toEqual({ state: 'upload' });
    expect(buildVerdict([], 640)).toEqual({ state: 'upload' });
    expect(buildVerdict([b('1', '641'), b('2', '650.1')], 640)).toEqual({ state: 'superseded', by: '650.1' });
    expect(buildVerdict([b('1', 'abc')], 640).state).toBe('unknown');
  });
});

describe('plan: the one build to upload', () => {
  it('a release first, then the development build; a build already there is not uploaded again', async () => {
    const w = world();
    const releases = [rel('0.5.2', sha('e')), rel('0.5.3-dev.650', sha('b'))];
    const log = quiet();
    expect(await plan({ asc: asc(w), app: w.app, releases, ...repo({ [sha('e')]: 600 }), log })).toEqual({ channel: 'stable', tag: 'client/v0.5.2', version: '0.5.2', sha: sha('e'), short: '0.5.2', build: '600' });
    w.builds.push({ id: 'b600', train: '0.5.2', version: '600', processingState: 'PROCESSING', beta: 'PROCESSING' });
    expect(await plan({ asc: asc(w), app: w.app, releases, ...repo({ [sha('e')]: 600 }), log })).toEqual({ channel: 'dev', tag: 'client/v0.5.3-dev.650', version: '0.5.3-dev.650', sha: sha('b'), short: '0.5.3', build: '650' });
    w.builds.push({ id: 'b650', train: '0.5.3', version: '650', processingState: 'VALID', beta: 'IN_BETA_TESTING' });
    expect(await plan({ asc: asc(w), app: w.app, releases, ...repo({ [sha('e')]: 600 }), log })).toBeNull();
    expect(w.writes).toEqual([]);
  });

  it('a release on a commit that already went to TestFlight reuses that build', async () => {
    const w = world({ builds: [{ id: 'b650', train: '0.5.3', version: '650', processingState: 'VALID', beta: 'IN_BETA_TESTING' }] });
    const releases = [rel('0.5.3', sha('b')), rel('0.5.3-dev.650', sha('b'))];
    expect(await plan({ asc: asc(w), app: w.app, releases, ...repo({ [sha('b')]: 650 }), log: quiet() })).toBeNull();
  });

  it('a commit without the iOS release setup, and a train that already has a higher build: skipped, said why', async () => {
    const w = world({ builds: [{ id: 'b700', train: '0.5.3', version: '700', processingState: 'VALID', beta: 'IN_BETA_TESTING' }] });
    const log = quiet();
    const releases = [rel('0.5.2', sha('e')), rel('0.5.3-dev.650', sha('b'))];
    expect(await plan({ asc: asc(w), app: w.app, releases, ...repo({ [sha('e')]: 600 }, [sha('e')]), log })).toBeNull();
    expect(log.lines.join('\n')).toMatch(/client\/v0\.5\.2：eeeeeee 还没有 iOS 发布设置/);
    expect(log.lines.join('\n')).toMatch(/client\/v0\.5\.3-dev\.650：0\.5\.3 上已有更高的构建 700/);
  });

  it('every page of a long build list is read', async () => {
    const w = world({ pageSize: 1, builds: ['1', '2', '3'].map((n) => ({ id: `b${n}`, train: '0.5.3', version: n, processingState: 'VALID', beta: 'IN_BETA_TESTING' })) });
    const got = await plan({ asc: asc(w), app: w.app, releases: [rel('0.5.3-dev.3', sha('b'))], ...repo({}), log: quiet() });
    expect(got).toBeNull(); // build 3 is on the third page
  });
});

describe('advance: TestFlight', () => {
  const dev = () => [rel('0.5.3-dev.650', sha('b'))];
  it('a processed build: into the public-link group, What to Test written, submitted to beta review — once', async () => {
    const w = world({ builds: [{ id: 'b650', train: '0.5.3', version: '650', processingState: 'VALID', beta: 'READY_FOR_BETA_SUBMISSION' }] });
    expect(await advance({ asc: asc(w), app: w.app, releases: dev(), ...repo({}), log: quiet() })).toEqual([]);
    expect(w.groupBuilds).toEqual(['b650']);
    expect(w.betaLocs).toMatchObject([{ build: 'b650', locale: 'zh-Hans', whatsNew: '- 收件箱里的 PR 跟着它的 issue\n- 链接 去掉了' }]);
    expect(w.betaSubs).toMatchObject([{ build: 'b650' }]);
    expect(w.builds[0].beta).toBe('WAITING_FOR_BETA_REVIEW');
    const n = w.writes.length;
    await advance({ asc: asc(w), app: w.app, releases: dev(), ...repo({}), log: quiet() });
    expect(w.writes.length).toBe(n);
  });

  it('submitted by someone else between the read and the write: not submitted twice', async () => {
    const w = world({ builds: [{ id: 'b650', train: '0.5.3', version: '650', processingState: 'VALID', beta: 'READY_FOR_BETA_SUBMISSION' }] });
    w.on = (m, p) => {
      if (m === 'POST' && p === '/v1/betaBuildLocalizations') w.builds[0].beta = 'WAITING_FOR_BETA_REVIEW';
    };
    await advance({ asc: asc(w), app: w.app, releases: dev(), ...repo({}), log: quiet() });
    expect(w.betaSubs).toEqual([]);
    expect(w.writes).not.toContain('POST /v1/betaAppReviewSubmissions');
  });

  it('review round 1, problem 4: the build turns internal-only between the first read and the beta submission — not submitted, reported', async () => {
    const w = world({ builds: [{ id: 'b650', train: '0.5.3', version: '650', processingState: 'VALID', beta: 'READY_FOR_BETA_SUBMISSION' }] });
    w.on = (m, p) => {
      if (m === 'POST' && p === '/v1/betaBuildLocalizations') w.builds[0].audience = 'INTERNAL_ONLY';
    };
    const out = await advance({ asc: asc(w), app: w.app, releases: dev(), ...repo({}), log: quiet() });
    expect(w.writes).toContain('POST /v1/betaBuildLocalizations');
    expect(w.writes).not.toContain('POST /v1/betaAppReviewSubmissions');
    expect(out.map((p) => p.key)).toEqual(['internal:b650']);
  });

  it('still processing, or a state word it does not know: no write', async () => {
    for (const [processingState, beta] of [['PROCESSING', 'PROCESSING'], ['VALID', 'SOMETHING_NEW']]) {
      const w = world({ builds: [{ id: 'b650', train: '0.5.3', version: '650', processingState, beta }] });
      expect(await advance({ asc: asc(w), app: w.app, releases: dev(), ...repo({}), log: quiet() })).toEqual([]);
      expect(w.writes, beta).toEqual([]);
    }
  });

  it('no 「公开链接」 group yet: one external group of that name created with its public link on, then used', async () => {
    const w = world({ groups: [{ id: 'grp-int', name: '内部验证', internal: true, publicLinkEnabled: false, publicLink: null }], builds: [{ id: 'b650', train: '0.5.3', version: '650', processingState: 'VALID', beta: 'READY_FOR_BETA_SUBMISSION' }] });
    const log = quiet();
    await advance({ asc: asc(w), app: w.app, releases: dev(), ...repo({}), log });
    const made = w.groups.filter((g) => g.name === '公开链接');
    expect(made).toMatchObject([{ internal: false, publicLinkEnabled: true }]);
    expect(w.groupBuilds).toEqual(['b650']);
    expect(w.betaSubs).toMatchObject([{ build: 'b650' }]);
    expect(log.lines.join('\n')).toMatch(/已建外部测试群组「公开链接」/);
    // the next round finds it, creates no second one, and says where the link is
    const again = quiet();
    await advance({ asc: asc(w), app: w.app, releases: dev(), ...repo({}), log: again });
    expect(w.groups.filter((g) => g.name === '公开链接')).toHaveLength(1);
    expect(again.lines.join('\n')).toMatch(/TestFlight 公开链接：https:\/\/testflight\.apple\.com\/join\/NEW/);
  });

  it('a group of that name that is internal, two external ones, or one whose kind cannot be read: nothing written', async () => {
    const base = { id: 'g1', name: '公开链接', publicLinkEnabled: true, publicLink: null };
    for (const groups of [[{ ...base, internal: true }], [{ ...base, internal: false }, { ...base, id: 'g2', internal: false }], [{ ...base, internal: null }]]) {
      const w = world({ groups, builds: [{ id: 'b650', train: '0.5.3', version: '650', processingState: 'VALID', beta: 'READY_FOR_BETA_SUBMISSION' }] });
      const log = quiet();
      await advance({ asc: asc(w), app: w.app, releases: dev(), ...repo({}), log });
      // it read the group list (and said why it stopped), then wrote nothing
      expect(log.lines.join('\n')).toMatch(/公开链接/);
      expect(w.writes, JSON.stringify(groups)).toEqual([]);
    }
  });

  it('a build uploaded as "TestFlight Internal Only": a problem to report, never put in the external group', async () => {
    const w = world({ builds: [{ id: 'b650', train: '0.5.3', version: '650', processingState: 'VALID', beta: 'READY_FOR_BETA_SUBMISSION', audience: 'INTERNAL_ONLY' }] });
    expect(await advance({ asc: asc(w), app: w.app, releases: dev(), ...repo({}), log: quiet() })).toEqual([{ key: 'internal:b650', what: '构建被标成「只供内部测试」，外部测试和 App Store 都用不了', tag: 'client/v0.5.3-dev.650', short: '0.5.3', n: 650, state: 'INTERNAL_ONLY' }]);
    expect(w.writes).toEqual([]);
    expect(reportText({ key: 'internal:b650', what: 'x', tag: 't', short: '0.5.3', n: 650, state: 'INTERNAL_ONLY' })).toMatch(/TestFlight Internal Only/);
  });

  it('rejected in beta review, or a build Apple found invalid: a problem to report', async () => {
    const w = world({ builds: [{ id: 'b650', train: '0.5.3', version: '650', processingState: 'VALID', beta: 'BETA_REJECTED' }] });
    expect(await advance({ asc: asc(w), app: w.app, releases: dev(), ...repo({}), log: quiet() })).toEqual([{ key: 'beta:b650', what: 'TestFlight 测试版审核没通过', tag: 'client/v0.5.3-dev.650', short: '0.5.3', n: 650, state: 'BETA_REJECTED' }]);
    w.builds[0].processingState = 'INVALID';
    // both refusals are facts of their own: both reported
    expect((await advance({ asc: asc(w), app: w.app, releases: dev(), ...repo({}), log: quiet() })).map((p) => p.key)).toEqual(['build:b650', 'beta:b650']);
    expect(w.writes).toEqual([]);
  });
});

describe('internal mode: the team TestFlight group only (IOS_TESTFLIGHT=internal)', () => {
  const both = () => [rel('0.5.3', sha('e')), rel('0.5.3-dev.650', sha('b'))];
  const intGroup = (over: Record<string, unknown> = {}) => ({ id: 'grp-int', name: '内部验证', internal: true, publicLinkEnabled: false, publicLink: null, ...over });

  it('plan: only the development build is uploaded, never a release', async () => {
    const w = world();
    const log = quiet();
    expect(await plan({ asc: asc(w), app: w.app, releases: both(), ...repo({ [sha('e')]: 600 }), log, internal: true })).toEqual({ channel: 'dev', tag: 'client/v0.5.3-dev.650', version: '0.5.3-dev.650', sha: sha('b'), short: '0.5.3', build: '650' });
    // the same releases in the default mode: the release goes first
    expect((await plan({ asc: asc(w), app: w.app, releases: both(), ...repo({ [sha('e')]: 600 }), log }))?.channel).toBe('stable');
  });

  it('a processed build: into 「内部验证」 with What to Test; no external group, no public link, no review of any kind — once', async () => {
    const w = world({ groups: [world().groups[0], intGroup()], builds: [{ id: 'b650', train: '0.5.3', version: '650', processingState: 'VALID', beta: 'READY_FOR_BETA_SUBMISSION' }], versions: [] });
    // the release's build is there too: in the default mode it would get an App Store version and a submission
    w.builds.push({ id: 'b600', train: '0.5.3', version: '600', processingState: 'VALID', beta: 'IN_BETA_TESTING' });
    const log = quiet();
    expect(await advance({ asc: asc(w), app: w.app, releases: both(), ...repo({ [sha('e')]: 600 }), log, internal: true })).toEqual([]);
    expect(w.writes).toEqual(['POST /v1/betaGroups/grp-int/relationships/builds', 'POST /v1/betaBuildLocalizations']);
    expect(w.groupBuilds).toEqual(['b650']);
    expect(w.betaLocs).toMatchObject([{ build: 'b650', locale: 'zh-Hans' }]);
    expect(w.betaSubs).toEqual([]);
    expect(w.versions).toEqual([]);
    expect(w.subs).toEqual([]);
    expect(log.lines.join('\n')).toMatch(/构建 650 已加进 TestFlight 内部测试群组「内部验证」/);
    const n = w.writes.length;
    await advance({ asc: asc(w), app: w.app, releases: both(), ...repo({ [sha('e')]: 600 }), log: quiet(), internal: true });
    expect(w.writes.length).toBe(n);
  });

  it('a group that already gets every build: nothing added, What to Test still written', async () => {
    const w = world({ groups: [intGroup({ allBuilds: true })], builds: [{ id: 'b650', train: '0.5.3', version: '650', processingState: 'VALID', beta: 'READY_FOR_BETA_SUBMISSION' }] });
    const log = quiet();
    await advance({ asc: asc(w), app: w.app, releases: both(), ...repo({ [sha('e')]: 600 }), log, internal: true });
    expect(w.writes).toEqual(['POST /v1/betaBuildLocalizations']);
    expect(log.lines.join('\n')).toMatch(/自动拿到所有构建/);
  });

  it('a "TestFlight Internal Only" build is fine here; an invalid one is reported', async () => {
    const w = world({ groups: [intGroup()], builds: [{ id: 'b650', train: '0.5.3', version: '650', processingState: 'VALID', beta: 'READY_FOR_BETA_SUBMISSION', audience: 'INTERNAL_ONLY' }] });
    expect(await advance({ asc: asc(w), app: w.app, releases: both(), ...repo({}), log: quiet(), internal: true })).toEqual([]);
    expect(w.groupBuilds).toEqual(['b650']);
    w.builds[0].processingState = 'INVALID';
    expect((await advance({ asc: asc(w), app: w.app, releases: both(), ...repo({}), log: quiet(), internal: true })).map((p) => p.key)).toEqual(['build:b650']);
  });

  it('no internal group of that name, only an external one, two, or one whose kind or build access cannot be read: nothing written, never created', async () => {
    for (const groups of [[], [intGroup({ internal: false })], [intGroup(), intGroup({ id: 'g2' })], [intGroup({ internal: null })], [intGroup({ allBuilds: null })]]) {
      const w = world({ groups, builds: [{ id: 'b650', train: '0.5.3', version: '650', processingState: 'VALID', beta: 'READY_FOR_BETA_SUBMISSION' }] });
      const log = quiet();
      await advance({ asc: asc(w), app: w.app, releases: both(), ...repo({}), log, internal: true });
      // it reached the group list and said why it stopped
      expect(log.lines.join('\n'), JSON.stringify(groups)).toMatch(/内部验证/);
      expect(w.writes, JSON.stringify(groups)).toEqual([]);
    }
  });

  it('still processing, missing export compliance, or an internal state it does not know: no write', async () => {
    for (const internalBeta of ['PROCESSING', 'MISSING_EXPORT_COMPLIANCE', 'IN_EXPORT_COMPLIANCE_REVIEW', 'EXPIRED', 'SOMETHING_NEW', 'READY_FOR_BETA_SUBMISSION']) {
      const w = world({ groups: [intGroup()], builds: [{ id: 'b650', train: '0.5.3', version: '650', processingState: 'VALID', beta: 'READY_FOR_BETA_SUBMISSION', internalBeta }] });
      const log = quiet();
      await advance({ asc: asc(w), app: w.app, releases: both(), ...repo({}), log, internal: true });
      expect(log.lines.length, internalBeta).toBeGreaterThan(0);
      expect(w.writes, internalBeta).toEqual([]);
    }
  });
});

describe('advance: the App Store', () => {
  const stable = () => [rel('0.5.3', sha('b'))];
  const built = (over: Partial<AscWorld> = {}) => world({ builds: [{ id: 'b650', train: '0.5.3', version: '650', processingState: 'VALID', beta: 'IN_BETA_TESTING' }], ...over });
  const go = (w: AscWorld, log = quiet()) => advance({ asc: asc(w), app: w.app, releases: stable(), ...repo({ [sha('b')]: 650 }), log });

  it("the first version: created (released on approval), the build attached, no What's New, submitted", async () => {
    const w = built();
    expect(await go(w)).toEqual([]);
    expect(w.versions).toMatchObject([{ versionString: '0.5.3', state: 'WAITING_FOR_REVIEW', build: 'b650' }]);
    expect(w.versions[0].locs.every((l) => l.whatsNew === null)).toBe(true);
    expect(w.subs).toMatchObject([{ state: 'WAITING_FOR_REVIEW', items: [w.versions[0].id] }]);
    const n = w.writes.length;
    await go(w);
    expect(w.writes.length).toBe(n);
  });

  it("a later version gets What's New in every language", async () => {
    const w = built({ versions: [{ id: 'old', versionString: '0.5.2', state: 'READY_FOR_SALE', build: 'b600', locs: [] }] });
    await go(w);
    const v = w.versions.find((x) => x.versionString === '0.5.3')!;
    expect(v.locs.map((l) => l.whatsNew)).toEqual(['- 收件箱里的 PR 跟着它的 issue\n- 链接 去掉了', '- 收件箱里的 PR 跟着它的 issue\n- 链接 去掉了']);
    expect(v.state).toBe('WAITING_FOR_REVIEW');
  });

  it('another version not through yet, a higher version, or a state word it does not know: no write', async () => {
    for (const versions of [
      [{ id: 'o', versionString: '0.5.2', state: 'WAITING_FOR_REVIEW', build: null, locs: [] }],
      [{ id: 'o', versionString: '0.6.0', state: 'READY_FOR_SALE', build: null, locs: [] }],
      [{ id: 'o', versionString: '0.5.2', state: 'SOMETHING_NEW', build: null, locs: [] }],
    ]) {
      const w = built({ versions });
      await go(w);
      expect(w.writes, versions[0].state).toEqual([]);
    }
  });

  it('the version changes state between the reads and the submit: not submitted', async () => {
    const w = built({ versions: [{ id: 'mine', versionString: '0.5.3', state: 'PREPARE_FOR_SUBMISSION', build: 'b650', locs: [] }] });
    let reached = false;
    w.on = (m, p) => {
      if (m === 'GET' && p === '/v1/reviewSubmissions') (w.versions[0].state = 'DEVELOPER_REJECTED'), (reached = true);
    };
    await go(w);
    // it got as far as the submission step, and then wrote nothing
    expect(reached).toBe(true);
    expect(w.writes).toEqual([]);
  });

  it('review round 1, problem 1: a round stopped between adding the version and submitting it is finished by the next round', async () => {
    const w = built();
    let fail = true;
    w.on = (m, p) => {
      if (m === 'PATCH' && /^\/v1\/reviewSubmissions\//.test(p) && fail) {
        fail = false;
        throw new Error('network down');
      }
    };
    const first = await go(w);
    expect((first as any).failed).toBe(true);
    // stopped in between: the version is in a draft submission, nothing submitted
    expect(w.versions[0].state).toBe('READY_FOR_REVIEW');
    expect(w.subs).toMatchObject([{ state: 'READY_FOR_REVIEW', items: [w.versions[0].id] }]);
    await go(w);
    expect(w.versions[0].state).toBe('WAITING_FOR_REVIEW');
    expect(w.subs).toHaveLength(1);
    expect(w.subs[0].state).toBe('WAITING_FOR_REVIEW');
    expect(w.writes.filter((x) => x === 'POST /v1/reviewSubmissions')).toHaveLength(1);
  });

  it('review round 1, problem 2: a review submission with a state it does not know, or none: nothing written', async () => {
    for (const state of ['FUTURE_STATE', undefined]) {
      const w = built({ versions: [{ id: 'mine', versionString: '0.5.3', state: 'PREPARE_FOR_SUBMISSION', build: 'b650', locs: [] }], subs: [{ id: 'old', state: state as any, items: [] }] });
      let listed = 0;
      w.on = (m, p) => void (m === 'GET' && p === '/v1/reviewSubmissions' && listed++);
      const log = quiet();
      await go(w, log);
      expect(listed, String(state)).toBeGreaterThan(0);
      expect(log.lines.join('\n')).toMatch(/读不出或不认识/);
      expect(w.writes, String(state)).toEqual([]);
    }
  });

  it('review round 1, problem 3: a release whose build is internal-only is reported like a development build; a missing audience writes nothing, on both channels', async () => {
    const w = built();
    w.builds[0].audience = 'INTERNAL_ONLY';
    expect(await go(w)).toEqual([{ key: 'internal:b650', what: '构建被标成「只供内部测试」，外部测试和 App Store 都用不了', tag: 'client/v0.5.3', short: '0.5.3', n: 650, state: 'INTERNAL_ONLY' }]);
    expect(w.writes).toEqual([]);
    for (const releases of [[rel('0.5.3', sha('b'))], [rel('0.5.3-dev.650', sha('b'))]]) {
      const m = built();
      m.builds[0].audience = 'MISSING';
      m.builds[0].beta = 'READY_FOR_BETA_SUBMISSION';
      const log = quiet();
      expect(await advance({ asc: asc(m), app: m.app, releases, ...repo({ [sha('b')]: 650 }), log })).toEqual([]);
      expect(log.lines.join('\n')).toMatch(/发布范围 undefined 读不出或不认识/);
      expect(m.writes).toEqual([]);
    }
  });

  it('review round 1, problem 4: someone submits another review after the list was read — nothing created or submitted', async () => {
    const w = built({ versions: [{ id: 'mine', versionString: '0.5.3', state: 'PREPARE_FOR_SUBMISSION', build: 'b650', locs: [] }] });
    let listed = 0;
    w.on = (m, p) => {
      // the third read is the one right before creating the submission (first: before any write; second: after the version writes)
      if (m === 'GET' && p === '/v1/reviewSubmissions' && ++listed === 3) w.subs.push({ id: 'theirs', state: 'WAITING_FOR_REVIEW', items: [] });
    };
    const log = quiet();
    await go(w, log);
    expect(listed).toBe(3); // the re-read right before the write really ran
    expect(log.lines.join('\n')).toMatch(/提交前重读，已有一个审核提交在走/);
    expect(w.writes).toEqual([]);
  });

  it('review round 2, problem 2: an unreadable or under-way review submission stops the channel before its first write (no version created, no build re-attached)', async () => {
    const cases: [string, Partial<AscWorld>, string][] = [];
    for (const versions of [[], [{ id: 'mine', versionString: '0.5.3', state: 'PREPARE_FOR_SUBMISSION', build: 'b-other', locs: [] }]] as any[]) {
      const where = versions.length ? 'version with another build' : 'no version yet';
      cases.push([`FUTURE_STATE, ${where}`, { versions, subs: [{ id: 'x', state: 'FUTURE_STATE', items: [] }] }, '读不出或不认识']);
      cases.push([`no state, ${where}`, { versions, subs: [{ id: 'x', state: undefined as any, items: [] }] }, '读不出或不认识']);
      cases.push([`under way, ${where}`, { versions, subs: [{ id: 'x', state: 'IN_REVIEW', items: [] }] }, '已有一个审核提交在走']);
      cases.push([`read fails, ${where}`, { versions, failing: ['GET /v1/reviewSubmissions'] }, '']);
    }
    for (const [name, over, said] of cases) {
      const w = built(over);
      let listed = 0;
      const seen = w.on;
      w.on = (m, p) => void (m === 'GET' && p === '/v1/reviewSubmissions' && listed++, seen?.(m, p));
      const log = quiet();
      const out: any = await go(w, log);
      expect(listed, name).toBe(1); // it really read the submissions, first
      expect(w.writes, name).toEqual([]);
      if (said) expect(log.lines.join('\n'), name).toMatch(new RegExp(said));
      else expect(out.failed, name).toBe(true);
    }
  });

  it('review round 2, problem 4: the version read right before a submission write must be the same version (id) with the same version string — missing or changed, nothing is written', async () => {
    for (const [name, change] of [
      ['id and version string missing', (b: any) => (delete b.data.id, delete b.data.attributes.versionString, b)],
      ['version string missing', (b: any) => (delete b.data.attributes.versionString, b)],
      ['another id', (b: any) => ((b.data.id = 'other'), b)],
    ] as const) {
      const w = built({ versions: [{ id: 'mine', versionString: '0.5.3', state: 'PREPARE_FOR_SUBMISSION', build: 'b650', locs: [] }] });
      w.mangle = (m, p, b) => (m === 'GET' && p === '/v1/appStoreVersions/mine' ? change(b) : b);
      const log = quiet();
      await go(w, log);
      expect(log.lines.join('\n'), name).toMatch(/提交前重读，(重读的版本编号|版本号已变成)/);
      expect(w.writes, name).toEqual([]);
    }
    // the version string changes after the version went into the draft: not submitted
    const w = built({ versions: [{ id: 'mine', versionString: '0.5.3', state: 'PREPARE_FOR_SUBMISSION', build: 'b650', locs: [] }] });
    w.on = (m, p) => {
      if (m === 'POST' && p === '/v1/reviewSubmissionItems') w.versions[0].versionString = '0.5.4';
    };
    const log = quiet();
    await go(w, log);
    expect(w.writes).toContain('POST /v1/reviewSubmissionItems');
    expect(w.writes.some((x) => /^PATCH \/v1\/reviewSubmissions\//.test(x))).toBe(false);
    expect(log.lines.join('\n')).toMatch(/版本号已变成 0\.5\.4/);
    expect(log.lines.join('\n')).not.toMatch(/已提交审核/);
  });

  it('review round 1, problem 4: the attached build changes, or the build turns internal-only, right before the submit — not submitted', async () => {
    for (const change of ['attached', 'audience'] as const) {
      const w = built({ versions: [{ id: 'mine', versionString: '0.5.3', state: 'PREPARE_FOR_SUBMISSION', build: 'b650', locs: [] }] });
      w.on = (m, p) => {
        if (m === 'POST' && p === '/v1/reviewSubmissionItems') {
          if (change === 'attached') w.versions[0].build = 'b-other';
          else w.builds[0].audience = 'INTERNAL_ONLY';
        }
      };
      const log = quiet();
      await go(w, log);
      // it got as far as adding the version to the draft, then stopped before submitting
      expect(w.writes, change).toContain('POST /v1/reviewSubmissionItems');
      expect(w.writes.some((x) => /^PATCH \/v1\/reviewSubmissions\//.test(x)), change).toBe(false);
      expect(log.lines.join('\n'), change).toMatch(/提交前重读/);
    }
  });

  it('rejected: a problem to report, nothing written', async () => {
    const w = built({ versions: [{ id: 'mine', versionString: '0.5.3', state: 'REJECTED', build: 'b650', locs: [] }] });
    expect(await go(w)).toEqual([{ key: 'store:mine:REJECTED', what: 'App Store 审核没通过', tag: 'client/v0.5.3', short: '0.5.3', n: 650, state: 'REJECTED' }]);
    expect(w.writes).toEqual([]);
  });

  it('one channel failing does not stop the other', async () => {
    const w = built();
    w.builds.push({ id: 'b660', train: '0.5.4', version: '660', processingState: 'VALID', beta: 'BETA_REJECTED' });
    w.on = (m, p) => {
      if (p === '/v1/apps/6700000001/appStoreVersions') throw new Error('boom');
    };
    const out = await advance({ asc: asc(w), app: w.app, releases: [...stable(), rel('0.5.4-dev.660', sha('c'))], ...repo({ [sha('b')]: 650 }), log: quiet() }).catch((e) => e);
    // the fake throws inside fetch: that is the store channel's failure, the TestFlight verdict still comes
    expect(Array.isArray(out) ? out.map((p: any) => p.key) : out).toEqual(['beta:b660']);
    expect((out as any).failed).toBe(true);
  });

  it('re-reading a verdict never writes', async () => {
    const w = built();
    await advance({ asc: readOnly(asc(w)), app: w.app, releases: stable(), ...repo({ [sha('b')]: 650 }), log: quiet() });
    expect(w.writes).toEqual([]);
  });
});

describe('the bearer token and the client', () => {
  it('ES256 over header.payload, App Store Connect audience, 20 minutes', () => {
    const t = ascToken({ keyId: 'KEY123', issuer: 'iss-uuid', pem: PEM, now: 1_700_000_000_000 });
    const [h, p, s] = t.split('.');
    const dec = (x: string) => JSON.parse(Buffer.from(x, 'base64url').toString());
    expect(dec(h)).toEqual({ alg: 'ES256', kid: 'KEY123', typ: 'JWT' });
    expect(dec(p)).toEqual({ iss: 'iss-uuid', iat: 1_700_000_000, exp: 1_700_001_200, aud: 'appstoreconnect-v1' });
    expect(verify('sha256', Buffer.from(`${h}.${p}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'))).toBe(true);
  });

  it('a next link off App Store Connect is never followed (the key would go with it)', async () => {
    const w = world({ pageSize: 1, nextOrigin: 'https://elsewhere.invalid', builds: ['1', '2'].map((n) => ({ id: `b${n}`, train: '0.5.3', version: n, processingState: 'VALID', beta: 'X' })) });
    await expect(asc(w).all(`/v1/builds?filter[app]=${w.app}&filter[preReleaseVersion.version]=0.5.3`)).rejects.toThrow(/不认识的地址/);
    expect(w.tokens).toHaveLength(1);
  });

  it("Apple's error comes back in words", async () => {
    await expect(asc(world()).get('/v1/nothing')).rejects.toThrow(/404：NOT_FOUND route GET \/v1\/nothing/);
  });
});

// ---- reporting ---------------------------------------------------------------------------------

/** an in-memory GitHub for report(): issues with comments, the token's own login */
function fakeGh(issues: any[] = [], login = 'luosky-bot-pusher') {
  const calls: string[][] = [];
  const gh = (a: string[], input?: string) => {
    calls.push(a);
    if (a[1] === 'user') return `${login}\n`;
    let m: RegExpExecArray | null;
    if (a[1] === '--paginate' && (m = /issues\?state=all&creator=([^&]+)/.exec(a[3]))) return JSON.stringify([issues.filter((i) => i.user === decodeURIComponent(m![1]))]);
    if (a[1] === '--paginate' && (m = /issues\/(\d+)\/comments/.exec(a[3]))) return JSON.stringify([issues.find((i) => i.number === Number(m![1])).comments.map((body: string) => ({ body }))]);
    if (a[1] === '-X' && (m = /issues\/(\d+)\/comments$/.exec(a[3]))) {
      issues.find((i) => i.number === Number(m![1])).comments.push(JSON.parse(input!).body);
      return '{}';
    }
    if (a[1] === '-X' && /issues$/.test(a[3])) {
      const b = JSON.parse(input!);
      const number = 100 + issues.length;
      issues.push({ number, state: 'open', user: login, title: b.title, body: b.body, labels: b.labels, comments: [] });
      return JSON.stringify({ number });
    }
    throw new Error(`fake gh: ${a.join(' ')}`);
  };
  return { gh, calls, issues };
}
const problem = { key: 'beta:b650', what: 'TestFlight 测试版审核没通过', tag: 'client/v0.5.3-dev.650', short: '0.5.3', n: 650, state: 'BETA_REJECTED' };
const yes = async () => true;

describe('review round 3, problem 6: a rejected release is reported even while its submission shows unresolved issues', () => {
  const rejected = (over: Partial<AscWorld> = {}) =>
    world({
      builds: [{ id: 'b650', train: '0.5.3', version: '650', processingState: 'VALID', beta: 'IN_BETA_TESTING' }],
      versions: [{ id: 'mine', versionString: '0.5.3', state: 'REJECTED', build: 'b650', locs: [] }],
      // Apple: a submission with a rejected item turns UNRESOLVED_ISSUES
      subs: [{ id: 's1', state: 'UNRESOLVED_ISSUES', items: ['mine'] }],
      ...over,
    });
  const run = (w: AscWorld, a = asc(w)) => advance({ asc: a, app: w.app, releases: [rel('0.5.3', sha('b'))], ...repo({ [sha('b')]: 650 }), log: quiet() });

  it('the rejection comes back as a problem, Apple gets no write — also when the build is not ready or the submissions cannot be read', async () => {
    const want = [{ key: 'store:mine:REJECTED', what: 'App Store 审核没通过', tag: 'client/v0.5.3', short: '0.5.3', n: 650, state: 'REJECTED' }];
    for (const [name, w] of [
      ['unresolved issues', rejected()],
      ['build still processing', (() => { const w = rejected(); w.builds[0].processingState = 'PROCESSING'; return w; })()],
      ['submissions unreadable', rejected({ subs: [{ id: 's1', state: 'FUTURE_STATE', items: [] }] })],
      ['metadata rejected', rejected({ versions: [{ id: 'mine', versionString: '0.5.3', state: 'METADATA_REJECTED', build: 'b650', locs: [] }] })],
    ] as [string, AscWorld][]) {
      const out = await run(w);
      expect(out, name).toEqual(name === 'metadata rejected' ? [{ ...want[0], key: 'store:mine:METADATA_REJECTED', state: 'METADATA_REJECTED' }] : want);
      expect(w.writes, name).toEqual([]);
    }
  });

  it('and reaches GitHub: one issue, re-read before writing, not reported twice', async () => {
    const w = rejected();
    const problems = await run(w);
    const g = fakeGh();
    const still = async (p: { key: string }) => (await run(w, readOnly(asc(w)))).some((q) => q.key === p.key);
    expect(await report({ gh: g.gh, repo: 'R/r', problems, still, log: quiet() })).toEqual([{ key: 'store:mine:REJECTED', action: 'created', issue: 100 }]);
    expect(g.issues[0].body).toContain(itemMark('store:mine:REJECTED'));
    expect(g.issues[0].labels).toEqual([REPORT_LABEL]);
    // the next round sees the same rejection: nothing new on GitHub
    expect(await report({ gh: g.gh, repo: 'R/r', problems: await run(w), still, log: quiet() })).toEqual([{ key: 'store:mine:REJECTED', action: 'known' }]);
    expect(g.issues).toHaveLength(1);
    expect(w.writes).toEqual([]);
  });

  it('the same on TestFlight: a rejected beta review is reported even when the build check would stop writes (audience missing)', async () => {
    const w = world({ builds: [{ id: 'b650', train: '0.5.3', version: '650', processingState: 'VALID', beta: 'BETA_REJECTED', audience: 'MISSING' }] });
    const out = await advance({ asc: asc(w), app: w.app, releases: [rel('0.5.3-dev.650', sha('b'))], ...repo({}), log: quiet() });
    expect(out.map((p) => p.key)).toEqual(['beta:b650']);
    expect(w.writes).toEqual([]);
  });

  it('a submission under way with the version not rejected still stops every write (the protection stays)', async () => {
    const w = rejected({ versions: [{ id: 'mine', versionString: '0.5.3', state: 'WAITING_FOR_REVIEW', build: 'b650', locs: [] }], subs: [{ id: 's1', state: 'WAITING_FOR_REVIEW', items: ['mine'] }] });
    expect(await run(w)).toEqual([]);
    expect(w.writes).toEqual([]);
  });
});

describe('report: Apple refused something', () => {
  it('no issue yet: one, by the token’s account, labelled for a person, carrying the marker and the key', async () => {
    const g = fakeGh([{ number: 5, state: 'open', user: 'someone-else', body: MARKER, comments: [] }]);
    expect(await report({ gh: g.gh, repo: 'GigleAI/cavil-loop', problems: [problem], still: yes, log: quiet() })).toEqual([{ key: 'beta:b650', action: 'created', issue: 101 }]);
    const made = g.issues.find((i) => i.number === 101);
    expect(made.labels).toEqual([REPORT_LABEL]);
    expect(made.body).toContain(MARKER);
    expect(made.body).toContain(itemMark('beta:b650'));
    expect(made.body).toContain('0.5.3（构建 650）');
  });

  it('an open report already: one comment on it; the same key again: nothing', async () => {
    const g = fakeGh([{ number: 7, state: 'open', user: 'luosky-bot-pusher', body: `${MARKER}\n${itemMark('build:b1')}`, comments: [] }]);
    expect(await report({ gh: g.gh, repo: 'R/r', problems: [problem], still: yes, log: quiet() })).toEqual([{ key: 'beta:b650', action: 'commented', issue: 7 }]);
    expect(await report({ gh: g.gh, repo: 'R/r', problems: [problem], still: yes, log: quiet() })).toEqual([{ key: 'beta:b650', action: 'known' }]);
    expect(g.issues[0].comments).toHaveLength(1);
  });

  it('reported once in an issue closed since: not again', async () => {
    const g = fakeGh([{ number: 7, state: 'closed', user: 'luosky-bot-pusher', body: MARKER, comments: [itemMark('beta:b650')] }]);
    expect(await report({ gh: g.gh, repo: 'R/r', problems: [problem], still: yes, log: quiet() })).toEqual([{ key: 'beta:b650', action: 'known' }]);
    expect(g.calls.some((c) => c[1] === '-X')).toBe(false);
  });

  it('no longer rejected when read again right before the write: nothing written', async () => {
    const g = fakeGh();
    const asked: string[] = [];
    expect(await report({ gh: g.gh, repo: 'R/r', problems: [problem], still: async (p) => (asked.push(p.key), false), log: quiet() })).toEqual([{ key: 'beta:b650', action: 'gone' }]);
    expect(asked).toEqual(['beta:b650']);
    expect(g.calls.some((c) => c[1] === '-X')).toBe(false);
  });
});

// ---- the command line, against the fake over loopback and a fake gh ---------------------------

describe('the command line', () => {
  function setup(w: AscWorld, releases: unknown[], issues: unknown[] = []) {
    const dir = tempDir();
    writeFileSync(join(dir, 'key.p8'), PEM);
    // a checkout: one commit carrying the iOS setup
    const git = join(dir, 'repo');
    mkdirSync(join(git, 'client/src-tauri'), { recursive: true });
    writeFileSync(join(git, 'client/src-tauri/tauri.ios.conf.json'), '{}');
    const g = (...a: string[]) => spawnSync('git', a, { cwd: git, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
    g('init', '-q', '-b', 'main');
    g('add', '-A');
    g('commit', '-qm', 'one');
    const head = g('rev-parse', 'HEAD').stdout.trim();
    const state = join(dir, 'gh.json');
    writeFileSync(state, JSON.stringify({ releases: releases.map((r: any) => ({ ...r, target_commitish: head })), issues, calls: [] }));
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    writeFileSync(
      join(bin, 'gh'),
      `#!/usr/bin/env node
const fs = require('fs'); const f = process.env.FAKE_GH_STATE; const st = JSON.parse(fs.readFileSync(f, 'utf8'));
const a = process.argv.slice(2); st.calls.push(a); const save = () => fs.writeFileSync(f, JSON.stringify(st));
let input = ''; try { if (a.includes('--input')) input = fs.readFileSync(0, 'utf8'); } catch {}
if (a[1] === 'user') { save(); console.log('luosky-bot-pusher'); process.exit(0); }
if (a[1] === '--paginate' && /\\/releases\\?/.test(a[3])) { save(); console.log(JSON.stringify([st.releases])); process.exit(0); }
if (a[1] === '--paginate' && /\\/issues\\?state=all/.test(a[3])) { save(); console.log(JSON.stringify([st.issues])); process.exit(0); }
if (a[1] === '--paginate' && /\\/comments/.test(a[3])) { save(); console.log(JSON.stringify([[]])); process.exit(0); }
if (a[1] === '-X' && /\\/issues$/.test(a[3])) { const b = JSON.parse(input); st.issues.push({ number: 900, state: 'open', body: b.body, title: b.title, labels: b.labels }); save(); console.log('{"number":900}'); process.exit(0); }
save(); process.stderr.write('fake gh: ' + a.join(' ')); process.exit(1);
`,
    );
    chmodFile(join(bin, 'gh'), 0o755);
    return { dir, git, head, state, bin };
  }
  const run = async (w: AscWorld, s: ReturnType<typeof setup>, cmd: string, over: Record<string, string> = {}) => {
    const srv = await serve(w);
    try {
      // not spawnSync: the fake App Store Connect answers from this very process
      const child = spawn('node', [SCRIPT, cmd, '--repo', 'GigleAI/cavil-loop', '--git', s.git], {
        env: { ...process.env, PATH: `${s.bin}:${process.env.PATH}`, FAKE_GH_STATE: s.state, ASC_BASE_URL: srv.url, ASC_KEY_FILE: join(s.dir, 'key.p8'), ASC_KEY_ID: 'KEY123', ASC_ISSUER: 'iss', ASC_APP_ID: w.app, ASC_TESTFLIGHT: 'public', ...over },
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => (stdout += d));
      child.stderr.on('data', (d) => (stderr += d));
      const status = await new Promise<number | null>((ok) => child.on('close', ok));
      return { status, stdout, stderr };
    } finally {
      await srv.close();
    }
  };

  it('plan prints the build to upload, numbered by the commit count', async () => {
    const w = world();
    const s = setup(w, [rel('0.5.3', 'x')]);
    const r = await run(w, s, 'plan');
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({ channel: 'stable', tag: 'client/v0.5.3', version: '0.5.3', sha: s.head, short: '0.5.3', build: '1' });
    // signed with the key it was given
    const [h, p, sig] = w.tokens[0].replace('Bearer ', '').split('.');
    expect(verify('sha256', Buffer.from(`${h}.${p}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url'))).toBe(true);
  });

  it('advance submits and reports, through the real gh and App Store Connect calls', async () => {
    const w = world({ builds: [{ id: 'b1', train: '0.5.3', version: '1', processingState: 'VALID', beta: 'BETA_REJECTED' }] });
    const s = setup(w, [rel('0.5.3-dev.1', 'x')]);
    const r = await run(w, s, 'advance');
    expect(r.status, r.stderr).toBe(0);
    const st = JSON.parse(readFileSync(s.state, 'utf8'));
    expect(st.issues).toMatchObject([{ number: 900, labels: ['pending/human'] }]);
    expect(st.issues[0].body).toContain(itemMark('beta:b1'));
  });

  it('ASC_TESTFLIGHT=internal on the command line: the development build into 「内部验证」, nothing submitted; an unknown mode is refused', async () => {
    const w = world({ groups: [{ id: 'grp-int', name: '内部验证', internal: true, publicLinkEnabled: false, publicLink: null }], builds: [{ id: 'b1', train: '0.5.3', version: '1', processingState: 'VALID', beta: 'READY_FOR_BETA_SUBMISSION' }] });
    const s = setup(w, [rel('0.5.3-dev.1', 'x')]);
    const r = await run(w, s, 'advance', { ASC_TESTFLIGHT: 'internal' });
    expect(r.status, r.stderr).toBe(0);
    expect(w.writes).toEqual(['POST /v1/betaGroups/grp-int/relationships/builds', 'POST /v1/betaBuildLocalizations']);
    const p = await run(w, setup(w, [rel('0.5.3', 'x'), rel('0.5.3-dev.2', 'x')]), 'plan', { ASC_TESTFLIGHT: 'internal' });
    expect(p.status, p.stderr).toBe(0);
    expect(JSON.parse(p.stdout)).toMatchObject({ channel: 'dev', build: '2' });
    expect(p.stderr).toMatch(/内部验证模式/);
    const bad = await run(w, s, 'plan', { ASC_TESTFLIGHT: 'Internal' });
    expect(bad.status).toBe(1);
    expect(bad.stderr).toMatch(/ASC_TESTFLIGHT 只能是 public 或 internal/);
  });

  it('review round 1, problem 1: without ASC_TESTFLIGHT nothing is read or written — a caller that does not pass it never goes public by default', async () => {
    const w = world({ builds: [{ id: 'b1', train: '0.5.3', version: '1', processingState: 'VALID', beta: 'READY_FOR_BETA_SUBMISSION' }] });
    const s = setup(w, [rel('0.5.3-dev.1', 'x')]);
    for (const cmd of ['plan', 'advance']) {
      const r = await run(w, s, cmd, { ASC_TESTFLIGHT: '' });
      expect(r.status, cmd).toBe(1);
      expect(r.stderr, cmd).toMatch(/ASC_TESTFLIGHT 没设/);
    }
    expect(w.tokens).toEqual([]);
    expect(w.writes).toEqual([]);
    expect(JSON.parse(readFileSync(s.state, 'utf8')).calls).toEqual([]);
    // the same world with the mode written: it does reach App Store Connect and submits
    const ok = await run(w, s, 'advance', { ASC_TESTFLIGHT: 'public' });
    expect(ok.status, ok.stderr).toBe(0);
    expect(w.writes).toContain('POST /v1/betaAppReviewSubmissions');
  });

  it('App Store Connect may only be replaced by a loopback address; missing settings and arguments are refused', async () => {
    const w = world();
    const s = setup(w, []);
    const bad = spawnSync('node', [SCRIPT, 'plan', '--repo', 'R/r', '--git', s.git], { encoding: 'utf8', env: { ...process.env, PATH: `${s.bin}:${process.env.PATH}`, FAKE_GH_STATE: s.state, ASC_BASE_URL: 'https://evil.invalid', ASC_KEY_FILE: join(s.dir, 'key.p8'), ASC_KEY_ID: 'K', ASC_ISSUER: 'I', ASC_APP_ID: '1', ASC_TESTFLIGHT: 'public' } });
    expect(bad.status).toBe(1);
    expect(bad.stderr).toMatch(/只能是本机回环地址/);
    const none = spawnSync('node', [SCRIPT, 'plan', '--repo', 'R/r', '--git', s.git], { encoding: 'utf8', env: { ...process.env, ASC_KEY_FILE: '' } });
    expect(none.status).toBe(1);
    expect(none.stderr).toMatch(/ASC_KEY_FILE 没设/);
    expect(spawnSync('node', [SCRIPT, 'plan'], { encoding: 'utf8' }).status).toBe(2);
  });
});

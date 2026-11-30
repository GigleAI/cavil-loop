#!/usr/bin/env node
// The iPhone / iPad app on Apple's two channels (GitHub#780): a development build goes to the TestFlight
// group with the public link, a release is submitted to the App Store. Run by the maintainers' Mac
// (scripts/mac-release.sh, every round, after the desktop part), never by Actions: the App Store
// Connect key stays on that Mac.
//
// What goes out follows from what is already out on GitHub; nothing is remembered on the Mac:
//   targets   the highest development build and the highest release on GitHub's Releases page that
//             are public and complete (every desktop file there, dev-release.mjs's buildState), and
//             whose commit carries the iOS release setup (src-tauri/tauri.ios.conf.json, the iPhone / iPad app's
//             bundle id; it came with the export-compliance answer in Info.ios.plist): older commits
//             cannot be built for the App Store
//   one build per commit   CFBundleShortVersionString = X.Y.Z (a development build X.Y.Z-dev.N goes on
//             the train of the release it leads to, X.Y.Z), CFBundleVersion = N, the commit's count on
//             main (dev-version.mjs's N). A release on a commit that already went to TestFlight reuses
//             that very build. App Store Connect refuses a build number lower than one it has on the
//             same train: such a target is "superseded" and left alone (logged)
//   plan      → the one target to build and upload now (a release before a development build), as
//             JSON, or null. The build and the upload are mac-release.sh's (xcodebuild, altool)
//   advance   for each target whose build App Store Connect has processed:
//               development build  in the external TestFlight group 「公开链接」 (found by that name, created with
//                                  its public link on when the app has none), "What to Test" from its release page,
//                                  submitted to TestFlight's beta review when it is ready for it
//               release            its App Store version (created when missing, released on approval),
//                                  the build attached, "What's New" from its release page (not on the
//                                  very first version: Apple refuses it there), submitted for review
//             and Apple's verdict read back: a rejected beta review, a rejected App Store version or a
//             build Apple found invalid → one issue (labelled pending/human: Apple's reasons are only
//             in App Store Connect, the API does not return them), one comment per later rejection
//   internal  (ASC_TESTFLIGHT=internal, the Mac's IOS_TESTFLIGHT) the team only: the development build goes
//             into the internal TestFlight group 「内部验证」 (found by that name, never created), with
//             "What to Test"; nothing else — no external group, no public link, no beta review, and the
//             release channel is left alone entirely (no upload, no App Store version, no submission).
//             An internal group needs no review, so a "TestFlight Internal Only" build is no problem here
//
// Every judgement reads a state word it knows; anything else (a word not in the tables below, a read
// that fails, a list with an entry it cannot place) is "unknown": that target gets no write this round.
// Each write is preceded by a fresh read of what it depends on.
//
// Input (environment): ASC_KEY_FILE, ASC_KEY_ID, ASC_ISSUER (an App Store Connect API key with the
// App Manager role), ASC_APP_ID (the app's Apple ID, a number), GH_TOKEN (Contents: read; Issues: read
// and write), ASC_TESTFLIGHT (public or internal; required: unset or anything else is refused before
// anything is read, so a caller that does not know the setting — the Mac's copy of mac-release.sh from
// before it existed — can never fall into the public channel by default).
//
//   node scripts/app-store.mjs plan --repo R --git <checkout>
//   node scripts/app-store.mjs advance --repo R --git <checkout>
import { createPrivateKey, sign } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { buildState, devFiles, parseDev, TAG_PREFIX } from './dev-release.mjs';
import { VERSION_SHAPE } from './update-manifest.mjs';

export const ASC_BASE = 'https://api.appstoreconnect.apple.com';
/** a commit that carries this file has the iOS release setup: the iOS bundle id, and export compliance in Info.ios.plist
 * (Info.ios.plist itself is older — the background reminder brought it — so it cannot be the mark) */
export const IOS_MARKER = 'client/src-tauri/tauri.ios.conf.json';
export const MARKER = '<!-- cavil-ios-review -->';
export const TITLE = 'iPhone / iPad 版没过苹果审核（自动报告）';
export const REPORT_LABEL = 'pending/human';
const NOTES_MAX = 4000;

// ---- App Store Connect: the key, the requests ---------------------------------------------

const b64url = (b) => Buffer.from(b).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

/** The bearer token App Store Connect takes: ES256, 20 minutes (its longest), audience appstoreconnect-v1. */
export function ascToken({ keyId, issuer, pem, now = Date.now() }) {
  const iat = Math.floor(now / 1000);
  const head = b64url(JSON.stringify({ alg: 'ES256', kid: keyId, typ: 'JWT' }));
  const body = b64url(JSON.stringify({ iss: issuer, iat, exp: iat + 1200, aud: 'appstoreconnect-v1' }));
  const sig = sign('sha256', Buffer.from(`${head}.${body}`), { key: createPrivateKey(pem), dsaEncoding: 'ieee-p1363' });
  return `${head}.${body}.${b64url(sig)}`;
}

export class AscError extends Error {
  constructor(status, detail) {
    super(`App Store Connect 回答 ${status}：${detail}`);
    this.status = status;
  }
}

/** get / all (every page) / post / patch against App Store Connect. `fetch` and `token` are given (tests pass fakes). */
export function ascClient({ fetch, token, base = ASC_BASE }) {
  async function call(method, path, body) {
    const url = path.startsWith('http') ? path : `${base}${path}`;
    // a "next" link must stay on App Store Connect: the key is never sent anywhere else
    if (!url.startsWith(`${base}/`)) throw new AscError('-', `不认识的地址 ${url}`);
    const res = await fetch(url, {
      method,
      headers: { authorization: `Bearer ${token()}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    if (!res.ok) {
      let detail = text.slice(0, 300);
      try {
        const e = JSON.parse(text).errors?.[0];
        if (e) detail = `${e.code ?? ''} ${e.title ?? ''} ${e.detail ?? ''}`.trim();
      } catch {}
      throw new AscError(res.status, detail);
    }
    return text ? JSON.parse(text) : null;
  }
  return {
    get: (p) => call('GET', p),
    post: (p, b) => call('POST', p, b),
    patch: (p, b) => call('PATCH', p, b),
    async all(p) {
      const out = [];
      let next = p;
      for (let i = 0; next; i++) {
        if (i >= 50) throw new AscError('-', `${p} 超过 50 页`);
        const page = await call('GET', next);
        if (!Array.isArray(page?.data)) throw new AscError('-', `${p} 的回答里没有列表`);
        out.push(...page.data);
        next = page.links?.next ?? null;
      }
      return out;
    },
  };
}

// ---- which versions go out -----------------------------------------------------------------

/** "640" / "640.1" → [640] / [640, 1]; anything else → null */
export function buildNumber(v) {
  return typeof v === 'string' && /^\d+(\.\d+){0,2}$/.test(v) ? v.split('.').map(Number) : null;
}
const numCmp = (a, b) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) - (b[i] ?? 0);
  return 0;
};
const verCmp = (a, b) => numCmp(a.split('.').map(Number), b.split('.').map(Number));

/** The App Store's version string for a client version: X.Y.Z-dev.N → X.Y.Z, X.Y.Z → X.Y.Z, else null. */
export function shortVersion(version) {
  const d = parseDev(version);
  if (d) return d.slice(0, 3).join('.');
  return VERSION_SHAPE.stable.test(String(version ?? '')) ? version : null;
}

/**
 * The highest public, complete development build and release on the Releases page.
 * → [{ channel, tag, version, sha, notes }] (a release first), plus `unsure`: tags whose shape says
 * client but whose draft / prerelease flags cannot be read (nothing is decided over them).
 */
export function targets(list, { internal = false } = {}) {
  const unsure = list.filter((r) => typeof r?.tag_name === 'string' && r.tag_name.startsWith(TAG_PREFIX) && (typeof r.draft !== 'boolean' || typeof r.prerelease !== 'boolean')).map((r) => r.tag_name);
  const pick = (channel) => {
    const all = [];
    for (const r of list) {
      if (r?.draft !== false || typeof r?.tag_name !== 'string' || !r.tag_name.startsWith(TAG_PREFIX)) continue;
      const version = r.tag_name.slice(TAG_PREFIX.length);
      const isDev = !!parseDev(version);
      if (channel === 'dev' ? !(isDev && r.prerelease === true) : !(VERSION_SHAPE.stable.test(version) && r.prerelease === false)) continue;
      if (!/^[0-9a-f]{40}$/.test(String(r.target_commitish ?? ''))) continue;
      if (buildState(r, devFiles(version)).state !== 'complete') continue;
      all.push({ channel, tag: r.tag_name, version, sha: r.target_commitish, notes: whatsNew(r.body) });
    }
    const key = (t) => (channel === 'dev' ? parseDev(t.version) : t.version.split('.').map(Number));
    return all.sort((a, b) => numCmp(key(b), key(a)))[0] ?? null;
  };
  // internal: the team's TestFlight only; a release would mean the App Store
  return { list: (internal ? [pick('dev')] : [pick('stable'), pick('dev')]).filter(Boolean), unsure };
}

/** The text Apple shows as "What's New" / "What to Test": the release page's 更新内容 section, else its whole text; plain, ≤ 4000. */
export function whatsNew(body) {
  let t = String(body ?? '');
  const i = t.indexOf('### 更新内容');
  if (i >= 0) t = t.slice(i + '### 更新内容'.length);
  t = t.replace(/<!--[\s\S]*?-->/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^#+\s*/gm, '').trim();
  return t.length > NOTES_MAX ? `${t.slice(0, NOTES_MAX - 1)}…` : t;
}

/**
 * Where build `n` stands on its train. `builds` = App Store Connect build resources of the train.
 * → { state: 'present', build } | { state: 'upload' } | { state: 'superseded', by } | { state: 'unknown', why }
 */
export function buildVerdict(builds, n) {
  const want = [n];
  let higher = null;
  for (const b of builds) {
    const v = buildNumber(b?.attributes?.version);
    if (!v || typeof b?.id !== 'string') return { state: 'unknown', why: `构建 ${b?.id ?? '?'} 的编号读不出（${b?.attributes?.version}）` };
    const c = numCmp(v, want);
    if (c === 0) return { state: 'present', build: b };
    if (c > 0 && (!higher || numCmp(v, buildNumber(higher)) > 0)) higher = b.attributes.version;
  }
  return higher ? { state: 'superseded', by: higher } : { state: 'upload' };
}

/** builds of one train: filter by the app and the version string, every page */
const trainBuilds = (asc, app, short) => asc.all(`/v1/builds?filter[app]=${app}&filter[preReleaseVersion.version]=${encodeURIComponent(short)}&limit=200`);

/**
 * One target, resolved: its version string and build number, whether its commit can be built, and
 * where its build stands. `count(sha)` = the commit's count on main; `hasIos(sha)` = it carries IOS_MARKER.
 */
export async function resolve(asc, app, t, { count, hasIos }) {
  const short = shortVersion(t.version);
  const n = t.channel === 'dev' ? parseDev(t.version)[3] : count(t.sha);
  if (!Number.isSafeInteger(n) || n < 1) return { ...t, short, n, verdict: { state: 'unknown', why: `${t.sha} 的提交数读不出` } };
  if (!hasIos(t.sha)) return { ...t, short, n, verdict: { state: 'too-old', why: `${t.sha.slice(0, 7)} 还没有 iOS 发布设置（${IOS_MARKER}）` } };
  return { ...t, short, n, verdict: buildVerdict(await trainBuilds(asc, app, short), n) };
}

/** → the target to build and upload now, or null; `log` hears about every other one. */
export async function plan({ asc, app, releases, count, hasIos, log, internal = false }) {
  const { list, unsure } = targets(releases, { internal });
  if (unsure.length) {
    log(`⏭ ${unsure.join(', ')} 读不出是不是草稿、是不是预发布：本轮 iOS 不上传`);
    return null;
  }
  for (const t of list) {
    const r = await resolve(asc, app, t, { count, hasIos });
    const v = r.verdict;
    if (v.state === 'upload') return { channel: r.channel, tag: r.tag, version: r.version, sha: r.sha, short: r.short, build: String(r.n) };
    if (v.state === 'present') log(`${r.tag}：构建 ${r.short} (${r.n}) 已在 App Store Connect`);
    else if (v.state === 'superseded') log(`⏭ ${r.tag}：${r.short} 上已有更高的构建 ${v.by}，构建 ${r.n} 传不上去，跳过`);
    else log(`⏭ ${r.tag}：${v.why}`);
  }
  return null;
}

// ---- the two channels ---------------------------------------------------------------------

/** processingState of a build: VALID = Apple is done with it; PROCESSING = wait; FAILED / INVALID = Apple refused it */
export const PROCESSING = { VALID: 'valid', PROCESSING: 'wait', FAILED: 'invalid', INVALID: 'invalid' };
/** buildAudienceType: APP_STORE_ELIGIBLE can go anywhere; INTERNAL_ONLY ("TestFlight Internal Only") never leaves the team */
export const AUDIENCE = { APP_STORE_ELIGIBLE: 'ok', INTERNAL_ONLY: 'internal' };

/**
 * Can this build go out? One judgement for both channels, made on the first read and again right before
 * each channel's final write. → { ok: true } | { log } (wait or unknown: no write this round) | { problem }
 */
export function buildGate(b, r, { internal = false } = {}) {
  const ps = b?.attributes?.processingState;
  const p = PROCESSING[ps];
  if (typeof b?.id !== 'string' || !p) return { log: `⏭ ${r.tag}：构建 ${r.n} 的处理状态 ${ps} 读不出或不认识，本轮不动` };
  if (p === 'wait') return { log: `${r.tag}：Apple 还在处理构建 ${r.n}` };
  if (p === 'invalid') return { problem: { key: `build:${b.id}`, what: '构建被 Apple 判为无效', tag: r.tag, short: r.short, n: r.n, state: ps } };
  const aud = b.attributes.buildAudienceType;
  const a = AUDIENCE[aud];
  if (!a) return { log: `⏭ ${r.tag}：构建 ${r.n} 的发布范围 ${aud} 读不出或不认识，本轮不动` };
  if (a === 'internal' && !internal) return { problem: { key: `internal:${b.id}`, what: '构建被标成「只供内部测试」，外部测试和 App Store 都用不了', tag: r.tag, short: r.short, n: r.n, state: aud } };
  return { ok: true };
}
const gateOut = (g, log) => (g.problem ? [g.problem] : (log(g.log), []));
/** the build read again by its id, and judged again */
async function buildAgain(asc, b, r) {
  const fresh = (await asc.get(`/v1/builds/${b.id}`))?.data;
  if (fresh?.id !== b.id || fresh?.attributes?.version !== b.attributes.version) return { log: `⏭ ${r.tag}：重读构建 ${r.n} 时身份对不上，本轮不提交` };
  return buildGate(fresh, r);
}

/** buildBetaDetail.externalBuildState → what to do for the TestFlight external group */
export const BETA = {
  PROCESSING: 'wait',
  PROCESSING_EXCEPTION: 'invalid',
  MISSING_EXPORT_COMPLIANCE: 'compliance',
  READY_FOR_BETA_TESTING: 'done',
  READY_FOR_BETA_SUBMISSION: 'submit',
  WAITING_FOR_BETA_REVIEW: 'review',
  IN_BETA_REVIEW: 'review',
  BETA_APPROVED: 'done',
  IN_BETA_TESTING: 'done',
  IN_EXPORT_COMPLIANCE_REVIEW: 'review',
  BETA_REJECTED: 'rejected',
  EXPIRED: 'done',
};

/**
 * An App Store version's state (appVersionState, or the older appStoreState) → what it means here.
 * READY_FOR_REVIEW = added to a review submission that is not submitted yet (a round stopped between
 * adding it and submitting): the next round finishes the submission.
 */
export const STORE = {
  PREPARE_FOR_SUBMISSION: 'edit',
  READY_FOR_REVIEW: 'queued',
  WAITING_FOR_REVIEW: 'review',
  IN_REVIEW: 'review',
  WAITING_FOR_EXPORT_COMPLIANCE: 'review',
  PROCESSING_FOR_APP_STORE: 'review',
  PROCESSING_FOR_DISTRIBUTION: 'review',
  ACCEPTED: 'review',
  PENDING_APPLE_RELEASE: 'review',
  PENDING_DEVELOPER_RELEASE: 'held',
  REJECTED: 'rejected',
  METADATA_REJECTED: 'rejected',
  INVALID_BINARY: 'rejected',
  DEVELOPER_REJECTED: 'held',
  READY_FOR_SALE: 'live',
  READY_FOR_DISTRIBUTION: 'live',
  REPLACED_WITH_NEW_VERSION: 'live',
  REMOVED_FROM_SALE: 'live',
  DEVELOPER_REMOVED_FROM_SALE: 'live',
};
const storeState = (v) => v?.attributes?.appVersionState ?? v?.attributes?.appStoreState;

/** a review submission's state → draft (not submitted yet) | going (one at a time per app) | done */
export const SUBMISSION = {
  READY_FOR_REVIEW: 'draft',
  WAITING_FOR_REVIEW: 'going',
  IN_REVIEW: 'going',
  UNRESOLVED_ISSUES: 'going',
  CANCELING: 'going',
  COMPLETING: 'going',
  COMPLETE: 'done',
};

/** The external TestFlight group development builds go to: one name, so nobody has to look an id up. */
export const GROUP_NAME = '公开链接';

/**
 * That group's id: the app's one external group of that name; none yet → created, with its public link on.
 * Two of that name, or a group whose kind cannot be read → null (nothing written; said why).
 */
export async function publicGroup(asc, app, log) {
  const all = await asc.all(`/v1/apps/${app}/betaGroups?limit=200`);
  const named = all.filter((g) => g?.attributes?.name === GROUP_NAME);
  if (named.some((g) => typeof g?.attributes?.isInternalGroup !== 'boolean' || typeof g?.id !== 'string')) return log(`⏭ TestFlight 群组「${GROUP_NAME}」读不出是内部还是外部测试`), null;
  const ext = named.filter((g) => g.attributes.isInternalGroup === false);
  if (ext.length > 1) return log(`⏭ 有 ${ext.length} 个叫「${GROUP_NAME}」的外部测试群组，不知道该用哪个`), null;
  if (ext.length === 1) {
    const g = ext[0].attributes;
    log(g.publicLinkEnabled === true && g.publicLink ? `TestFlight 公开链接：${g.publicLink}` : `TestFlight 群组「${GROUP_NAME}」的公开链接没开（在 App Store Connect 里打开）`);
    return ext[0].id;
  }
  if (named.length) return log(`⏭ 「${GROUP_NAME}」是内部测试群组：外部测试要另一个同名的外部群组，请在 App Store Connect 里改名`), null;
  const made = (await asc.post('/v1/betaGroups', { data: { type: 'betaGroups', attributes: { name: GROUP_NAME, publicLinkEnabled: true, publicLinkLimitEnabled: false }, relationships: { app: { data: { type: 'apps', id: app } } } } }))?.data;
  if (typeof made?.id !== 'string') return log(`⏭ 建了外部测试群组「${GROUP_NAME}」，但回答里没有它`), null;
  log(`已建外部测试群组「${GROUP_NAME}」（公开链接打开）`);
  return made.id;
}

/** The internal TestFlight group the development build goes to in internal mode; the maintainer made it. */
export const INTERNAL_GROUP_NAME = '内部验证';

/**
 * That group: the app's one internal group of that name → { id, all } (all = it already sees every build,
 * so nothing is added). Never created, never an external group (that one would need a beta review).
 * None, two, an external one of that name, or one whose kind or build access cannot be read → null.
 */
export async function internalGroup(asc, app, log) {
  const all = await asc.all(`/v1/apps/${app}/betaGroups?limit=200`);
  const named = all.filter((g) => g?.attributes?.name === INTERNAL_GROUP_NAME);
  if (named.some((g) => typeof g?.attributes?.isInternalGroup !== 'boolean' || typeof g?.id !== 'string')) return log(`⏭ TestFlight 群组「${INTERNAL_GROUP_NAME}」读不出是内部还是外部测试`), null;
  const int = named.filter((g) => g.attributes.isInternalGroup === true);
  if (int.length > 1) return log(`⏭ 有 ${int.length} 个叫「${INTERNAL_GROUP_NAME}」的内部测试群组，不知道该用哪个`), null;
  if (!int.length) return log(named.length ? `⏭ 「${INTERNAL_GROUP_NAME}」是外部测试群组：内部验证要一个同名的内部群组，请在 App Store Connect 里改名或另建` : `⏭ 没有叫「${INTERNAL_GROUP_NAME}」的内部测试群组：请在 App Store Connect → TestFlight 里建一个`), null;
  const every = int[0].attributes.hasAccessToAllBuilds;
  if (typeof every !== 'boolean') return log(`⏭ TestFlight 群组「${INTERNAL_GROUP_NAME}」读不出是不是自动拿到所有构建`), null;
  return { id: int[0].id, all: every };
}

/**
 * Internal mode: the development build into 「内部验证」 with What to Test — and nothing more. Never an
 * external group, a public link or a beta review submission. → problems to report (a build Apple found invalid)
 */
export async function advanceInternal(asc, { app, log }, r) {
  const b = r.verdict.build;
  const detail = (await asc.get(`/v1/builds/${b.id}/buildBetaDetail`))?.data;
  const state = detail?.attributes?.internalBuildState;
  const what = BETA[state];
  const g = buildGate(b, r, { internal: true });
  if (g.problem) return [g.problem];
  if (what === 'invalid') return [{ key: `build:${b.id}`, what: '构建被 Apple 判为无效', tag: r.tag, short: r.short, n: r.n, state }];
  if (!g.ok) return gateOut(g, log);
  // internalBuildState has no beta review: 'submit' / 'rejected' words here are not Apple's internal words
  if (!what || what === 'submit' || what === 'rejected') return log(`⏭ ${r.tag}：TestFlight 内部测试状态 ${state} 不认识，本轮不动`), [];
  if (what === 'review') return log(`${r.tag}：TestFlight 内部测试 ${state}，等 Apple`), [];
  if (state === 'EXPIRED') return log(`${r.tag}：构建 ${r.n} 在 TestFlight 已过期`), [];
  if (what === 'compliance') return log(`⏭ ${r.tag}：构建缺出口合规信息（Info.plist 里应有 ITSAppUsesNonExemptEncryption），请在 App Store Connect 里补答`), [];
  if (what === 'wait') return log(`${r.tag}：TestFlight 还在处理`), [];
  const group = await internalGroup(asc, app, log);
  if (!group) return [];
  if (group.all) log(`${r.tag}：「${INTERNAL_GROUP_NAME}」自动拿到所有构建，构建 ${r.n} 不用加`);
  else if (!(await asc.all(`/v1/betaGroups/${group.id}/relationships/builds?limit=200`)).some((x) => x?.id === b.id)) {
    await asc.post(`/v1/betaGroups/${group.id}/relationships/builds`, { data: [{ type: 'builds', id: b.id }] });
    log(`${r.tag}：构建 ${r.n} 已加进 TestFlight 内部测试群组「${INTERNAL_GROUP_NAME}」`);
  }
  await whatToTest(asc, b, r);
  log(`${r.tag}：构建 ${r.short} (${r.n}) 在「${INTERNAL_GROUP_NAME}」，TestFlight 内部测试 ${state}`);
  return [];
}

/** "What to Test" from the release page, written once (an empty one filled in) */
async function whatToTest(asc, b, r) {
  if (!r.notes) return;
  const locs = await asc.all(`/v1/builds/${b.id}/betaBuildLocalizations`);
  if (!locs.length) await asc.post('/v1/betaBuildLocalizations', { data: { type: 'betaBuildLocalizations', attributes: { locale: 'zh-Hans', whatsNew: r.notes }, relationships: { build: { data: { type: 'builds', id: b.id } } } } });
  else for (const l of locs) if (!l?.attributes?.whatsNew) await asc.patch(`/v1/betaBuildLocalizations/${l.id}`, { data: { type: 'betaBuildLocalizations', id: l.id, attributes: { whatsNew: r.notes } } });
}

/** Advance the development build: group, What to Test, beta review. → problems to report [{ key, what, tag, short, n, state }] */
export async function advanceDev(asc, { app, log }, r) {
  const b = r.verdict.build;
  // Stage 1 — Apple's verdicts, read only: every refusal is reported, whatever stops the writes below
  const detail = (await asc.get(`/v1/builds/${b.id}/buildBetaDetail`))?.data;
  const state = detail?.attributes?.externalBuildState;
  const what = BETA[state];
  const g = buildGate(b, r);
  const found = [];
  if (g.problem) found.push(g.problem);
  if (what === 'rejected') found.push({ key: `beta:${b.id}`, what: 'TestFlight 测试版审核没通过', tag: r.tag, short: r.short, n: r.n, state });
  if (what === 'invalid' && !found.some((p) => p.key === `build:${b.id}`)) found.push({ key: `build:${b.id}`, what: '构建被 Apple 判为无效', tag: r.tag, short: r.short, n: r.n, state });
  if (found.length) return found;
  // Stage 2 — may this channel write: the build can go out, its TestFlight state is known
  if (!g.ok) return gateOut(g, log);
  if (!what) return log(`⏭ ${r.tag}：TestFlight 状态 ${state} 不认识，本轮不动`), [];
  if (what === 'compliance') return log(`⏭ ${r.tag}：构建缺出口合规信息（Info.plist 里应有 ITSAppUsesNonExemptEncryption），请在 App Store Connect 里补答`), [];
  if (what === 'wait') return log(`${r.tag}：TestFlight 还在处理`), [];
  // in the public-link group (testers see it once the review passed)
  const group = await publicGroup(asc, app, log);
  if (!group) return [];
  const inGroup = (await asc.all(`/v1/betaGroups/${group}/relationships/builds?limit=200`)).some((x) => x?.id === b.id);
  if (!inGroup) {
    await asc.post(`/v1/betaGroups/${group}/relationships/builds`, { data: [{ type: 'builds', id: b.id }] });
    log(`${r.tag}：构建 ${r.n} 已加进 TestFlight 公开链接的测试组`);
  }
  await whatToTest(asc, b, r);
  if (what === 'submit') {
    // everything the submission rests on, read again right before it: the build (same one, still usable),
    // its TestFlight state, and that nobody submitted it meanwhile
    const again = await buildAgain(asc, b, r);
    if (!again.ok) return gateOut(again, log);
    const now = BETA[(await asc.get(`/v1/builds/${b.id}/buildBetaDetail`))?.data?.attributes?.externalBuildState];
    const subs = await asc.all(`/v1/betaAppReviewSubmissions?filter[build]=${b.id}`);
    if (now !== 'submit' || subs.length) return log(`${r.tag}：提交前重读，测试版审核已不需要提交（${now ?? '状态读不出'}，已有提交 ${subs.length} 个）`), [];
    await asc.post('/v1/betaAppReviewSubmissions', { data: { type: 'betaAppReviewSubmissions', relationships: { build: { data: { type: 'builds', id: b.id } } } } });
    log(`${r.tag}：已提交 TestFlight 测试版审核`);
    return [];
  }
  log(`${r.tag}：TestFlight ${state}`);
  return [];
}

/**
 * The app's review submissions, judged: every one must have an id and a state this knows.
 * → { draft: the one not submitted yet | null, going: one under way | null } | { unknown: why }
 */
async function submissions(asc, app) {
  const subs = await asc.all(`/v1/reviewSubmissions?filter[app]=${app}&filter[platform]=IOS&limit=200`);
  const bad = subs.find((s) => typeof s?.id !== 'string' || !SUBMISSION[s?.attributes?.state]);
  if (bad) return { unknown: `审核提交 ${bad?.id ?? '?'} 的状态 ${bad?.attributes?.state} 读不出或不认识` };
  const drafts = subs.filter((s) => SUBMISSION[s.attributes.state] === 'draft');
  if (drafts.length > 1) return { unknown: `有 ${drafts.length} 个没提交的审核草稿，不知道该用哪个` };
  return { draft: drafts[0] ?? null, going: subs.find((s) => SUBMISSION[s.attributes.state] === 'going') ?? null };
}

/**
 * Right before each App Store write that leads to a submission: the submissions, the version, the build
 * attached to it and the build itself, all read again. `draft` = the draft submission the step uses (id),
 * or null when it is about to create one. → null (go on) | why not
 */
async function storeReady(asc, { app, versionId, b, r, draft }) {
  const s = await submissions(asc, app);
  if (s.unknown) return s.unknown;
  if (s.going) return `已有一个审核提交在走（${s.going.attributes.state}）`;
  if ((s.draft?.id ?? null) !== draft) return '审核草稿和刚才读到的不一样';
  const v = (await asc.get(`/v1/appStoreVersions/${versionId}`))?.data;
  // the same version (its id), still the version this release is (its version string), still open to submit
  if (v?.id !== versionId) return `重读的版本编号是 ${v?.id}，不是 ${versionId}`;
  if (v?.attributes?.versionString !== r.short) return `版本号已变成 ${v?.attributes?.versionString}，不是 ${r.short}`;
  if (!['edit', 'queued'].includes(STORE[storeState(v)])) return `版本已变成 ${storeState(v)}`;
  const attached = (await asc.get(`/v1/appStoreVersions/${versionId}/relationships/build`))?.data?.id ?? null;
  if (attached !== b.id) return `版本用的构建已变成 ${attached}`;
  const again = await buildAgain(asc, b, r);
  return again.ok ? null : again.log ?? again.problem.what;
}

/** Advance the release: its App Store version, build, What's New, review. → problems to report */
export async function advanceStore(asc, { app, log }, r) {
  const b = r.verdict.build;
  // Stage 1 — Apple's verdict, read only. A rejection is reported whatever else is going on: Apple marks the
  // review submission UNRESOLVED_ISSUES when an item in it is rejected, so "a submission under way" (which
  // stops every write below) must never stop this report.
  const versions = await asc.all(`/v1/apps/${app}/appStoreVersions?filter[platform]=IOS&limit=200`);
  const listed = versions.filter((v) => v?.attributes?.versionString === r.short);
  if (listed.length > 1) return log(`⏭ ${r.tag}：App Store 上有 ${listed.length} 个 ${r.short} 版本，本轮不动`), [];
  const g = buildGate(b, r);
  const found = g.problem ? [g.problem] : [];
  if (listed.length === 1 && typeof listed[0]?.id === 'string' && STORE[storeState(listed[0])] === 'rejected') {
    const v = listed[0];
    found.push({ key: `store:${v.id}:${storeState(v)}`, what: 'App Store 审核没通过', tag: r.tag, short: r.short, n: r.n, state: storeState(v) });
  }
  if (found.length) return found;
  // Stage 2 — may this channel write at all this round? The build can go out, every version's state is known,
  // and the app's review submissions are all readable with none under way. Anything else: no write at all.
  if (!g.ok) return gateOut(g, log);
  for (const v of versions) {
    if (!STORE[storeState(v)] || typeof v?.attributes?.versionString !== 'string' || typeof v?.id !== 'string') return log(`⏭ ${r.tag}：App Store 版本 ${v?.attributes?.versionString ?? '?'} 的状态 ${storeState(v)} 不认识，本轮不动`), [];
  }
  const first = await submissions(asc, app);
  if (first.unknown) return log(`⏭ ${r.tag}：${first.unknown}，本轮不动`), [];
  if (first.going) return log(`${r.tag}：已有一个审核提交在走（${first.going.attributes.state}），本轮不动`), [];
  // Stage 3 — the writes, each preceded by the reads it rests on
  let mine = listed[0];
  if (!mine) {
    const newer = versions.find((v) => /^\d+(\.\d+)*$/.test(v.attributes.versionString) && verCmp(v.attributes.versionString, r.short) > 0);
    if (newer) return log(`⏭ ${r.tag}：App Store 上已有更高的版本 ${newer.attributes.versionString}`), [];
    const open = versions.find((v) => STORE[storeState(v)] !== 'live');
    if (open) return log(`⏭ ${r.tag}：App Store 上 ${open.attributes.versionString} 还没走完（${storeState(open)}），等它`), [];
    mine = (await asc.post('/v1/appStoreVersions', { data: { type: 'appStoreVersions', attributes: { platform: 'IOS', versionString: r.short, releaseType: 'AFTER_APPROVAL' }, relationships: { app: { data: { type: 'apps', id: app } } } } }))?.data;
    if (typeof mine?.id !== 'string' || mine?.attributes?.versionString !== r.short) return log(`⏭ ${r.tag}：建了 App Store 版本 ${r.short}，但回答里认不出它`), [];
    log(`${r.tag}：已建 App Store 版本 ${r.short}`);
  }
  const what = STORE[storeState(mine)];
  if (what !== 'edit' && what !== 'queued') return log(`${r.tag}：App Store 版本 ${r.short} ${storeState(mine) ?? '（刚建好）'}`), [];
  const attached = (await asc.get(`/v1/appStoreVersions/${mine.id}/relationships/build`))?.data?.id ?? null;
  if (attached !== b.id) {
    // a version already queued for review is not changed under it
    if (what === 'queued') return log(`⏭ ${r.tag}：App Store 版本 ${r.short} 已加进审核草稿，但用的是构建 ${attached}，不是 ${r.n}：不动它`), [];
    await asc.patch(`/v1/appStoreVersions/${mine.id}/relationships/build`, { data: { type: 'builds', id: b.id } });
    log(`${r.tag}：App Store 版本 ${r.short} 用上构建 ${r.n}`);
  }
  // Apple refuses "What's New" on an app's first version
  if (what === 'edit' && r.notes && versions.some((v) => v.id !== mine.id && STORE[storeState(v)] === 'live')) {
    for (const l of await asc.all(`/v1/appStoreVersions/${mine.id}/appStoreVersionLocalizations`)) {
      if (!l?.attributes?.whatsNew) await asc.patch(`/v1/appStoreVersionLocalizations/${l.id}`, { data: { type: 'appStoreVersionLocalizations', id: l.id, attributes: { whatsNew: r.notes } } });
    }
  }
  // one review submission at a time per app; a draft one (a round stopped before submitting) is finished.
  // Read again here: the writes above took time
  const s = await submissions(asc, app);
  if (s.unknown) return log(`⏭ ${r.tag}：${s.unknown}，本轮不提交`), [];
  if (s.going) return log(`${r.tag}：已有一个审核提交在走（${s.going.attributes.state}）`), [];
  let sub = s.draft;
  const stop = (why) => (log(`⏭ ${r.tag}：提交前重读，${why}，本轮不提交`), []);
  if (!sub) {
    const why = await storeReady(asc, { app, versionId: mine.id, b, r, draft: null });
    if (why) return stop(why);
    sub = (await asc.post('/v1/reviewSubmissions', { data: { type: 'reviewSubmissions', attributes: { platform: 'IOS' }, relationships: { app: { data: { type: 'apps', id: app } } } } }))?.data;
    if (typeof sub?.id !== 'string') return log(`⏭ ${r.tag}：建了审核提交，但回答里没有它`), [];
  }
  const items = await asc.all(`/v1/reviewSubmissions/${sub.id}/items?include=appStoreVersion`);
  if (!items.some((i) => i?.relationships?.appStoreVersion?.data?.id === mine.id)) {
    const why = await storeReady(asc, { app, versionId: mine.id, b, r, draft: sub.id });
    if (why) return stop(why);
    await asc.post('/v1/reviewSubmissionItems', { data: { type: 'reviewSubmissionItems', relationships: { reviewSubmission: { data: { type: 'reviewSubmissions', id: sub.id } }, appStoreVersion: { data: { type: 'appStoreVersions', id: mine.id } } } } });
  }
  const why = await storeReady(asc, { app, versionId: mine.id, b, r, draft: sub.id });
  if (why) return stop(why);
  await asc.patch(`/v1/reviewSubmissions/${sub.id}`, { data: { type: 'reviewSubmissions', id: sub.id, attributes: { submitted: true } } });
  log(`${r.tag}：App Store 版本 ${r.short} 已提交审核`);
  return [];
}

/** Every target, advanced. → problems to report */
export async function advance({ asc, app, releases, count, hasIos, log, internal = false }) {
  const { list, unsure } = targets(releases, { internal });
  if (unsure.length) return log(`⏭ ${unsure.join(', ')} 读不出是不是草稿、是不是预发布：本轮 iOS 不动`), [];
  const out = [];
  for (const t of list) {
    try {
      const r = await resolve(asc, app, t, { count, hasIos });
      if (r.verdict.state !== 'present') continue;
      out.push(...(await (t.channel !== 'dev' ? advanceStore(asc, { app, log }, r) : internal ? advanceInternal(asc, { app, log }, r) : advanceDev(asc, { app, log }, r))));
    } catch (e) {
      // one channel's trouble does not stop the other's
      log(`❌ ${t.tag}：${e.message}`);
      out.failed = true;
    }
  }
  return out;
}

// ---- reporting Apple's refusals on GitHub ----------------------------------------------------

export const itemMark = (key) => `<!-- cavil-ios-review-item key=${key} -->`;

export function reportText(p) {
  return [
    `### ${p.what}：${p.short}（构建 ${p.n}）`,
    '',
    `- 来自 GitHub 上的发版 \`${p.tag}\``,
    `- App Store Connect 里的状态：\`${p.state}\``,
    '- Apple 的理由只在 App Store Connect 里，接口读不到：打开 https://appstoreconnect.apple.com/apps → Cavil Loop → ' +
      (p.key.startsWith('beta:') ? 'TestFlight → 这个构建' : p.key.startsWith('build:') ? 'TestFlight → 构建（Apple 也会发邮件说明哪里不对）' : p.key.startsWith('internal:') ? 'TestFlight → 这个构建（标着「仅限内部测试」）' : 'App Store → 这个版本 → App Review 里的消息'),
    p.key.startsWith('internal:')
      ? '- 这个构建是按「只供内部测试」导出上传的，改不回来：查 Mac 上打包时的导出设置（不能勾 TestFlight Internal Only），下一个开发版会照常重新出包'
      : '- 改好之后：测试版审核由下一个开发版重新提交；App Store 的版本在 App Store Connect 里回复审核并重新提交，或者等下一个正式版',
    '',
    itemMark(p.key),
  ].join('\n');
}

/**
 * One issue for Apple's refusals, created by the token's own account, with MARKER in its body. A
 * problem whose key is already in that account's marked issues (open or closed, body or comments) is
 * not reported again. `gh(args, input?)` → stdout; `still(p)` re-reads App Store Connect right before
 * the write. → [{ key, action: 'created' | 'commented' | 'known' | 'gone' }]
 */
export async function report({ gh, repo, problems, still, log }) {
  const out = [];
  if (!problems.length) return out;
  const login = gh(['api', 'user', '--jq', '.login']).trim();
  if (!login) throw new Error('读不出令牌是哪个账号');
  const read = () => {
    const pages = JSON.parse(gh(['api', '--paginate', '--slurp', `repos/${repo}/issues?state=all&creator=${encodeURIComponent(login)}&per_page=100`]));
    if (!Array.isArray(pages) || !pages.every(Array.isArray)) throw new Error('GitHub 返回的 issue 列表看不懂');
    const mine = pages.flat().filter((i) => !i.pull_request && typeof i.body === 'string' && i.body.includes(MARKER));
    for (const i of mine) {
      const cs = JSON.parse(gh(['api', '--paginate', '--slurp', `repos/${repo}/issues/${i.number}/comments?per_page=100`]));
      if (!Array.isArray(cs) || !cs.every(Array.isArray)) throw new Error(`#${i.number} 的评论看不懂`);
      i.text = [i.body, ...cs.flat().map((c) => String(c?.body ?? ''))].join('\n');
    }
    return mine;
  };
  for (const p of problems) {
    let issues = read();
    if (issues.some((i) => i.text.includes(itemMark(p.key)))) {
      out.push({ key: p.key, action: 'known' });
      continue;
    }
    if (!(await still(p))) {
      out.push({ key: p.key, action: 'gone' });
      continue;
    }
    // the issue list again, right before the write
    issues = read();
    if (issues.some((i) => i.text.includes(itemMark(p.key)))) {
      out.push({ key: p.key, action: 'known' });
      continue;
    }
    const open = issues.filter((i) => i.state === 'open').sort((a, b) => a.number - b.number)[0];
    if (open) {
      gh(['api', '-X', 'POST', `repos/${repo}/issues/${open.number}/comments`, '--input', '-'], JSON.stringify({ body: reportText(p) }));
      log(`已在 #${open.number} 上补一条：${p.what} ${p.short} (${p.n})`);
      out.push({ key: p.key, action: 'commented', issue: open.number });
    } else {
      const body = [MARKER, '', 'Mac 上的发版轮次（`client/scripts/mac-release.sh`）读到 Apple 没让 iPhone / iPad 版通过。以后每次新的被拒都在这条下面补一条评论。', '', reportText(p)].join('\n');
      const made = JSON.parse(gh(['api', '-X', 'POST', `repos/${repo}/issues`, '--input', '-'], JSON.stringify({ title: TITLE, body, labels: [REPORT_LABEL] })));
      log(`已开 issue #${made.number}：${p.what} ${p.short} (${p.n})`);
      out.push({ key: p.key, action: 'created', issue: made.number });
    }
  }
  return out;
}

// ---- the command line ------------------------------------------------------------------------

function arg(name) {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
}

function ghCli(args, input) {
  return execFileSync('gh', args, { encoding: 'utf8', input, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
}

async function main() {
  const cmd = process.argv[2];
  const repo = arg('--repo');
  const git = arg('--git');
  if (!['plan', 'advance'].includes(cmd) || !repo || !git) {
    console.error('用法：app-store.mjs plan|advance --repo R --git <checkout>');
    process.exit(2);
  }
  const env = (k) => {
    const v = process.env[k];
    if (!v) throw new Error(`${k} 没设`);
    return v;
  };
  const pem = readFileSync(env('ASC_KEY_FILE'), 'utf8');
  const keyId = env('ASC_KEY_ID');
  const issuer = env('ASC_ISSUER');
  const app = env('ASC_APP_ID');
  const mode = process.env.ASC_TESTFLIGHT;
  if (!mode) throw new Error('ASC_TESTFLIGHT 没设（public 或 internal）：没写明公开还是只给内部测试，iPhone / iPad 这一段什么都不做');
  if (!['public', 'internal'].includes(mode)) throw new Error(`ASC_TESTFLIGHT 只能是 public 或 internal：${mode}`);
  const internal = mode === 'internal';
  if (!/^\d+$/.test(app)) throw new Error('ASC_APP_ID 要是 App Store Connect 里的 Apple ID（一串数字）');
  // tests point it at a fake on this machine; nothing else may replace App Store Connect's address
  const base = process.env.ASC_BASE_URL || ASC_BASE;
  if (base !== ASC_BASE && !/^http:\/\/127\.0\.0\.1:\d+$/.test(base)) throw new Error(`ASC_BASE_URL 只能是本机回环地址：${base}`);
  const asc = ascClient({ fetch: globalThis.fetch, token: () => ascToken({ keyId, issuer, pem }), base });
  const pages = JSON.parse(ghCli(['api', '--paginate', '--slurp', `repos/${repo}/releases?per_page=100`]));
  if (!Array.isArray(pages) || !pages.every(Array.isArray)) throw new Error('GitHub 返回的发版列表看不懂');
  const releases = pages.flat();
  const count = (sha) => Number(execFileSync('git', ['-C', git, 'rev-list', '--count', sha], { encoding: 'utf8' }).trim());
  const hasIos = (sha) => {
    try {
      execFileSync('git', ['-C', git, 'cat-file', '-e', `${sha}:${IOS_MARKER}`], { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  };
  const log = (m) => console.error(m);
  if (cmd === 'plan') {
    if (internal) log('内部验证模式：只出开发版、只进「内部验证」群组，不开公开链接、不提交任何审核');
    console.log(JSON.stringify(await plan({ asc, app, releases, count, hasIos, log, internal })));
    return;
  }
  const problems = await advance({ asc, app, releases, count, hasIos, log, internal });
  // the verdict again, from App Store Connect, right before a report is written
  const still = async (p) => {
    const again = await advance({ asc: readOnly(asc), app, releases, count, hasIos, log: () => {}, internal });
    return again.some((q) => q.key === p.key);
  };
  await report({ gh: ghCli, repo, problems, still, log });
  if (problems.failed) process.exit(1);
}

/** the client with its writes refused: re-reading a verdict must never write */
export function readOnly(asc) {
  const no = () => {
    throw new AscError('-', '只读');
  };
  return { get: asc.get, all: asc.all, post: no, patch: no };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((e) => {
    console.error(`❌ ${e.message}`);
    process.exit(1);
  });
}

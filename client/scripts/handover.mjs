#!/usr/bin/env node
// The hand-over between the Client workflow and the maintainers' Mac that builds and signs the Mac
// packages (scripts/mac-release.sh). Its own file, not part of dev-release.mjs: it serves both kinds
// of client release (development builds and client/vX.Y.Z); dev-release.mjs stays the development
// build's publisher, and this reuses its rules (file lists, buildState, decide, tags).
//
// One draft release per version is the whole protocol; all of its state lives on GitHub, nothing is
// remembered on either side. Installed apps never see a draft.
//   create   (Actions, development builds, once the tests and the Windows build passed) the draft
//            `client/v<version>` on the tested commit, carrying the Windows installer and its signature,
//            with the same judgement dev-release.mjs makes before it creates one (no higher published
//            development build, this version not out, its tag not there yet) and the same page (title,
//            what changed since the previous build). A draft of this version that never was public
//            gets the Windows files put in — unless it is already handed over on this commit; then,
//            and when this version is already out complete on this commit (another run handed it
//            over first), it ends green writing nothing (`createPlan`). A release's draft is made by the workflow itself
//            (client.yml, job release: `gh release create --draft` on the tag it pushed).
//   waiting  (the Mac) the draft to build now, as JSON, or null: a release before a development
//            build; of the development drafts only the highest, and none below the highest published
//            development build (dev-release.mjs deletes those)
//   fetch    (the Mac) the draft's Windows files and its page text, into a directory
//   publish  (the Mac, releases only — development builds go through dev-release.mjs, which fills the
//            draft) every file in, then public, then read back: public, not a pre-release, every file
//            uploaded, the tag on the commit
//   stale    (the nightly run) any client draft that never was public and was handed over longer ago
//            than --hours (`handedAt`: by its files' upload times), or at a time that cannot be read —
//            then the line says just that, never "too long": listed, exit 1 — waiting for the Mac, or
//            one that is no longer a complete hand-over (its Windows files gone), which the Mac will
//            never pick up (GitHub#826). The same lines go to $GITHUB_OUTPUT (when set) as `stale<<…`,
//            the job's output the failure report quotes (scripts/release_failure_report.py).
//            First one line on the whole: how long development builds have waited for the Mac, then
//            what the Mac last said of itself (scripts/mac-status.mjs statusReport: an old or missing
//            status is "not known", never "stopped"; no log text — the run's log is public)
// Files go into a draft through dev-release.mjs putFiles (create's fill, publish): one at a time, only
// what is not there with the same content, the draft checked to be still the same never-public one on
// this commit before every write; publish only checks the handed-over Windows files.
//
//   node scripts/handover.mjs create --version V --sha S --dir D --notes-file N [--repo R]
//   node scripts/handover.mjs waiting [--repo R]
//   node scripts/handover.mjs fetch --tag T --dir D --notes-out F [--repo R]
//   node scripts/handover.mjs publish --tag T --sha S --dir D [--repo R]
//   node scripts/handover.mjs stale --hours H [--repo R]
import { appendFileSync, existsSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildState, createDraft, decide, devFiles, devReleases, downloadAsset, gh, handedFiles, parseDev, putFiles, readReleases, TAG_PREFIX, tagOn, tagState, windowsFiles } from './dev-release.mjs';
import { statusReport } from './mac-status.mjs';
import { VERSION_SHAPE } from './update-manifest.mjs';

const FULL_SHA = /^[0-9a-f]{40}$/;

/** 'dev' | 'stable' | null for a version string. */
export function channelOf(version) {
  if (parseDev(version)) return 'dev';
  return VERSION_SHAPE.stable.test(String(version ?? '')) ? 'stable' : null;
}

/**
 * When draft `r` of `version` was handed to the Mac (GitHub#908) → GitHub's time, or null when it
 * cannot be told. Never the release's `created_at`: GitHub puts the time of its commit there, so a
 * weekly release on yesterday's commit looked a day old the moment it was handed over. Nor
 * `updated_at` while there are files: every file the Mac uploads moves it, and a Mac that keeps
 * breaking off would never be late.
 *   Windows files there   the last of their uploads — Actions uploads them at the hand-over and the
 *                         Mac only reads them; a new hand-over replaces them and starts anew
 *   only other files      the first of their uploads (a broken-off upload took the Windows files away)
 *   no file at all        the draft's last change
 * One unreadable time among those files: null, never a guess from the others.
 */
export function handedAt(r, version) {
  if (!Array.isArray(r?.assets)) return null;
  const win = windowsFiles(version);
  const handed = r.assets.filter((a) => win.includes(a?.name));
  const files = handed.length ? handed : r.assets;
  const times = files.length ? files.map((a) => a?.updated_at) : [r.updated_at];
  if (!times.every((t) => typeof t === 'string' && Number.isFinite(Date.parse(t)))) return null;
  times.sort((a, b) => Date.parse(a) - Date.parse(b));
  return handed.length ? times[times.length - 1] : times[0];
}

/**
 * Every draft handed to the Mac: a client draft that never was public (no publish time, the tag
 * not created by publishing), on a full commit, carrying both Windows files uploaded.
 * → [{ id, tag, version, channel, sha, at }] — at = `handedAt`
 */
export function handedOver(list) {
  const out = [];
  for (const r of list) {
    if (r?.draft !== true || r?.published_at !== null || typeof r?.tag_name !== 'string' || !r.tag_name.startsWith(TAG_PREFIX)) continue;
    const version = r.tag_name.slice(TAG_PREFIX.length);
    const channel = channelOf(version);
    if (!channel || !FULL_SHA.test(String(r.target_commitish ?? ''))) continue;
    if (buildState(r, windowsFiles(version)).state !== 'complete') continue;
    out.push({ id: r.id, tag: r.tag_name, version, channel, sha: r.target_commitish, at: handedAt(r, version) });
  }
  return out;
}

const devCmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3];
const relCmp = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
};

/** The one draft the Mac builds now (see the header), or null. */
export function waiting(list) {
  const all = handedOver(list);
  const rel = all.filter((d) => d.channel === 'stable').sort((a, b) => relCmp(a.version, b.version));
  if (rel.length) return rel[0];
  const top = devReleases(list)[0]?.parsed;
  const dev = all
    .filter((d) => d.channel === 'dev' && (!top || devCmp(parseDev(d.version), top) > 0))
    .sort((a, b) => devCmp(parseDev(b.version), parseDev(a.version)));
  return dev[0] ?? null;
}

/**
 * Every client draft that never was public and was handed over more than `hours` before `now`
 * (`handedAt`; a time that cannot be read counts as old), whether or not it is still a complete
 * hand-over: one whose Windows files an upload broke off with is never picked up by the Mac again,
 * and was never reported either (GitHub#826: 0.5.4-dev.757–761). → [{ tag, version, sha, at, handed }]
 */
export function stale(list, hours, now = Date.now()) {
  const handed = new Set(handedOver(list).map((d) => d.id));
  const out = [];
  for (const r of list) {
    if (r?.draft !== true || r?.published_at !== null || typeof r?.tag_name !== 'string' || !r.tag_name.startsWith(TAG_PREFIX)) continue;
    const version = r.tag_name.slice(TAG_PREFIX.length);
    if (!channelOf(version)) continue;
    const at = handedAt(r, version);
    if (at !== null && now - Date.parse(at) <= hours * 3600_000) continue;
    out.push({ tag: r.tag_name, version, sha: String(r.target_commitish ?? ''), at, handed: handed.has(r.id) });
  }
  return out;
}

/**
 * The nightly check's lines (each one `::error::…`), from one read of the list; [] = nothing waits too
 * long. First, when development drafts above the newest published development build were handed over
 * and the oldest has waited more than `hours`: one line on the whole line of builds, then the Mac's
 * own status; then one line per stale draft (`stale`).
 */
export function staleReport(list, hours, now = Date.now()) {
  const old = stale(list, hours, now);
  if (!old.length) return [];
  const out = [];
  const topVersion = devReleases(list)[0]?.version;
  const top = topVersion && list.find((r) => r?.tag_name === `${TAG_PREFIX}${topVersion}` && r?.draft === false);
  const queued = handedOver(list)
    .filter((d) => d.channel === 'dev' && (!topVersion || devCmp(parseDev(d.version), parseDev(topVersion)) > 0))
    .sort((a, b) => devCmp(parseDev(a.version), parseDev(b.version)));
  // the earliest hand-over, not the lowest version: a lower one handed over again is later than a higher one
  const first = queued.filter((d) => d.at !== null).sort((a, b) => Date.parse(a.at) - Date.parse(b.at))[0];
  if (queued.length && (!first || now - Date.parse(first.at) > hours * 3600_000)) {
    const unread = queued.filter((d) => d.at === null).map((d) => d.version);
    const head = first ? 'Mac 一直没发出开发版' : '有开发版还没发出，等了多久不知道（交给 Mac 的时间读不出）';
    const since = first ? `，最早的 ${first.version} 已经交给 Mac ${Math.floor((now - Date.parse(first.at)) / 3600_000)} 小时${unread.length ? `（不算 ${unread.join('、')}：交给 Mac 的时间读不出）` : ''}` : '';
    out.push(`::error::${head}：最新公开的是 ${top ? `${topVersion}（${top.published_at ?? '发布时间读不出'}）` : '（没有）'}${since}；在等 Mac 的：${queued.map((d) => d.version).join('、')}`);
  }
  out.push(`::error::${statusReport(list, now)}`);
  for (const d of old) {
    const at = `${d.tag}（${d.sha.slice(0, 7) || '没有提交号'}，${d.at ? `交给 Mac 于 ${d.at}` : '交给 Mac 的时间读不出'}）`;
    const waited = d.at ? `交给 Mac 已经超过 ${hours} 小时还没发布` : '还没发布，等了多久不知道';
    const higherOut = topVersion && channelOf(d.version) === 'dev' && devCmp(parseDev(topVersion), parseDev(d.version)) > 0;
    out.push(
      d.handed
        ? `::error::${at}${waited}：看一下 Mac 上的 mac-release.sh status`
        : `::error::${at}${waited}，而且交接文件不全（Windows 安装包或签名不在了，多半是上次发布中途失败），Mac 不会再接它：${higherOut ? '已有更高的版本发出，下次发布时会删掉它' : '等更高的版本发出后会被删掉——前提是 Mac 能发出更高的版本（看上面一行）'}`,
    );
  }
  return out;
}

/** The files in `dir` that belong to `version` and are named in `names`; throws when one is missing. */
function filesOf(dir, names) {
  const have = new Set(readdirSync(dir));
  const missing = names.filter((n) => !have.has(n));
  if (missing.length) throw new Error(`${dir} 里缺：${missing.join(', ')}`);
  return names.map((n) => join(dir, n));
}

/**
 * What `create` does for development build `version` on `sha`, from one read of the release list
 * (GitHub#776: a push run and the nightly run can build the same commit, and so the same version; the
 * nightly plan cannot see the push run's draft). Two ways to end without writing, judged apart:
 *   handed     a draft of this version on this commit, never public, both Windows files uploaded
 *              (`handedOver`): the Mac has it, maybe building it now — its files are not replaced
 *   published  this version public, every file of the whole build (`devFiles`) uploaded and the
 *              release on this commit: the Mac published what the other run handed over. `create`
 *              still checks the tag is on this commit (`tagOn`) before it ends green
 * → { action: 'skip', why } (a higher development build is out) | { action: 'unknown', why }
 *   | { action: 'refuse', why } (public but not complete, public once, on another commit)
 *   | { action: 'handed' } | { action: 'published' } | { action: 'create' } | { action: 'fill' }
 */
export function createPlan(list, version, sha) {
  const tag = `${TAG_PREFIX}${version}`;
  const d = decide(list, version, windowsFiles(version));
  if (d.action === 'skip' || d.action === 'create') return d;
  if (d.action === 'unknown') return { action: 'unknown', why: d.why };
  const r = list.find((x) => x?.tag_name === tag);
  if (r.draft === false) {
    // the Windows files being there says nothing about the rest (review round 1 on #776): the whole build is judged
    const s = buildState(r, devFiles(version));
    if (s.state === 'unknown') return { action: 'unknown', why: `已经公开，但 ${s.unknown.join(', ')} 读不出是否已上传完成` };
    if (s.state !== 'complete') return { action: 'refuse', why: `已经公开，但缺或没上传完：${s.bad.join(', ')}；已公开的版本一律不改，等下一个提交发更高的版本` };
    if (r.target_commitish !== sha) return { action: 'refuse', why: `已经公开，但发版记下的提交是 ${String(r.target_commitish ?? '（没有）')}，不是 ${sha}` };
    return { action: 'published' };
  }
  if (d.action === 'keep') return { action: 'refuse', why: '公开过又改回了草稿：按维护者的选择，已公开的版本一律不改；等下一个提交发更高的版本' };
  // d.action === 'fill': a draft of this version that never was public
  if (handedOver([r]).some((x) => x.sha === sha)) return { action: 'handed' };
  if (String(r.target_commitish ?? '') !== sha) return { action: 'refuse', why: `草稿在另一个提交上（${String(r.target_commitish ?? '（没有）')}），不是 ${sha}` };
  return { action: 'fill' };
}

/** What `create` ended with, for the failure report (GitHub#908): the job succeeds in all five cases. */
function outcome(action) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `handover=${action}\n`);
}

function create(a) {
  const { repo, version, sha, dir, notes } = a;
  if (channelOf(version) !== 'dev') throw new Error(`--version ${version} 不是开发版的版本号（正式版的草稿由工作流自己建）`);
  if (!FULL_SHA.test(sha ?? '')) throw new Error(`--sha 不是完整的提交号：${sha}`);
  if (!notes || !existsSync(notes)) throw new Error('缺 --notes-file');
  const tag = `${TAG_PREFIX}${version}`;
  const files = windowsFiles(version);
  const paths = filesOf(dir, files);
  const list = readReleases(repo);
  const d = createPlan(list, version, sha);
  if (d.action === 'skip') {
    outcome(d.action);
    return console.log(`⏭ 不交给 Mac：${d.why}`);
  }
  if (d.action === 'unknown') throw new Error(`${tag}：${d.why}：什么都不写`);
  if (d.action === 'refuse') throw new Error(`${tag} ${d.why}：什么都不写`);
  if (d.action === 'handed') {
    outcome(d.action);
    return console.log(`⏭ 不交给 Mac：${tag} 已经交过（${sha.slice(0, 7)} 上的草稿带齐了 Windows 文件），不覆盖`);
  }
  if (d.action === 'published') {
    const t = tagOn(repo, tag, sha);
    if (!t.ok) throw new Error(`${tag} 已经公开、${devFiles(version).length} 个文件齐全，但${t.why}：什么都不写`);
    outcome(d.action);
    return console.log(`⏭ 不交给 Mac：${tag} 已经完整发出（${devFiles(version).length} 个文件都已上传完成，标签在 ${sha.slice(0, 7)} 上），是别的运行交的那一份`);
  }
  const t = tagState(repo, tag);
  if (t.state !== 'absent') throw new Error(`${tag} 的标签${t.state === 'present' ? '已经存在：这个版本做过' : `读不出（${t.why}）`}：什么都不写`);
  if (d.action === 'create') createDraft(repo, list, version, sha, paths, notes);
  // the Windows files come from this run: whatever of them the draft has is replaced if it differs
  else putFiles(repo, tag, paths, [], { id: list.find((x) => x?.tag_name === tag).id, sha });
  const back = handedOver(readReleases(repo)).find((x) => x.tag === tag && x.sha === sha);
  if (!back) throw new Error(`交完再读，${tag} 不是「从没公开过、在 ${sha.slice(0, 7)} 上、带齐 Windows 文件」的草稿`);
  outcome(d.action);
  console.log(`✅ ${tag} 交给 Mac：草稿，带着 ${files.join(', ')}`);
}

function fetchDraft(a) {
  const { repo, tag, dir, notesOut } = a;
  const r = readReleases(repo).filter((x) => x?.tag_name === tag);
  if (r.length !== 1 || r[0].draft !== true) throw new Error(`${tag}：找不到唯一的草稿`);
  const version = tag.slice(TAG_PREFIX.length);
  for (const name of windowsFiles(version)) {
    const asset = (r[0].assets ?? []).find((x) => x?.name === name);
    if (!asset || !Number.isSafeInteger(asset.id)) throw new Error(`${tag} 的草稿里没有 ${name}`);
    const out = join(dir, name);
    let buf;
    try {
      buf = downloadAsset(repo, asset);
    } catch (e) {
      throw new Error(`下载 ${name} 失败：${e.message}`);
    }
    writeFileSync(out, buf);
    if (statSync(out).size !== asset.size) throw new Error(`${name} 下载到 ${statSync(out).size} 字节，草稿里是 ${asset.size}`);
  }
  writeFileSync(notesOut, String(r[0].body ?? ''));
  console.log(`取回 ${tag} 的 Windows 文件和发版页文字`);
}

function publish(a) {
  const { repo, tag, sha, dir } = a;
  const version = tag.slice(TAG_PREFIX.length);
  if (channelOf(version) !== 'stable') throw new Error(`publish 只发正式版；开发版用 dev-release.mjs`);
  const files = devFiles(version);
  const paths = filesOf(dir, files);
  const same = readReleases(repo).filter((r) => r?.tag_name === tag);
  if (same.length !== 1 || same[0].draft !== true || same[0].published_at !== null) throw new Error(`${tag} 不是唯一的、从没公开过的草稿：什么都不写`);
  const t = tagOn(repo, tag, sha);
  if (!t.ok) throw new Error(`${tag}：${t.why}：什么都不写`);
  putFiles(repo, tag, paths, handedFiles(same[0], version), { id: same[0].id, sha });
  gh(['release', 'edit', tag, '--repo', repo, '--draft=false', '--prerelease=false', '--latest=false']);
  const after = readReleases(repo).filter((r) => r?.tag_name === tag);
  if (after.length !== 1 || after[0].draft !== false || after[0].prerelease !== false || buildState(after[0], files).state !== 'complete') {
    throw new Error(`发完再读，${tag} 不是「已发布的正式版、带齐 ${files.length} 个文件」`);
  }
  const t2 = tagOn(repo, tag, sha);
  if (!t2.ok) throw new Error(`发完再读，${tag} 的${t2.why}`);
  console.log(`✅ 已发布 ${tag}：${files.join(', ')}`);
}

function main() {
  const [cmd, ...a] = process.argv.slice(2);
  const opt = (n) => {
    const i = a.indexOf(`--${n}`);
    return i >= 0 ? a[i + 1] : undefined;
  };
  const repo = opt('repo') ?? 'GigleAI/cavil-loop';
  if (cmd === 'waiting') return console.log(JSON.stringify(waiting(readReleases(repo))));
  if (cmd === 'stale') {
    const hours = Number(opt('hours'));
    if (!(hours > 0)) throw new Error('--hours 要是正数');
    const lines = staleReport(readReleases(repo), hours);
    if (!lines.length) return console.log(`没有等了超过 ${hours} 小时的草稿`);
    for (const l of lines) console.log(l);
    // one line each: a line break in a status note must not end the output early
    const plain = lines.map((l) => l.replace(/^::error::/, '').replace(/\s*[\r\n]+\s*/g, ' '));
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `stale<<CAVIL_STALE_EOF\n${plain.join('\n')}\nCAVIL_STALE_EOF\n`);
    process.exit(1);
  }
  if (cmd === 'create') return create({ repo, version: opt('version'), sha: opt('sha'), dir: opt('dir') ?? 'dist-release', notes: opt('notes-file') });
  if (cmd === 'fetch') return fetchDraft({ repo, tag: opt('tag'), dir: opt('dir'), notesOut: opt('notes-out') });
  if (cmd === 'publish') return publish({ repo, tag: opt('tag'), sha: opt('sha'), dir: opt('dir') });
  throw new Error(`不认识的命令：${cmd ?? '（空）'}（create / waiting / fetch / publish / stale）`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (e) {
    console.log(`::error::${String(e.stderr ?? '').trim() || e.message}`);
    process.exit(1);
  }
}

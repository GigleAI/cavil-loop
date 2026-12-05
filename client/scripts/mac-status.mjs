#!/usr/bin/env node
// What the maintainers' Mac (scripts/mac-release.sh) is doing, kept on GitHub (GitHub#826): one draft
// release `client/mac-status` whose text is rewritten by every round. Before this, a Mac that stopped
// publishing left no trace anywhere but its own log: 0.5.4-dev.763 and .764 waited complete for
// hours, and neither Actions nor anyone without the Mac could tell whether a round ran at all.
//
// Why a draft release: the Mac's token can already write releases (no new permission), a draft is
// seen only by people who can write to the repository (the log tail stays private), and installed
// apps never see drafts. Its tag does not start with `client/v`, which every reader of development
// builds and releases filters on (dev-release.mjs, dev-plan.mjs, handover.mjs, app-store.mjs), and a
// draft creates no git tag. It is never published and never deleted by those scripts.
//
// Its own file with no imports but Node's: the Mac's launcher (mac-release.sh launch) takes this file
// and mac-release.sh from main and nothing else, so the round can write its status whatever commit
// the build checkout is on. handover.mjs reads it through `statusReport` — one format, one reader.
//
// The text: a few lines for people, then one machine line, the last line of the body:
//   <!-- cavil-mac-status v=1 {"state":…,"at":…,…} -->
//   state    running | done | nothing | skipped | failed
//   at       when this was written (ISO); started / ended of the round; seen = a later round saw this
//            one still running (its process alive), at that time
//   version, sha, step (where the round is or stopped), exit, note (a launcher note, a skip reason)
// Writing is best effort: a round never fails because its status could not be written, so a status
// that is old, missing or unreadable means "not known", never "the Mac stopped" (statusReport).
//
//   node scripts/mac-status.mjs write --repo R --state S [--step T] [--version V] [--sha S]
//        [--started T] [--ended T] [--seen T] [--exit N] [--note N] [--log-file F [--work D]]
// The log tail (last 30 lines of F) goes in with the work directory D, the home directory, this
// machine's name and the user name replaced (`cleanTail`).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, hostname, tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const STATUS_TAG = 'client/mac-status';
export const STATES = ['running', 'done', 'nothing', 'skipped', 'failed'];
const WORDS = { running: '进行中', done: '已发出', nothing: '没有要做的', skipped: '跳过', failed: '失败' };
const LINE = /^<!-- cavil-mac-status v=1 (\{.*\}) -->$/;
/** Hours after which a status counts as not known, and after which a running round may be stuck. */
export const FRESH_HOURS = 2;
export const LONG_HOURS = 3;

/** The draft's text for status `s` and an optional log tail (already cleaned of local paths). */
export function formatStatus(s, tail = '') {
  const lines = [
    `Mac 发布状态（scripts/mac-release.sh 每一轮改写，GitHub#826）`,
    '',
    `- 写于：${s.at}`,
    `- 结果：${WORDS[s.state] ?? s.state}${s.step ? `（${s.step}）` : ''}${s.exit !== undefined ? `，退出码 ${s.exit}` : ''}`,
  ];
  if (s.version) lines.push(`- 版本：${s.version}${s.sha ? `（${String(s.sha).slice(0, 7)}）` : ''}`);
  if (s.started) lines.push(`- 这一轮开始：${s.started}${s.ended ? `，结束：${s.ended}` : ''}`);
  if (s.seen) lines.push(`- 下一轮在 ${s.seen} 看到这一轮的进程还在`);
  if (s.note) lines.push(`- 说明：${s.note}`);
  if (tail) lines.push('', '日志最后几行：', '', '```', tail.replace(/```/g, "'''"), '```');
  lines.push('', `<!-- cavil-mac-status v=1 ${JSON.stringify(s)} -->`);
  return lines.join('\n');
}

const iso = (x) => typeof x === 'string' && Number.isFinite(Date.parse(x));

/** The status in a release body → { ok: true, status } | { ok: false, why }. Every field checked. */
export function parseStatus(body) {
  const last = String(body ?? '').trimEnd().split('\n').pop() ?? '';
  const m = LINE.exec(last.trim());
  if (!m) return { ok: false, why: '格式认不出（没有状态行）' };
  let s;
  try {
    s = JSON.parse(m[1]);
  } catch {
    return { ok: false, why: '格式认不出（状态行不是 JSON）' };
  }
  if (!s || typeof s !== 'object' || !STATES.includes(s.state) || !iso(s.at)) return { ok: false, why: '格式认不出（没有已知的结果或时间）' };
  for (const k of ['started', 'ended', 'seen']) if (s[k] !== undefined && !iso(s[k])) return { ok: false, why: `格式认不出（${k} 不是时间）` };
  return { ok: true, status: s };
}

/** The one never-public status draft in `list` → { release } | { none: true } | { bad: why }. */
export function findStatus(list) {
  const same = list.filter((r) => r?.tag_name === STATUS_TAG);
  if (!same.length) return { none: true };
  if (same.length > 1) return { bad: `有 ${same.length} 个 ${STATUS_TAG}` };
  const r = same[0];
  if (r.draft !== true || r.published_at !== null) return { bad: `${STATUS_TAG} 不是从没公开过的草稿` };
  if (!Number.isSafeInteger(r.id) || r.id <= 0) return { bad: `${STATUS_TAG} 的编号读不出` };
  return { release: r };
}

const hoursSince = (t, now) => (now - Date.parse(t)) / 3600_000;
const h = (x) => `${Math.floor(x)} 小时`;

/**
 * One line for people, from the release list: what is known of the Mac at `now`. Never says the Mac
 * stopped: a status that is missing, unreadable, or older than FRESH_HOURS is "not known", with the
 * last known time when there is one; a round running longer than LONG_HOURS "may be stuck, or its
 * status may not get through". No log text (the line goes into a public issue).
 */
export function statusReport(list, now = Date.now()) {
  const f = findStatus(list);
  if (f.none) return 'Mac 运行情况未知：GitHub 上没有 Mac 状态记录（Mac 上装的脚本还不会写，或从没写成功过）';
  if (f.bad) return `Mac 运行情况未知：${f.bad}`;
  const p = parseStatus(f.release.body);
  if (!p.ok) return `Mac 运行情况未知：Mac 状态${p.why}`;
  const s = p.status;
  const where = `${WORDS[s.state]}${s.step ? `，${s.step}` : ''}${s.exit !== undefined ? `，退出码 ${s.exit}` : ''}${s.version ? `，${s.version}` : ''}`;
  const last = s.seen && Date.parse(s.seen) > Date.parse(s.at) ? s.seen : s.at;
  if (hoursSince(last, now) > FRESH_HOURS) return `Mac 运行情况未知：Mac 状态最后一次更新是 ${last}（${h(hoursSince(last, now))}前），当时是「${where}」；可能没在跑，也可能状态写不上去`;
  if (s.state === 'running' && s.started && hoursSince(s.started, now) > LONG_HOURS) {
    return `Mac 这一轮从 ${s.started} 开始已经 ${h(hoursSince(s.started, now))}（${where}，最后更新 ${last}${s.seen ? '，下一轮确认进程还在' : ''}），可能卡住，也可能状态写不上去`;
  }
  return `Mac 最后一次报告：${last}，${where}${s.note ? `（${s.note}）` : ''}`;
}

const escape = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The last `n` lines of `text` with what names this Mac taken out: the paths `work` and `home`
 * (longest first: work is usually inside home) → <work> / ~, and the machine and user names, as whole
 * words only (a short user name must not eat into ordinary words) → <mac> / <user>.
 */
export function cleanTail(text, { work = '', home = '', host = '', user = '' } = {}, n = 30) {
  let t = String(text ?? '').trimEnd().split('\n').slice(-n).join('\n');
  for (const [p, to] of [[work, '<work>'], [home, '~']].filter(([p]) => p && p !== '/').sort((x, y) => y[0].length - x[0].length)) t = t.split(p).join(to);
  for (const [w, to] of [[host, '<mac>'], [host.split('.')[0], '<mac>'], [user, '<user>']]) {
    if (w) t = t.replace(new RegExp(`(?<![\\w.-])${escape(w)}(?![\\w-])`, 'g'), to);
  }
  return t;
}

function gh(args) {
  return execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

/** Every release, every page (the same read as dev-release.mjs readReleases; kept here so this file needs no other). */
function readReleases(repo) {
  const pages = JSON.parse(gh(['api', '--paginate', '--slurp', `repos/${repo}/releases?per_page=100`]));
  if (!Array.isArray(pages) || !pages.every(Array.isArray)) throw new Error('GitHub 返回的发版列表看不懂');
  return pages.flat();
}

/**
 * Write status `s` (with the log tail) into the draft: read the list first, then create the draft when
 * there is none, or rewrite the one there when it is still a never-public draft; anything else writes
 * nothing (L41). Throws on any failure.
 */
export function writeStatus(repo, s, tail = '') {
  const f = findStatus(readReleases(repo));
  if (f.bad) throw new Error(`${f.bad}：不写状态`);
  const dir = mkdtempSync(join(tmpdir(), 'mac-status-'));
  try {
    const body = join(dir, 'body.md');
    writeFileSync(body, formatStatus(s, tail));
    if (f.none) gh(['api', '-X', 'POST', `repos/${repo}/releases`, '-f', `tag_name=${STATUS_TAG}`, '-f', 'name=Mac 发布状态', '-F', 'draft=true', '-F', `body=@${body}`]);
    else gh(['api', '-X', 'PATCH', `repos/${repo}/releases/${f.release.id}`, '-F', `body=@${body}`]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function main() {
  const [cmd, ...a] = process.argv.slice(2);
  const opt = (n) => {
    const i = a.indexOf(`--${n}`);
    return i >= 0 ? a[i + 1] : undefined;
  };
  if (cmd !== 'write') throw new Error(`不认识的命令：${cmd ?? '（空）'}（write）`);
  const state = opt('state');
  if (!STATES.includes(state)) throw new Error(`--state 是 ${STATES.join(' / ')} 之一：${state}`);
  const s = { state, at: new Date().toISOString() };
  for (const k of ['step', 'version', 'sha', 'started', 'ended', 'seen', 'note']) if (opt(k)) s[k] = opt(k);
  if (opt('exit') !== undefined && /^\d+$/.test(opt('exit'))) s.exit = Number(opt('exit'));
  const log = opt('log-file');
  let tail = '';
  try {
    if (log) tail = cleanTail(readFileSync(log, 'utf8'), { work: opt('work') ?? '', home: homedir(), host: hostname(), user: userInfo().username });
  } catch {
    tail = '（日志读不出）';
  }
  writeStatus(opt('repo') ?? 'GigleAI/cavil-loop', s, tail);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (e) {
    console.log(`写 Mac 状态失败：${String(e.stderr ?? '').trim() || e.message}`);
    process.exit(1);
  }
}

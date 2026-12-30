// GitHub#957: what a phone remembers about its reminders between two starts of the app.
//
// iOS may end the app in the background at any time and wake it later for a short while: a new process, nothing in
// memory. Without a record its first read could only be a baseline ("what is there now is history"), so an item that
// began to wait in between was never notified. This file holds the record and the rules on it; the controller decides
// when (src/app/controller.ts `compareReminders` / `sendReminders`). A desktop keeps none: its app stays running.
//
// Two rows, on purpose (one could not say that the other is out of date):
//   numbers   a setting. One counter that only goes up; the sign-in, each source's addition, the pending rule (the
//             waiting label, which items remind, 「后台提醒」 on / off), GitHub's activity on / off and 「后台提醒」 by itself each
//             hold the number they were last given. A change takes its number, and both are saved in one write: on disk
//             there is never a new setting with an old number. The record is saved only after them.
//   record    a row of the snapshot table: the back end writes it only in the session it belongs to and drops it with
//             the cache on sign-out. What is known, what still has to be sent — each under the numbers it was made with.
// Only numbers are compared, never the settings themselves: changed and changed back is a change. A part whose number is
// not the current one is void, so an app ended between any two of these writes starts from a baseline, never from a
// reminder nobody wants.
//
// A reminder that is due goes: due → (token saved) handed over → gone. `token` set = handed over, the outcome not known
// yet: the next time Notification Center is asked for that token before anything is sent again.

import type { ActivityState } from './notifications';

/** one source's addition: its number, and when it was added (null: configured before numbers existed) */
export interface Addition {
  n: number;
  at: number | null;
}

export interface Numbers {
  seq: number;
  login: number;
  pending: number;
  activity: number;
  /** 「后台提醒」 on / off once more: what a background run found, a to-do or activity, goes by it as well */
  background: number;
  sources: Record<string, Addition>;
}

/** what one source's last complete read said: the addition it was read as, under which label, and the items reminded of */
export interface Known {
  n: number;
  label: string;
  keys: string[];
}

/** one reason for a reminder: the number of its rule, the sources (each with its addition's number) it came through, its words */
export interface Part {
  n: number;
  sources: [string, number][];
  title: string;
  body: string;
}

export interface Due {
  key: string;
  url: string;
  pending: Part | null;
  activity: Part | null;
  /** the `background` number when a background run found it; null = found in front */
  bg: number | null;
  /** the notification's own token once it was handed over; null = not handed over */
  token: string | null;
}

export interface Reminders {
  login: number;
  pending: number;
  known: Record<string, Known>;
  inbox: { n: number; viewer: string | null; state: ActivityState } | null;
  due: Due[];
  /** GitHub#545's count of reads of changes failing in a row, per source: every wake-up may be a new process */
  fails: Record<string, number>;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The saved numbers; anything unreadable = new ones (from this moment on, so nothing kept under older ones counts). */
export function readNumbers(raw: unknown, now: number): Numbers {
  if (isObj(raw) && isNum(raw.seq) && isNum(raw.login) && isNum(raw.pending) && isNum(raw.activity) && isNum(raw.background) && isObj(raw.sources)) {
    const sources = Object.entries(raw.sources);
    if (sources.every(([, a]) => isObj(a) && isNum(a.n) && (a.at === null || isNum(a.at)))) {
      return { seq: raw.seq, login: raw.login, pending: raw.pending, activity: raw.activity, background: raw.background, sources: Object.fromEntries(sources) as Record<string, Addition> };
    }
  }
  return { seq: now + 4, login: now + 1, pending: now + 2, activity: now + 3, background: now + 4, sources: {} };
}

export function emptyReminders(n: Numbers): Reminders {
  return { login: n.login, pending: n.pending, known: {}, inbox: null, due: [], fails: {} };
}

function readPart(v: unknown): Part | null | undefined {
  if (v === null) return null;
  if (!isObj(v) || !isNum(v.n) || !isStr(v.title) || !isStr(v.body) || !Array.isArray(v.sources)) return undefined;
  if (!v.sources.every((s) => Array.isArray(s) && s.length === 2 && isStr(s[0]) && isNum(s[1]))) return undefined;
  return { n: v.n, title: v.title, body: v.body, sources: v.sources as [string, number][] };
}

/**
 * The saved record, every field checked: one that is missing or not what it should be = no record (the next read is a
 * baseline, nothing is sent). Then only what was made under the current numbers is kept.
 */
export function readReminders(raw: unknown, n: Numbers): Reminders {
  const none = emptyReminders(n);
  if (!isObj(raw) || !isNum(raw.login) || !isNum(raw.pending) || !isObj(raw.known) || !Array.isArray(raw.due) || !isObj(raw.fails)) return none;
  const known: Record<string, Known> = {};
  for (const [k, v] of Object.entries(raw.known)) {
    if (!isObj(v) || !isNum(v.n) || !isStr(v.label) || !Array.isArray(v.keys) || !v.keys.every(isStr)) return none;
    known[k] = { n: v.n, label: v.label, keys: v.keys };
  }
  const due: Due[] = [];
  for (const d of raw.due) {
    if (!isObj(d) || !isStr(d.key) || !isStr(d.url) || !(d.token === null || isStr(d.token)) || !(d.bg === null || isNum(d.bg))) return none;
    const pending = readPart(d.pending);
    const activity = readPart(d.activity);
    if (pending === undefined || activity === undefined) return none;
    due.push({ key: d.key, url: d.url, pending, activity, bg: d.bg, token: d.token });
  }
  if (!Object.values(raw.fails).every(isNum)) return none;
  let inbox: Reminders['inbox'] = null;
  if (raw.inbox !== null) {
    const i = raw.inbox;
    if (!isObj(i) || !isNum(i.n) || !(i.viewer === null || isStr(i.viewer)) || !isObj(i.state) || !isNum(i.state.baselineAt) || !Array.isArray(i.state.seen)) return none;
    if (!i.state.seen.every((s) => Array.isArray(s) && s.length === 3 && isStr(s[0]) && isNum(s[1]) && (s[2] === null || isStr(s[2])))) return none;
    inbox = { n: i.n, viewer: i.viewer, state: { baselineAt: i.state.baselineAt, seen: i.state.seen as ActivityState['seen'] } };
  }
  if (raw.login !== n.login) return none;
  return prune({ login: raw.login, pending: raw.pending, known, inbox, due, fails: raw.fails as Record<string, number> }, n);
}

/** Drop what the current numbers say is void. */
export function prune(r: Reminders, n: Numbers): Reminders {
  const part = (p: Part | null, now: number): Part | null => {
    if (!p || p.n !== now) return null;
    const sources = p.sources.filter(([k, a]) => n.sources[k]?.n === a);
    if (!sources.length) return null;
    return sources.length === p.sources.length ? p : { ...p, sources };
  };
  const current = (k: string) => n.sources[k] !== undefined;
  return {
    login: n.login,
    pending: n.pending,
    known: r.pending === n.pending ? Object.fromEntries(Object.entries(r.known).filter(([k, v]) => n.sources[k]?.n === v.n)) : {},
    inbox: r.inbox?.n === n.activity ? r.inbox : null,
    due: r.due.flatMap((d) => {
      if (d.bg !== null && d.bg !== n.background) return [];
      const pending = part(d.pending, n.pending);
      const activity = part(d.activity, n.activity);
      if (!pending && !activity) return [];
      // unchanged = the same object: a hand-over under way knows its entry by it
      return [pending === d.pending && activity === d.activity ? d : { ...d, pending, activity }];
    }),
    fails: Object.fromEntries(Object.entries(r.fails).filter(([k]) => current(k))),
  };
}

/** One entry per item: a new reason joins the one not handed over yet; one handed over stays as it is, the new reason is an entry of its own. */
export function addDue(due: Due[], next: Omit<Due, 'token'>): Due[] {
  const i = due.findIndex((d) => d.key === next.key && d.token === null);
  if (i < 0) return [...due, { ...next, token: null }];
  const was = due[i];
  const joined: Due = { ...was, pending: next.pending ?? was.pending, activity: next.activity ?? was.activity, bg: was.bg === null || next.bg === null ? null : next.bg, url: next.pending ? next.url : was.url };
  return due.map((d, j) => (j === i ? joined : d));
}

/** The words of one entry: the to-do first, GitHub's activity as one more line; alone, each in its own words. */
export function dueText(d: Due): { title: string; body: string } {
  if (d.pending) return { title: d.pending.title, body: d.activity ? `${d.pending.body}\n${d.activity.title}` : d.pending.body };
  return { title: d.activity?.title ?? '', body: d.activity?.body ?? '' };
}

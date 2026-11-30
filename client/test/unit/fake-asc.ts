// A fake App Store Connect (GitHub#780): just the resources scripts/app-store.mjs reads and writes,
// with Apple's shapes (JSON:API `data` / `links.next`, ids as strings) and a log of every write. Used
// in-process through `fetch`, and over loopback HTTP for the real command line.
import { createServer, type Server } from 'node:http';

export interface FakeBuild {
  id: string;
  train: string;
  version: string;
  processingState: string;
  beta: string;
  /** buildBetaDetail.internalBuildState (default IN_BETA_TESTING) */
  internalBeta?: string;
  /** buildAudienceType: APP_STORE_ELIGIBLE (default) / INTERNAL_ONLY / anything else; 'MISSING' leaves the field out */
  audience?: string;
}
export interface FakeVersion {
  id: string;
  versionString: string;
  state: string;
  build: string | null;
  locs: { id: string; locale: string; whatsNew: string | null }[];
}
export interface FakeGroup {
  id: string;
  name: string;
  internal: boolean | null;
  publicLinkEnabled: boolean;
  publicLink: string | null;
  /** hasAccessToAllBuilds (default false; null leaves the field out) */
  allBuilds?: boolean | null;
}
export interface AscWorld {
  app: string;
  /** the id of the external 「公开链接」 group the world starts with ('' = none) */
  group: string;
  groups: FakeGroup[];
  builds: FakeBuild[];
  groupBuilds: string[];
  betaLocs: { id: string; build: string; locale: string; whatsNew: string | null }[];
  betaSubs: { id: string; build: string }[];
  versions: FakeVersion[];
  subs: { id: string; state: string; items: string[] }[];
  writes: string[];
  /** every request's bearer token */
  tokens: string[];
  /** a hook run on a request, before it is answered (someone else acting in between) */
  on?: (method: string, path: string) => void;
  /** entries per page of a list */
  pageSize: number;
  /** a reply rewritten before it goes out (an answer missing fields, say); return the new body */
  mangle?: (method: string, path: string, body: any) => any;
  /** paths answered with a server error */
  failing?: string[];
  /** where next links point (default: the fake itself) */
  nextOrigin?: string;
}

export function world(over: Partial<AscWorld> = {}): AscWorld {
  const groups: FakeGroup[] = [{ id: 'grp-public', name: '公开链接', internal: false, publicLinkEnabled: true, publicLink: 'https://testflight.apple.com/join/FAKE' }];
  return { app: '6700000001', group: 'grp-public', groups, builds: [], groupBuilds: [], betaLocs: [], betaSubs: [], versions: [], subs: [], writes: [], tokens: [], pageSize: 2, ...over };
}

let seq = 1;
const nid = (p: string) => `${p}-${seq++}`;

type Reply = { status: number; body: unknown };

export function handle(w: AscWorld, method: string, url: string, body: any, origin = 'https://api.appstoreconnect.apple.com'): Reply {
  const r = route(w, method, url, body, origin);
  if (w.mangle && r.body) r.body = w.mangle(method, new URL(url, origin).pathname, JSON.parse(JSON.stringify(r.body)));
  return r;
}

function route(w: AscWorld, method: string, url: string, body: any, origin: string): Reply {
  const u = new URL(url, origin);
  const p = u.pathname;
  const q = (k: string) => u.searchParams.get(k);
  w.on?.(method, p);
  if (w.failing?.includes(`${method} ${p}`)) return { status: 500, body: { errors: [{ code: 'INTERNAL', title: 'failing', detail: p }] } };
  if (method !== 'GET') w.writes.push(`${method} ${p}`);
  const list = (all: unknown[]): Reply => {
    const off = Number(q('offset') ?? 0);
    const page = all.slice(off, off + w.pageSize);
    // Apple's next links are absolute
    const next = off + w.pageSize < all.length ? (() => { const n = new URL(u.pathname + u.search, w.nextOrigin ?? origin); n.searchParams.set('offset', String(off + w.pageSize)); return n.toString(); })() : null;
    return { status: 200, body: { data: page, links: next ? { next } : {} } };
  };
  const build = (b: FakeBuild) => ({ type: 'builds', id: b.id, attributes: { version: b.version, processingState: b.processingState, ...(b.audience === 'MISSING' ? {} : { buildAudienceType: b.audience ?? 'APP_STORE_ELIGIBLE' }) } });
  const ver = (v: FakeVersion) => ({ type: 'appStoreVersions', id: v.id, attributes: { versionString: v.versionString, appVersionState: v.state, appStoreState: v.state } });
  const nf: Reply = { status: 404, body: { errors: [{ code: 'NOT_FOUND', title: 'not found', detail: p }] } };
  let m: RegExpExecArray | null;
  if (method === 'GET' && p === '/v1/builds') {
    if (q('filter[app]') !== w.app) return nf;
    return list(w.builds.filter((b) => b.train === q('filter[preReleaseVersion.version]')).map(build));
  }
  if ((m = /^\/v1\/apps\/([^/]+)\/betaGroups$/.exec(p))) {
    if (m[1] !== w.app) return nf;
    return list(w.groups.map((g) => ({ type: 'betaGroups', id: g.id, attributes: { name: g.name, ...(g.internal === null ? {} : { isInternalGroup: g.internal }), publicLinkEnabled: g.publicLinkEnabled, publicLink: g.publicLink, ...(g.allBuilds === null ? {} : { hasAccessToAllBuilds: g.allBuilds ?? false }) } })));
  }
  if (method === 'POST' && p === '/v1/betaGroups') {
    if (body.data.relationships.app.data.id !== w.app) return nf;
    const a = body.data.attributes;
    const g: FakeGroup = { id: nid('grp'), name: a.name, internal: false, publicLinkEnabled: a.publicLinkEnabled === true, publicLink: a.publicLinkEnabled === true ? 'https://testflight.apple.com/join/NEW' : null };
    w.groups.push(g);
    return { status: 201, body: { data: { type: 'betaGroups', id: g.id, attributes: { name: g.name, isInternalGroup: false } } } };
  }
  if (method === 'GET' && (m = /^\/v1\/builds\/([^/]+)$/.exec(p))) {
    const b = w.builds.find((x) => x.id === m![1]);
    return b ? { status: 200, body: { data: build(b) } } : nf;
  }
  if ((m = /^\/v1\/builds\/([^/]+)\/buildBetaDetail$/.exec(p))) {
    const b = w.builds.find((x) => x.id === m![1]);
    return b ? { status: 200, body: { data: { type: 'buildBetaDetails', id: b.id, attributes: { externalBuildState: b.beta, internalBuildState: b.internalBeta ?? 'IN_BETA_TESTING' } } } } : nf;
  }
  if ((m = /^\/v1\/betaGroups\/([^/]+)\/relationships\/builds$/.exec(p))) {
    if (!w.groups.some((g) => g.id === m![1])) return nf;
    if (method === 'GET') return list(w.groupBuilds.map((id) => ({ type: 'builds', id })));
    for (const d of body.data) if (!w.groupBuilds.includes(d.id)) w.groupBuilds.push(d.id);
    return { status: 204, body: null };
  }
  if ((m = /^\/v1\/builds\/([^/]+)\/betaBuildLocalizations$/.exec(p))) return list(w.betaLocs.filter((l) => l.build === m![1]).map((l) => ({ type: 'betaBuildLocalizations', id: l.id, attributes: { locale: l.locale, whatsNew: l.whatsNew } })));
  if (method === 'POST' && p === '/v1/betaBuildLocalizations') {
    const l = { id: nid('bbl'), build: body.data.relationships.build.data.id, locale: body.data.attributes.locale, whatsNew: body.data.attributes.whatsNew };
    w.betaLocs.push(l);
    return { status: 201, body: { data: { type: 'betaBuildLocalizations', id: l.id } } };
  }
  if ((m = /^\/v1\/betaBuildLocalizations\/([^/]+)$/.exec(p)) && method === 'PATCH') {
    const l = w.betaLocs.find((x) => x.id === m![1]);
    if (!l) return nf;
    l.whatsNew = body.data.attributes.whatsNew;
    return { status: 200, body: { data: { type: 'betaBuildLocalizations', id: l.id } } };
  }
  if (p === '/v1/betaAppReviewSubmissions') {
    if (method === 'GET') return list(w.betaSubs.filter((s) => s.build === q('filter[build]')).map((s) => ({ type: 'betaAppReviewSubmissions', id: s.id })));
    const id = body.data.relationships.build.data.id;
    const b = w.builds.find((x) => x.id === id);
    if (!b || b.beta !== 'READY_FOR_BETA_SUBMISSION') return { status: 409, body: { errors: [{ code: 'STATE_ERROR', title: 'not ready', detail: id }] } };
    w.betaSubs.push({ id: nid('bars'), build: id });
    b.beta = 'WAITING_FOR_BETA_REVIEW';
    return { status: 201, body: { data: { type: 'betaAppReviewSubmissions', id: 'x' } } };
  }
  if ((m = /^\/v1\/apps\/([^/]+)\/appStoreVersions$/.exec(p))) return m[1] === w.app ? list(w.versions.map(ver)) : nf;
  if (method === 'POST' && p === '/v1/appStoreVersions') {
    const v: FakeVersion = { id: nid('asv'), versionString: body.data.attributes.versionString, state: 'PREPARE_FOR_SUBMISSION', build: null, locs: [{ id: nid('asvl'), locale: 'zh-Hans', whatsNew: null }, { id: nid('asvl'), locale: 'en-US', whatsNew: null }] };
    if (body.data.attributes.releaseType !== 'AFTER_APPROVAL') throw new Error('releaseType');
    w.versions.push(v);
    return { status: 201, body: { data: ver(v) } };
  }
  if ((m = /^\/v1\/appStoreVersions\/([^/]+)\/relationships\/build$/.exec(p))) {
    const v = w.versions.find((x) => x.id === m![1]);
    if (!v) return nf;
    if (method === 'GET') return { status: 200, body: { data: v.build ? { type: 'builds', id: v.build } : null } };
    v.build = body.data.id;
    return { status: 204, body: null };
  }
  if ((m = /^\/v1\/appStoreVersions\/([^/]+)\/appStoreVersionLocalizations$/.exec(p))) {
    const v = w.versions.find((x) => x.id === m![1]);
    return v ? list(v.locs.map((l) => ({ type: 'appStoreVersionLocalizations', id: l.id, attributes: { locale: l.locale, whatsNew: l.whatsNew } }))) : nf;
  }
  if ((m = /^\/v1\/appStoreVersionLocalizations\/([^/]+)$/.exec(p))) {
    const l = w.versions.flatMap((v) => v.locs).find((x) => x.id === m![1]);
    if (!l) return nf;
    l.whatsNew = body.data.attributes.whatsNew;
    return { status: 200, body: { data: { type: 'appStoreVersionLocalizations', id: l.id } } };
  }
  if ((m = /^\/v1\/appStoreVersions\/([^/]+)$/.exec(p))) {
    const v = w.versions.find((x) => x.id === m![1]);
    return v ? { status: 200, body: { data: ver(v) } } : nf;
  }
  if (p === '/v1/reviewSubmissions') {
    if (method === 'GET') return list(w.subs.map((s) => ({ type: 'reviewSubmissions', id: s.id, attributes: { state: s.state } })));
    const s = { id: nid('rs'), state: 'READY_FOR_REVIEW', items: [] as string[] };
    w.subs.push(s);
    return { status: 201, body: { data: { type: 'reviewSubmissions', id: s.id, attributes: { state: s.state } } } };
  }
  if ((m = /^\/v1\/reviewSubmissions\/([^/]+)\/items$/.exec(p))) {
    const s = w.subs.find((x) => x.id === m![1]);
    return s ? list(s.items.map((v) => ({ type: 'reviewSubmissionItems', id: `i-${v}`, relationships: { appStoreVersion: { data: { type: 'appStoreVersions', id: v } } } }))) : nf;
  }
  if (method === 'POST' && p === '/v1/reviewSubmissionItems') {
    const s = w.subs.find((x) => x.id === body.data.relationships.reviewSubmission.data.id);
    if (!s) return nf;
    const vid = body.data.relationships.appStoreVersion.data.id;
    s.items.push(vid);
    // Apple: a version added to a submission not submitted yet is READY_FOR_REVIEW
    for (const v of w.versions) if (v.id === vid) v.state = 'READY_FOR_REVIEW';
    return { status: 201, body: { data: { type: 'reviewSubmissionItems', id: 'x' } } };
  }
  if ((m = /^\/v1\/reviewSubmissions\/([^/]+)$/.exec(p)) && method === 'PATCH') {
    const s = w.subs.find((x) => x.id === m![1]);
    if (!s || !s.items.length) return { status: 409, body: { errors: [{ code: 'STATE_ERROR', title: 'empty', detail: m[1] }] } };
    s.state = 'WAITING_FOR_REVIEW';
    for (const v of w.versions) if (s.items.includes(v.id)) v.state = 'WAITING_FOR_REVIEW';
    return { status: 200, body: { data: { type: 'reviewSubmissions', id: s.id } } };
  }
  return { status: 404, body: { errors: [{ code: 'NOT_FOUND', title: 'route', detail: `${method} ${p}` }] } };
}

/** the fake as a `fetch` */
export function fakeFetch(w: AscWorld) {
  return async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
    w.tokens.push(init.headers.authorization);
    const r = handle(w, init.method, url, init.body ? JSON.parse(init.body) : null);
    const text = r.body === null ? '' : JSON.stringify(r.body);
    return { ok: r.status < 300, status: r.status, text: async () => text };
  };
}

/** the fake over loopback HTTP: → { url, close } */
export async function serve(w: AscWorld): Promise<{ url: string; close: () => Promise<void> }> {
  let port = 0;
  const server: Server = createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      w.tokens.push(String(req.headers.authorization));
      const r = handle(w, req.method!, req.url!, raw ? JSON.parse(raw) : null, `http://127.0.0.1:${port}`);
      res.writeHead(r.status, { 'content-type': 'application/json' });
      res.end(r.body === null ? '' : JSON.stringify(r.body));
    });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  port = (server.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${port}`, close: () => new Promise<void>((ok) => server.close(() => ok())) };
}

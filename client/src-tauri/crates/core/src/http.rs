// The only way anything in the client reaches the network. Two bases are
// configured (production: https://api.github.com and https://github.com; test
// mode: a loopback fake). A request to any other origin is refused before it
// is sent, and the credential is only ever attached to requests for `api`.

use crate::proxy::{Route, Via};
use std::cell::Cell;
use std::io::Read;
use std::sync::{Arc, OnceLock, RwLock};
use std::time::{Duration, Instant};
use ureq::unversioned::resolver::{DefaultResolver, ResolvedSocketAddrs, Resolver};
use ureq::unversioned::transport::{ConnectionDetails, Connector, DefaultConnector, NextTimeout, Transport};
use url::Url;

#[derive(Clone, Debug)]
pub struct Endpoints {
    /// REST + GraphQL base, e.g. https://api.github.com
    pub api: String,
    /// web base used for the OAuth device flow, e.g. https://github.com
    pub web: String,
}

impl Endpoints {
    pub fn github() -> Endpoints {
        Endpoints { api: "https://api.github.com".into(), web: "https://github.com".into() }
    }
}

pub fn is_loopback(u: &str) -> bool {
    match Url::parse(u) {
        Ok(url) => url.scheme() == "http" && matches!(url.host_str(), Some("127.0.0.1") | Some("localhost")),
        Err(_) => false,
    }
}

/// `url` lies under `base` (same scheme, host, port; path below the base path). No tricks: parsed, not prefix-matched.
pub fn under(base: &str, url: &str) -> bool {
    let (Ok(b), Ok(u)) = (Url::parse(base), Url::parse(url)) else { return false };
    if u.scheme() != b.scheme() || u.host_str() != b.host_str() || u.port_or_known_default() != b.port_or_known_default() {
        return false;
    }
    if !u.username().is_empty() || u.password().is_some() {
        return false;
    }
    let bp = b.path().trim_end_matches('/');
    let up = u.path();
    bp.is_empty() || up == bp || up.starts_with(&format!("{bp}/"))
}

pub struct HttpRequest {
    pub method: String,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<String>,
}

#[derive(Debug)]
pub struct HttpResponse {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: String,
    pub net: Net,
}

/// GitHub#824: how one request went over the line, for the sync log.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Net {
    /// direct / through which proxy (proxy.rs)
    pub via: Via,
    /// body bytes as they came over the line (before inflating; no headers, no TLS), every try added up —
    /// a try that broke off counts with what it got
    pub bytes: u64,
    /// tries made
    pub sends: u32,
}

impl Net {
    pub fn to_json(&self) -> serde_json::Value {
        serde_json::json!({ "via": self.via.word(), "bytes": self.bytes, "sends": self.sends })
    }
}

/// GitHub#364: how hard one request tries. `delays[i]` is the wait before retry i+1, so a request is
/// sent at most `delays.len() + 1` times; every attempt and every wait together stay within `budget`.
#[derive(Clone, Debug)]
pub struct Policy {
    pub budget: Duration,
    pub delays: Vec<Duration>,
    /// GitHub#802: the most one try of a read may take, from looking up the name to the last byte of the
    /// body (None = all the budget that is left, as a write always gets). A read stuck on a connection
    /// that went dead (the machine slept, the network changed) gives up after this and is tried again on
    /// a new connection, with the rest of the budget.
    pub read_attempt: Option<Duration>,
}

/// GitHub#802: one try of an ordinary read takes at most this long. GitHub stops a GraphQL query of its
/// own after about 10 s, and a REST page answers in far less; with the 30 s budget a stuck first try
/// still leaves about as long again for the second.
pub const READ_ATTEMPT: Duration = Duration::from_secs(15);

impl Default for Policy {
    fn default() -> Policy {
        Policy { budget: Duration::from_secs(30), delays: [200, 500, 1000, 2000].iter().map(|ms| Duration::from_millis(*ms)).collect(), read_attempt: Some(read_attempt()) }
    }
}

static READ_ATTEMPT_OVERRIDE: OnceLock<Duration> = OnceLock::new();

/// The limit of one read's try: READ_ATTEMPT unless the test entry set a shorter one.
fn read_attempt() -> Duration {
    READ_ATTEMPT_OVERRIDE.get().copied().unwrap_or(READ_ATTEMPT)
}

/// GitHub#802: called only by the test entry (the harness, with its own command-line switch) before any
/// request is sent, so its tests need not wait 15 s for a stuck try. Refused once set.
pub fn install_read_attempt(d: Duration) -> Result<(), String> {
    READ_ATTEMPT_OVERRIDE.set(d).map_err(|_| "read attempt limit already in place".to_string())
}

/// Send one request. Err = no complete answer at all (connection, timeout, malformed or cut-off response).
///
/// GitHub#364: requests share one connection pool, and a request whose connection broke is tried
/// again — see `send_with` for exactly when.
pub async fn send(req: HttpRequest) -> Result<HttpResponse, String> {
    tokio::task::spawn_blocking(move || send_with(&req, &Policy::default())).await.map_err(|e| e.to_string())?
}

/// GitHub#807: `send`, with where a request that got no complete answer broke (for the sync log).
pub async fn send_detailed(req: HttpRequest) -> Result<HttpResponse, SendError> {
    tokio::task::spawn_blocking(move || {
        let route = crate::proxy::route_for(&req.url);
        send_as(pool(), &req, &Policy::default(), route, TEXT_LIMIT, &text_body).map(|(status, headers, body, net)| HttpResponse { status, headers, body, net })
    })
    .await
    .map_err(|e| SendError { message: e.to_string(), phase: Phase::Connect, timed_out: false, whole: false, net: Net { via: Via::Unknown, bytes: 0, sends: 0 } })?
}

/// GitHub#807: a request that got no complete answer — the message as before, and where it broke, as
/// fixed words the sync log takes (never read out of the message).
#[derive(Debug)]
pub struct SendError {
    pub message: String,
    phase: Phase,
    /// the last try ran out of the time it was given
    pub timed_out: bool,
    /// that try had only what was left of the request's whole budget (or a write's one try): the
    /// request as a whole ran out of time, not one try of it
    whole: bool,
    /// GitHub#824: how it went over the line until it broke
    pub net: Net,
}

impl SendError {
    /// "connect" (name lookup, connection, TLS), "head" (sent, no answer head), "body" (the body did
    /// not arrive whole), "whole" (the request's whole time budget ran out)
    pub fn phase_word(&self) -> &'static str {
        if self.whole {
            return "whole";
        }
        match self.phase {
            Phase::Connect => "connect",
            Phase::BeforeHead => "head",
            Phase::InBody => "body",
        }
    }
}

/// Where an attempt broke. Only `Connect` proves that not one byte of the request was written.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Phase {
    /// name lookup (always before any connection, pooled or new), or the TCP connect or TLS
    /// handshake of a new connection, failed
    Connect,
    /// the request may have been written; no response head arrived
    BeforeHead,
    /// a response head arrived; its body did not arrive whole
    InBody,
}

struct Broke {
    phase: Phase,
    /// a lost or cut-off connection (worth another try), not e.g. a body over the size limit
    network: bool,
    /// GitHub#802: the try ran out of the time it was given (no answer, or the body stopped coming)
    timed_out: bool,
    message: String,
}

/// GitHub#364: the one retry rule.
///
/// | where it broke                      | read request    | write request |
/// |-------------------------------------|-----------------|---------------|
/// | ① new connection never came up      | again           | again         |
/// | ② sent, no response head            | again, in full  | no            |
/// | ③ head arrived, body cut off        | again, in full  | no            |
/// | ④ complete answer (any status)      | returned as is  | returned as is|
///
/// ① is known only from the resolver and the connector themselves (they note it as they fail),
/// never from the error's kind or wording: a lookup failure and a reset after sending are both
/// `Io`. A failure on a pooled connection is ② or ③, never ①: it cannot be shown the request
/// was not written. The budget wins over the count: an attempt only gets the time that is left, and when
/// less time is left than the next wait, the request stops with the tries it made.
pub fn send_with(req: &HttpRequest, policy: &Policy) -> Result<HttpResponse, String> {
    send_on(pool(), req, policy)
}

fn send_on(pool: &Pool, req: &HttpRequest, policy: &Policy) -> Result<HttpResponse, String> {
    let route = crate::proxy::route_for(&req.url);
    send_as(pool, req, policy, route, TEXT_LIMIT, &text_body).map(|(status, headers, body, net)| HttpResponse { status, headers, body, net }).map_err(|e| e.message)
}

/// An ordinary answer's body is at most this long (as it came, and inflated)
const TEXT_LIMIT: u64 = 64 * 1024 * 1024;

/// The body of an ordinary answer: text, at most TEXT_LIMIT.
fn text_body(b: Option<Vec<u8>>) -> Result<String, String> {
    let b = b.ok_or_else(|| ureq::Error::BodyExceedsLimit(TEXT_LIMIT).to_string())?;
    String::from_utf8(b).map_err(|e| e.to_string())
}

/// GitHub#395: an answer whose body is bytes (an image). `body` is None when it is larger than the limit asked for.
#[derive(Debug)]
pub struct BytesResponse {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Option<Vec<u8>>,
}

/// GitHub#395: one GET whose body is read as bytes, at most `limit` of them. Same pool and same retry
/// rule as `send` (a GET is a read), except that one try may use all the budget left (GitHub#802: an
/// image of up to 10 MB on a slow line may need more than one read's limit). Err = no complete answer at all.
pub async fn send_bytes(req: HttpRequest, limit: u64) -> Result<BytesResponse, String> {
    tokio::task::spawn_blocking(move || send_bytes_with(&req, limit, &bytes_policy())).await.map_err(|e| e.to_string())?
}

/// GitHub#802: an image's try may take all the budget left (see `send_bytes`)
fn bytes_policy() -> Policy {
    Policy { read_attempt: None, ..Policy::default() }
}

pub fn send_bytes_with(req: &HttpRequest, limit: u64, policy: &Policy) -> Result<BytesResponse, String> {
    let route = crate::proxy::route_for(&req.url);
    let read = |b: Option<Vec<u8>>| Ok(b);
    send_as(pool(), req, policy, route, limit, &read).map(|(status, headers, body, _)| BytesResponse { status, headers, body }).map_err(|e| e.message)
}

type Answer<T> = (u16, Vec<(String, String)>, T);

/// `limit`: the most body bytes taken, as they come and inflated; `body` gets them (None = over the limit).
fn send_as<T>(pool: &Pool, req: &HttpRequest, policy: &Policy, route: Route, limit: u64, body: &dyn Fn(Option<Vec<u8>>) -> Result<T, String>) -> Result<(u16, Vec<(String, String)>, T, Net), SendError> {
    let read = is_read(req);
    let clock = retry_clock();
    // GitHub#824: what the tries of this request add up to
    let bytes = std::sync::atomic::AtomicU64::new(0);
    let mut sends = 0u32;
    let r = retry_loop_detailed(policy, read, clock.as_ref(), &mut |time| {
        let agent = pool.get(&route.proxy);
        sends += 1;
        let r = attempt(&agent, req, time, limit, &bytes, body);
        // GitHub#802: a try that ran out of time may have sat on a dead connection, and the other idle
        // ones may be just as dead (the machine slept): the next try, and every later request, start on
        // new connections
        if let Err(b) = &r {
            if b.timed_out {
                pool.renew(&agent);
            }
        }
        r
    });
    let net = Net { via: route.via, bytes: bytes.into_inner(), sends };
    match r {
        Ok((status, headers, body)) => Ok((status, headers, body, net)),
        Err(mut e) => {
            e.net = net;
            Err(e)
        }
    }
}

/// GitHub#649: where the retry loop takes its time from and how it waits. The application always
/// uses `RealClock`; only the test entry (the harness) can switch the process to `VirtualClock`.
pub trait RetryClock: Send + Sync {
    /// time passed since `start()` was called on this loop
    fn elapsed(&self, start: &RetryStart) -> Duration;
    fn start(&self) -> RetryStart;
    /// wait before the next try
    fn wait(&self, d: Duration);
}

/// The moment one request's loop began, in the clock's own terms.
pub struct RetryStart {
    real: Instant,
    /// a virtual clock's waits so far, when the loop began
    waited: Duration,
}

/// Real time and real sleeps: what the application uses.
pub struct RealClock;

impl RetryClock for RealClock {
    fn start(&self) -> RetryStart {
        RetryStart { real: Instant::now(), waited: Duration::ZERO }
    }
    fn elapsed(&self, start: &RetryStart) -> Duration {
        start.real.elapsed()
    }
    fn wait(&self, d: Duration) {
        std::thread::sleep(d);
    }
}

/// GitHub#649, tests only: a wait does not sleep, it is added to a running total and reported;
/// "time passed" = real time passed + the waits added since the loop began. So the count, the
/// budget and when a request gives up stay what they are with real waits, only nobody sleeps.
pub struct VirtualClock {
    waited: std::sync::Mutex<Duration>,
    report: Box<dyn Fn(Duration) + Send + Sync>,
}

impl VirtualClock {
    pub fn new(report: Box<dyn Fn(Duration) + Send + Sync>) -> VirtualClock {
        VirtualClock { waited: std::sync::Mutex::new(Duration::ZERO), report }
    }
}

impl RetryClock for VirtualClock {
    fn start(&self) -> RetryStart {
        RetryStart { real: Instant::now(), waited: *self.waited.lock().unwrap() }
    }
    fn elapsed(&self, start: &RetryStart) -> Duration {
        start.real.elapsed() + self.waited.lock().unwrap().saturating_sub(start.waited)
    }
    fn wait(&self, d: Duration) {
        *self.waited.lock().unwrap() += d;
        (self.report)(d);
    }
}

static RETRY_CLOCK: OnceLock<std::sync::Arc<dyn RetryClock>> = OnceLock::new();

/// The clock every request's retry loop uses: the real one unless the test entry installed another.
pub fn retry_clock() -> std::sync::Arc<dyn RetryClock> {
    RETRY_CLOCK.get_or_init(|| std::sync::Arc::new(RealClock)).clone()
}

/// GitHub#649: called only by the test entry (the harness, with its own command-line switch) before
/// any request is sent. Refused once a clock is in place, so it can never change mid-run.
pub fn install_retry_clock(c: std::sync::Arc<dyn RetryClock>) -> Result<(), String> {
    RETRY_CLOCK.set(c).map_err(|_| "retry clock already in place".to_string())
}

/// GitHub#364 / #649: the one retry loop. `attempt` gets the time it may take — what is left of the
/// budget, and for a read at most `read_attempt` (GitHub#802) — and makes one try; the loop decides
/// from the clock whether there is time for the next wait and another try.
#[cfg(test)]
fn retry_loop<T>(policy: &Policy, read: bool, clock: &dyn RetryClock, attempt: &mut dyn FnMut(Duration) -> Result<T, Broke>) -> Result<T, String> {
    retry_loop_detailed(policy, read, clock, attempt).map_err(|e| e.message)
}

fn retry_loop_detailed<T>(policy: &Policy, read: bool, clock: &dyn RetryClock, attempt: &mut dyn FnMut(Duration) -> Result<T, Broke>) -> Result<T, SendError> {
    let started = clock.start();
    let mut retries = 0usize;
    let cap = if read { policy.read_attempt } else { None };
    loop {
        let left = policy.budget.saturating_sub(clock.elapsed(&started));
        let time = cap.map_or(left, |c| left.min(c));
        let broke = match attempt(time) {
            Ok(r) => return Ok(r),
            Err(b) => b,
        };
        let again = broke.network && (broke.phase == Phase::Connect || read);
        let wait = policy.delays.get(retries).copied();
        let left = policy.budget.saturating_sub(clock.elapsed(&started));
        match wait {
            Some(wait) if again && left > wait => {
                clock.wait(wait);
                retries += 1;
            }
            _ => {
                // GitHub#807: a try held to its own limit timed out; one that had only the rest of the budget ran the whole request out
                let whole = broke.timed_out && cap.map_or(true, |c| time < c);
                return Err(SendError { message: with_retries(broke.message, retries), phase: broke.phase, timed_out: broke.timed_out, whole, net: Net { via: Via::Unknown, bytes: 0, sends: 0 } });
            }
        }
    }
}

fn with_retries(message: String, retries: usize) -> String {
    if retries == 0 {
        message
    } else {
        crate::i18n::tr("{e}（已自动重试 {n} 次）", &[("e", &message), ("n", &retries.to_string())])
    }
}

/// A request that changes nothing on GitHub, so sending it again is harmless: GET, HEAD, and a
/// GraphQL POST whose document holds queries only. Anything that cannot be shown to be a read is a write.
fn is_read(req: &HttpRequest) -> bool {
    match req.method.to_ascii_uppercase().as_str() {
        "GET" | "HEAD" => true,
        "POST" => {
            let graphql = Url::parse(&req.url).map(|u| u.path().trim_end_matches('/').ends_with("/graphql")).unwrap_or(false);
            graphql
                && req
                    .body
                    .as_deref()
                    .and_then(|b| serde_json::from_str::<serde_json::Value>(b).ok())
                    .and_then(|v| v.get("query").and_then(|q| q.as_str()).map(graphql_only_queries))
                    .unwrap_or(false)
        }
        _ => false,
    }
}

/// The GraphQL document's operations are all queries (named `query …` or the anonymous `{ … }`),
/// and there is at least one; fragments may sit beside them. `mutation`, `subscription`, anything
/// unknown at the top level, or a document that does not even tokenize, is not.
fn graphql_only_queries(doc: &str) -> bool {
    let c: Vec<char> = doc.chars().collect();
    let mut i = 0;
    // open brackets ('{', '(', '['); a definition starts only when none is open
    let mut open: Vec<char> = Vec::new();
    // between definitions (the previous one's selection set just closed, or the start)
    let mut at_start = true;
    let mut queries = 0;
    while i < c.len() {
        let ch = c[i];
        if ch == '#' {
            while i < c.len() && c[i] != '\n' && c[i] != '\r' {
                i += 1;
            }
            continue;
        }
        if ch == '"' {
            if c.get(i + 1) == Some(&'"') && c.get(i + 2) == Some(&'"') {
                i += 3;
                let triple = |at: usize| c.get(at) == Some(&'"') && c.get(at + 1) == Some(&'"') && c.get(at + 2) == Some(&'"');
                loop {
                    if i >= c.len() {
                        return false;
                    }
                    if c[i] == '\\' && triple(i + 1) {
                        i += 4;
                    } else if triple(i) {
                        i += 3;
                        break;
                    } else {
                        i += 1;
                    }
                }
            } else {
                i += 1;
                loop {
                    match c.get(i) {
                        None | Some('\n') | Some('\r') => return false,
                        Some('\\') => i += 2,
                        Some('"') => {
                            i += 1;
                            break;
                        }
                        _ => i += 1,
                    }
                }
            }
            continue;
        }
        match ch {
            '{' | '(' | '[' => {
                if open.is_empty() && at_start {
                    if ch != '{' {
                        return false;
                    }
                    // the anonymous query shorthand
                    queries += 1;
                    at_start = false;
                }
                open.push(ch);
            }
            '}' | ')' | ']' => {
                let want = match ch {
                    '}' => '{',
                    ')' => '(',
                    _ => '[',
                };
                if open.pop() != Some(want) {
                    return false;
                }
                if open.is_empty() && ch == '}' {
                    at_start = true;
                }
            }
            _ if ch.is_ascii_alphabetic() || ch == '_' => {
                let s = i;
                while i < c.len() && (c[i].is_ascii_alphanumeric() || c[i] == '_') {
                    i += 1;
                }
                if open.is_empty() && at_start {
                    match c[s..i].iter().collect::<String>().as_str() {
                        "query" => queries += 1,
                        "fragment" => {}
                        _ => return false,
                    }
                    at_start = false;
                }
                continue;
            }
            _ => {}
        }
        i += 1;
    }
    queries > 0 && open.is_empty() && at_start
}

thread_local! {
    /// set by the resolver or the connector when this thread's attempt failed before a connection
    /// existed; thread-local because ureq resolves and connects on the calling thread, so it never
    /// mixes requests up
    static UNSENT: Cell<bool> = const { Cell::new(false) };
}

fn note_unsent<T>(r: Result<T, ureq::Error>) -> Result<T, ureq::Error> {
    if r.is_err() {
        UNSENT.with(|f| f.set(true));
    }
    r
}

/// The default connector chain, noting a failure to connect (proof nothing was written).
#[derive(Debug)]
struct NoteConnectFailure(DefaultConnector);

impl Connector<()> for NoteConnectFailure {
    type Out = Box<dyn Transport>;
    fn connect(&self, details: &ConnectionDetails, chained: Option<()>) -> Result<Option<Self::Out>, ureq::Error> {
        note_unsent(self.0.connect(details, chained))
    }
}

/// A resolver noting a failed lookup. ureq looks the name up before it takes a connection from the
/// pool or makes one (`run.rs`: resolve, then `pool.connect`), so a failed lookup is always unsent.
#[derive(Debug)]
struct NoteLookupFailure<R: Resolver>(R);

impl<R: Resolver> Resolver for NoteLookupFailure<R> {
    fn resolve(&self, uri: &ureq::http::Uri, config: &ureq::config::Config, timeout: NextTimeout) -> Result<ResolvedSocketAddrs, ureq::Error> {
        note_unsent(self.0.resolve(uri, config, timeout))
    }
}

/// `proxy`: where its connections go (None = straight; it never falls back to the proxy variables
/// itself — proxy.rs has already read them)
fn build_agent(resolver: impl Resolver, proxy: Option<ureq::Proxy>) -> ureq::Agent {
    // GitHub#824: gzip asked for here, inflated in `attempt` (ureq's own inflating is not built in)
    let config = ureq::Agent::config_builder().http_status_as_error(false).max_redirects(0).proxy(proxy).accept_encoding("gzip").build();
    ureq::Agent::with_parts(config, NoteConnectFailure(DefaultConnector::default()), NoteLookupFailure(resolver))
}

type MakeAgent = Box<dyn Fn(Option<ureq::Proxy>) -> ureq::Agent + Send + Sync>;

/// One agent for the whole process at a time: its pool is what lets requests share connections.
/// GitHub#802: replaced by a new one (with an empty pool) when a try runs out of time.
/// GitHub#824: and when a request is to go another way (a proxy switched on, off or changed).
struct Pool {
    current: RwLock<(Option<ureq::Proxy>, Arc<ureq::Agent>)>,
    make: MakeAgent,
}

impl Pool {
    fn new(make: impl Fn(Option<ureq::Proxy>) -> ureq::Agent + Send + Sync + 'static) -> Pool {
        Pool { current: RwLock::new((None, Arc::new(make(None)))), make: Box::new(make) }
    }
    /// The agent for connections going through `proxy`: the current one, or a new one in its place.
    /// Requests still running on the old one keep it until they end.
    fn get(&self, proxy: &Option<ureq::Proxy>) -> Arc<ureq::Agent> {
        {
            let cur = self.current.read().unwrap_or_else(|e| e.into_inner());
            if &cur.0 == proxy {
                return cur.1.clone();
            }
        }
        let mut cur = self.current.write().unwrap_or_else(|e| e.into_inner());
        if &cur.0 != proxy {
            *cur = (proxy.clone(), Arc::new((self.make)(proxy.clone())));
        }
        cur.1.clone()
    }
    /// Put a new agent in place of `old` — only while `old` is still the current one, so that several
    /// tries timing out together replace it once. Requests still running on `old` keep it until they end;
    /// its idle connections go with it.
    fn renew(&self, old: &Arc<ureq::Agent>) {
        let mut cur = self.current.write().unwrap_or_else(|e| e.into_inner());
        if Arc::ptr_eq(&cur.1, old) {
            let proxy = cur.0.clone();
            cur.1 = Arc::new((self.make)(proxy));
        }
    }
}

fn pool() -> &'static Pool {
    static POOL: OnceLock<Pool> = OnceLock::new();
    POOL.get_or_init(|| Pool::new(|p| build_agent(DefaultResolver::default(), p)))
}

/// GitHub#824: reads through, adding every byte read to the request's count as it comes (so a try cut
/// off halfway still counts what it got)
struct Counting<'a, R: Read>(R, &'a std::sync::atomic::AtomicU64);

impl<R: Read> Read for Counting<'_, R> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let n = self.0.read(buf)?;
        self.1.fetch_add(n as u64, std::sync::atomic::Ordering::SeqCst);
        Ok(n)
    }
}

/// At most `limit` bytes from `r`; None when there are more.
fn read_limited(r: impl Read, limit: u64) -> std::io::Result<Option<Vec<u8>>> {
    let mut v = Vec::new();
    r.take(limit.saturating_add(1)).read_to_end(&mut v)?;
    Ok(if v.len() as u64 > limit { None } else { Some(v) })
}

fn attempt<T>(a: &ureq::Agent, req: &HttpRequest, left: Duration, limit: u64, count: &std::sync::atomic::AtomicU64, finish: &dyn Fn(Option<Vec<u8>>) -> Result<T, String>) -> Result<Answer<T>, Broke> {
    let local = |message: String| Broke { phase: Phase::Connect, network: false, timed_out: false, message };
    let mut b = ureq::http::Request::builder().method(req.method.as_str()).uri(req.url.as_str());
    for (k, v) in &req.headers {
        b = b.header(k.as_str(), v.as_str());
    }
    UNSENT.with(|f| f.set(false));
    let res = match &req.body {
        Some(body) => {
            let r = b.body(body.clone()).map_err(|e| local(e.to_string()))?;
            a.run(a.configure_request(r).timeout_global(Some(left)).build())
        }
        None => {
            let r = b.body(()).map_err(|e| local(e.to_string()))?;
            a.run(a.configure_request(r).timeout_global(Some(left)).build())
        }
    };
    let mut res = res.map_err(|e| {
        let phase = if UNSENT.with(|f| f.get()) { Phase::Connect } else { Phase::BeforeHead };
        Broke { phase, network: is_network(&e), timed_out: matches!(e, ureq::Error::Timeout(_)), message: e.to_string() }
    })?;
    let status = res.status().as_u16();
    let headers: Vec<(String, String)> = res
        .headers()
        .iter()
        .filter_map(|(k, v)| v.to_str().ok().map(|v| (k.as_str().to_string(), v.to_string())))
        .collect();
    let gzip = headers.iter().any(|(k, v)| k.eq_ignore_ascii_case("content-encoding") && v.trim().eq_ignore_ascii_case("gzip"));
    // GitHub#824: the body is handed on inflated, so the encoding and the length of what came over the
    // line are no longer true of it
    let headers = if gzip { headers.into_iter().filter(|(k, _)| !k.eq_ignore_ascii_case("content-encoding") && !k.eq_ignore_ascii_case("content-length")).collect() } else { headers };
    let in_body = |e: ureq::Error| Broke { phase: Phase::InBody, network: is_network(&e), timed_out: matches!(e, ureq::Error::Timeout(_)), message: e.to_string() };
    let broken = |message: String| Broke { phase: Phase::InBody, network: false, timed_out: false, message };
    // as it came over the line (ureq's own limit lifted: ours is applied here)
    let raw = read_limited(Counting(res.body_mut().with_config().limit(u64::MAX).reader(), count), limit).map_err(|e| in_body(ureq::Error::from(e)))?;
    let body = match raw {
        Some(raw) if gzip && !raw.is_empty() => read_limited(flate2::read::MultiGzDecoder::new(&raw[..]), limit).map_err(|e| broken(e.to_string()))?,
        other => other,
    };
    let body = finish(body).map_err(broken)?;
    Ok((status, headers, body))
}

/// The connection was lost, refused, timed out or cut off — as opposed to a request ureq would
/// refuse again (bad address, body over the limit, …).
fn is_network(e: &ureq::Error) -> bool {
    matches!(
        e,
        ureq::Error::Io(_) | ureq::Error::Timeout(_) | ureq::Error::HostNotFound | ureq::Error::ConnectionFailed | ureq::Error::Protocol(_) | ureq::Error::Tls(_)
    ) || matches!(e, ureq::Error::Rustls(_))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn under_is_parsed_not_prefix_matched() {
        assert!(under("https://api.github.com", "https://api.github.com/graphql"));
        assert!(under("http://127.0.0.1:5000/api", "http://127.0.0.1:5000/api/repos/x"));
        assert!(!under("http://127.0.0.1:5000/api", "http://127.0.0.1:5000/apix"));
        assert!(!under("http://127.0.0.1:5000/api", "http://127.0.0.1:5001/api/x"));
        assert!(!under("https://api.github.com", "https://api.github.com.evil.example/x"));
        assert!(!under("https://api.github.com", "https://user@api.github.com/x"));
        assert!(!under("https://api.github.com", "http://api.github.com/x"));
        assert!(!under("https://api.github.com", "https://github.com/x"));
    }

    /// GitHub#261: GitHub answers a HEAD with the length of the body it did not send (measured:
    /// `content-length: 2089761` on a board's item page). The answer must come back at once,
    /// headers intact — not wait for 2 MB that never arrive — and a 304 the same way. (ureq
    /// already knows neither has a body; this pins it for the change check.)
    #[test]
    fn head_with_a_content_length_and_no_body_returns_at_once() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        // answers the n-th request (on whichever connection it arrives: GitHub#364 reuses them) with
        // the n-th status; the connection stays open, as a keep-alive server's would
        let next = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let server = std::thread::spawn(move || {
            for s in listener.incoming() {
                let Ok(mut s) = s else { return };
                let next = next.clone();
                std::thread::spawn(move || loop {
                    let mut buf = [0u8; 4096];
                    if s.read(&mut buf).unwrap_or(0) == 0 {
                        return;
                    }
                    let status = ["200 OK", "304 Not Modified"][next.fetch_add(1, std::sync::atomic::Ordering::SeqCst).min(1)];
                    let head = format!(
                        "HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: 2089761\r\netag: \"abc\"\r\nlink: <http://127.0.0.1:{port}/next>; rel=\"next\"\r\n\r\n"
                    );
                    s.write_all(head.as_bytes()).unwrap();
                });
            }
        });
        for want in [200u16, 304] {
            let t = std::time::Instant::now();
            let r = send_with(&HttpRequest { method: "HEAD".into(), url: format!("http://127.0.0.1:{port}/x"), headers: vec![], body: None }, &Policy::default()).unwrap();
            assert!(t.elapsed() < Duration::from_secs(3), "HEAD waited {:?} for a body", t.elapsed());
            assert_eq!(r.status, want);
            assert_eq!(r.body, "");
            assert!(r.headers.iter().any(|(k, v)| k.eq_ignore_ascii_case("etag") && v == "\"abc\""));
        }
        drop(server);
    }

    // ---- GitHub#364: one pool, and the retry rule — every case against a real local socket ----

    use std::io::{BufRead, BufReader, Write as _};
    use std::net::{TcpListener, TcpStream};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};

    /// What the fake server does with the n-th request it reads (any connection). Past the list: answer 200.
    #[derive(Clone, Copy, Debug)]
    enum Act {
        /// a complete answer with this status (body `ok<n>`, none for 304), connection kept open
        Answer(u16),
        /// read the request, then close without a byte of answer (②)
        Close,
        /// 200 declaring 1000 bytes, send 500, close (③)
        CutLength,
        /// 200 chunked, one chunk, close before the last chunk (③)
        CutChunked,
        /// read the request, never answer
        Hang,
        /// GitHub#802: 200 declaring 1000 bytes, send 500, then nothing more (the connection stays open)
        Stall,
        /// GitHub#802: a complete 200, this many ms after reading the request
        Late(u64),
    }

    struct Fake {
        port: u16,
        conns: Arc<AtomicUsize>,
        /// "METHOD path" of every request read in full, in order
        reqs: Arc<Mutex<Vec<String>>>,
    }

    impl Fake {
        fn url(&self, path: &str) -> String {
            format!("http://127.0.0.1:{}{path}", self.port)
        }
        fn conns(&self) -> usize {
            self.conns.load(Ordering::SeqCst)
        }
        fn reqs(&self) -> Vec<String> {
            self.reqs.lock().unwrap().clone()
        }
    }

    fn fake(acts: Vec<Act>) -> Fake {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let conns = Arc::new(AtomicUsize::new(0));
        let reqs = Arc::new(Mutex::new(Vec::new()));
        let (c, r) = (conns.clone(), reqs.clone());
        std::thread::spawn(move || {
            for s in listener.incoming() {
                let Ok(s) = s else { return };
                c.fetch_add(1, Ordering::SeqCst);
                let (r, acts) = (r.clone(), acts.clone());
                std::thread::spawn(move || serve(s, &r, &acts));
            }
        });
        Fake { port, conns, reqs }
    }

    fn serve(s: TcpStream, reqs: &Mutex<Vec<String>>, acts: &[Act]) {
        let mut w = s.try_clone().unwrap();
        let mut rd = BufReader::new(s);
        loop {
            let mut line = String::new();
            if rd.read_line(&mut line).unwrap_or(0) == 0 {
                return;
            }
            let mut len = 0usize;
            loop {
                let mut h = String::new();
                if rd.read_line(&mut h).unwrap_or(0) == 0 {
                    return;
                }
                if h == "\r\n" {
                    break;
                }
                if let Some(v) = h.to_ascii_lowercase().strip_prefix("content-length:") {
                    len = v.trim().parse().unwrap();
                }
            }
            let mut body = vec![0u8; len];
            if rd.read_exact(&mut body).is_err() {
                return;
            }
            let n = {
                let mut g = reqs.lock().unwrap();
                let mut it = line.split_whitespace();
                g.push(format!("{} {}", it.next().unwrap_or(""), it.next().unwrap_or("")));
                g.len() - 1
            };
            match acts.get(n).copied().unwrap_or(Act::Answer(200)) {
                Act::Answer(st) => {
                    let b = if st == 304 { String::new() } else { format!("ok{n}") };
                    let _ = write!(w, "HTTP/1.1 {st} X\r\ncontent-length: {}\r\netag: \"e\"\r\n\r\n{b}", b.len());
                }
                Act::Close => return,
                Act::CutLength => {
                    let _ = write!(w, "HTTP/1.1 200 OK\r\ncontent-length: 1000\r\n\r\n{}", "x".repeat(500));
                    return;
                }
                Act::CutChunked => {
                    let _ = write!(w, "HTTP/1.1 200 OK\r\ntransfer-encoding: chunked\r\n\r\n5\r\nhello\r\n");
                    return;
                }
                Act::Hang => {
                    std::thread::sleep(Duration::from_secs(90));
                    return;
                }
                Act::Stall => {
                    let _ = write!(w, "HTTP/1.1 200 OK\r\ncontent-length: 1000\r\n\r\n{}", "x".repeat(500));
                    let _ = w.flush();
                    std::thread::sleep(Duration::from_secs(90));
                    return;
                }
                Act::Late(ms) => {
                    std::thread::sleep(Duration::from_millis(ms));
                    let b = format!("ok{n}");
                    let _ = write!(w, "HTTP/1.1 200 OK\r\ncontent-length: {}\r\n\r\n{b}", b.len());
                }
            }
        }
    }

    /// A port that takes the TCP connection, reads the TLS ClientHello and hangs up: the handshake breaks (①).
    fn handshake_breaker() -> (u16, Arc<AtomicUsize>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let conns = Arc::new(AtomicUsize::new(0));
        let c = conns.clone();
        std::thread::spawn(move || {
            for s in listener.incoming() {
                let Ok(mut s) = s else { return };
                c.fetch_add(1, Ordering::SeqCst);
                let mut buf = [0u8; 4096];
                let _ = s.read(&mut buf);
                drop(s);
            }
        });
        (port, conns)
    }

    /// the default rule with short waits (the count and the budget are the real ones)
    fn quick() -> Policy {
        Policy { budget: Duration::from_secs(30), delays: vec![Duration::from_millis(10); 4], read_attempt: Some(READ_ATTEMPT) }
    }

    /// a pool whose agents look names up through `FlakyLookup` (one shared count of lookups)
    fn flaky_pool(fail: usize, calls: &Arc<AtomicUsize>) -> Pool {
        let calls = calls.clone();
        Pool::new(move |p| build_agent(FlakyLookup { fail, calls: calls.clone() }, p))
    }

    fn req(method: &str, url: String, body: Option<&str>) -> HttpRequest {
        HttpRequest { method: method.into(), url, headers: vec![("Content-Type".into(), "application/json".into())], body: body.map(str::to_string) }
    }

    const MUTATION: &str = r#"{"query":"mutation CavilSetStatus($projectId: ID!) { updateProjectV2ItemFieldValue(input: {projectId: $projectId}) { clientMutationId } }","variables":{}}"#;
    const QUERY: &str = r#"{"query":"query CavilViewer { viewer { login } }","variables":{}}"#;

    #[test]
    fn requests_share_one_connection() {
        let f = fake(vec![]);
        for _ in 0..2 {
            assert_eq!(send_with(&req("GET", f.url("/a"), None), &quick()).unwrap().status, 200);
        }
        assert_eq!(f.reqs().len(), 2, "both requests reached the server");
        assert_eq!(f.conns(), 1, "the second request reused the first connection");
    }

    #[test]
    fn a_delete_with_a_body_sends_the_body() {
        // GitHub#711: "remove assignees" is DELETE + JSON body; the body must reach GitHub (ureq's typed
        // builder would refuse one on DELETE — this path must keep sending it)
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let got = Arc::new(Mutex::new(None::<(String, String, String)>));
        let g = got.clone();
        std::thread::spawn(move || {
            let Ok((s, _)) = listener.accept() else { return };
            let mut w = s.try_clone().unwrap();
            let mut rd = BufReader::new(s);
            let mut line = String::new();
            rd.read_line(&mut line).unwrap();
            let (mut len, mut ctype) = (0usize, String::new());
            loop {
                let mut h = String::new();
                rd.read_line(&mut h).unwrap();
                if h == "\r\n" {
                    break;
                }
                let lower = h.to_ascii_lowercase();
                if let Some(v) = lower.strip_prefix("content-length:") {
                    len = v.trim().parse().unwrap();
                }
                if let Some(v) = lower.strip_prefix("content-type:") {
                    ctype = v.trim().to_string();
                }
            }
            let mut body = vec![0u8; len];
            rd.read_exact(&mut body).unwrap();
            *g.lock().unwrap() = Some((line.trim().to_string(), ctype, String::from_utf8(body).unwrap()));
            let _ = write!(w, "HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\n{{}}");
        });
        let sent = r#"{"assignees":["alice"]}"#;
        let r = send_with(&req("DELETE", format!("http://127.0.0.1:{port}/api/repos/o/r/issues/1/assignees"), Some(sent)), &quick()).unwrap();
        assert_eq!((r.status, r.body.as_str()), (200, "{}"));
        let (line, ctype, body) = got.lock().unwrap().clone().expect("the server read the request");
        assert_eq!(line, "DELETE /api/repos/o/r/issues/1/assignees HTTP/1.1");
        assert_eq!(ctype, "application/json");
        assert_eq!(body, sent);
    }

    #[test]
    fn a_broken_handshake_is_retried_even_for_a_write() {
        let (port, conns) = handshake_breaker();
        let e = send_with(&req("POST", format!("https://127.0.0.1:{port}/api/repos/o/r/issues"), Some("{}")), &quick()).unwrap_err();
        assert_eq!(conns.load(Ordering::SeqCst), 5, "first try + 4 retries, each a new connection: {e}");
        assert!(e.ends_with("（已自动重试 4 次）"), "{e}");
    }

    #[test]
    fn a_read_cut_before_the_answer_is_sent_again() {
        let f = fake(vec![Act::Close, Act::Close, Act::Answer(200)]);
        let r = send_with(&req("GET", f.url("/api/repos/o/r/issues"), None), &quick()).unwrap();
        assert_eq!((r.status, r.body.as_str()), (200, "ok2"));
        assert_eq!(f.reqs().len(), 3, "{:?}", f.reqs());
    }

    #[test]
    fn a_write_cut_before_the_answer_is_not_sent_again() {
        for (method, path, body) in [("POST", "/api/repos/o/r/issues", "{}"), ("PATCH", "/api/repos/o/r/issues/1", "{}"), ("DELETE", "/api/repos/o/r/issues/1/labels/x", ""), ("POST", "/api/graphql", MUTATION)] {
            let f = fake(vec![Act::Close]);
            let e = send_with(&req(method, f.url(path), Some(body)), &quick()).unwrap_err();
            assert_eq!(f.reqs(), vec![format!("{method} {path}")], "reached the server exactly once");
            assert!(!e.contains("已自动重试"), "{method} {path}: {e}");
        }
    }

    #[test]
    fn a_read_whose_body_is_cut_off_is_read_again_in_full() {
        for cut in [Act::CutLength, Act::CutChunked] {
            let f = fake(vec![cut, Act::Answer(200)]);
            let r = send_with(&req("GET", f.url("/api/x"), None), &quick()).unwrap();
            assert_eq!(r.body, "ok1", "{cut:?}: only the second, whole answer is handed back");
            assert_eq!(f.reqs().len(), 2, "{cut:?}");
        }
    }

    #[test]
    fn a_write_whose_body_is_cut_off_is_not_sent_again() {
        for cut in [Act::CutLength, Act::CutChunked] {
            for (path, body) in [("/api/repos/o/r/issues", "{}"), ("/api/graphql", MUTATION)] {
                let f = fake(vec![cut]);
                let e = send_with(&req("POST", f.url(path), Some(body)), &quick()).unwrap_err();
                assert_eq!(f.reqs().len(), 1, "{cut:?} {path}: {e}");
                assert!(!e.contains("已自动重试"), "{e}");
            }
        }
    }

    #[test]
    fn a_graphql_query_is_a_read_and_an_unreadable_body_is_a_write() {
        let f = fake(vec![Act::Close, Act::Answer(200)]);
        assert_eq!(send_with(&req("POST", f.url("/api/graphql"), Some(QUERY)), &quick()).unwrap().status, 200);
        assert_eq!(f.reqs().len(), 2);
        for body in ["not json", r#"{"query": 1}"#, r#"[{"query":"query A { a }"}]"#] {
            let f = fake(vec![Act::Close]);
            assert!(send_with(&req("POST", f.url("/api/graphql"), Some(body)), &quick()).is_err());
            assert_eq!(f.reqs().len(), 1, "{body}");
        }
        // a query-shaped body sent anywhere but the GraphQL endpoint is still a write
        let f = fake(vec![Act::Close]);
        assert!(send_with(&req("POST", f.url("/api/markdown"), Some(QUERY)), &quick()).is_err());
        assert_eq!(f.reqs().len(), 1);
    }

    #[test]
    fn a_complete_answer_is_returned_as_it_is_whatever_its_status() {
        for (method, st) in [("GET", 500u16), ("GET", 502), ("GET", 304), ("GET", 401), ("POST", 500)] {
            let f = fake(vec![Act::Answer(st)]);
            let r = send_with(&req(method, f.url("/api/x"), if method == "POST" { Some("{}") } else { None }), &quick()).unwrap();
            assert_eq!(r.status, st);
            assert_eq!(f.reqs().len(), 1, "{method} {st}");
        }
    }

    /// The system resolver, except that its first `fail` lookups fail the way a temporary DNS
    /// failure does (`EAI_AGAIN` comes back from ureq as `Io`, not `HostNotFound`).
    #[derive(Debug)]
    struct FlakyLookup {
        fail: usize,
        calls: Arc<AtomicUsize>,
    }

    impl Resolver for FlakyLookup {
        fn resolve(&self, uri: &ureq::http::Uri, config: &ureq::config::Config, timeout: NextTimeout) -> Result<ResolvedSocketAddrs, ureq::Error> {
            if self.calls.fetch_add(1, Ordering::SeqCst) < self.fail {
                return Err(ureq::Error::Io(std::io::Error::other("failed to lookup address information: Temporary failure in name resolution")));
            }
            DefaultResolver::default().resolve(uri, config, timeout)
        }
    }

    #[test]
    fn a_failed_lookup_is_retried_even_for_a_write() {
        for method in ["POST", "PATCH", "DELETE", "GET"] {
            let f = fake(vec![]);
            let calls = Arc::new(AtomicUsize::new(0));
            let a = flaky_pool(1, &calls);
            let r = send_on(&a, &req(method, f.url("/api/repos/o/r/issues"), Some("{}")), &quick()).unwrap();
            assert_eq!(r.status, 200, "{method}");
            assert_eq!(calls.load(Ordering::SeqCst), 2, "{method}: looked up again");
            assert_eq!(f.reqs(), vec![format!("{method} /api/repos/o/r/issues")], "{method}: reached the server exactly once");
        }
        // every lookup failing: a write is still tried the full five times, and says so
        let f = fake(vec![]);
        let calls = Arc::new(AtomicUsize::new(0));
        let a = flaky_pool(usize::MAX, &calls);
        let e = send_on(&a, &req("POST", f.url("/x"), Some("{}")), &quick()).unwrap_err();
        assert_eq!(calls.load(Ordering::SeqCst), 5);
        assert!(f.reqs().is_empty());
        assert!(e.ends_with("（已自动重试 4 次）"), "{e}");
    }

    #[test]
    fn a_lookup_failure_does_not_leak_into_the_next_request() {
        // one agent: a failed lookup on one request, then a write cut after it was sent
        let f = fake(vec![Act::Close]);
        let calls = Arc::new(AtomicUsize::new(0));
        let a = flaky_pool(1, &calls);
        assert!(send_on(&a, &req("POST", f.url("/w"), Some("{}")), &Policy { budget: Duration::from_secs(5), delays: vec![], read_attempt: None }).is_err());
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert!(f.reqs().is_empty(), "no retry allowed: nothing sent");
        assert!(send_on(&a, &req("POST", f.url("/w"), Some("{}")), &quick()).is_err());
        assert_eq!(f.reqs(), vec!["POST /w".to_string()], "the cut write is not sent again");
    }

    #[test]
    fn a_failure_on_a_pooled_connection_never_counts_as_unsent() {
        // the first answer leaves the connection in the pool; the write then goes out on it and is cut
        let f = fake(vec![Act::Answer(200), Act::Close]);
        send_with(&req("GET", f.url("/a"), None), &quick()).unwrap();
        assert!(send_with(&req("POST", f.url("/api/repos/o/r/issues"), Some("{}")), &quick()).is_err());
        assert_eq!(f.conns(), 1, "the write went out on the pooled connection");
        assert_eq!(f.reqs(), vec!["GET /a".to_string(), "POST /api/repos/o/r/issues".to_string()]);
    }

    #[test]
    fn a_failed_connect_elsewhere_does_not_make_a_write_look_unsent() {
        // port 1: nobody listens there and no test can take it (a freed port could be taken by the fake below)
        let closed = 1u16;
        let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let st = stop.clone();
        let noise = std::thread::spawn(move || {
            let mut n = 0;
            while !st.load(Ordering::SeqCst) {
                let _ = send_with(&req("POST", format!("http://127.0.0.1:{closed}/x"), Some("{}")), &Policy { budget: Duration::from_secs(5), delays: vec![], read_attempt: None });
                n += 1;
            }
            n
        });
        let f = fake(vec![Act::Close; 20]);
        for i in 0..20 {
            assert!(send_with(&req("POST", f.url(&format!("/w{i}")), Some("{}")), &quick()).is_err());
        }
        stop.store(true, Ordering::SeqCst);
        assert!(noise.join().unwrap() > 0, "the failing connects really ran alongside");
        assert_eq!(f.reqs().len(), 20, "every write reached the server exactly once");
    }

    #[test]
    fn a_write_that_gets_no_answer_uses_the_whole_budget_once() {
        // no limit of its own for a write's try (GitHub#802 caps reads only): it waits out the budget, sent once
        let f = fake(vec![Act::Hang; 5]);
        let t = Instant::now();
        let e = send_on(&own_pool(), &req("POST", f.url("/api/repos/o/r/issues"), Some("{}")), &short(2000, 500)).unwrap_err();
        let took = t.elapsed();
        assert!(took >= Duration::from_millis(1900) && took < Duration::from_millis(2600), "took {took:?}");
        assert_eq!(f.reqs().len(), 1);
        assert!(e.contains("timeout") && !e.contains("已自动重试"), "{e}");
    }

    // ---- GitHub#802: one read's try has a limit of its own; past it, a new connection ----
    // (scaled down: a 2-3 s budget and a 1 s limit stand for the real 30 s and 15 s)

    /// a budget, a read's limit (ms) and short waits
    fn short(budget_ms: u64, read_ms: u64) -> Policy {
        Policy { budget: Duration::from_millis(budget_ms), delays: vec![Duration::from_millis(10); 4], read_attempt: Some(Duration::from_millis(read_ms)) }
    }

    fn own_pool() -> Pool {
        Pool::new(|p| build_agent(DefaultResolver::default(), p))
    }

    #[test]
    fn a_read_stuck_on_a_pooled_connection_is_sent_again_on_a_new_one_at_the_limit() {
        let f = fake(vec![Act::Answer(200), Act::Hang, Act::Answer(200)]);
        let p = own_pool();
        send_on(&p, &req("GET", f.url("/a"), None), &short(3000, 1000)).unwrap();
        assert_eq!(f.conns(), 1);
        let t = Instant::now();
        let r = send_on(&p, &req("GET", f.url("/b"), None), &short(3000, 1000)).unwrap();
        let took = t.elapsed();
        assert_eq!(r.body, "ok2", "the answer of the second try");
        assert!(took >= Duration::from_millis(950) && took < Duration::from_millis(1800), "gave up at the limit, not the budget: {took:?}");
        assert_eq!(f.reqs(), vec!["GET /a", "GET /b", "GET /b"]);
        assert_eq!(f.conns(), 2, "the second try came on a new connection");
    }

    #[test]
    fn a_read_whose_body_stops_coming_is_sent_again_on_a_new_connection_at_the_limit() {
        let f = fake(vec![Act::Stall, Act::Answer(200)]);
        let p = own_pool();
        let t = Instant::now();
        let r = send_on(&p, &req("GET", f.url("/api/x"), None), &short(3000, 1000)).unwrap();
        let took = t.elapsed();
        assert_eq!(r.body, "ok1", "only the second, whole answer is handed back");
        assert!(took >= Duration::from_millis(950) && took < Duration::from_millis(1800), "{took:?}");
        assert_eq!(f.reqs().len(), 2);
        assert_eq!(f.conns(), 2);
    }

    /// The system resolver after a pause on its first lookup (a name lookup or connect that takes long).
    #[derive(Debug)]
    struct SlowLookup(Arc<AtomicUsize>);

    impl Resolver for SlowLookup {
        fn resolve(&self, uri: &ureq::http::Uri, config: &ureq::config::Config, timeout: NextTimeout) -> Result<ResolvedSocketAddrs, ureq::Error> {
            if self.0.fetch_add(1, Ordering::SeqCst) == 0 {
                std::thread::sleep(Duration::from_millis(700));
            }
            DefaultResolver::default().resolve(uri, config, timeout)
        }
    }

    #[test]
    fn a_slow_start_counts_against_the_same_limit_and_the_second_try_gets_the_rest() {
        // try 1: 0.7 s looking up, then no answer — it still ends at the 1 s limit; try 2 gets the ~1 s left and is answered
        let f = fake(vec![Act::Hang, Act::Late(600)]);
        let calls = Arc::new(AtomicUsize::new(0));
        let c = calls.clone();
        let p = Pool::new(move |p| build_agent(SlowLookup(c.clone()), p));
        let t = Instant::now();
        let r = send_on(&p, &req("GET", f.url("/api/x"), None), &short(2000, 1000)).unwrap();
        let took = t.elapsed();
        assert_eq!(r.body, "ok1");
        assert!(took >= Duration::from_millis(1550) && took < Duration::from_millis(2000), "{took:?}");
        assert_eq!(f.reqs().len(), 2);
        assert_eq!(calls.load(Ordering::SeqCst), 2, "the second try looked the name up again, on a new agent");
    }

    #[test]
    fn a_read_that_never_gets_an_answer_stops_within_the_budget() {
        // 2 s budget, 1 s limit: two tries (the second gets what is left), then the error says so
        let f = fake(vec![Act::Hang; 5]);
        let t = Instant::now();
        let e = send_on(&own_pool(), &req("GET", f.url("/api/x"), None), &short(2000, 1000)).unwrap_err();
        let took = t.elapsed();
        assert!(took >= Duration::from_millis(1900) && took < Duration::from_millis(2600), "took {took:?}");
        assert_eq!(f.reqs().len(), 2);
        assert_eq!(f.conns(), 2);
        assert!(e.ends_with("（已自动重试 1 次）"), "{e}");
    }

    #[test]
    fn a_slow_answer_within_the_limit_is_taken_as_it_is() {
        let f = fake(vec![Act::Late(600)]);
        let r = send_on(&own_pool(), &req("GET", f.url("/api/x"), None), &short(3000, 1000)).unwrap();
        assert_eq!(r.body, "ok0");
        assert_eq!(f.reqs().len(), 1);
    }

    #[test]
    fn a_new_pool_after_a_timeout_leaves_a_request_already_running_alone() {
        // a write is answered late on the old pool while a read times out and renews it
        let f = fake(vec![Act::Answer(200), Act::Hang, Act::Answer(200)]);
        let p = Arc::new(own_pool());
        send_on(&p, &req("GET", f.url("/warm"), None), &short(3000, 1000)).unwrap();
        let old = p.get(&None);
        let slow = fake(vec![Act::Late(1500)]);
        let (p2, url) = (p.clone(), slow.url("/api/repos/o/r/issues"));
        let write = std::thread::spawn(move || send_on(&p2, &req("POST", url, Some("{}")), &short(3000, 1000)));
        let r = send_on(&p, &req("GET", f.url("/b"), None), &short(3000, 1000)).unwrap();
        assert_eq!(r.body, "ok2");
        assert!(!Arc::ptr_eq(&old, &p.get(&None)), "the pool was renewed");
        let w = write.join().unwrap().unwrap();
        assert_eq!((w.status, w.body.as_str()), (200, "ok0"), "the write on the old pool still got its answer");
        assert_eq!(slow.reqs().len(), 1);
        // a later request goes out on the new pool: it reuses the connection the retry made there
        let before = f.conns();
        assert_eq!(send_on(&p, &req("GET", f.url("/c"), None), &short(3000, 1000)).unwrap().body, "ok3");
        assert_eq!(f.conns(), before);
        assert_eq!(f.conns(), 2, "the warm-up connection, then the retry's");
    }

    #[test]
    fn the_default_limits_are_the_designed_ones() {
        let d = Policy::default();
        assert_eq!((d.budget, d.read_attempt), (Duration::from_secs(30), Some(Duration::from_secs(15))));
        assert_eq!(bytes_policy().read_attempt, None, "an image's try is not capped");
        assert_eq!(bytes_policy().budget, d.budget);
    }

    #[test]
    fn too_little_time_for_the_next_wait_stops_with_the_tries_made() {
        // 1 s with the real waits (0.2 / 0.5 / 1 / 2 s): the third wait no longer fits
        let (port, conns) = handshake_breaker();
        let t = Instant::now();
        let e = send_with(&req("GET", format!("https://127.0.0.1:{port}/api/x"), None), &Policy { budget: Duration::from_secs(1), ..Policy::default() }).unwrap_err();
        assert!(t.elapsed() < Duration::from_millis(1500), "took {:?}", t.elapsed());
        let n = conns.load(Ordering::SeqCst);
        assert!((2..5).contains(&n), "{n} connections");
        assert!(e.ends_with(&format!("（已自动重试 {} 次）", n - 1)), "{n}: {e}");
    }

    #[test]
    fn only_documents_of_queries_count_as_reads() {
        for doc in [
            "query A { viewer { login } }",
            "{ viewer { login } }",
            "query A($x: Int = 3, $o: In = {a: [1, 2]}) @dir(if: true) { a(x: $x) { ...P } }\nfragment P on T { b }",
            "fragment P on T { b }\nquery A { ...P }",
            "# mutation in a comment\nquery A { a(s: \"mutation { }\") }",
            "query A { a(s: \"\"\"block \\\"\"\" mutation {\"\"\") }",
            "query A { a } query B { b }",
        ] {
            assert!(graphql_only_queries(doc), "{doc}");
        }
        for doc in [
            "mutation M { a }",
            "subscription S { a }",
            "query A { a } mutation M { b }",
            "fragment P on T { b }",
            "",
            "   ",
            "query A { a",
            "query A { a } }",
            "query A { a(s: \"open) }",
            "schema { query: Q }",
            "(x) { a }",
        ] {
            assert!(!graphql_only_queries(doc), "{doc}");
        }
    }

    // ---- GitHub#649: the retry loop on a clock the test moves by hand ----

    /// time only moves when an attempt says how long it took or the loop waits
    struct HandClock(std::sync::Mutex<Duration>, std::sync::Mutex<Vec<Duration>>);

    impl HandClock {
        fn new() -> HandClock {
            HandClock(std::sync::Mutex::new(Duration::ZERO), std::sync::Mutex::new(vec![]))
        }
        fn pass(&self, d: Duration) {
            *self.0.lock().unwrap() += d;
        }
        fn waits(&self) -> Vec<u64> {
            self.1.lock().unwrap().iter().map(|d| d.as_millis() as u64).collect()
        }
    }

    impl RetryClock for HandClock {
        fn start(&self) -> RetryStart {
            RetryStart { real: Instant::now(), waited: *self.0.lock().unwrap() }
        }
        fn elapsed(&self, start: &RetryStart) -> Duration {
            self.0.lock().unwrap().saturating_sub(start.waited)
        }
        fn wait(&self, d: Duration) {
            self.pass(d);
            self.1.lock().unwrap().push(d);
        }
    }

    fn broke(phase: Phase) -> Broke {
        Broke { phase, network: true, timed_out: false, message: "reset".into() }
    }

    /// Runs the loop against made-up attempts: each takes `took[i]` ms and fails in `how[i]`.
    fn run(budget_ms: u64, read: bool, took: &[u64], how: &[Phase]) -> (Result<(), String>, usize, Vec<u64>) {
        let clock = HandClock::new();
        let policy = Policy { budget: Duration::from_millis(budget_ms), ..Policy::default() };
        let mut n = 0usize;
        let r = retry_loop(&policy, read, &clock, &mut |_left| {
            let i = n;
            n += 1;
            clock.pass(Duration::from_millis(took[i.min(took.len() - 1)]));
            Err(broke(how[i.min(how.len() - 1)]))
        });
        (r, n, clock.waits())
    }

    #[test]
    fn a_read_try_gets_at_most_its_limit_and_a_write_try_all_that_is_left() {
        // GitHub#802, real numbers: 30 s budget, 15 s per read try, the first wait 0.2 s
        for (read, want) in [(true, vec![15_000u64, 14_800]), (false, vec![30_000])] {
            let clock = HandClock::new();
            let mut given = vec![];
            let r = retry_loop(&Policy { read_attempt: Some(READ_ATTEMPT), ..Policy::default() }, read, &clock, &mut |time| {
                given.push(time.as_millis() as u64);
                clock.pass(time);
                Err::<(), _>(Broke { phase: Phase::BeforeHead, network: true, timed_out: true, message: "timeout: global".into() })
            });
            assert_eq!(given, want, "read: {read}");
            assert!(r.is_err());
        }
        // no limit set: a read's first try gets the whole budget, as before
        let clock = HandClock::new();
        let mut given = vec![];
        let _ = retry_loop(&Policy { read_attempt: None, ..Policy::default() }, true, &clock, &mut |time| {
            given.push(time.as_millis() as u64);
            clock.pass(time);
            Err::<(), _>(broke(Phase::BeforeHead))
        });
        assert_eq!(given, vec![30_000]);
    }

    /// GitHub#807: where a request that got no answer broke, in the sync log's words: each try takes all
    /// the time it is given and fails in `phase` (timed out or not).
    fn ended(read: bool, cap_ms: Option<u64>, phase: Phase, timed_out: bool) -> (&'static str, bool) {
        let clock = HandClock::new();
        let policy = Policy { read_attempt: cap_ms.map(Duration::from_millis), ..Policy::default() };
        let e = retry_loop_detailed(&policy, read, &clock, &mut |time| {
            clock.pass(time);
            Err::<(), _>(Broke { phase, network: true, timed_out, message: "x".into() })
        })
        .unwrap_err();
        (e.phase_word(), e.timed_out)
    }

    #[test]
    fn where_a_request_broke_in_the_words_of_the_sync_log() {
        // each read try held to its own limit (1 s of the 30 s budget): the place it timed out
        assert_eq!(ended(true, Some(1000), Phase::Connect, true), ("connect", true));
        assert_eq!(ended(true, Some(1000), Phase::BeforeHead, true), ("head", true));
        assert_eq!(ended(true, Some(1000), Phase::InBody, true), ("body", true));
        // the real limits: the second try has only 14.8 s of the budget left, less than its 15 s — the whole request ran out
        assert_eq!(ended(true, Some(15_000), Phase::BeforeHead, true), ("whole", true));
        // a write's one try has the whole budget
        assert_eq!(ended(false, Some(15_000), Phase::BeforeHead, true), ("whole", true));
        // broken, not out of time: where it broke, whatever time was left
        assert_eq!(ended(true, Some(15_000), Phase::Connect, false), ("connect", false));
        assert_eq!(ended(true, Some(15_000), Phase::BeforeHead, false), ("head", false));
        assert_eq!(ended(false, None, Phase::InBody, false), ("body", false));
    }

    #[test]
    fn budget_edge_one_ms_short_equal_and_one_ms_over() {
        // try 1 fails after 100 ms, waits 200 ms, try 2 fails after 400 ms: 700 ms have passed and
        // the next wait is 500 ms. Left must be strictly more than the wait to go on.
        let (r, n, waits) = run(1199, true, &[100, 400], &[Phase::BeforeHead]);
        assert_eq!((n, waits), (2, vec![200]), "499 ms left < 500 ms wait: stop");
        assert!(r.unwrap_err().ends_with("（已自动重试 1 次）"));
        let (_, n, waits) = run(1200, true, &[100, 400], &[Phase::BeforeHead]);
        assert_eq!((n, waits), (2, vec![200]), "500 ms left = 500 ms wait: stop");
        let (r, n, waits) = run(1201, true, &[100, 400, 0], &[Phase::BeforeHead]);
        assert_eq!((n, waits), (3, vec![200, 500]), "501 ms left > 500 ms wait: wait and try a third time");
        assert!(r.unwrap_err().ends_with("（已自动重试 2 次）"));
    }

    #[test]
    fn a_budget_shorter_than_the_first_wait_never_retries() {
        let (r, n, waits) = run(150, true, &[10], &[Phase::Connect]);
        assert_eq!((n, waits.len()), (1, 0));
        assert!(!r.unwrap_err().contains("已自动重试"));
    }

    #[test]
    fn the_count_runs_out_before_a_long_budget() {
        let (r, n, waits) = run(60_000, true, &[1], &[Phase::Connect]);
        assert_eq!((n, waits), (5, vec![200, 500, 1000, 2000]));
        assert!(r.unwrap_err().ends_with("（已自动重试 4 次）"));
    }

    #[test]
    fn refused_and_cut_off_follow_the_retry_table() {
        // a write is tried again only when the connection never came up
        let (_, n, _) = run(30_000, false, &[1], &[Phase::Connect, Phase::BeforeHead]);
        assert_eq!(n, 2, "write: refused → again; then sent with no answer → stop");
        let (_, n, _) = run(30_000, false, &[1], &[Phase::InBody]);
        assert_eq!(n, 1, "write cut off mid-body: never again");
        let (_, n, _) = run(30_000, true, &[1], &[Phase::InBody]);
        assert_eq!(n, 5, "read cut off mid-body: again, up to the count");
    }

    #[test]
    fn the_virtual_clock_counts_waits_into_the_budget_without_sleeping() {
        let seen = std::sync::Arc::new(std::sync::Mutex::new(vec![]));
        let s2 = seen.clone();
        let clock = VirtualClock::new(Box::new(move |d| s2.lock().unwrap().push(d.as_millis() as u64)));
        // 1 s budget: 200 + 500 fit, then 1000 does not (well over 300 ms are already gone)
        let policy = Policy { budget: Duration::from_secs(1), ..Policy::default() };
        let t = Instant::now();
        let mut n = 0;
        let r: Result<(), String> = retry_loop(&policy, true, &clock, &mut |_| {
            n += 1;
            Err(broke(Phase::Connect))
        });
        assert!(t.elapsed() < Duration::from_millis(200), "slept: {:?}", t.elapsed());
        assert_eq!(*seen.lock().unwrap(), vec![200, 500]);
        assert_eq!(n, 3);
        assert!(r.unwrap_err().ends_with("（已自动重试 2 次）"));
    }

    #[test]
    fn the_application_uses_the_real_clock() {
        // nothing in this process installed another clock: requests sleep for real
        let c = retry_clock();
        let s = c.start();
        c.wait(Duration::from_millis(30));
        assert!(c.elapsed(&s) >= Duration::from_millis(30));
    }

    // ---- GitHub#824: proxies, and how much came over the line ----

    fn go(p: &Pool, r: &HttpRequest, policy: &Policy, route: Route) -> Result<(u16, Vec<(String, String)>, String, Net), SendError> {
        send_as(p, r, policy, route, TEXT_LIMIT, &text_body)
    }

    fn straight() -> Route {
        Route { proxy: None, via: Via::Direct }
    }

    /// copy both ways until either side closes
    fn pipe(a: TcpStream, b: TcpStream) {
        let (mut a2, mut b2) = (a.try_clone().unwrap(), b.try_clone().unwrap());
        let (mut a, mut b) = (a, b);
        std::thread::spawn(move || {
            let _ = std::io::copy(&mut a2, &mut b2);
            let _ = b2.shutdown(std::net::Shutdown::Write);
        });
        let _ = std::io::copy(&mut b, &mut a);
        let _ = a.shutdown(std::net::Shutdown::Write);
    }

    /// A proxy on this machine: (port, connections it took, the target each tunnel was asked for)
    struct FakeProxy {
        port: u16,
        conns: Arc<AtomicUsize>,
        targets: Arc<Mutex<Vec<String>>>,
    }

    /// An HTTP proxy that only tunnels (CONNECT host:port), as Clash's mixed port does for HTTPS.
    fn connect_proxy() -> FakeProxy {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let (conns, targets) = (Arc::new(AtomicUsize::new(0)), Arc::new(Mutex::new(Vec::new())));
        let (c, t) = (conns.clone(), targets.clone());
        std::thread::spawn(move || {
            for s in listener.incoming() {
                let Ok(s) = s else { return };
                c.fetch_add(1, Ordering::SeqCst);
                let t = t.clone();
                std::thread::spawn(move || {
                    let mut w = s.try_clone().unwrap();
                    let mut rd = BufReader::new(s);
                    let mut line = String::new();
                    rd.read_line(&mut line).unwrap();
                    loop {
                        let mut h = String::new();
                        if rd.read_line(&mut h).unwrap_or(0) == 0 || h == "\r\n" {
                            break;
                        }
                    }
                    let mut it = line.split_whitespace();
                    let (method, target) = (it.next().unwrap_or("").to_string(), it.next().unwrap_or("").to_string());
                    t.lock().unwrap().push(format!("{method} {target}"));
                    if method != "CONNECT" {
                        let _ = write!(w, "HTTP/1.1 405 X\r\ncontent-length: 0\r\n\r\n");
                        return;
                    }
                    let up = TcpStream::connect(&target).unwrap();
                    assert!(rd.buffer().is_empty());
                    write!(w, "HTTP/1.1 200 Connection established\r\n\r\n").unwrap();
                    pipe(rd.into_inner(), up);
                });
            }
        });
        FakeProxy { port, conns, targets }
    }

    /// A SOCKS5 proxy (no authentication).
    fn socks_proxy() -> FakeProxy {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let (conns, targets) = (Arc::new(AtomicUsize::new(0)), Arc::new(Mutex::new(Vec::new())));
        let (c, t) = (conns.clone(), targets.clone());
        std::thread::spawn(move || {
            for s in listener.incoming() {
                let Ok(mut s) = s else { return };
                c.fetch_add(1, Ordering::SeqCst);
                let t = t.clone();
                std::thread::spawn(move || {
                    let mut b = [0u8; 2];
                    s.read_exact(&mut b).unwrap();
                    let mut methods = vec![0u8; b[1] as usize];
                    s.read_exact(&mut methods).unwrap();
                    s.write_all(&[5, 0]).unwrap();
                    let mut h = [0u8; 4];
                    s.read_exact(&mut h).unwrap();
                    let host = match h[3] {
                        1 => {
                            let mut a = [0u8; 4];
                            s.read_exact(&mut a).unwrap();
                            std::net::Ipv4Addr::from(a).to_string()
                        }
                        3 => {
                            let mut n = [0u8; 1];
                            s.read_exact(&mut n).unwrap();
                            let mut d = vec![0u8; n[0] as usize];
                            s.read_exact(&mut d).unwrap();
                            String::from_utf8(d).unwrap()
                        }
                        other => panic!("address type {other}"),
                    };
                    let mut pb = [0u8; 2];
                    s.read_exact(&mut pb).unwrap();
                    let target = format!("{host}:{}", u16::from_be_bytes(pb));
                    t.lock().unwrap().push(target.clone());
                    let up = TcpStream::connect(&target).unwrap();
                    s.write_all(&[5, 0, 0, 1, 0, 0, 0, 0, 0, 0]).unwrap();
                    pipe(s, up);
                });
            }
        });
        FakeProxy { port, conns, targets }
    }

    fn through(p: &FakeProxy, scheme: &str, via: Via) -> Route {
        Route { proxy: Some(ureq::Proxy::new(&format!("{scheme}://127.0.0.1:{}", p.port)).unwrap()), via }
    }

    #[test]
    fn a_request_goes_through_an_http_proxy_by_connect() {
        let f = fake(vec![]);
        let px = connect_proxy();
        let (status, _, body, net) = go(&own_pool(), &req("GET", f.url("/api/x"), None), &quick(), through(&px, "http", Via::System)).unwrap();
        assert_eq!((status, body.as_str()), (200, "ok0"));
        assert_eq!(px.conns.load(Ordering::SeqCst), 1);
        assert_eq!(*px.targets.lock().unwrap(), vec![format!("CONNECT 127.0.0.1:{}", f.port)]);
        assert_eq!(f.reqs(), vec!["GET /api/x"]);
        assert_eq!(net, Net { via: Via::System, bytes: 3, sends: 1 });
    }

    #[test]
    fn a_request_goes_through_a_socks_proxy() {
        let f = fake(vec![]);
        let px = socks_proxy();
        let (status, _, body, net) = go(&own_pool(), &req("GET", f.url("/api/x"), None), &quick(), through(&px, "socks5", Via::SystemSocks)).unwrap();
        assert_eq!((status, body.as_str()), (200, "ok0"));
        assert_eq!(px.conns.load(Ordering::SeqCst), 1);
        assert_eq!(*px.targets.lock().unwrap(), vec![format!("127.0.0.1:{}", f.port)]);
        assert_eq!(net.via, Via::SystemSocks);
    }

    #[test]
    fn without_a_proxy_the_proxy_gets_nothing_and_the_request_still_works() {
        let f = fake(vec![]);
        let px = connect_proxy();
        let (status, _, body, net) = go(&own_pool(), &req("GET", f.url("/api/x"), None), &quick(), straight()).unwrap();
        assert_eq!((status, body.as_str()), (200, "ok0"));
        assert_eq!(f.reqs(), vec!["GET /api/x"]);
        assert_eq!(px.conns.load(Ordering::SeqCst), 0);
        assert_eq!(net.via, Via::Direct);
    }

    #[test]
    fn a_changed_proxy_is_used_from_the_next_request() {
        let f = fake(vec![]);
        let (a, b) = (connect_proxy(), connect_proxy());
        let p = own_pool();
        go(&p, &req("GET", f.url("/1"), None), &quick(), through(&a, "http", Via::System)).unwrap();
        go(&p, &req("GET", f.url("/2"), None), &quick(), through(&a, "http", Via::System)).unwrap();
        assert_eq!(a.conns.load(Ordering::SeqCst), 1, "the same proxy: its connection is reused");
        go(&p, &req("GET", f.url("/3"), None), &quick(), through(&b, "http", Via::System)).unwrap();
        assert_eq!((a.conns.load(Ordering::SeqCst), b.conns.load(Ordering::SeqCst)), (1, 1));
        go(&p, &req("GET", f.url("/4"), None), &quick(), straight()).unwrap();
        assert_eq!((a.conns.load(Ordering::SeqCst), b.conns.load(Ordering::SeqCst)), (1, 1));
        assert_eq!(f.reqs(), vec!["GET /1", "GET /2", "GET /3", "GET /4"]);
    }

    /// A server answering `body`, gzipped when the request asked for it and `gzip_ok`. Records each
    /// request's Accept-Encoding.
    fn gzip_server(body: Vec<u8>, gzip_ok: bool) -> (u16, Arc<Mutex<Vec<String>>>, usize) {
        let gz = {
            let mut e = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
            e.write_all(&body).unwrap();
            e.finish().unwrap()
        };
        let gz_len = gz.len();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let asked = Arc::new(Mutex::new(Vec::new()));
        let a = asked.clone();
        std::thread::spawn(move || {
            for s in listener.incoming() {
                let Ok(s) = s else { return };
                let (a, body, gz) = (a.clone(), body.clone(), gz.clone());
                std::thread::spawn(move || {
                    let mut w = s.try_clone().unwrap();
                    let mut rd = BufReader::new(s);
                    loop {
                        let mut line = String::new();
                        if rd.read_line(&mut line).unwrap_or(0) == 0 {
                            return;
                        }
                        let mut enc = String::new();
                        loop {
                            let mut h = String::new();
                            if rd.read_line(&mut h).unwrap_or(0) == 0 {
                                return;
                            }
                            if h == "\r\n" {
                                break;
                            }
                            if let Some(v) = h.to_ascii_lowercase().strip_prefix("accept-encoding:") {
                                enc = v.trim().to_string();
                            }
                        }
                        let zip = gzip_ok && enc.contains("gzip");
                        a.lock().unwrap().push(enc);
                        let b = if zip { &gz } else { &body };
                        let extra = if zip { "content-encoding: gzip\r\n" } else { "" };
                        write!(w, "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\n{extra}content-length: {}\r\n\r\n", b.len()).unwrap();
                        w.write_all(b).unwrap();
                    }
                });
            }
        });
        (port, asked, gz_len)
    }

    fn page() -> Vec<u8> {
        (0..2000).map(|i| format!("{{\"number\":{i},\"title\":\"item {i}\",\"state\":\"open\"}},")).collect::<String>().into_bytes()
    }

    #[test]
    fn gzip_is_asked_for_inflated_and_counted_as_it_came() {
        let body = page();
        let (port, asked, gz_len) = gzip_server(body.clone(), true);
        let (status, headers, got, net) = go(&own_pool(), &req("GET", format!("http://127.0.0.1:{port}/api/x"), None), &quick(), straight()).unwrap();
        assert_eq!(status, 200);
        assert_eq!(*asked.lock().unwrap(), vec!["gzip"]);
        assert_eq!(got.as_bytes(), &body[..], "inflated to the very text");
        assert!(gz_len * 5 < body.len(), "the fixture compresses: {gz_len} of {}", body.len());
        assert_eq!(net, Net { via: Via::Direct, bytes: gz_len as u64, sends: 1 });
        assert!(!headers.iter().any(|(k, _)| k.eq_ignore_ascii_case("content-encoding") || k.eq_ignore_ascii_case("content-length")), "{headers:?}");
        assert!(headers.iter().any(|(k, _)| k.eq_ignore_ascii_case("content-type")));
    }

    #[test]
    fn an_answer_that_is_not_compressed_is_taken_as_it_is() {
        let body = page();
        let (port, asked, _) = gzip_server(body.clone(), false);
        let (_, headers, got, net) = go(&own_pool(), &req("GET", format!("http://127.0.0.1:{port}/api/x"), None), &quick(), straight()).unwrap();
        assert_eq!(*asked.lock().unwrap(), vec!["gzip"]);
        assert_eq!(got.as_bytes(), &body[..]);
        assert_eq!(net.bytes, body.len() as u64);
        assert!(headers.iter().any(|(k, v)| k.eq_ignore_ascii_case("content-length") && v == &body.len().to_string()));
    }

    #[test]
    fn the_bytes_of_a_try_cut_off_by_time_count_with_the_next_one() {
        // 500 bytes of a body that then stops, then a whole "ok1"
        let f = fake(vec![Act::Stall, Act::Answer(200)]);
        let (_, _, body, net) = go(&own_pool(), &req("GET", f.url("/api/x"), None), &short(3000, 1000), straight()).unwrap();
        assert_eq!(body, "ok1");
        assert_eq!(net, Net { via: Via::Direct, bytes: 503, sends: 2 });
    }

    #[test]
    fn two_tries_cut_off_by_time_count_both_and_end_on_the_whole_budget() {
        let f = fake(vec![Act::Stall, Act::Stall]);
        let e = go(&own_pool(), &req("GET", f.url("/api/x"), None), &short(1800, 1000), straight()).unwrap_err();
        assert!(e.timed_out);
        assert_eq!(e.phase_word(), "whole");
        assert_eq!(e.net, Net { via: Via::Direct, bytes: 1000, sends: 2 });
    }

    /// a proxy variable with the target in NO_PROXY: the request goes straight (it works, the proxy gets
    /// nothing) and is logged as straight; without the exception the same proxy does carry it
    #[test]
    fn a_target_in_no_proxy_goes_straight_and_is_logged_so() {
        let f = fake(vec![]);
        let px = connect_proxy();
        let env = |exc: Option<&str>| {
            let b = ureq::Proxy::builder(ureq::ProxyProtocol::Http).host("127.0.0.1").port(px.port);
            match exc {
                Some(e) => b.no_proxy(e),
                None => b,
            }
            .build()
            .unwrap()
        };
        let none = crate::proxy::SystemRead::None;
        let p = own_pool();
        let route = crate::proxy::choose(Some(env(Some("127.0.0.1"))), &none, "127.0.0.1");
        let (status, _, body, net) = go(&p, &req("GET", f.url("/a"), None), &quick(), route).unwrap();
        assert_eq!((status, body.as_str()), (200, "ok0"));
        assert_eq!(net.via, Via::Direct);
        assert_eq!(px.conns.load(Ordering::SeqCst), 0);
        assert_eq!(f.reqs(), vec!["GET /a"]);
        let route = crate::proxy::choose(Some(env(None)), &none, "127.0.0.1");
        let (_, _, body, net) = go(&p, &req("GET", f.url("/b"), None), &quick(), route).unwrap();
        assert_eq!(body, "ok1");
        assert_eq!(net.via, Via::Env);
        assert_eq!(px.conns.load(Ordering::SeqCst), 1);
        assert_eq!(*px.targets.lock().unwrap(), vec![format!("CONNECT 127.0.0.1:{}", f.port)]);
    }

    #[test]
    fn a_proxy_that_cannot_be_reached_gets_no_bytes() {
        // a port that was free a moment ago: nothing listens there
        let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let route = Route { proxy: Some(ureq::Proxy::new(&format!("http://127.0.0.1:{port}")).unwrap()), via: Via::System };
        let e = go(&own_pool(), &req("GET", "http://127.0.0.1:9/api/x".into(), None), &quick(), route).unwrap_err();
        assert_eq!(e.phase_word(), "connect");
        assert_eq!(e.net.bytes, 0);
        assert_eq!(e.net.sends, 5, "a connection that never came up is tried again: 1 + 4");
        assert_eq!(e.net.via, Via::System);
    }
}

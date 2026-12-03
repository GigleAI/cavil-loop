// Test-only: the real back end (cavil-core) behind stdin/stdout, so the
// TypeScript suites drive the Rust code that ships — a real child process, a
// real SQLite file, real HTTP to the fake GitHub on loopback.
//
// One JSON object per line.
//   test → harness   {"id": n, "cmd": "...", "args": {...}}
//   harness → test   {"id": n, "ok": value} | {"id": n, "err": "message"}
//   harness → test   {"cb": m, "op": "cred.get" | "cred.set" | "cred.clear" | "now" | "sleep" | "open", "args": {...}}
//   test → harness   {"cb": m, "ok": value} | {"cb": m, "err": "message"}
// The credential store, the clock and the browser are the test's: it can hold
// a keychain write, fail it, move time, or record which page was opened.
//
// Callback "openFile" {path, what}: a file the daemon section hands to the system (GitHub#314).
// Callback "pickFolder" {start}: the folder picker of "接上 daemon" (GitHub#315); the answer is a path or null.
// The daemon section runs only when the test sets CAVIL_CLIENT_TEST_DAEMON_HOME / _PATH (and
// optionally _ENV, _CLONE) in the harness's environment; otherwise it is off.
//
//   cavil-harness --db <file> --api <loopback url> --web <loopback url> [--memory-credentials] [--keychain-bin <stand-in for /usr/bin/security>] [--virtual-retry-clock] [--read-attempt-ms <n>]
//
// With --virtual-retry-clock (GitHub#649) the connection retries of cavil_core::http wait on a virtual
// clock: nothing sleeps, each wait counts against the budget and is sent as {"ev": "retryWait", "ms": n}.
// With --read-attempt-ms (GitHub#802) one try of a read gives up after n ms instead of 15 s.
//
// With --keychain-bin the back end uses its real macOS keychain store (against the
// stand-in executable); `test.cred.get|set|clear` then call that store directly.
// `test.refreshGrant` runs the real refresh classifier against the configured web base.

mod update;

use cavil_core::i18n::Said;
use async_trait::async_trait;
use cavil_core::api::dispatch;
use cavil_core::http::{is_loopback, Endpoints};
use cavil_core::platform::{Clock, CredentialStore, MacKeychainStore, Opener};
use cavil_core::store::Store;
use cavil_core::{Deps, Engine};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::{mpsc, oneshot};

struct Link {
    out: mpsc::UnboundedSender<String>,
    pending: Mutex<HashMap<u64, oneshot::Sender<Result<Value, String>>>>,
    seq: AtomicU64,
}

impl Link {
    async fn call(&self, op: &str, args: Value) -> Result<Value, String> {
        let id = self.seq.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = oneshot::channel();
        self.pending.lock().unwrap().insert(id, tx);
        let _ = self.out.send(json!({ "cb": id, "op": op, "args": args }).to_string());
        rx.await.unwrap_or_else(|_| Err("测试进程没有回应".into()))
    }
}

struct RemoteStore(Arc<Link>, bool);

#[async_trait]
impl CredentialStore for RemoteStore {
    fn persistent(&self) -> bool {
        self.1
    }
    // the test's stand-in for the system: what it says is the system's own words
    async fn get(&self) -> Result<Option<String>, Said> {
        let v = self.0.call("cred.get", Value::Null).await.map_err(|e| Said::outside(&e, "system"))?;
        Ok(v.as_str().map(str::to_string))
    }
    async fn set(&self, token: &str) -> Result<(), Said> {
        self.0.call("cred.set", json!({ "value": token })).await.map(|_| ()).map_err(|e| Said::outside(&e, "system"))
    }
    async fn clear(&self) -> Result<(), Said> {
        self.0.call("cred.clear", Value::Null).await.map(|_| ()).map_err(|e| Said::outside(&e, "system"))
    }
}

struct RemoteClock(Arc<Link>);

#[async_trait]
impl Clock for RemoteClock {
    async fn now(&self) -> i64 {
        self.0.call("now", Value::Null).await.ok().and_then(|v| v.as_f64()).map(|f| f as i64).unwrap_or(0)
    }
    async fn sleep(&self, ms: i64) {
        let _ = self.0.call("sleep", json!({ "ms": ms })).await;
    }
}

struct RemoteOpener(Arc<Link>);

#[async_trait]
impl Opener for RemoteOpener {
    async fn open(&self, url: &str) -> Result<(), String> {
        self.0.call("open", json!({ "url": url })).await.map(|_| ())
    }
    async fn open_link(&self, url: &str, via: &str) -> Result<(), String> {
        self.0.call("open", json!({ "url": url, "via": via })).await.map(|_| ())
    }
}

struct RemoteFileOpener(Arc<Link>);

#[async_trait]
impl cavil_core::daemon::FileOpener for RemoteFileOpener {
    async fn open_file(&self, path: &str, what: &str) -> Result<(), String> {
        self.0.call("openFile", json!({ "path": path, "what": what })).await.map(|_| ())
    }
}

struct RemoteFolderPicker(Arc<Link>);

#[async_trait]
impl cavil_core::daemon::FolderPicker for RemoteFolderPicker {
    async fn pick_folder(&self, start: Option<String>) -> Result<Option<String>, String> {
        let v = self.0.call("pickFolder", json!({ "start": start })).await?;
        Ok(v.as_str().map(str::to_string))
    }
}

fn arg(args: &[String], name: &str) -> Option<String> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned()
}

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    let (db, api, web) = match (arg(&args, "--db"), arg(&args, "--api"), arg(&args, "--web")) {
        (Some(d), Some(a), Some(w)) => (d, a, w),
        _ => {
            eprintln!("usage: cavil-harness --db <file> --api <url> --web <url>");
            std::process::exit(2);
        }
    };
    // a test switch can never send the credential to another host
    if !is_loopback(&api) || !is_loopback(&web) {
        eprintln!("测试只允许把 GitHub 地址指向本机回环地址");
        std::process::exit(2);
    }
    let persistent = !args.iter().any(|a| a == "--memory-credentials");
    let store = match Store::open(std::path::Path::new(&db)) {
        Ok(s) => Arc::new(s),
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(2);
        }
    };

    let (out_tx, mut out_rx) = mpsc::unbounded_channel::<String>();
    let link = Arc::new(Link { out: out_tx.clone(), pending: Mutex::new(HashMap::new()), seq: AtomicU64::new(1) });
    // GitHub#649: --virtual-retry-clock — the back end's connection retries do not sleep; each wait is
    // added to the request's time budget as if it had passed, and reported to the test as an event
    if args.iter().any(|a| a == "--virtual-retry-clock") {
        let ev = out_tx.clone();
        let report = move |d: std::time::Duration| {
            let _ = ev.send(json!({ "ev": "retryWait", "ms": d.as_millis() as u64 }).to_string());
        };
        if let Err(e) = cavil_core::http::install_retry_clock(Arc::new(cavil_core::http::VirtualClock::new(Box::new(report)))) {
            eprintln!("{e}");
            std::process::exit(2);
        }
    }
    // GitHub#802: --read-attempt-ms — a read stuck on a connection is tried again after n ms, not 15 s
    if let Some(ms) = arg(&args, "--read-attempt-ms") {
        let set = ms.parse::<u64>().map_err(|e| e.to_string()).and_then(|ms| cavil_core::http::install_read_attempt(std::time::Duration::from_millis(ms)));
        if let Err(e) = set {
            eprintln!("--read-attempt-ms: {e}");
            std::process::exit(2);
        }
    }
    // GitHub#807: --log-dir — where the sync log is written (without it, nowhere)
    if let Some(d) = arg(&args, "--log-dir") {
        if let Err(e) = cavil_core::synclog::install(std::path::PathBuf::from(d)) {
            eprintln!("--log-dir: {e}");
            std::process::exit(2);
        }
    }
    let keychain: Option<Arc<MacKeychainStore>> = arg(&args, "--keychain-bin").map(|bin| Arc::new(MacKeychainStore { bin }));
    let credentials: Arc<dyn CredentialStore> = match &keychain {
        Some(k) => k.clone(),
        None => Arc::new(RemoteStore(link.clone(), persistent)),
    };
    let clock: Arc<dyn Clock> = Arc::new(RemoteClock(link.clone()));
    let kept_store = store.clone();
    let updater_slot = Arc::new(update::Slot::default());
    // daemons on other machines (GitHub#387): keys in a file, names leading to loopback stand-ins (CAVIL_CLIENT_TEST_REMOTE_*)
    let remote = Arc::new(cavil_core::remote::Remote::from_env(true, std::env::consts::OS, &std::env::vars().collect(), store.clone()));
    let engine = Engine::new(Deps {
        remote,
        store,
        credentials,
        clock: clock.clone(),
        opener: Arc::new(RemoteOpener(link.clone())),
        endpoints: Endpoints { api: api.trim_end_matches('/').into(), web: web.trim_end_matches('/').into() },
        // the local daemon (GitHub#314): off unless the test set up a fake HOME (CAVIL_CLIENT_TEST_DAEMON_*)
        daemon: Arc::new(cavil_core::daemon::Daemon::new(
            cavil_core::daemon::Config::from_env(true, &std::env::vars().collect()),
            Arc::new(RemoteFileOpener(link.clone())),
        )
        .with_picker(Arc::new(RemoteFolderPicker(link.clone())))),
    });

    let writer = tokio::spawn(async move {
        let mut stdout = tokio::io::stdout();
        while let Some(line) = out_rx.recv().await {
            if stdout.write_all(format!("{line}\n").as_bytes()).await.is_err() || stdout.flush().await.is_err() {
                break;
            }
        }
    });

    let mut lines = BufReader::new(tokio::io::stdin()).lines();
    while let Ok(Some(line)) = lines.next_line().await {
        let Ok(msg) = serde_json::from_str::<Value>(&line) else { continue };
        if let Some(cb) = msg.get("cb").and_then(|v| v.as_u64()) {
            let tx = link.pending.lock().unwrap().remove(&cb);
            if let Some(tx) = tx {
                let r = match msg.get("err") {
                    Some(e) => Err(e.as_str().unwrap_or("error").to_string()),
                    None => Ok(msg.get("ok").cloned().unwrap_or(Value::Null)),
                };
                let _ = tx.send(r);
            }
            continue;
        }
        let Some(id) = msg.get("id").and_then(|v| v.as_u64()) else { continue };
        let cmd = msg.get("cmd").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let a = msg.get("args").cloned().unwrap_or(Value::Null);
        let e = engine.clone();
        let out = out_tx.clone();
        let kc = keychain.clone();
        let clk = clock.clone();
        let st = kept_store.clone();
        let slot = updater_slot.clone();
        tokio::spawn(async move {
            let res = match (cmd.as_str(), &kc) {
                // the app's updater (cavil_core::update) against the fake GitHub; status changes go to the test as events
                (c, _) if c.starts_with("test.update.") => {
                    let ev = out.clone();
                    let emit = move |status: Value| {
                        let _ = ev.send(json!({ "ev": "update", "status": status }).to_string());
                    };
                    update::command(&slot, c, &a, e.endpoints(), &st, &clk, emit).await
                }
                // the app's start-up choice of endpoints and credential store (the real function)
                ("test.selectPlatform", _) => {
                    let os = a.get("os").and_then(|v| v.as_str()).unwrap_or("");
                    let env: HashMap<String, String> = a
                        .get("env")
                        .and_then(|v| v.as_object())
                        .map(|m| m.iter().filter_map(|(k, v)| v.as_str().map(|v| (k.clone(), v.to_string()))).collect())
                        .unwrap_or_default();
                    Ok(match cavil_core::platform::select(os, &env) {
                        Ok(s) => json!({
                            "api": s.endpoints.api,
                            "web": s.endpoints.web,
                            "store": match s.store {
                                cavil_core::platform::StoreKind::Keychain => "keychain".to_string(),
                                cavil_core::platform::StoreKind::WindowsCredential => "windows-credential".to_string(),
                                cavil_core::platform::StoreKind::IosKeychain => "ios-keychain".to_string(),
                                cavil_core::platform::StoreKind::Memory => "memory".to_string(),
                                cavil_core::platform::StoreKind::File(p) => format!("file:{}", p.display()),
                            },
                            "testMode": s.test_mode,
                        }),
                        Err(m) => json!({ "error": m }),
                    })
                }
                // where the window may be sent when asked to navigate away (the real function)
                ("test.allowedExternal", _) => {
                    let ep = Endpoints {
                        api: a.get("api").and_then(|v| v.as_str()).unwrap_or("").into(),
                        web: a.get("web").and_then(|v| v.as_str()).unwrap_or("").into(),
                    };
                    Ok(json!(cavil_core::engine::is_allowed_external(a.get("url").and_then(|v| v.as_str()).unwrap_or(""), &ep)))
                }
                // which links may be handed to the system browser (GitHub#539; the real function)
                ("test.openableLink", _) => {
                    let ep = Endpoints {
                        api: a.get("api").and_then(|v| v.as_str()).unwrap_or("").into(),
                        web: a.get("web").and_then(|v| v.as_str()).unwrap_or("").into(),
                    };
                    Ok(json!(cavil_core::engine::is_openable_link(a.get("url").and_then(|v| v.as_str()).unwrap_or(""), &ep)))
                }
                // how one refresh answer is classified (the real function, against whatever the test serves)
                ("test.refreshGrant", _) => {
                    let id = a.get("clientId").and_then(|v| v.as_str()).unwrap_or("");
                    let rt = a.get("refreshToken").and_then(|v| v.as_str()).unwrap_or("");
                    Ok(match cavil_core::device::refresh_grant(e.endpoints(), id, rt, clk.as_ref()).await {
                        Ok(g) => json!({ "ok": g.access_token }),
                        Err(f) => json!({ "reason": f.reason.as_str(), "message": f.full() }),
                    })
                }
                // the adapter's message as one string, and as worded (the client's prefix apart from the system's words)
                ("test.cred.get", Some(k)) => k.get().await.map(|v| json!(v)).map_err(|m| json!({ "text": m.text(), "said": m.to_json() }).to_string()),
                ("test.cred.set", Some(k)) => k.set(a.get("value").and_then(|v| v.as_str()).unwrap_or("")).await.map(|_| Value::Null).map_err(|m| json!({ "text": m.text(), "said": m.to_json() }).to_string()),
                ("test.cred.clear", Some(k)) => k.clear().await.map(|_| Value::Null).map_err(|m| json!({ "text": m.text(), "said": m.to_json() }).to_string()),
                _ => dispatch(&e, &cmd, a).await,
            };
            let reply = match res {
                Ok(v) => json!({ "id": id, "ok": v }),
                Err(m) => json!({ "id": id, "err": m }),
            };
            let _ = out.send(reply.to_string());
        });
    }
    // stdin closed: the test is done with this process
    drop(out_tx);
    drop(link);
    let _ = tokio::time::timeout(std::time::Duration::from_millis(200), writer).await;
    std::process::exit(0);
}

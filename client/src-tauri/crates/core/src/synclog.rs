// GitHub#807: the sync log — one JSON line per request the window sent to GitHub, and one per source
// at the end of a sync round, so a slow or failed refresh can be traced afterwards to a source, a
// stage and a page. The window composes each line (it knows what a request was for); this side
// stamps the time, checks the line's shape and appends it to `sync.log` in the app's log folder,
// replacing `sync.log.1` with it once it would pass the size limit (so at most two files).
//
// What a line may carry is fixed here: known field names (anything else is refused), fixed words
// for stage / result / phase / outcome, numbers, a source key or an item reference in a narrow
// alphabet, and GitHub's GraphQL error types. Never a credential, a header, a URL's query (cursors),
// GraphQL variables, an answer's body or GitHub's own words — the shape leaves no field to put them in.

use serde::Deserialize;
use serde_json::{Map, Value};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};

/// one file grows to at most this many bytes before it becomes `sync.log.1`
pub const MAX_BYTES: u64 = 5 * 1024 * 1024;
pub const FILE: &str = "sync.log";
pub const OLD_FILE: &str = "sync.log.1";

const STAGES: &[&str] = &[
    "viewer",
    "board-count",
    "change-check",
    "change-check-fields",
    "change-check-repo",
    "board-items",
    "repo-open",
    "repo-recent",
    "repo-closed-pending",
    "repo-closed",
    "relations",
    "relations-more",
    "loop-blocked",
    "changes",
    "detail",
    "notifications",
    "item-refresh",
    "other",
];
const RESULTS: &[&str] = &["ok", "http", "graphql", "rate-limited", "held", "stopped", "cancelled", "timeout", "network", "other"];
const PHASES: &[&str] = &["connect", "head", "body", "whole"];
// GitHub#808: `partial` = the read failed after some of its pages were shown (`landed` items)
const OUTCOMES: &[&str] = &["read", "unchanged", "failed", "partial"];

/// One line as the window sends it. Every field is optional; unknown ones are refused. The numeric
/// fields are parsed only to refuse a value of another type (the line is written as it came).
#[derive(Deserialize)]
#[allow(dead_code)]
#[serde(deny_unknown_fields)]
struct Line {
    round: Option<u64>,
    hand: Option<bool>,
    source: Option<String>,
    stage: Option<String>,
    page: Option<u64>,
    item: Option<String>,
    #[serde(rename = "try")]
    attempt: Option<u64>,
    /// time waiting for its turn in the send queue
    queued: Option<u64>,
    ms: Option<u64>,
    result: Option<String>,
    status: Option<u64>,
    gql: Option<Vec<String>>,
    phase: Option<String>,
    // a source's end of round
    outcome: Option<String>,
    pages: Option<u64>,
    error: Option<String>,
    /// GitHub#808: items its pages showed before the read ended
    landed: Option<u64>,
    /// GitHub#824: straight or through which kind of proxy (never the proxy's address)
    via: Option<String>,
    /// GitHub#824: body bytes as they came over the line, every try of the request added up
    bytes: Option<u64>,
    /// GitHub#824: tries the back end made for this request
    sends: Option<u64>,
}

fn word(v: &Option<String>, allowed: &[&str], name: &str) -> Result<(), String> {
    match v {
        Some(w) if !allowed.contains(&w.as_str()) => Err(format!("sync log: unknown {name}")),
        _ => Ok(()),
    }
}

/// a source key (`repo:owner/name`, `project:org/owner/3`) or an item (`owner/name#12`): nothing else fits
fn reference(v: &Option<String>, name: &str) -> Result<(), String> {
    match v {
        Some(s) if s.is_empty() || s.len() > 200 || !s.chars().all(|c| c.is_ascii_alphanumeric() || "._-/:#".contains(c)) => Err(format!("sync log: bad {name}")),
        _ => Ok(()),
    }
}

fn check(l: &Line) -> Result<(), String> {
    word(&l.stage, STAGES, "stage")?;
    word(&l.result, RESULTS, "result")?;
    word(&l.error, RESULTS, "error")?;
    word(&l.phase, PHASES, "phase")?;
    word(&l.outcome, OUTCOMES, "outcome")?;
    // GitHub#824: how a request went — the words of proxy.rs's `Via`, the one list of them
    if let Some(v) = &l.via {
        if !crate::proxy::Via::ALL.iter().any(|w| w.word() == v) {
            return Err("sync log: unknown via".into());
        }
    }
    reference(&l.source, "source")?;
    reference(&l.item, "item")?;
    if let Some(g) = &l.gql {
        if g.len() > 10 || g.iter().any(|t| t.is_empty() || t.len() > 40 || !t.chars().all(|c| c.is_ascii_uppercase() || c == '_')) {
            return Err("sync log: bad gql".into());
        }
    }
    Ok(())
}

/// `ms` since the epoch as `2026-12-03T12:01:07.412Z`
pub fn iso(ms: i64) -> String {
    let secs = ms.div_euclid(1000);
    let milli = ms.rem_euclid(1000);
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    // days since 1970-01-01 → civil date (H. Hinnant's algorithm)
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{milli:03}Z", rem / 3600, rem % 3600 / 60, rem % 60)
}

pub struct SyncLog {
    dir: PathBuf,
    max: u64,
    lock: Mutex<()>,
}

impl SyncLog {
    pub fn new(dir: PathBuf, max: u64) -> SyncLog {
        SyncLog { dir, max, lock: Mutex::new(()) }
    }

    /// Check `line` and append it, stamped with `now_ms`. Err = refused or not written (nothing else happens).
    pub fn write(&self, line: &Value, now_ms: i64) -> Result<(), String> {
        let Value::Object(fields) = line else { return Err("sync log: not an object".into()) };
        let parsed: Line = serde_json::from_value(line.clone()).map_err(|e| format!("sync log: {e}"))?;
        check(&parsed)?;
        let mut out = Map::new();
        out.insert("t".into(), Value::String(iso(now_ms)));
        for (k, v) in fields {
            if !v.is_null() {
                out.insert(k.clone(), v.clone());
            }
        }
        let text = format!("{}\n", Value::Object(out));
        let _held = self.lock.lock().unwrap_or_else(|p| p.into_inner());
        fs::create_dir_all(&self.dir).map_err(|e| e.to_string())?;
        let path = self.dir.join(FILE);
        let size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        if size > 0 && size + text.len() as u64 > self.max {
            fs::rename(&path, self.dir.join(OLD_FILE)).map_err(|e| e.to_string())?;
        }
        let mut f = OpenOptions::new().create(true).append(true).open(&path).map_err(|e| e.to_string())?;
        f.write_all(text.as_bytes()).map_err(|e| e.to_string())
    }
}

static LOG: OnceLock<SyncLog> = OnceLock::new();

/// Called once at start-up by the app (its log folder) or the test harness (`--log-dir`). Without it
/// nothing is written.
pub fn install(dir: PathBuf) -> Result<(), String> {
    LOG.set(SyncLog::new(dir, MAX_BYTES)).map_err(|_| "sync log already in place".to_string())
}

/// The `syncLog` command: one line from the window (no folder installed = nothing written).
pub fn write(line: &Value) -> Result<(), String> {
    match LOG.get() {
        Some(l) => l.write(line, std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)),
        None => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::path::Path;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("cavil-synclog-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        d
    }

    fn lines(p: &Path) -> Vec<Value> {
        fs::read_to_string(p).unwrap_or_default().lines().map(|l| serde_json::from_str(l).unwrap()).collect()
    }

    #[test]
    fn a_line_is_stamped_and_appended_as_one_json_line() {
        let d = tmp("append");
        let log = SyncLog::new(d.clone(), MAX_BYTES);
        let line = json!({ "round": 41, "hand": true, "source": "repo:gigleai/cavil-loop", "stage": "repo-closed", "page": 3, "try": 1, "queued": 0, "ms": 15002, "result": "timeout", "phase": "head" });
        log.write(&line, 1_796_299_267_412).unwrap();
        log.write(&json!({ "round": 41, "source": "repo:gigleai/cavil-loop", "outcome": "failed", "pages": 2, "ms": 121480, "error": "stopped" }), 1_796_299_282_890).unwrap();
        // GitHub#808: a read that failed after some pages were shown
        log.write(&json!({ "round": 41, "source": "repo:gigleai/cavil-loop", "outcome": "partial", "pages": 2, "landed": 187, "ms": 121480, "error": "timeout" }), 1_796_299_282_891).unwrap();
        let got = lines(&d.join(FILE));
        assert_eq!(got.len(), 3);
        assert_eq!(got[2]["outcome"], "partial");
        assert_eq!(got[2]["landed"], 187);
        assert_eq!(got[0]["t"], "2026-12-03T12:01:07.412Z");
        assert_eq!(got[0]["stage"], "repo-closed");
        assert_eq!(got[0]["phase"], "head");
        assert_eq!(got[0]["try"], 1);
        assert_eq!(got[1]["outcome"], "failed");
        assert_eq!(got[1]["error"], "stopped");
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn how_a_request_went_over_the_line_is_written() {
        let d = tmp("net");
        let log = SyncLog::new(d.clone(), MAX_BYTES);
        for via in crate::proxy::Via::ALL {
            log.write(&json!({ "stage": "repo-open", "page": 1, "try": 1, "ms": 2700, "result": "ok", "status": 200, "via": via.word(), "bytes": 80000, "sends": 2 }), 0).unwrap();
        }
        let got = lines(&d.join(FILE));
        assert_eq!(got.iter().map(|l| l["via"].as_str().unwrap().to_string()).collect::<Vec<_>>(), ["direct", "env", "system", "system-socks", "pac-unsupported", "unknown"]);
        assert_eq!((got[0]["bytes"].as_u64(), got[0]["sends"].as_u64()), (Some(80000), Some(2)));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn anything_but_the_fixed_shape_is_refused_and_not_written() {
        let d = tmp("refuse");
        let log = SyncLog::new(d.clone(), MAX_BYTES);
        let bad = [
            json!({ "stage": "board-items", "token": "ghu_secret" }),
            json!({ "stage": "board-items", "url": "https://api.github.com/x?after=Y3Vyc29y" }),
            json!({ "stage": "anything" }),
            json!({ "result": "GitHub said: no" }),
            json!({ "phase": "somewhere" }),
            json!({ "source": "repo:o/n?token=x" }),
            json!({ "source": "repo:o/n with words" }),
            json!({ "item": "" }),
            json!({ "gql": ["Something went wrong"] }),
            json!({ "outcome": "partial-ish" }),
            json!("a string"),
            json!({ "page": "three" }),
            json!({ "landed": "many" }),
            json!({ "via": "127.0.0.1:7897" }),
            json!({ "via": "proxy" }),
            json!({ "bytes": "50000" }),
            json!({ "sends": -1 }),
        ];
        for b in bad {
            assert!(log.write(&b, 0).is_err(), "{b}");
        }
        assert!(!d.join(FILE).exists());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn past_the_limit_the_file_becomes_the_old_one_and_at_most_two_are_kept() {
        let d = tmp("rotate");
        let log = SyncLog::new(d.clone(), 400);
        for i in 0..40 {
            log.write(&json!({ "round": i, "source": "repo:o/n", "stage": "repo-open", "page": 1, "try": 1, "ms": 10, "result": "ok", "status": 200 }), 0).unwrap();
            assert!(fs::metadata(d.join(FILE)).unwrap().len() <= 400);
        }
        let names: Vec<String> = fs::read_dir(&d).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        assert_eq!(names.len(), 2, "{names:?}");
        assert!(d.join(OLD_FILE).exists());
        // the newest line is in the current file, and the old file holds the lines just before it
        let cur = lines(&d.join(FILE));
        let old = lines(&d.join(OLD_FILE));
        assert_eq!(cur.last().unwrap()["round"], 39);
        assert_eq!(old.last().unwrap()["round"].as_u64().unwrap() + 1, cur[0]["round"].as_u64().unwrap());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn the_time_stamp_is_utc_with_milliseconds() {
        assert_eq!(iso(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(iso(951_782_400_000), "2000-02-29T00:00:00.000Z");
        assert_eq!(iso(1_796_299_267_412), "2026-12-03T12:01:07.412Z");
    }
}

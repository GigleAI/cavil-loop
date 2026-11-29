// GitHub#778: the app icon's number on a phone, and the one rule every write of it follows. The window asks for a
// number (`set`); the person's permission is read, asked for the first time, and — when they allow it only after the
// asking call stopped waiting — the later "yes" puts the number on too (`granted_later`). Several asks can be on their
// way at once: a sign-out clears the icon while an older ask still waits for the system. Every way a write can go is
// covered here, in one place:
//   - writes go one at a time (`write`), each with the number wanted *now* — never the number its own ask began with;
//   - an ask that a newer ask has replaced writes nothing (`Superseded`): the newer one writes;
//   - a write the system has taken but not confirmed within `wait` is reported as failed, and the next write may go —
//     but the system may still carry it out later (giving up waiting does not take it back). So the gate keeps
//     watching it: when it lands and its number is no longer the one wanted, the number wanted now is written again,
//     through the same gate (`late_landing`). A late failure, or a late landing of the number still wanted, writes
//     nothing more; a confirmation the system drops without answering counts as a failure;
//   - every path reports how it ended the same way (`BadgeResult`), the late "yes" included.
// With that, after a sign-out cleared the icon, nothing an older ask started can leave the old account's number on it.
//
// The system's calls are behind `BadgeSystem`: the real one is iOS's (apple.rs `Ios`); the tests here use one whose
// answers they hold back and let go in the orders that matter — including a write the system completes after the
// gate stopped waiting for it. Compiled everywhere so that they run on Linux.

use async_trait::async_trait;
use std::sync::atomic::{AtomicI64, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::oneshot;

/// What the person allows for this app's icon number.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Permission {
    /// never asked yet
    NotDetermined,
    Allowed,
    /// notifications or their badge off, in Settings
    NotAllowed,
}

/// The system's calls, as the icon needs them.
#[async_trait]
pub trait BadgeSystem: Send + Sync + 'static {
    /// None: the system did not answer
    async fn permission(&self) -> Option<Permission>;
    /// shows the system's question; returns once the person answered or the wait is over
    async fn ask(&self);
    /// Hands `n` to the system. The receiver gets the system's own confirmation whenever it comes: None = done, Some =
    /// its words when it refused. Dropped without an answer = it will not be carried out.
    fn submit(&self, n: i64) -> oneshot::Receiver<Option<String>>;
}

/// How one setting of the icon's number ended. The window gets an error for the last three.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BadgeResult {
    /// the system took the number wanted at that moment
    Set,
    /// a newer ask came meanwhile and writes instead
    Superseded,
    NotAllowed,
    /// the system did not say what is allowed
    Unreadable,
    /// allowed, and the system refused, dropped, or did not confirm the setting in time (its own words, or ours)
    Failed(String),
}

impl BadgeResult {
    /// a word for the test record
    pub fn kind(&self) -> &'static str {
        match self {
            BadgeResult::Set => "set",
            BadgeResult::Superseded => "superseded",
            BadgeResult::NotAllowed => "not-allowed",
            BadgeResult::Unreadable => "unreadable",
            BadgeResult::Failed(_) => "failed",
        }
    }
    /// what the window is told; None = nothing went wrong
    pub fn message(&self) -> Option<String> {
        match self {
            BadgeResult::Set | BadgeResult::Superseded => None,
            BadgeResult::NotAllowed => Some(cavil_core::i18n::tr("图标数字没有得到系统允许：在系统设置里打开 Cavil Loop 的通知和「标记」", &[])),
            BadgeResult::Unreadable => Some(cavil_core::i18n::tr("读不到系统的通知权限，图标数字这次没有设", &[])),
            BadgeResult::Failed(e) => Some(cavil_core::i18n::tr("设置图标数字失败：{e}", &[("e", e)])),
        }
    }
}

pub struct IconBadge<S: BadgeSystem> {
    sys: S,
    /// how long a write waits for the system's confirmation before the next one may go
    wait: Duration,
    /// the number the window asked for last
    wanted: AtomicI64,
    /// how many asks there have been: an ask is current while this is still its own number
    asks: AtomicU64,
    /// writes go one at a time, each with the number wanted when its turn comes
    writing: tokio::sync::Mutex<()>,
}

impl<S: BadgeSystem> IconBadge<S> {
    pub fn new(sys: S, wait: Duration) -> Arc<IconBadge<S>> {
        Arc::new(IconBadge { sys, wait, wanted: AtomicI64::new(0), asks: AtomicU64::new(0), writing: tokio::sync::Mutex::new(()) })
    }

    /// The window's ask: put `n` on the icon. Returns whether the person was asked, and how it ended.
    pub async fn set(self: &Arc<Self>, n: i64) -> (bool, BadgeResult) {
        self.wanted.store(n.max(0), Ordering::SeqCst);
        let mine = self.asks.fetch_add(1, Ordering::SeqCst) + 1;
        let Some(now) = self.sys.permission().await else { return (false, BadgeResult::Unreadable) };
        let asked = now == Permission::NotDetermined;
        if asked {
            self.sys.ask().await;
        }
        (asked, self.write(Some(mine)).await)
    }

    /// The person allowed it after the asking call stopped waiting: the number wanted now goes on.
    pub async fn granted_later(self: &Arc<Self>) -> BadgeResult {
        self.write(None).await
    }

    /// The one write: in turn, still current (`ask`; None = about now, never replaced), allowed, then the number
    /// wanted at this moment. A confirmation that does not come within `wait` is watched on (`late_landing`).
    /// (A boxed future: a late landing writes again through this same function.)
    fn write(self: &Arc<Self>, ask: Option<u64>) -> std::pin::Pin<Box<dyn std::future::Future<Output = BadgeResult> + Send + '_>> {
        Box::pin(async move {
        let _turn = self.writing.lock().await;
        if ask.is_some_and(|a| a != self.asks.load(Ordering::SeqCst)) {
            return BadgeResult::Superseded;
        }
        match self.sys.permission().await {
            None => return BadgeResult::Unreadable,
            Some(Permission::Allowed) => {}
            Some(_) => return BadgeResult::NotAllowed,
        }
        let n = self.wanted.load(Ordering::SeqCst);
        let mut done = self.sys.submit(n);
        match tokio::time::timeout(self.wait, &mut done).await {
            Ok(Ok(None)) => BadgeResult::Set,
            Ok(Ok(Some(e))) => BadgeResult::Failed(e),
            Ok(Err(_)) => BadgeResult::Failed(cavil_core::i18n::tr("系统没有执行图标数字的设置", &[])),
            Err(_) => {
                // given up waiting, not taken back: the system may still put `n` on later
                let me = self.clone();
                tokio::spawn(async move { me.late_landing(n, done).await });
                BadgeResult::Failed(cavil_core::i18n::tr("系统没有回应图标数字的设置（等了 {s} 秒）", &[("s", &self.wait.as_secs().to_string())]))
            }
        }
        })
    }

    /// A write the gate stopped waiting for: once the system carries it out after all, and its number is no longer the
    /// one wanted, the number wanted now is written again — in turn, like every write. Returns what it did, for tests.
    async fn late_landing(self: Arc<Self>, n: i64, done: oneshot::Receiver<Option<String>>) -> Option<BadgeResult> {
        match done.await {
            Ok(None) if self.wanted.load(Ordering::SeqCst) != n => Some(self.write(None).await),
            // it failed, never ran, or landed the number still wanted: nothing to put right
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    /// A system whose answers the test decides, and can hold back. A held write behaves as the real one does: it has
    /// been handed to the system, and the system carries it out (sets the icon, then confirms) only when the test opens
    /// its gate — whether or not the gate is still waiting for it.
    #[derive(Default)]
    struct Fake {
        permission: Mutex<Option<Permission>>,
        /// the next permission reads wait on these, one each, in order
        permission_gates: Mutex<Vec<oneshot::Receiver<()>>>,
        /// the next writes are carried out only when these open, one each, in order (dropped: never carried out)
        write_gates: Mutex<Vec<oneshot::Receiver<()>>>,
        refuse: Mutex<Option<String>>,
        /// the number on the icon, as the system holds it
        icon: Mutex<i64>,
        /// the numbers the system put on the icon, in order
        writes: Mutex<Vec<i64>>,
        asked: Mutex<u32>,
    }

    #[async_trait]
    impl BadgeSystem for Arc<Fake> {
        async fn permission(&self) -> Option<Permission> {
            let gate = { let mut g = self.permission_gates.lock().unwrap(); if g.is_empty() { None } else { Some(g.remove(0)) } };
            if let Some(g) = gate {
                let _ = g.await;
            }
            *self.permission.lock().unwrap()
        }
        async fn ask(&self) {
            *self.asked.lock().unwrap() += 1;
        }
        fn submit(&self, n: i64) -> oneshot::Receiver<Option<String>> {
            let (tx, rx) = oneshot::channel();
            let gate = { let mut g = self.write_gates.lock().unwrap(); if g.is_empty() { None } else { Some(g.remove(0)) } };
            let me = self.clone();
            tokio::spawn(async move {
                if let Some(g) = gate {
                    if g.await.is_err() {
                        return; // the system never carries it out, and never answers
                    }
                }
                let refused = me.refuse.lock().unwrap().clone();
                if refused.is_none() {
                    *me.icon.lock().unwrap() = n;
                    me.writes.lock().unwrap().push(n);
                }
                let _ = tx.send(refused);
            });
            rx
        }
    }

    const WAIT: Duration = Duration::from_millis(50);

    fn badge(p: Option<Permission>) -> (Arc<Fake>, Arc<IconBadge<Arc<Fake>>>) {
        badge_waiting(p, WAIT)
    }

    /// `wait`: a long one where the test must not depend on how fast a busy machine lets it open its gates
    fn badge_waiting(p: Option<Permission>, wait: Duration) -> (Arc<Fake>, Arc<IconBadge<Arc<Fake>>>) {
        let f = Arc::new(Fake::default());
        *f.permission.lock().unwrap() = p;
        (f.clone(), IconBadge::new(f, wait))
    }

    /// a gate for the next held call; opening it lets that call go on
    fn hold(gates: &Mutex<Vec<oneshot::Receiver<()>>>) -> oneshot::Sender<()> {
        let (tx, rx) = oneshot::channel();
        gates.lock().unwrap().push(rx);
        tx
    }

    async fn settle() {
        for _ in 0..50 {
            tokio::task::yield_now().await;
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }

    fn icon(f: &Fake) -> i64 {
        *f.icon.lock().unwrap()
    }
    fn writes(f: &Fake) -> Vec<i64> {
        f.writes.lock().unwrap().clone()
    }

    #[tokio::test]
    async fn allowed_the_number_goes_on() {
        let (f, b) = badge(Some(Permission::Allowed));
        assert_eq!(b.set(2).await, (false, BadgeResult::Set));
        assert_eq!(icon(&f), 2);
        assert_eq!(b.set(0).await, (false, BadgeResult::Set));
        assert_eq!(icon(&f), 0);
    }

    #[tokio::test]
    async fn an_older_ask_waiting_for_the_permission_answer_cannot_bring_its_number_back_after_a_sign_out() {
        let (f, b) = badge(Some(Permission::Allowed));
        // the old account's 2: its permission answer is held back
        let old_answer = hold(&f.permission_gates);
        let old = tokio::spawn({ let b = b.clone(); async move { b.set(2).await } });
        settle().await;
        assert!(writes(&f).is_empty());
        // sign-out: 0, which completes first
        assert_eq!(b.set(0).await, (false, BadgeResult::Set));
        assert_eq!(icon(&f), 0);
        // the old answer arrives late: the old ask writes nothing
        old_answer.send(()).unwrap();
        assert_eq!(old.await.unwrap(), (false, BadgeResult::Superseded));
        settle().await;
        assert_eq!(icon(&f), 0);
        assert_eq!(writes(&f), vec![0]);
    }

    #[tokio::test]
    async fn a_write_confirmed_in_time_is_followed_by_the_newer_one_never_overtaken() {
        let (f, b) = badge_waiting(Some(Permission::Allowed), Duration::from_secs(10));
        // the old 2 is with the system, confirmed a moment later (within the wait)
        let old_write = hold(&f.write_gates);
        let old = tokio::spawn({ let b = b.clone(); async move { b.set(2).await } });
        settle().await;
        // sign-out's 0 waits for its turn
        let new = tokio::spawn({ let b = b.clone(); async move { b.set(0).await } });
        settle().await;
        assert!(writes(&f).is_empty());
        old_write.send(()).unwrap();
        assert_eq!(old.await.unwrap(), (false, BadgeResult::Set));
        assert_eq!(new.await.unwrap(), (false, BadgeResult::Set));
        assert_eq!(writes(&f), vec![2, 0]);
        assert_eq!(icon(&f), 0);
    }

    #[tokio::test]
    async fn a_write_confirmed_too_late_lands_after_the_sign_out_and_the_number_wanted_now_goes_back_on() {
        let (f, b) = badge(Some(Permission::Allowed));
        // the old 2 is handed to the system, which does not confirm it within the wait
        let old_write = hold(&f.write_gates);
        let (_, old) = b.set(2).await;
        assert!(matches!(old, BadgeResult::Failed(_)), "{old:?}");
        assert!(writes(&f).is_empty());
        // sign-out: the gate lets the next write go; 0 is set
        assert_eq!(b.set(0).await, (false, BadgeResult::Set));
        assert_eq!(icon(&f), 0);
        // the system carries out the old 2 only now
        old_write.send(()).unwrap();
        settle().await;
        // it landed, and the gate put the number wanted now back on: the icon ends at 0
        assert_eq!(writes(&f), vec![0, 2, 0]);
        assert_eq!(icon(&f), 0);
    }

    #[tokio::test]
    async fn a_late_landing_of_the_number_still_wanted_a_late_failure_and_a_dropped_one_write_nothing_more() {
        let (f, b) = badge(Some(Permission::Allowed));
        // still wanted: lands late, nothing to put right
        let late = hold(&f.write_gates);
        assert!(matches!(b.set(4).await.1, BadgeResult::Failed(_)));
        late.send(()).unwrap();
        settle().await;
        assert_eq!(writes(&f), vec![4]);
        // a late failure: nothing put on, nothing to put right
        let late = hold(&f.write_gates);
        assert!(matches!(b.set(5).await.1, BadgeResult::Failed(_)));
        *f.refuse.lock().unwrap() = Some("busy".into());
        late.send(()).unwrap();
        settle().await;
        *f.refuse.lock().unwrap() = None;
        assert_eq!(writes(&f), vec![4]);
        // never carried out (the system drops it): reported as failed, nothing more
        let dropped = hold(&f.write_gates);
        drop(dropped);
        assert!(matches!(b.set(6).await.1, BadgeResult::Failed(_)));
        settle().await;
        assert_eq!(writes(&f), vec![4]);
        // and the gate still works afterwards
        assert_eq!(b.set(1).await, (false, BadgeResult::Set));
        assert_eq!(icon(&f), 1);
    }

    #[tokio::test]
    async fn a_late_yes_puts_on_the_number_wanted_now_not_the_one_asked_with() {
        let (f, b) = badge(Some(Permission::NotDetermined));
        // first ask: the person is asked, does not answer in time
        assert_eq!(b.set(2).await, (true, BadgeResult::NotAllowed));
        assert_eq!(*f.asked.lock().unwrap(), 1);
        // sign-out meanwhile: 0, still not allowed
        assert_eq!(b.set(0).await, (true, BadgeResult::NotAllowed));
        assert!(writes(&f).is_empty());
        // the "yes" comes now
        *f.permission.lock().unwrap() = Some(Permission::Allowed);
        assert_eq!(b.granted_later().await, BadgeResult::Set);
        assert_eq!(writes(&f), vec![0]);
    }

    #[tokio::test]
    async fn a_late_yes_whose_write_lands_too_late_is_put_right_the_same_way() {
        let (f, b) = badge(Some(Permission::Allowed));
        b.wanted.store(3, Ordering::SeqCst);
        // the late "yes" hands 3 to the system, which does not confirm it in time
        let late_write = hold(&f.write_gates);
        assert!(matches!(b.granted_later().await, BadgeResult::Failed(_)));
        // a newer ask: 0
        assert_eq!(b.set(0).await, (false, BadgeResult::Set));
        late_write.send(()).unwrap();
        settle().await;
        assert_eq!(writes(&f), vec![0, 3, 0]);
        assert_eq!(icon(&f), 0);
    }

    #[tokio::test]
    async fn not_allowed_unreadable_and_refused_are_told_apart_and_none_writes() {
        let (f, b) = badge(Some(Permission::NotAllowed));
        assert_eq!(b.set(2).await, (false, BadgeResult::NotAllowed));
        assert_eq!(*f.asked.lock().unwrap(), 0);
        *f.permission.lock().unwrap() = None;
        assert_eq!(b.set(2).await, (false, BadgeResult::Unreadable));
        assert_eq!(b.granted_later().await, BadgeResult::Unreadable);
        assert!(writes(&f).is_empty());
        // allowed, and the system refuses: its own words, on both paths
        *f.permission.lock().unwrap() = Some(Permission::Allowed);
        *f.refuse.lock().unwrap() = Some("badge denied".into());
        assert_eq!(b.set(2).await, (false, BadgeResult::Failed("badge denied".into())));
        assert_eq!(b.granted_later().await, BadgeResult::Failed("badge denied".into()));
        assert!(BadgeResult::Failed("badge denied".into()).message().unwrap().contains("badge denied"));
        assert_eq!(BadgeResult::Superseded.message(), None);
    }
}

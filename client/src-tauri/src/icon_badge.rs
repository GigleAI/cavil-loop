// GitHub#778: the app icon's number on a phone, and the one rule every write of it follows. The window asks for a
// number (`set`); the person's permission is read, asked for the first time, and — when they allow it only after the
// asking call stopped waiting — the later "yes" puts the number on too (`granted_later`). Several asks can be on their
// way at once: a sign-out clears the icon while an older ask still waits for the system's answer about the permission.
// So whatever writes the icon:
//   - writes one at a time (`write`), and writes the number wanted *now* — never the number its own ask began with;
//   - an ask that a newer ask has replaced writes nothing (`Superseded`): the newer one writes;
//   - reports how it ended in one way (`BadgeResult`), the late "yes" included.
// With that, after a sign-out cleared the icon, an older ask can never bring the old account's number back.
//
// The system's three calls are behind `BadgeSystem`: the real one is iOS's (apple.rs `Ios`); the tests here use one
// whose answers they hold back and let go in the orders that matter. Compiled everywhere so that they run on Linux.

use async_trait::async_trait;
use std::sync::atomic::{AtomicI64, AtomicU64, Ordering};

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
pub trait BadgeSystem: Send + Sync {
    /// None: the system did not answer
    async fn permission(&self) -> Option<Permission>;
    /// shows the system's question; returns once the person answered or the wait is over
    async fn ask(&self);
    /// the system's own words when it refused
    async fn write(&self, n: i64) -> Result<(), String>;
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
    /// allowed, and the system refused or did not answer the setting (its own words)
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
    /// the number the window asked for last
    wanted: AtomicI64,
    /// how many asks there have been: an ask is current while this is still its own number
    asks: AtomicU64,
    /// writes go one at a time, each with the number wanted when its turn comes
    writing: tokio::sync::Mutex<()>,
}

impl<S: BadgeSystem> IconBadge<S> {
    pub fn new(sys: S) -> IconBadge<S> {
        IconBadge { sys, wanted: AtomicI64::new(0), asks: AtomicU64::new(0), writing: tokio::sync::Mutex::new(()) }
    }

    /// The window's ask: put `n` on the icon. Returns whether the person was asked, and how it ended.
    pub async fn set(&self, n: i64) -> (bool, BadgeResult) {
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
    pub async fn granted_later(&self) -> BadgeResult {
        self.write(None).await
    }

    /// The one write: in turn, still current (`ask`; None = the late "yes", which is always about now), allowed,
    /// then the number wanted at this moment.
    async fn write(&self, ask: Option<u64>) -> BadgeResult {
        let _turn = self.writing.lock().await;
        if ask.is_some_and(|a| a != self.asks.load(Ordering::SeqCst)) {
            return BadgeResult::Superseded;
        }
        match self.sys.permission().await {
            None => return BadgeResult::Unreadable,
            Some(Permission::Allowed) => {}
            Some(_) => return BadgeResult::NotAllowed,
        }
        match self.sys.write(self.wanted.load(Ordering::SeqCst)).await {
            Ok(()) => BadgeResult::Set,
            Err(e) => BadgeResult::Failed(e),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};
    use tokio::sync::oneshot;

    /// A system whose answers the test decides, and can hold back: each held call waits on a gate the test opens.
    #[derive(Default)]
    struct Fake {
        permission: Mutex<Option<Permission>>,
        /// the next permission reads wait on these, one each, in order
        permission_gates: Mutex<Vec<oneshot::Receiver<()>>>,
        /// the next writes wait on these, one each, in order
        write_gates: Mutex<Vec<oneshot::Receiver<()>>>,
        refuse: Mutex<Option<String>>,
        /// the number on the icon, as the system holds it
        icon: Mutex<i64>,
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
        async fn write(&self, n: i64) -> Result<(), String> {
            let gate = { let mut g = self.write_gates.lock().unwrap(); if g.is_empty() { None } else { Some(g.remove(0)) } };
            if let Some(g) = gate {
                let _ = g.await;
            }
            if let Some(e) = self.refuse.lock().unwrap().clone() {
                return Err(e);
            }
            *self.icon.lock().unwrap() = n;
            self.writes.lock().unwrap().push(n);
            Ok(())
        }
    }

    fn badge(p: Option<Permission>) -> (Arc<Fake>, Arc<IconBadge<Arc<Fake>>>) {
        let f = Arc::new(Fake::default());
        *f.permission.lock().unwrap() = p;
        (f.clone(), Arc::new(IconBadge::new(f)))
    }

    /// a gate for the next held call; opening it lets that call go on
    fn hold(gates: &Mutex<Vec<oneshot::Receiver<()>>>) -> oneshot::Sender<()> {
        let (tx, rx) = oneshot::channel();
        gates.lock().unwrap().push(rx);
        tx
    }

    async fn settle() {
        for _ in 0..20 {
            tokio::task::yield_now().await;
        }
    }

    #[tokio::test]
    async fn allowed_the_number_goes_on() {
        let (f, b) = badge(Some(Permission::Allowed));
        assert_eq!(b.set(2).await, (false, BadgeResult::Set));
        assert_eq!(*f.icon.lock().unwrap(), 2);
        assert_eq!(b.set(0).await, (false, BadgeResult::Set));
        assert_eq!(*f.icon.lock().unwrap(), 0);
    }

    #[tokio::test]
    async fn an_older_ask_waiting_for_the_permission_answer_cannot_bring_its_number_back_after_a_sign_out() {
        let (f, b) = badge(Some(Permission::Allowed));
        // the old account's 2: its permission answer is held back
        let old_answer = hold(&f.permission_gates);
        let old = tokio::spawn({ let b = b.clone(); async move { b.set(2).await } });
        settle().await;
        assert!(f.writes.lock().unwrap().is_empty());
        // sign-out: 0, which completes first
        assert_eq!(b.set(0).await, (false, BadgeResult::Set));
        assert_eq!(*f.icon.lock().unwrap(), 0);
        // the old answer arrives late: the old ask writes nothing
        old_answer.send(()).unwrap();
        assert_eq!(old.await.unwrap(), (false, BadgeResult::Superseded));
        assert_eq!(*f.icon.lock().unwrap(), 0);
        assert_eq!(*f.writes.lock().unwrap(), vec![0]);
    }

    #[tokio::test]
    async fn a_write_already_under_way_is_followed_by_the_newer_one_never_overtaken() {
        let (f, b) = badge(Some(Permission::Allowed));
        // the old 2 is being written and the system has not answered yet
        let old_write = hold(&f.write_gates);
        let old = tokio::spawn({ let b = b.clone(); async move { b.set(2).await } });
        settle().await;
        // sign-out's 0 waits for its turn
        let new = tokio::spawn({ let b = b.clone(); async move { b.set(0).await } });
        settle().await;
        assert!(f.writes.lock().unwrap().is_empty());
        old_write.send(()).unwrap();
        assert_eq!(old.await.unwrap(), (false, BadgeResult::Set));
        assert_eq!(new.await.unwrap(), (false, BadgeResult::Set));
        // the 2 landed first, the 0 after it: the icon ends at 0
        assert_eq!(*f.writes.lock().unwrap(), vec![2, 0]);
        assert_eq!(*f.icon.lock().unwrap(), 0);
    }

    #[tokio::test]
    async fn a_late_yes_puts_on_the_number_wanted_now_not_the_one_asked_with() {
        let (f, b) = badge(Some(Permission::NotDetermined));
        // first ask: the person is asked, does not answer in time
        assert_eq!(b.set(2).await, (true, BadgeResult::NotAllowed));
        assert_eq!(*f.asked.lock().unwrap(), 1);
        // sign-out meanwhile: 0, still not allowed
        assert_eq!(b.set(0).await, (true, BadgeResult::NotAllowed));
        assert!(f.writes.lock().unwrap().is_empty());
        // the "yes" comes now
        *f.permission.lock().unwrap() = Some(Permission::Allowed);
        assert_eq!(b.granted_later().await, BadgeResult::Set);
        assert_eq!(*f.writes.lock().unwrap(), vec![0]);
    }

    #[tokio::test]
    async fn a_late_yes_and_a_newer_ask_take_turns_and_end_on_the_newest_number() {
        let (f, b) = badge(Some(Permission::Allowed));
        b.wanted.store(3, Ordering::SeqCst);
        // the late "yes" is writing 3, the system holds its answer
        let late_write = hold(&f.write_gates);
        let late = tokio::spawn({ let b = b.clone(); async move { b.granted_later().await } });
        settle().await;
        let new = tokio::spawn({ let b = b.clone(); async move { b.set(0).await } });
        settle().await;
        late_write.send(()).unwrap();
        assert_eq!(late.await.unwrap(), BadgeResult::Set);
        assert_eq!(new.await.unwrap(), (false, BadgeResult::Set));
        assert_eq!(*f.icon.lock().unwrap(), 0);
    }

    #[tokio::test]
    async fn not_allowed_unreadable_and_refused_are_told_apart_and_none_writes() {
        let (f, b) = badge(Some(Permission::NotAllowed));
        assert_eq!(b.set(2).await, (false, BadgeResult::NotAllowed));
        assert_eq!(*f.asked.lock().unwrap(), 0);
        *f.permission.lock().unwrap() = None;
        assert_eq!(b.set(2).await, (false, BadgeResult::Unreadable));
        assert_eq!(b.granted_later().await, BadgeResult::Unreadable);
        assert!(f.writes.lock().unwrap().is_empty());
        // allowed, and the system refuses: its own words, on both paths
        *f.permission.lock().unwrap() = Some(Permission::Allowed);
        *f.refuse.lock().unwrap() = Some("badge denied".into());
        assert_eq!(b.set(2).await, (false, BadgeResult::Failed("badge denied".into())));
        assert_eq!(b.granted_later().await, BadgeResult::Failed("badge denied".into()));
        assert!(BadgeResult::Failed("badge denied".into()).message().unwrap().contains("badge denied"));
        assert_eq!(BadgeResult::Superseded.message(), None);
    }
}

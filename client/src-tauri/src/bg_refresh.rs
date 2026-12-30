// GitHub#779: a phone's background reminder. Now and then iOS wakes the app in the background for a short while
// (a background app refresh task, about 30 seconds); the window then runs one ordinary sync round — the same code as
// in front: the same reads, the same "what became pending" and the same notifications and icon number — and says
// when it is done. This file holds the one rule every wake-up follows, so it is tested on any system; apple.rs only
// talks to iOS:
//   - each wake-up is one run with its own number; the window is told "one round now" with that number
//   - the system's task is completed exactly once: by the window's "done" for the run still open, or by the system's
//     "time is up" (then as not finished) — whichever comes first; the other one finds nothing left to complete
//   - a new wake-up while an older one is still open completes the older one first, as not finished
//   - a notification of a run is handed to the system (`deliver`) only while that run is open: checked after every wait
//     (the permission question can take up to a minute) and under the same lock the system's "time is up" takes, so
//     the check and the hand-over are one step — the run either was open when the system took it, or it is refused
//   - the next wake-up is asked for before anything else a wake-up does, and again when the app goes to the background
//     (GitHub#957: a process the system ends early must not be the last one woken); taken back only when the window said
//     the setting is off — before it has said anything, nothing is taken back
//   - who started the app (GitHub#957): a person, when it is in front; the system, when a run is open and it is not;
//     otherwise nobody can say yet
// A run cut short sends nothing of its own: the window keeps the notifications a background round decides in its record
// and hands them over only at its end, each marked with the run. Refused, they stay due and go out with a later round,
// also after a restart (src/app/controller.ts `sendReminders`). A source counts only once it was read completely (src/data/pending.ts), so "not
// finished" is never read as "nothing new".

use std::future::Future;
use std::sync::Mutex;

/// Hand one notification of run `id` over: first `ask` (the system's permission question, however long it takes), then
/// `submit` — called only if `id` is still open, holding the lock the system's "time is up" also takes. None: the run
/// was over by then and nothing was handed over.
pub async fn deliver<T, R>(runs: &Mutex<Option<Runs<T>>>, id: u64, ask: impl Future<Output = ()>, submit: impl FnOnce() -> R) -> Option<R> {
    ask.await;
    with_open(runs, |is_open| is_open(id).then(submit))
}

/// Do `act` while no run can begin or end: it is given the one answer to "is this run still open?", and what it does on
/// that answer is done before the system's "time is up" or a newer wake-up can change it (GitHub#954: also how the
/// window takes a wake-up, desktop.rs `claim`).
pub fn with_open<T, R>(runs: &Mutex<Option<Runs<T>>>, act: impl FnOnce(&dyn Fn(u64) -> bool) -> R) -> R {
    let held = runs.lock().unwrap();
    act(&|id| held.as_ref().is_some_and(|r| r.is_open(id)))
}

/// The earliest the next wake-up is asked for, from the moment of asking. iOS decides when, if at all; this only says "not
/// before" (GitHub#957: 5 minutes, it was 15).
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
pub const EVERY_SECS: f64 = 5.0 * 60.0;

/// Ask for the next wake-up (true) or take the asked one back (false)? `setting`: 「后台提醒」 as the window said it, None =
/// not said yet — a process woken in the background may end before its window says anything.
pub fn wants_next(setting: Option<bool>) -> bool {
    setting != Some(false)
}

/// A wake-up began: the next one is asked for first, then the window is told of this one.
pub fn woken(setting: Option<bool>, schedule: impl FnOnce(bool), tell: impl FnOnce()) {
    schedule(wants_next(setting));
    tell();
}

/// Who started the app, as the window is told (src/app/desktop.ts `Launch`); None = cannot be said yet.
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
pub fn launched_by(in_front: bool, open_run: Option<u64>) -> Option<serde_json::Value> {
    if in_front {
        return Some(serde_json::json!({ "by": "person" }));
    }
    open_run.map(|run| serde_json::json!({ "by": "background", "run": run }))
}

/// The open run, if any, and the number the next one gets.
pub struct Runs<T> {
    next: u64,
    open: Option<(u64, T)>,
}

impl<T> Default for Runs<T> {
    fn default() -> Self {
        Runs { next: 1, open: None }
    }
}

impl<T> Runs<T> {
    /// A wake-up: its run number, and the older run's task still open (to be completed as not finished).
    pub fn start(&mut self, task: T) -> (u64, Option<T>) {
        let id = self.next;
        self.next += 1;
        let older = self.open.replace((id, task)).map(|(_, t)| t);
        (id, older)
    }

    /// The window finished run `id`: its task, when that run is still the open one.
    pub fn finish(&mut self, id: u64) -> Option<T> {
        match &self.open {
            Some((open, _)) if *open == id => self.open.take().map(|(_, t)| t),
            _ => None,
        }
    }

    /// Run `id` is the one still open (neither done nor ended by the system).
    pub fn is_open(&self, id: u64) -> bool {
        matches!(&self.open, Some((open, _)) if *open == id)
    }

    /// The number of the open run.
    #[cfg_attr(not(target_os = "ios"), allow(dead_code))]
    pub fn open_run(&self) -> Option<u64> {
        self.open.as_ref().map(|(id, _)| *id)
    }

    /// The system says time is up: the open run's number and task, if one is open.
    pub fn expire(&mut self) -> Option<(u64, T)> {
        self.open.take()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[tokio::test]
    async fn a_notification_whose_run_ends_during_the_permission_question_is_not_handed_over_and_the_next_run_hands_it_over() {
        let runs: Mutex<Option<Runs<&str>>> = Mutex::new(Some(Runs::default()));
        let submitted = AtomicUsize::new(0);
        let (a, _) = runs.lock().unwrap().as_mut().unwrap().start("a");
        // the question is on screen: its answer is held back
        let (answer, answered) = tokio::sync::oneshot::channel::<()>();
        let sending = deliver(&runs, a, async move {
            let _ = answered.await;
        }, || submitted.fetch_add(1, Ordering::SeqCst));
        tokio::pin!(sending);
        // it is waiting for the answer (did happen: the delivery started and has not finished)
        assert!(futures_poll_once(sending.as_mut()).await.is_none());
        // time is up meanwhile
        assert_eq!(runs.lock().unwrap().as_mut().unwrap().expire(), Some((a, "a")));
        answer.send(()).unwrap();
        assert_eq!(sending.await, None);
        assert_eq!(submitted.load(Ordering::SeqCst), 0);
        // the next run: the same notification goes over, once
        let (b, _) = runs.lock().unwrap().as_mut().unwrap().start("b");
        assert_eq!(deliver(&runs, b, async {}, || submitted.fetch_add(1, Ordering::SeqCst)).await, Some(0));
        assert_eq!(submitted.load(Ordering::SeqCst), 1);
        // an older run's notification, after a newer run began: refused
        assert_eq!(deliver(&runs, a, async {}, || submitted.fetch_add(1, Ordering::SeqCst)).await, None);
        assert_eq!(submitted.load(Ordering::SeqCst), 1);
    }

    /// polls the future once: Some(output) if it finished, None if it is still waiting
    async fn futures_poll_once<F: Future + Unpin>(mut f: F) -> Option<F::Output> {
        std::future::poll_fn(|cx| std::task::Poll::Ready(match std::pin::Pin::new(&mut f).poll(cx) {
            std::task::Poll::Ready(v) => Some(v),
            std::task::Poll::Pending => None,
        }))
        .await
    }

    /// GitHub#957: the chain of wake-ups does not break when the process ends early or before the window has spoken
    #[test]
    fn a_wake_up_asks_for_the_next_one_first_and_only_a_clear_off_takes_it_back() {
        for (setting, asks) in [(None, true), (Some(true), true), (Some(false), false)] {
            let steps = Mutex::new(vec![]);
            woken(setting, |on| steps.lock().unwrap().push(if on { "ask" } else { "take back" }), || steps.lock().unwrap().push("tell"));
            assert_eq!(*steps.lock().unwrap(), vec![if asks { "ask" } else { "take back" }, "tell"], "{setting:?}");
        }
        assert_eq!(EVERY_SECS, 300.0);
    }

    #[test]
    fn who_started_the_app_is_said_only_once_it_is_known() {
        let mut r = Runs::default();
        assert_eq!(launched_by(false, r.open_run()), None);
        let (id, _) = r.start(());
        assert_eq!(launched_by(false, r.open_run()), Some(serde_json::json!({ "by": "background", "run": id })));
        // a person has it in front, whatever the system woke it for
        assert_eq!(launched_by(true, r.open_run()), Some(serde_json::json!({ "by": "person" })));
        r.expire();
        assert_eq!(launched_by(false, r.open_run()), None);
    }

    #[test]
    fn a_run_is_completed_once_by_whichever_comes_first() {
        let mut r = Runs::default();
        let (a, older) = r.start("a");
        assert_eq!(older, None);
        assert_eq!(r.finish(a), Some("a"));
        // time is up after it was done: nothing left
        assert_eq!(r.expire(), None);
        assert_eq!(r.finish(a), None);

        let (b, _) = r.start("b");
        assert_ne!(a, b);
        assert!(r.is_open(b));
        assert_eq!(r.expire(), Some((b, "b")));
        assert!(!r.is_open(b));
        // the window's late "done" for the run the system already ended completes nothing
        assert_eq!(r.finish(b), None);
    }

    #[test]
    fn a_new_wake_up_hands_back_the_older_open_run_and_a_done_for_it_is_ignored() {
        let mut r = Runs::default();
        let (a, _) = r.start(1);
        let (b, older) = r.start(2);
        assert_eq!(older, Some(1));
        assert!(!r.is_open(a));
        assert_eq!(r.finish(a), None);
        assert_eq!(r.finish(b), Some(2));
        assert!(!r.is_open(b));
    }
}

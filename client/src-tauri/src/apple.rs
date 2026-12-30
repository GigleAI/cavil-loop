// macOS and iOS: notifications through the system's current notification API
// (UserNotifications); on macOS also keeping the app awake while its window is closed, on iOS the
// number on the app's icon (GitHub#778: the same API on both, so one copy of this code; the Tauri
// plugin's reasons below hold there too, and it has no way to set the icon's number).
//
// Why not the Tauri notification plugin (checked against plugins-workspace
// 4356356d, plugin 2.7.0): on macOS it never asks for permission (it reports
// "granted" unconditionally) and it drops the system's error when a
// notification is refused — the app could not tell the user that macOS is
// blocking it. A click on a notification is reported there too; here the
// delegate below does it. UserNotifications is also what Electron used, so the
// CI results can be compared with #146's.

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::{Bool, NSObject, NSObjectProtocol, ProtocolObject};
use objc2::{define_class, msg_send, AnyThread};
#[cfg(target_os = "macos")]
use objc2_foundation::{NSActivityOptions, NSProcessInfo};
use objc2_foundation::{NSArray, NSBundle, NSError, NSString};
use objc2_user_notifications::{
    UNAuthorizationOptions, UNMutableNotificationContent, UNNotification, UNNotificationPresentationOptions, UNNotificationRequest,
    UNNotificationResponse, UNNotificationSound, UNUserNotificationCenter, UNUserNotificationCenterDelegate,
};
use crate::desktop::NotTaken;
use std::sync::{Mutex, OnceLock};

/// What a click on a notification does (set once at start): gets the notification's id.
static ON_CLICK: OnceLock<Box<dyn Fn(String) + Send + Sync>> = OnceLock::new();

define_class!(
    // SAFETY: NSObject has no subclassing requirements; no ivars, nothing to drop.
    #[unsafe(super(NSObject))]
    #[name = "CavilNotificationDelegate"]
    struct Delegate;

    unsafe impl NSObjectProtocol for Delegate {}

    unsafe impl UNUserNotificationCenterDelegate for Delegate {
        /// Shown also while the app is in front (by default macOS would drop it silently).
        #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
        fn will_present(
            &self,
            _center: &UNUserNotificationCenter,
            _notification: &UNNotification,
            completion: &block2::DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
        ) {
            completion.call((UNNotificationPresentationOptions::Banner
                | UNNotificationPresentationOptions::List
                | UNNotificationPresentationOptions::Sound,));
        }

        #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
        fn did_receive(
            &self,
            _center: &UNUserNotificationCenter,
            response: &UNNotificationResponse,
            completion: &block2::DynBlock<dyn Fn()>,
        ) {
            let id = response.notification().request().identifier().to_string();
            if let Some(f) = ON_CLICK.get() {
                f(id);
            }
            completion.call(());
        }
    }
);

/// The notification center exists only for a bundled app (`npm start` runs an unbundled binary,
/// where asking for it crashes the process).
fn bundled() -> bool {
    NSBundle::mainBundle().bundleIdentifier().is_some()
}

/// Called once at start: clicks go to `on_click`; on macOS the app is not put to sleep while its window is closed.
pub fn setup(on_click: impl Fn(String) + Send + Sync + 'static) {
    let _ = ON_CLICK.set(Box::new(on_click));
    // App Nap would suspend a windowless app: the sync beat, and so the reminders, would stop.
    #[cfg(target_os = "macos")]
    {
        let activity = NSProcessInfo::processInfo().beginActivityWithOptions_reason(
            NSActivityOptions::UserInitiatedAllowingIdleSystemSleep,
            &NSString::from_str(&cavil_core::i18n::tr("Cavil Loop 在后台同步并提醒待处理条目", &[])),
        );
        // kept for the life of the process: ending the activity would let App Nap back in
        std::mem::forget(activity);
    }
    if !bundled() {
        return;
    }
    let delegate: Retained<Delegate> = unsafe { msg_send![Delegate::alloc(), init] };
    UNUserNotificationCenter::currentNotificationCenter().setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
    // the center holds its delegate weakly: it must live as long as the process
    std::mem::forget(delegate);
}

fn describe(err: *mut NSError) -> Option<String> {
    if err.is_null() {
        None
    } else {
        Some(unsafe { &*err }.localizedDescription().to_string())
    }
}

/// Ask for permission (the first time macOS shows its "allow?" prompt; once decided it answers at
/// once). Everything Objective-C stays in this function: only the receiver crosses an await.
fn ask_permission() -> tokio::sync::oneshot::Receiver<()> {
    let (tx, rx) = tokio::sync::oneshot::channel::<()>();
    let tx = Mutex::new(Some(tx));
    let asked = RcBlock::new(move |_granted: Bool, _err: *mut NSError| {
        if let Some(tx) = tx.lock().unwrap().take() {
            let _ = tx.send(());
        }
    });
    UNUserNotificationCenter::currentNotificationCenter().requestAuthorizationWithOptions_completionHandler(
        UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound | UNAuthorizationOptions::Badge,
        &asked,
    );
    rx
}

/// Hand one notification to the system; the receiver gets its answer.
fn add_request(id: &str, title: &str, body: &str) -> tokio::sync::oneshot::Receiver<Result<(), String>> {
    let content = UNMutableNotificationContent::new();
    content.setTitle(&NSString::from_str(title));
    content.setBody(&NSString::from_str(body));
    content.setSound(Some(&UNNotificationSound::defaultSound()));
    let request = UNNotificationRequest::requestWithIdentifier_content_trigger(&NSString::from_str(id), &content, None);
    let (tx, rx) = tokio::sync::oneshot::channel::<Result<(), String>>();
    let tx = Mutex::new(Some(tx));
    let done = RcBlock::new(move |err: *mut NSError| {
        if let Some(tx) = tx.lock().unwrap().take() {
            let _ = tx.send(match describe(err) {
                None => Ok(()),
                Some(m) => Err(m),
            });
        }
    });
    UNUserNotificationCenter::currentNotificationCenter().addNotificationRequest_withCompletionHandler(&request, Some(&done));
    rx
}

/// Take back every notification of this app still sitting in Notification Center (GitHub#185:
/// switching to the app clears them together with the unread badge). Only this app's own.
pub fn clear_delivered() {
    if !bundled() {
        return;
    }
    UNUserNotificationCenter::currentNotificationCenter().removeAllDeliveredNotifications();
}

/// GitHub#369: take back the one notification with this id (the one clicked) from Notification
/// Center; every other notification of this app stays, including others about the same item.
pub fn clear_delivered_one(id: &str) {
    if !bundled() {
        return;
    }
    let id = NSString::from_str(id);
    let ids = NSArray::from_slice(&[&*id]);
    UNUserNotificationCenter::currentNotificationCenter().removeDeliveredNotificationsWithIdentifiers(&ids);
}

/// GitHub#522: take back every notification of this app still in Notification Center that is about this
/// item (`desktop::ids_for_item`: its id names the item), whichever start of the app sent it; the others
/// stay. The list comes from the system; when it cannot be had, nothing is taken back (never all of them).
pub fn clear_delivered_for(key: &str) {
    if !bundled() {
        return;
    }
    let key = key.to_string();
    let done = RcBlock::new(move |list: std::ptr::NonNull<NSArray<UNNotification>>| {
        // SAFETY: the system hands a valid array that lives for the call
        let list = unsafe { list.as_ref() };
        let ids: Vec<String> = (0..list.count()).map(|i| list.objectAtIndex(i).request().identifier().to_string()).collect();
        let pick = crate::desktop::ids_for_item(&ids, &key);
        if pick.is_empty() {
            return;
        }
        let names: Vec<Retained<NSString>> = pick.iter().map(|s| NSString::from_str(s)).collect();
        let refs: Vec<&NSString> = names.iter().map(|s| &**s).collect();
        UNUserNotificationCenter::currentNotificationCenter().removeDeliveredNotificationsWithIdentifiers(&NSArray::from_slice(&refs));
    });
    UNUserNotificationCenter::currentNotificationCenter().getDeliveredNotificationsWithCompletionHandler(&done);
}

/// One notification. Resolves with what the system said: Ok once it accepted the request (that is not
/// proof it was on screen), Err with its own words
/// (e.g. "Notifications are not allowed for this application").
pub async fn notify(id: &str, title: &str, body: &str) -> Result<(), NotTaken> {
    if !bundled() {
        return Err(cavil_core::i18n::tr("未打包的开发版不能发系统通知", &[]).into());
    }
    // the answer itself is not needed: a refusal comes back from the request below, in the system's words
    let asked = ask_permission();
    let _ = tokio::time::timeout(std::time::Duration::from_secs(60), asked).await;
    taken(add_request(id, title, body)).await
}

/// The system's answer to one request, waited for 15 s. None by then: whether it was shown is not known (GitHub#957).
async fn taken(answered: tokio::sync::oneshot::Receiver<Result<(), String>>) -> Result<(), NotTaken> {
    match tokio::time::timeout(std::time::Duration::from_secs(15), answered).await {
        Ok(Ok(r)) => r.map_err(NotTaken::from),
        _ => Err(NotTaken { why: cavil_core::i18n::tr("系统没有回应这条通知（等了 15 秒）", &[]), unknown: true }),
    }
}

/// GitHub#957, iOS: the ids of this app's notifications in Notification Center; None = the system did not say (within 10 s).
#[cfg(target_os = "ios")]
pub async fn delivered_ids() -> Option<Vec<String>> {
    if !bundled() {
        return None;
    }
    tokio::time::timeout(std::time::Duration::from_secs(10), delivered_request()).await.ok()?.ok()
}

/// Everything Objective-C stays here: only the receiver crosses an await.
#[cfg(target_os = "ios")]
fn delivered_request() -> tokio::sync::oneshot::Receiver<Vec<String>> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let tx = Mutex::new(Some(tx));
    let done = RcBlock::new(move |list: std::ptr::NonNull<NSArray<UNNotification>>| {
        // SAFETY: the system hands a valid array that lives for the call
        let list = unsafe { list.as_ref() };
        let ids = (0..list.count()).map(|i| list.objectAtIndex(i).request().identifier().to_string()).collect();
        if let Some(tx) = tx.lock().unwrap().take() {
            let _ = tx.send(ids);
        }
    });
    UNUserNotificationCenter::currentNotificationCenter().getDeliveredNotificationsWithCompletionHandler(&done);
    rx
}

/// GitHub#957, iOS: does a person have the app in front (or is it just coming there)? UIApplication's own `applicationState`:
/// 0 active, 1 inactive (a start by hand passes through it), 2 background. On the main thread.
#[cfg(target_os = "ios")]
pub fn in_front() -> bool {
    use objc2::runtime::{AnyClass, AnyObject};
    let Some(cls) = AnyClass::get(c"UIApplication") else { return false };
    // SAFETY: `sharedApplication` and `applicationState` are UIApplication's own methods with these signatures; the caller
    // runs this on the main thread, as UIKit requires
    unsafe {
        let app: *mut AnyObject = msg_send![cls, sharedApplication];
        if app.is_null() {
            return false;
        }
        let state: objc2_foundation::NSInteger = msg_send![app, applicationState];
        state != 2
    }
}

/// GitHub#778, iOS: the system's side of the app icon's number. The rule every write follows — one at a time, the
/// number wanted now, an ask replaced by a newer one writes nothing — is `crate::icon_badge`; this only talks to iOS.
#[cfg(target_os = "ios")]
struct Ios;

#[cfg(target_os = "ios")]
#[async_trait::async_trait]
impl crate::icon_badge::BadgeSystem for Ios {
    async fn permission(&self) -> Option<crate::icon_badge::Permission> {
        use crate::icon_badge::Permission;
        use objc2_user_notifications::{UNAuthorizationStatus as St, UNNotificationSetting as Setting};
        if !bundled() {
            return None;
        }
        let (status, badge) = tokio::time::timeout(std::time::Duration::from_secs(10), permission_request()).await.ok()?.ok()?;
        Some(if status == St::NotDetermined {
            Permission::NotDetermined
        } else if matches!(status, St::Authorized | St::Provisional | St::Ephemeral) && badge == Setting::Enabled {
            Permission::Allowed
        } else {
            Permission::NotAllowed
        })
    }
    /// the system's question, waited for up to a minute; a "yes" after that still reaches the icon (`ask_with_badge`)
    async fn ask(&self) {
        let _ = tokio::time::timeout(std::time::Duration::from_secs(60), ask_with_badge()).await;
    }
    /// the system's confirmation whenever it comes; how long to wait for it, and what a late one means, is the gate's
    fn submit(&self, n: i64) -> tokio::sync::oneshot::Receiver<Option<String>> {
        badge_request(n)
    }
}

/// the one gate every write of the icon's number goes through
#[cfg(target_os = "ios")]
static ICON: std::sync::LazyLock<std::sync::Arc<crate::icon_badge::IconBadge<Ios>>> =
    std::sync::LazyLock::new(|| crate::icon_badge::IconBadge::new(Ios, std::time::Duration::from_secs(15)));

/// GitHub#778, iOS: where a late "yes" reports how its write ended (desktop.rs records it in test mode)
#[cfg(target_os = "ios")]
static ON_LATE: OnceLock<Box<dyn Fn(&crate::icon_badge::BadgeResult) + Send + Sync>> = OnceLock::new();

#[cfg(target_os = "ios")]
pub fn on_late_badge(f: impl Fn(&crate::icon_badge::BadgeResult) + Send + Sync + 'static) {
    let _ = ON_LATE.set(Box::new(f));
}

/// The system's answer on what this app may do: (authorization status, the "Badges" setting).
/// Everything Objective-C stays here: only the receiver crosses an await.
#[cfg(target_os = "ios")]
fn permission_request() -> tokio::sync::oneshot::Receiver<(objc2_user_notifications::UNAuthorizationStatus, objc2_user_notifications::UNNotificationSetting)> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let tx = Mutex::new(Some(tx));
    let done = RcBlock::new(move |s: std::ptr::NonNull<objc2_user_notifications::UNNotificationSettings>| {
        // SAFETY: the system hands a valid settings object that lives for the call
        let s = unsafe { s.as_ref() };
        if let Some(tx) = tx.lock().unwrap().take() {
            let _ = tx.send((s.authorizationStatus(), s.badgeSetting()));
        }
    });
    UNUserNotificationCenter::currentNotificationCenter().getNotificationSettingsWithCompletionHandler(&done);
    rx
}

/// Hand the number to the system; the receiver gets its error, if any. Objective-C stays here.
#[cfg(target_os = "ios")]
fn badge_request(count: i64) -> tokio::sync::oneshot::Receiver<Option<String>> {
    let (tx, rx) = tokio::sync::oneshot::channel::<Option<String>>();
    let tx = Mutex::new(Some(tx));
    let done = RcBlock::new(move |err: *mut NSError| {
        if let Some(tx) = tx.lock().unwrap().take() {
            let _ = tx.send(describe(err));
        }
    });
    UNUserNotificationCenter::currentNotificationCenter().setBadgeCount_withCompletionHandler(count as objc2_foundation::NSInteger, Some(&done));
    rx
}

/// Ask the person (the system's "allow notifications?" question, badges included). A "yes" goes through the same
/// gate as every other write (`IconBadge::granted_later`: the number wanted now, in turn), however late it comes.
#[cfg(target_os = "ios")]
fn ask_with_badge() -> tokio::sync::oneshot::Receiver<()> {
    let (tx, rx) = tokio::sync::oneshot::channel::<()>();
    let tx = Mutex::new(Some(tx));
    let asked = RcBlock::new(move |granted: Bool, _err: *mut NSError| {
        if granted.as_bool() {
            tauri::async_runtime::spawn(async {
                let r = ICON.granted_later().await;
                if let Some(f) = ON_LATE.get() {
                    f(&r);
                }
                if let Some(m) = r.message() {
                    eprintln!("cavil: {m}");
                }
            });
        }
        if let Some(tx) = tx.lock().unwrap().take() {
            let _ = tx.send(());
        }
    });
    UNUserNotificationCenter::currentNotificationCenter().requestAuthorizationWithOptions_completionHandler(
        UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound | UNAuthorizationOptions::Badge,
        &asked,
    );
    rx
}

/// GitHub#778, iOS: the window asks for `count` on the app icon (0 takes it away): whether the person was asked, and
/// how it ended (`crate::icon_badge`).
#[cfg(target_os = "ios")]
pub async fn set_badge(count: i64) -> (bool, crate::icon_badge::BadgeResult) {
    ICON.set(count).await
}

/// GitHub#778, iOS, test mode only: the number the system holds on the app icon now (UIApplication's own
/// `applicationIconBadgeNumber`, read on the main thread) — what the simulator check compares with what was asked.
#[cfg(target_os = "ios")]
pub fn shown_badge() -> i64 {
    use objc2::runtime::{AnyClass, AnyObject};
    let Some(cls) = AnyClass::get(c"UIApplication") else { return -1 };
    // SAFETY: `sharedApplication` and `applicationIconBadgeNumber` are UIApplication's own methods with these
    // signatures; the caller runs this on the main thread, as UIKit requires
    unsafe {
        let app: *mut AnyObject = msg_send![cls, sharedApplication];
        if app.is_null() {
            return -1;
        }
        let n: objc2_foundation::NSInteger = msg_send![app, applicationIconBadgeNumber];
        n as i64
    }
}

/// GitHub#954, iOS, test mode only: what the system does to an app it left in the background for long. It takes the
/// app's scene away (`connect` false) and gives it one again when the person comes back (`connect` true). A simulator
/// cannot be made to do that, so the scene's own delegate (tao's) gets the system's messages from here. The disconnect
/// arrives from the run loop, outside every callback of the app, as the system's does. Returns what was found: the
/// system's version and each connected scene's delegate class. On the main thread.
#[cfg(target_os = "ios")]
pub fn scene_message(connect: bool) -> serde_json::Value {
    use objc2::runtime::{AnyClass, AnyObject};
    use objc2::sel;
    let system = objc2_foundation::NSProcessInfo::processInfo().operatingSystemVersionString().to_string();
    let mut delegates: Vec<String> = Vec::new();
    let mut sent = 0;
    // SAFETY: UIKit's and Foundation's own methods with these signatures, on the main thread
    unsafe {
        let app: Option<Retained<AnyObject>> = AnyClass::get(c"UIApplication").and_then(|c| msg_send![c, sharedApplication]);
        let scenes: Option<Retained<AnyObject>> = app.and_then(|a| msg_send![&*a, connectedScenes]);
        let scenes: Option<Retained<NSArray<AnyObject>>> = scenes.and_then(|s| msg_send![&*s, allObjects]);
        for i in 0..scenes.as_ref().map_or(0, |s| s.count()) {
            let scene = scenes.as_ref().unwrap().objectAtIndex(i);
            let delegate: Option<Retained<AnyObject>> = msg_send![&*scene, delegate];
            let Some(delegate) = delegate else {
                delegates.push("none".to_string());
                continue;
            };
            let class = delegate.class().name().to_string_lossy().into_owned();
            let ours = class == "TaoSceneDelegate";
            delegates.push(class);
            if !ours {
                continue;
            }
            if connect {
                let session: Option<Retained<AnyObject>> = msg_send![&*scene, session];
                let options: Option<Retained<AnyObject>> = AnyClass::get(c"UISceneConnectionOptions").and_then(|c| msg_send![c, new]);
                let (Some(session), Some(options)) = (session, options) else { continue };
                let () = msg_send![&*delegate, scene: &*scene, willConnectToSession: &*session, options: &*options];
            } else {
                let () = msg_send![&*delegate, performSelectorOnMainThread: sel!(sceneDidDisconnect:), withObject: &*scene, waitUntilDone: Bool::NO];
            }
            sent += 1;
        }
    }
    serde_json::json!({ "system": system, "delegates": delegates, "sent": sent })
}

// ---- GitHub#779, iOS: the background reminder (the rule each wake-up follows: crate::bg_refresh) ----------------

// BGTaskScheduler lives in the BackgroundTasks framework; it is reached by name below, so only the link is needed
#[cfg(target_os = "ios")]
#[link(name = "BackgroundTasks", kind = "framework")]
extern "C" {}

/// What one wake-up holds on to until it is completed: the system's task, or (test mode) a UIKit background task.
#[cfg(target_os = "ios")]
pub enum Wake {
    System(Retained<objc2::runtime::AnyObject>),
    /// test mode only: `desktop::bg_proxy` — the same run, with UIKit's background time instead of the system's task
    Proxy(usize),
}

// SAFETY: BGTask's completion and UIKit's endBackgroundTask may be called from any thread (Apple's documentation);
// nothing else is done with the object
#[cfg(target_os = "ios")]
unsafe impl Send for Wake {}

#[cfg(target_os = "ios")]
pub static RUNS: Mutex<Option<crate::bg_refresh::Runs<Wake>>> = Mutex::new(None);

/// GitHub#779: what the app tells iOS its refresh task is called: the bundle id + `.refresh` (Info.ios.plist lists the
/// same name — tests/unit checks the two agree)
#[cfg(target_os = "ios")]
fn refresh_id() -> Option<Retained<NSString>> {
    let b = NSBundle::mainBundle().bundleIdentifier()?;
    Some(NSString::from_str(&format!("{b}.refresh")))
}

#[cfg(target_os = "ios")]
fn scheduler() -> Option<Retained<objc2::runtime::AnyObject>> {
    let cls = objc2::runtime::AnyClass::get(c"BGTaskScheduler")?;
    unsafe { msg_send![cls, sharedScheduler] }
}

#[cfg(target_os = "ios")]
fn complete(w: Wake, ok: bool) {
    match w {
        Wake::System(task) => unsafe {
            let () = msg_send![&*task, setTaskCompletedWithSuccess: Bool::new(ok)];
        },
        Wake::Proxy(id) => end_ui_background(id),
    }
}

/// One wake-up begins: the older one still open is completed as not finished; `on_wake` gets the run's number.
#[cfg(target_os = "ios")]
fn wake(w: Wake, on_wake: &(dyn Fn(u64) + Send + Sync)) -> u64 {
    let (id, older) = RUNS.lock().unwrap().get_or_insert_with(Default::default).start(w);
    if let Some(o) = older {
        complete(o, false);
    }
    on_wake(id);
    id
}

/// The system says time is up: the open run is completed as not finished. Returns its number.
#[cfg(target_os = "ios")]
fn expire() -> Option<u64> {
    let (id, w) = RUNS.lock().unwrap().as_mut()?.expire()?;
    complete(w, false);
    Some(id)
}

/// GitHub#779: one notification of background run `run`. The permission question is waited for as `notify` does; the
/// request goes to the system only if the run is still open then, in one step with that check (`bg_refresh::deliver`).
/// None: the run was over, nothing handed over.
#[cfg(target_os = "ios")]
pub async fn notify_in_run(run: u64, id: &str, title: &str, body: &str) -> Option<Result<(), NotTaken>> {
    if !bundled() {
        return Some(Err(cavil_core::i18n::tr("未打包的开发版不能发系统通知", &[]).into()));
    }
    let asked = async {
        let _ = tokio::time::timeout(std::time::Duration::from_secs(60), ask_permission()).await;
    };
    let answered = crate::bg_refresh::deliver(&RUNS, run, asked, || add_request(id, title, body)).await?;
    Some(taken(answered).await)
}

/// GitHub#779, test mode (no real notification): the same one-step check, with nothing to ask and nothing handed over.
#[cfg(target_os = "ios")]
pub async fn record_in_run(run: u64) -> bool {
    crate::bg_refresh::deliver(&RUNS, run, async {}, || ()).await.is_some()
}

/// The window finished run `id` (`finished`: the round read through). False: that run is not open any more.
#[cfg(target_os = "ios")]
pub fn bg_done(id: u64, finished: bool) -> bool {
    let w = RUNS.lock().unwrap().as_mut().and_then(|r| r.finish(id));
    match w {
        Some(w) => {
            complete(w, finished);
            true
        }
        None => false,
    }
}

/// Called once at start, before launching ends (iOS refuses a handler registered later): every wake-up of the refresh
/// task goes to `on_wake` (the run's number); `on_expire` hears when the system ended one before the window was done.
/// Err: the system would not take the handler (its words, or ours).
#[cfg(target_os = "ios")]
pub fn bg_register(on_wake: impl Fn(u64) + Send + Sync + 'static, on_expire: impl Fn(u64) + Send + Sync + 'static) -> Result<(), String> {
    use objc2::runtime::AnyObject;
    let id = refresh_id().ok_or_else(|| "no bundle id (an unbundled build)".to_string())?;
    let sched = scheduler().ok_or_else(|| "BGTaskScheduler is not there".to_string())?;
    let on_expire: std::sync::Arc<dyn Fn(u64) + Send + Sync> = std::sync::Arc::new(on_expire);
    let handler = RcBlock::new(move |task: std::ptr::NonNull<AnyObject>| {
        // SAFETY: the system hands a valid BGTask; retained here until it is completed
        let Some(task) = (unsafe { Retained::retain(task.as_ptr()) }) else { return };
        let ex = on_expire.clone();
        let expired = RcBlock::new(move || {
            if let Some(id) = expire() {
                ex(id);
            }
        });
        unsafe {
            let () = msg_send![&*task, setExpirationHandler: &*expired];
        }
        wake(Wake::System(task), &on_wake);
    });
    let ok: Bool = unsafe {
        msg_send![&*sched, registerForTaskWithIdentifier: &*id, usingQueue: std::ptr::null::<AnyObject>(), launchHandler: &*handler]
    };
    if ok.as_bool() {
        Ok(())
    } else {
        Err("the system did not take the handler (is the name listed in Info.plist?)".to_string())
    }
}

/// Ask iOS for the next wake-up, no earlier than `after_secs` from now (`on`), or take every asked one back (`!on`).
/// iOS decides when, if at all. Err: its words.
#[cfg(target_os = "ios")]
pub fn bg_schedule(on: bool, after_secs: f64) -> Result<(), String> {
    use objc2::rc::Allocated;
    use objc2::runtime::{AnyClass, AnyObject};
    let id = refresh_id().ok_or_else(|| "no bundle id (an unbundled build)".to_string())?;
    let sched = scheduler().ok_or_else(|| "BGTaskScheduler is not there".to_string())?;
    if !on {
        unsafe {
            let () = msg_send![&*sched, cancelTaskRequestWithIdentifier: &*id];
        }
        return Ok(());
    }
    let cls = AnyClass::get(c"BGAppRefreshTaskRequest").ok_or_else(|| "BGAppRefreshTaskRequest is not there".to_string())?;
    let date_cls = AnyClass::get(c"NSDate").ok_or_else(|| "NSDate is not there".to_string())?;
    unsafe {
        let req: Allocated<AnyObject> = msg_send![cls, alloc];
        let req: Option<Retained<AnyObject>> = msg_send![req, initWithIdentifier: &*id];
        let req = req.ok_or_else(|| "the request could not be made".to_string())?;
        let at: Option<Retained<AnyObject>> = msg_send![date_cls, dateWithTimeIntervalSinceNow: after_secs];
        let () = msg_send![&*req, setEarliestBeginDate: at.as_deref()];
        let mut err: *mut NSError = std::ptr::null_mut();
        let ok: Bool = msg_send![&*sched, submitTaskRequest: &*req, error: &mut err];
        if ok.as_bool() {
            Ok(())
        } else {
            Err(describe(err).unwrap_or_else(|| "refused without a reason".to_string()))
        }
    }
}

/// Test mode only (`desktop::bg_proxy`): begin UIKit's background time (about 30 s) for a run that starts later
/// (`bg_proxy_wake`). When it runs out the open run expires (`on_expire`), or — not started yet — it simply ends.
/// None: UIKit gave none.
#[cfg(target_os = "ios")]
pub fn bg_proxy_begin(on_expire: impl Fn(u64) + Send + Sync + 'static) -> Option<usize> {
    use objc2::runtime::{AnyClass, AnyObject};
    use std::sync::atomic::{AtomicUsize, Ordering};
    let cls = AnyClass::get(c"UIApplication")?;
    let mine = std::sync::Arc::new(AtomicUsize::new(0));
    let m = mine.clone();
    let expired = RcBlock::new(move || match expire() {
        Some(id) => on_expire(id),
        None => end_ui_background(m.load(Ordering::SeqCst)),
    });
    let bg: usize = unsafe {
        let app: *mut AnyObject = msg_send![cls, sharedApplication];
        if app.is_null() {
            return None;
        }
        msg_send![app, beginBackgroundTaskWithExpirationHandler: &*expired]
    };
    // UIBackgroundTaskInvalid
    if bg == 0 {
        return None;
    }
    mine.store(bg, Ordering::SeqCst);
    Some(bg)
}

/// Test mode only: the run held by `bg_proxy_begin`'s background time `bg` starts.
#[cfg(target_os = "ios")]
pub fn bg_proxy_wake(bg: usize, on_wake: impl Fn(u64) + Send + Sync + 'static) -> u64 {
    wake(Wake::Proxy(bg), &on_wake)
}

#[cfg(target_os = "ios")]
fn end_ui_background(bg: usize) {
    use objc2::runtime::{AnyClass, AnyObject};
    let Some(cls) = AnyClass::get(c"UIApplication") else { return };
    unsafe {
        let app: *mut AnyObject = msg_send![cls, sharedApplication];
        if !app.is_null() {
            let () = msg_send![app, endBackgroundTask: bg];
        }
    }
}

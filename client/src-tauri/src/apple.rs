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
pub async fn notify(id: &str, title: &str, body: &str) -> Result<(), String> {
    if !bundled() {
        return Err(cavil_core::i18n::tr("未打包的开发版不能发系统通知", &[]));
    }
    // the answer itself is not needed: a refusal comes back from the request below, in the system's words
    let asked = ask_permission();
    let _ = tokio::time::timeout(std::time::Duration::from_secs(60), asked).await;
    let answered = add_request(id, title, body);
    match tokio::time::timeout(std::time::Duration::from_secs(15), answered).await {
        Ok(Ok(r)) => r,
        _ => Err(cavil_core::i18n::tr("系统没有回应这条通知（等了 15 秒）", &[])),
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
    async fn write(&self, n: i64) -> Result<(), String> {
        match tokio::time::timeout(std::time::Duration::from_secs(15), badge_request(n)).await {
            Ok(Ok(None)) => Ok(()),
            Ok(Ok(Some(e))) => Err(e),
            _ => Err(cavil_core::i18n::tr("系统没有回应图标数字的设置（等了 15 秒）", &[])),
        }
    }
}

/// the one gate every write of the icon's number goes through
#[cfg(target_os = "ios")]
static ICON: std::sync::LazyLock<crate::icon_badge::IconBadge<Ios>> = std::sync::LazyLock::new(|| crate::icon_badge::IconBadge::new(Ios));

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

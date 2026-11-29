// The iOS keychain (GitHub#778): where the iPhone / iPad app keeps the GitHub sign-in. An iOS app
// cannot start a program, so the macOS way (`/usr/bin/security`, platform::MacKeychainStore) is not
// available there; this calls the system's keychain API instead. Same service / account names as
// macOS, so it is the same entry an Apple developer sees in both places.
//
// Two layers, as for the Windows Credential Manager (wincred.rs), so that what the app decides is
// tested on every system:
//   - `KeychainApi`: the three calls the system offers (read / write / delete one generic password by
//     service and account). The real one (`System`, iOS only) goes through the Security framework; the
//     tests use a fake.
//   - `IosKeychainStore`: everything that decides — the shape check, and what each answer means. Only
//     "the system says there is no such item" (errSecItemNotFound) is "none"; every other failure, and
//     a stored value that is not text, is an error — never "not signed in".
//
// The secret goes to the system as bytes; it is never written anywhere else (the app's data folder
// holds the cache only).

use crate::i18n::Said;
use crate::platform::{assert_token_shape, CredentialStore, KEYCHAIN_ACCOUNT, KEYCHAIN_SERVICE};
use async_trait::async_trait;
use std::sync::Arc;

/// The system's "no such item" (errSecItemNotFound).
pub const NOT_FOUND: i32 = -25300;

/// What one read answered.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Read {
    Found(Vec<u8>),
    NotFound,
    /// the system's status code (OSStatus)
    Failed(i32),
}

/// The keychain's three calls for one generic password.
pub trait KeychainApi: Send + Sync {
    fn read(&self, service: &str, account: &str) -> Read;
    /// creates the item or replaces its value
    fn write(&self, service: &str, account: &str, secret: &[u8]) -> Result<(), i32>;
    /// Err(NOT_FOUND) when there was nothing to delete
    fn delete(&self, service: &str, account: &str) -> Result<(), i32>;
}

fn code(c: i32) -> String {
    format!("OSStatus {c}")
}

pub struct IosKeychainStore {
    api: Arc<dyn KeychainApi>,
}

impl IosKeychainStore {
    pub fn new(api: Arc<dyn KeychainApi>) -> IosKeychainStore {
        IosKeychainStore { api }
    }

    /// The real keychain (iOS only).
    #[cfg(target_os = "ios")]
    pub fn system() -> IosKeychainStore {
        IosKeychainStore::new(Arc::new(System))
    }
}

#[async_trait]
impl CredentialStore for IosKeychainStore {
    fn persistent(&self) -> bool {
        true
    }
    async fn get(&self) -> Result<Option<String>, Said> {
        match self.api.read(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT) {
            Read::Found(bytes) => match String::from_utf8(bytes) {
                Ok(s) => Ok(Some(s.trim().to_string()).filter(|s| !s.is_empty())),
                // something is stored there, and it is not what this app writes: not "nothing stored"
                Err(_) => Err(Said::new("读取钥匙串失败：{e}", &[("e", "not UTF-8 text")], "system")),
            },
            Read::NotFound => Ok(None),
            Read::Failed(c) => Err(Said::new("读取钥匙串失败：{e}", &[("e", &code(c))], "system")),
        }
    }
    async fn set(&self, token: &str) -> Result<(), Said> {
        assert_token_shape(token)?;
        self.api
            .write(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT, token.as_bytes())
            .map_err(|c| Said::new("写入钥匙串失败：{e}", &[("e", &code(c))], "system"))
    }
    /// Nothing there to delete is done too.
    async fn clear(&self) -> Result<(), Said> {
        match self.api.delete(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT) {
            Ok(()) | Err(NOT_FOUND) => Ok(()),
            Err(c) => Err(Said::new("删除钥匙串条目失败：{e}", &[("e", &code(c))], "system")),
        }
    }
}

/// The real calls (Security framework: SecItemCopyMatching / SecItemAdd + SecItemUpdate / SecItemDelete).
#[cfg(target_os = "ios")]
pub struct System;

#[cfg(target_os = "ios")]
impl KeychainApi for System {
    fn read(&self, service: &str, account: &str) -> Read {
        match security_framework::passwords::get_generic_password(service, account) {
            Ok(bytes) => Read::Found(bytes),
            Err(e) if e.code() == NOT_FOUND => Read::NotFound,
            Err(e) => Read::Failed(e.code()),
        }
    }
    fn write(&self, service: &str, account: &str, secret: &[u8]) -> Result<(), i32> {
        security_framework::passwords::set_generic_password(service, account, secret).map_err(|e| e.code())
    }
    fn delete(&self, service: &str, account: &str) -> Result<(), i32> {
        security_framework::passwords::delete_generic_password(service, account).map_err(|e| e.code())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::sync::Mutex;

    /// A keychain in memory; `fail` makes every call answer that status instead.
    #[derive(Default)]
    struct Fake {
        items: Mutex<HashMap<(String, String), Vec<u8>>>,
        fail: Mutex<Option<i32>>,
    }

    impl KeychainApi for Fake {
        fn read(&self, service: &str, account: &str) -> Read {
            if let Some(c) = *self.fail.lock().unwrap() {
                return Read::Failed(c);
            }
            match self.items.lock().unwrap().get(&(service.into(), account.into())) {
                Some(v) => Read::Found(v.clone()),
                None => Read::NotFound,
            }
        }
        fn write(&self, service: &str, account: &str, secret: &[u8]) -> Result<(), i32> {
            if let Some(c) = *self.fail.lock().unwrap() {
                return Err(c);
            }
            self.items.lock().unwrap().insert((service.into(), account.into()), secret.to_vec());
            Ok(())
        }
        fn delete(&self, service: &str, account: &str) -> Result<(), i32> {
            if let Some(c) = *self.fail.lock().unwrap() {
                return Err(c);
            }
            self.items.lock().unwrap().remove(&(service.into(), account.into())).map(|_| ()).ok_or(NOT_FOUND)
        }
    }

    const TOKEN: &str = "gho_faketoken000000000000000000000001";

    fn store() -> (Arc<Fake>, IosKeychainStore) {
        let f = Arc::new(Fake::default());
        (f.clone(), IosKeychainStore::new(f))
    }

    #[tokio::test]
    async fn the_token_goes_to_the_one_entry_macos_uses_and_comes_back() {
        let (f, s) = store();
        assert!(s.persistent());
        assert_eq!(s.get().await.unwrap(), None);
        s.set(TOKEN).await.unwrap();
        let items = f.items.lock().unwrap().clone();
        assert_eq!(items.len(), 1);
        assert_eq!(items.get(&(KEYCHAIN_SERVICE.to_string(), KEYCHAIN_ACCOUNT.to_string())).unwrap(), TOKEN.as_bytes());
        assert_eq!(s.get().await.unwrap().as_deref(), Some(TOKEN));
        // signing in again replaces it
        s.set("gho_faketoken000000000000000000000002").await.unwrap();
        assert_eq!(s.get().await.unwrap().as_deref(), Some("gho_faketoken000000000000000000000002"));
        s.clear().await.unwrap();
        assert_eq!(s.get().await.unwrap(), None);
        // nothing left to delete is done too
        s.clear().await.unwrap();
    }

    #[tokio::test]
    async fn only_the_systems_not_found_is_signed_out() {
        let (f, s) = store();
        s.set(TOKEN).await.unwrap();
        // errSecInteractionNotAllowed: the device is locked — the sign-in is still there, so this is an error
        *f.fail.lock().unwrap() = Some(-25308);
        assert!(s.get().await.unwrap_err().text().contains("-25308"));
        assert!(s.set(TOKEN).await.is_err());
        assert!(s.clear().await.is_err());
        *f.fail.lock().unwrap() = None;
        // a stored value that is not text is not "nothing stored"
        f.items.lock().unwrap().insert((KEYCHAIN_SERVICE.into(), KEYCHAIN_ACCOUNT.into()), vec![0xff, 0xfe]);
        assert!(s.get().await.is_err());
        // an empty value is nothing stored
        f.items.lock().unwrap().insert((KEYCHAIN_SERVICE.into(), KEYCHAIN_ACCOUNT.into()), b"  \n".to_vec());
        assert_eq!(s.get().await.unwrap(), None);
    }

    #[tokio::test]
    async fn a_value_that_is_not_a_token_is_never_written() {
        let (f, s) = store();
        assert!(s.set("not a token; rm -rf /").await.is_err());
        assert!(f.items.lock().unwrap().is_empty());
    }
}

// GitHub#824: which proxy a request to GitHub goes through.
//
// Order: the proxy environment variables (ALL_PROXY / HTTPS_PROXY / HTTP_PROXY, with NO_PROXY — read
// by ureq itself) → the system's proxy settings → straight to GitHub. An app opened from the Finder,
// the Dock or the Start menu has no proxy variables, so without the second step a "system proxy"
// (Clash Verge's default mode, a company proxy) was never used.
//
// One rule for every platform: `choose`. Each platform only turns its own raw settings into a
// `SystemRead` (macOS / iOS: CFNetworkCopySystemProxySettings; Windows: the current user's Internet
// Settings in the registry; Linux: none, the variables only). The rule:
//
// | settings                                            | goes                     | `via`             |
// |-----------------------------------------------------|--------------------------|-------------------|
// | a proxy variable is set, the host not in NO_PROXY   | that proxy               | `env`             |
// | a proxy variable is set, the host in NO_PROXY       | straight                 | `direct`          |
// | settings could not be read, or an address is broken | straight                 | `unknown`         |
// | automatic configuration (PAC) or auto-detect is on  | straight                 | `pac-unsupported` |
// | no proxy switched on, or the host is an exception   | straight                 | `direct`          |
// | an HTTPS proxy (Windows: one address for all, or `https=`) | through it (CONNECT) | `system`        |
// | no HTTPS proxy, a SOCKS proxy                       | through it (SOCKS5)      | `system-socks`    |
// | only a plain-HTTP proxy                             | straight (as the system: GitHub is HTTPS) | `direct` |
//
// "Could not be read" is never taken for "off" (L36): it is not cached, the next request reads again.
// TLS stays between the client and GitHub through either kind of proxy: the proxy sees the host name,
// never the credential; a proxy that re-signs traffic with its own certificate fails the check.

/// How a request went, in the sync log's fixed words (synclog.rs lists the same ones).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Via {
    Direct,
    Env,
    System,
    SystemSocks,
    PacUnsupported,
    Unknown,
}

impl Via {
    pub const ALL: [Via; 6] = [Via::Direct, Via::Env, Via::System, Via::SystemSocks, Via::PacUnsupported, Via::Unknown];

    pub fn word(self) -> &'static str {
        match self {
            Via::Direct => "direct",
            Via::Env => "env",
            Via::System => "system",
            Via::SystemSocks => "system-socks",
            Via::PacUnsupported => "pac-unsupported",
            Via::Unknown => "unknown",
        }
    }
}

/// The system's proxy settings, as far as this rule needs them, whatever the platform.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct SystemSettings {
    /// some manual proxy is switched on (macOS: any of HTTP / HTTPS / SOCKS; Windows: ProxyEnable = 1)
    pub enabled: bool,
    /// the proxy for HTTPS, `host:port` (or with a scheme, as Windows may write it)
    pub https: Option<String>,
    /// the SOCKS proxy, `host:port`
    pub socks: Option<String>,
    /// a proxy is switched on but its address could not be made out
    pub broken: bool,
    /// hosts that go straight (`*` matches any run of characters)
    pub exceptions: Vec<String>,
    /// host names without a dot go straight (macOS: "Exclude simple hostnames"; Windows: `<local>`)
    pub bypass_local: bool,
    /// automatic configuration (a PAC address) or auto-detect is on
    pub auto: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub enum SystemRead {
    /// the platform has no system settings this client reads (Linux)
    None,
    Unreadable,
    Read(SystemSettings),
}

/// Where one request goes: through `proxy`, or straight (None).
#[derive(Clone, Debug)]
pub struct Route {
    pub proxy: Option<ureq::Proxy>,
    pub via: Via,
}

/// The rule (see the table at the top). `env` = ureq's reading of the proxy variables.
pub fn choose(env: Option<ureq::Proxy>, sys: &SystemRead, host: &str) -> Route {
    if let Some(p) = env {
        // the host is in NO_PROXY: ureq would go straight anyway — say so, and do it here, so the log
        // and the connection never disagree (ureq's own match, not a copy of it)
        let uri = format!("https://{host}/").parse::<ureq::http::Uri>();
        if uri.is_ok_and(|u| p.is_no_proxy(&u)) {
            return Route { proxy: None, via: Via::Direct };
        }
        return Route { proxy: Some(p), via: Via::Env };
    }
    let straight = |via| Route { proxy: None, via };
    let s = match sys {
        SystemRead::None => return straight(Via::Direct),
        SystemRead::Unreadable => return straight(Via::Unknown),
        SystemRead::Read(s) => s,
    };
    if s.auto {
        return straight(Via::PacUnsupported);
    }
    if !s.enabled {
        return straight(Via::Direct);
    }
    if s.broken {
        return straight(Via::Unknown);
    }
    if excepted(s, host) {
        return straight(Via::Direct);
    }
    let made = |addr: &str, scheme: &str, via| match proxy_of(addr, scheme) {
        Some(p) => Route { proxy: Some(p), via },
        None => straight(Via::Unknown),
    };
    match (&s.https, &s.socks) {
        (Some(a), _) => made(a, "http", Via::System),
        (None, Some(a)) => made(a, "socks5", Via::SystemSocks),
        (None, None) => straight(Via::Direct),
    }
}

/// `host:port` (or `scheme://host:port`) as a proxy; None when it is not an address
fn proxy_of(addr: &str, scheme: &str) -> Option<ureq::Proxy> {
    let addr = addr.trim();
    if addr.is_empty() || addr.chars().any(|c| c.is_whitespace() || c == '/' && !addr.contains("://")) {
        return None;
    }
    let uri = if addr.contains("://") { addr.to_string() } else { format!("{scheme}://{addr}") };
    let p = ureq::Proxy::new(&uri).ok()?;
    if p.host().is_empty() {
        return None;
    }
    Some(p)
}

fn excepted(s: &SystemSettings, host: &str) -> bool {
    let host = host.trim_start_matches('[').trim_end_matches(']').to_ascii_lowercase();
    (s.bypass_local && !host.contains('.') && !host.contains(':')) || s.exceptions.iter().any(|e| glob(&e.trim().to_ascii_lowercase(), &host))
}

/// `pattern` matches all of `text`, `*` standing for any run of characters
fn glob(pattern: &str, text: &str) -> bool {
    if pattern.is_empty() {
        return false;
    }
    let (p, t): (Vec<char>, Vec<char>) = (pattern.chars().collect(), text.chars().collect());
    let (mut pi, mut ti, mut star, mut mark) = (0usize, 0usize, None::<usize>, 0usize);
    while ti < t.len() {
        if pi < p.len() && p[pi] != '*' && p[pi] == t[ti] {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star = Some(pi);
            mark = ti;
            pi += 1;
        } else if let Some(s) = star {
            pi = s + 1;
            mark += 1;
            ti = mark;
        } else {
            return false;
        }
    }
    p[pi..].iter().all(|c| *c == '*')
}

/// Windows' `ProxyServer` value, with ProxyEnable / ProxyOverride / AutoConfigURL beside it.
/// One address (`127.0.0.1:7897`) serves every protocol; a list (`http=a:1;https=b:2;socks=c:3`)
/// names one per protocol. `enable`: None = the value is missing (never switched on); 0 off, 1 on,
/// anything else cannot be read. A switched-on list with an entry that names no address
/// (`https=`, `http=a:1;https=`) is broken, not "no proxy for that protocol".
pub fn windows_settings(enable: Option<u32>, server: Option<&str>, overrides: Option<&str>, auto_config_url: Option<&str>) -> SystemRead {
    if !matches!(enable, None | Some(0) | Some(1)) {
        return SystemRead::Unreadable;
    }
    let mut s = SystemSettings { enabled: enable == Some(1), auto: auto_config_url.is_some_and(|u| !u.trim().is_empty()), ..Default::default() };
    for e in overrides.unwrap_or("").split(';').map(str::trim).filter(|e| !e.is_empty()) {
        if e.eq_ignore_ascii_case("<local>") {
            s.bypass_local = true;
        } else {
            s.exceptions.push(e.to_string());
        }
    }
    if !s.enabled {
        return SystemRead::Read(s);
    }
    let server = server.unwrap_or("").trim();
    if server.is_empty() {
        s.broken = true;
    } else if !server.contains('=') {
        s.https = Some(server.to_string());
    } else {
        for part in server.split(';').map(str::trim).filter(|p| !p.is_empty()) {
            let Some((k, v)) = part.split_once('=') else {
                s.broken = true;
                continue;
            };
            let v = v.trim();
            if v.is_empty() {
                s.broken = true;
                continue;
            }
            match k.trim().to_ascii_lowercase().as_str() {
                "https" => s.https = Some(v.to_string()),
                "socks" => s.socks = Some(v.to_string()),
                _ => {}
            }
        }
    }
    SystemRead::Read(s)
}

/// The route for one request to `url`, from the settings as they are now (read again for every
/// request: a proxy switched on or off takes effect from the next one).
pub fn route_for(url: &str) -> Route {
    let host = url::Url::parse(url).ok().and_then(|u| u.host_str().map(str::to_string)).unwrap_or_default();
    // the test entry's fake GitHub is on this machine: never through a proxy
    if crate::http::is_loopback(url) {
        return Route { proxy: None, via: Via::Direct };
    }
    choose(ureq::Proxy::try_from_env(), &system::read(), &host)
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
mod system {
    use super::{SystemRead, SystemSettings};
    use core_foundation::array::CFArray;
    use core_foundation::base::{CFType, TCFType};
    use core_foundation::dictionary::{CFDictionary, CFDictionaryRef};
    use core_foundation::number::CFNumber;
    use core_foundation::string::CFString;

    #[link(name = "CFNetwork", kind = "framework")]
    extern "C" {
        fn CFNetworkCopySystemProxySettings() -> CFDictionaryRef;
    }

    pub fn read() -> SystemRead {
        // SAFETY: a plain C call; it returns a new reference (Copy rule) or null
        let raw = unsafe { CFNetworkCopySystemProxySettings() };
        if raw.is_null() {
            return SystemRead::Unreadable;
        }
        // SAFETY: non-null, owned by us under the create rule
        let d: CFDictionary<CFString, CFType> = unsafe { CFDictionary::wrap_under_create_rule(raw) };
        let get = |k: &'static str| d.find(CFString::from_static_string(k)).map(|v| v.clone());
        // a flag: absent = off; present but not a number = cannot be read
        let flag = |k: &'static str| -> Result<bool, ()> {
            match get(k) {
                None => Ok(false),
                Some(v) => v.downcast::<CFNumber>().and_then(|n| n.to_i64()).map(|n| n != 0).ok_or(()),
            }
        };
        // a switched-on proxy's `host:port`; Err = switched on but not readable
        let addr = |on: bool, host: &'static str, port: &'static str| -> Result<Option<String>, ()> {
            if !on {
                return Ok(None);
            }
            let h = get(host).and_then(|v| v.downcast::<CFString>()).map(|s| s.to_string()).filter(|s| !s.trim().is_empty()).ok_or(())?;
            let p = get(port).and_then(|v| v.downcast::<CFNumber>()).and_then(|n| n.to_i64()).filter(|p| (1..=65535).contains(p)).ok_or(())?;
            Ok(Some(format!("{}:{p}", h.trim())))
        };
        let (Ok(http_on), Ok(https_on), Ok(socks_on), Ok(pac), Ok(wpad), Ok(simple)) =
            (flag("HTTPEnable"), flag("HTTPSEnable"), flag("SOCKSEnable"), flag("ProxyAutoConfigEnable"), flag("ProxyAutoDiscoveryEnable"), flag("ExcludeSimpleHostnames"))
        else {
            return SystemRead::Unreadable;
        };
        let mut s = SystemSettings { enabled: http_on || https_on || socks_on, auto: pac || wpad, bypass_local: simple, ..Default::default() };
        match (addr(https_on, "HTTPSProxy", "HTTPSPort"), addr(socks_on, "SOCKSProxy", "SOCKSPort")) {
            (Ok(h), Ok(so)) => {
                s.https = h;
                s.socks = so;
            }
            _ => s.broken = true,
        }
        if let Some(list) = get("ExceptionsList") {
            let Some(list) = list.downcast::<CFArray>() else { return SystemRead::Unreadable };
            for item in list.iter() {
                // SAFETY: an element of a live array, retained by the wrapper for its lifetime
                let v = unsafe { CFType::wrap_under_get_rule(*item as _) };
                if let Some(e) = v.downcast::<CFString>() {
                    s.exceptions.push(e.to_string());
                }
            }
        }
        SystemRead::Read(s)
    }
}

#[cfg(windows)]
mod system {
    use super::{windows_settings, SystemRead};
    use windows_sys::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_SUCCESS};
    use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD, RRF_RT_REG_EXPAND_SZ, RRF_RT_REG_SZ};

    const KEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// Ok(None) = the value is not there; Err = there but not readable as asked
    fn dword(name: &str) -> Result<Option<u32>, ()> {
        let (key, name) = (wide(KEY), wide(name));
        let mut v: u32 = 0;
        let mut len = std::mem::size_of::<u32>() as u32;
        // SAFETY: valid NUL-terminated strings, a buffer of `len` bytes
        let rc = unsafe { RegGetValueW(HKEY_CURRENT_USER, key.as_ptr(), name.as_ptr(), RRF_RT_REG_DWORD, std::ptr::null_mut(), &mut v as *mut u32 as _, &mut len) };
        match rc {
            ERROR_SUCCESS => Ok(Some(v)),
            ERROR_FILE_NOT_FOUND => Ok(None),
            _ => Err(()),
        }
    }

    fn string(name: &str) -> Result<Option<String>, ()> {
        let (key, name) = (wide(KEY), wide(name));
        let flags = RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ;
        let mut len: u32 = 0;
        // SAFETY: asks only for the size
        let rc = unsafe { RegGetValueW(HKEY_CURRENT_USER, key.as_ptr(), name.as_ptr(), flags, std::ptr::null_mut(), std::ptr::null_mut(), &mut len) };
        if rc == ERROR_FILE_NOT_FOUND {
            return Ok(None);
        }
        if rc != ERROR_SUCCESS || len > 64 * 1024 {
            return Err(());
        }
        let mut buf = vec![0u16; (len as usize).div_ceil(2) + 1];
        let mut len = (buf.len() * 2) as u32;
        // SAFETY: a buffer of `len` bytes
        let rc = unsafe { RegGetValueW(HKEY_CURRENT_USER, key.as_ptr(), name.as_ptr(), flags, std::ptr::null_mut(), buf.as_mut_ptr() as _, &mut len) };
        if rc != ERROR_SUCCESS {
            return Err(());
        }
        let end = buf.iter().position(|c| *c == 0).unwrap_or(buf.len());
        String::from_utf16(&buf[..end]).map(Some).map_err(|_| ())
    }

    pub fn read() -> SystemRead {
        match (dword("ProxyEnable"), string("ProxyServer"), string("ProxyOverride"), string("AutoConfigURL")) {
            (Ok(e), Ok(s), Ok(o), Ok(a)) => windows_settings(e, s.as_deref(), o.as_deref(), a.as_deref()),
            _ => SystemRead::Unreadable,
        }
    }
}

#[cfg(not(any(target_os = "macos", target_os = "ios", windows)))]
mod system {
    use super::SystemRead;
    pub fn read() -> SystemRead {
        SystemRead::None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mac(https: Option<&str>, socks: Option<&str>) -> SystemRead {
        SystemRead::Read(SystemSettings { enabled: https.is_some() || socks.is_some(), https: https.map(String::from), socks: socks.map(String::from), ..Default::default() })
    }

    fn said(r: &Route) -> (Option<String>, &'static str) {
        (r.proxy.as_ref().map(|p| format!("{:?} {}:{}", p.protocol(), p.host(), p.port())), r.via.word())
    }

    #[test]
    fn the_environment_comes_first() {
        let env = ureq::Proxy::new("http://10.0.0.1:3128").unwrap();
        assert_eq!(said(&choose(Some(env), &mac(Some("127.0.0.1:7897"), None), "api.github.com")), (Some("Http 10.0.0.1:3128".into()), "env"));
    }

    /// NO_PROXY as ureq reads it (the builder takes the same entries)
    fn env_with_exceptions(entries: &[&str]) -> ureq::Proxy {
        entries.iter().fold(ureq::Proxy::builder(ureq::ProxyProtocol::Http).host("10.0.0.1").port(3128), |b, e| b.no_proxy(e)).build().unwrap()
    }

    #[test]
    fn a_host_in_no_proxy_goes_straight_and_says_so() {
        let sys = mac(Some("127.0.0.1:7897"), None);
        assert_eq!(said(&choose(Some(env_with_exceptions(&["api.github.com"])), &sys, "api.github.com")), (None, "direct"));
        assert_eq!(said(&choose(Some(env_with_exceptions(&["*.github.com"])), &sys, "api.github.com")), (None, "direct"));
        assert_eq!(said(&choose(Some(env_with_exceptions(&["*"])), &sys, "api.github.com")), (None, "direct"));
        // another host on the list: through the proxy
        assert_eq!(said(&choose(Some(env_with_exceptions(&["example.org"])), &sys, "api.github.com")), (Some("Http 10.0.0.1:3128".into()), "env"));
    }

    #[test]
    fn macos_shaped_settings() {
        let h = "api.github.com";
        assert_eq!(said(&choose(None, &mac(Some("127.0.0.1:7897"), None), h)), (Some("Http 127.0.0.1:7897".into()), "system"));
        assert_eq!(said(&choose(None, &mac(Some("127.0.0.1:7897"), Some("127.0.0.1:7898")), h)), (Some("Http 127.0.0.1:7897".into()), "system"));
        assert_eq!(said(&choose(None, &mac(None, Some("127.0.0.1:7898")), h)), (Some("Socks5 127.0.0.1:7898".into()), "system-socks"));
        // only a plain-HTTP proxy: on, but nothing for HTTPS
        let only_http = SystemRead::Read(SystemSettings { enabled: true, ..Default::default() });
        assert_eq!(said(&choose(None, &only_http, h)), (None, "direct"));
        let pac = SystemRead::Read(SystemSettings { auto: true, enabled: true, https: Some("127.0.0.1:7897".into()), ..Default::default() });
        assert_eq!(said(&choose(None, &pac, h)), (None, "pac-unsupported"));
        let off = SystemRead::Read(SystemSettings::default());
        assert_eq!(said(&choose(None, &off, h)), (None, "direct"));
        assert_eq!(said(&choose(None, &SystemRead::Unreadable, h)), (None, "unknown"));
        assert_eq!(said(&choose(None, &SystemRead::None, h)), (None, "direct"));
        let broken = SystemRead::Read(SystemSettings { enabled: true, broken: true, ..Default::default() });
        assert_eq!(said(&choose(None, &broken, h)), (None, "unknown"));
        // an address that is not one
        assert_eq!(said(&choose(None, &mac(Some("not an address"), None), h)), (None, "unknown"));
    }

    #[test]
    fn windows_shaped_settings() {
        let h = "api.github.com";
        let go = |enable, server: &str| said(&choose(None, &windows_settings(enable, Some(server), None, None), h));
        assert_eq!(go(Some(1), "127.0.0.1:7897"), (Some("Http 127.0.0.1:7897".into()), "system"));
        assert_eq!(go(Some(1), "http=127.0.0.1:8080;https=127.0.0.1:8443;socks=127.0.0.1:1080"), (Some("Http 127.0.0.1:8443".into()), "system"));
        assert_eq!(go(Some(1), "http=127.0.0.1:8080"), (None, "direct"));
        assert_eq!(go(Some(1), "http=127.0.0.1:8080;socks=127.0.0.1:1080"), (Some("Socks5 127.0.0.1:1080".into()), "system-socks"));
        assert_eq!(go(Some(1), ""), (None, "unknown"));
        assert_eq!(go(Some(1), "https=127.0.0.1:8443;garbage"), (None, "unknown"));
        assert_eq!(go(Some(1), "https=::bad::"), (None, "unknown"));
        assert_eq!(go(Some(0), "127.0.0.1:7897"), (None, "direct"));
        assert_eq!(go(None, "127.0.0.1:7897"), (None, "direct"));
        // switched on, but an entry names no address: the settings are broken, not "no proxy"
        assert_eq!(go(Some(1), "https="), (None, "unknown"));
        assert_eq!(go(Some(1), "https=;socks="), (None, "unknown"));
        assert_eq!(go(Some(1), "http=127.0.0.1:8080;https="), (None, "unknown"));
        assert_eq!(go(Some(1), "http=;https=127.0.0.1:8443"), (None, "unknown"));
        // an enable value that is neither 0 nor 1 is not "off"
        assert_eq!(go(Some(2), "127.0.0.1:7897"), (None, "unknown"));
        assert_eq!(go(Some(u32::MAX), "127.0.0.1:7897"), (None, "unknown"));
        let pac = windows_settings(Some(0), None, None, Some("http://127.0.0.1:7897/pac"));
        assert_eq!(said(&choose(None, &pac, h)), (None, "pac-unsupported"));
    }

    #[test]
    fn exceptions_go_straight() {
        let r = windows_settings(Some(1), Some("127.0.0.1:7897"), Some("*.github.com;<local>;localhost"), None);
        assert!(matches!(&r, SystemRead::Read(s) if s.bypass_local));
        assert_eq!(said(&choose(None, &r, "api.github.com")), (None, "direct"));
        assert_eq!(said(&choose(None, &r, "API.GitHub.com")), (None, "direct"));
        assert_eq!(said(&choose(None, &r, "intranet")), (None, "direct"));
        assert_eq!(said(&choose(None, &r, "localhost")), (None, "direct"));
        assert_eq!(said(&choose(None, &r, "github.com")), (Some("Http 127.0.0.1:7897".into()), "system"));
        assert_eq!(said(&choose(None, &r, "example.org")), (Some("Http 127.0.0.1:7897".into()), "system"));
        assert!(glob("*", "x"));
        assert!(glob("a*c", "abbbc"));
        assert!(!glob("a*c", "abbbd"));
        assert!(!glob("", "x"));
    }
}

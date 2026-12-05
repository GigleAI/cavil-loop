//! Back end of the Cavil Loop desktop client (GitHub#151): everything that
//! touches the GitHub credential. The window (TypeScript) never sees it.

pub mod api;
pub mod badge;
pub mod capabilities;
pub mod daemon;
pub mod daemon_config;
pub mod daemon_connect;
pub mod daemon_rename;
pub mod device;
pub mod engine;
pub mod grant;
pub mod http;
pub mod i18n;
pub mod ioskeychain;
pub mod platform;
pub mod proxy;
pub mod release_image;
pub mod remote;
pub mod remote_host;
pub mod store;
pub mod synclog;
pub mod theme;
pub mod toast;
pub mod update;
pub mod wincred;
pub mod window_state;
pub mod zoom;

pub use engine::{Deps, Engine};

//! A small window that starts, stops and shows the bridge. It has no audio or Discord code of its
//! own: it runs the same commands as the terminal and reads their events.

pub mod active_apps;
pub mod assets;
pub mod autostart;
pub mod bridge_event;
pub mod bridge_process;
pub mod config_file;
pub mod directory_cache;
pub mod discord_directory;
pub mod i18n;
pub mod locations;
pub mod mode_bar;
pub mod platform;
pub mod profile_settings;
pub mod remote;
pub mod session;
pub mod single_instance;
pub mod tray;
pub mod turns;
pub mod window;

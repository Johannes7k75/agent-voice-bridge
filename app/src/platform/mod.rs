//! Single location for OS-specific dispatch in the Rust desktop app.

use crate::autostart::OpenAs;
use crate::single_instance::Instance;
use crate::tray::{TrayIcon, TrayMessage};
use anyhow::Result;
use async_channel::Receiver;
use std::path::{Path, PathBuf};
use std::process::Command;

#[cfg(target_os = "linux")]
mod linux;
#[cfg(not(any(target_os = "linux", windows)))]
mod unsupported;
#[cfg(windows)]
mod windows;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PlatformCapabilities {
    pub tray_supported: bool,
    pub autostart_supported: bool,
    pub app_routing_supported: bool,
    pub audio_backends: &'static [(&'static str, &'static str)],
    pub default_audio_backend: &'static str,
    pub default_capture_device: &'static str,
    pub default_playback_device: &'static str,
    pub requires_manual_devices: bool,
    pub client_title_bar_shadow_px: f32,
    pub title_bar_switches_live: bool,
}

pub trait Platform: Send + Sync {
    fn capabilities(&self) -> PlatformCapabilities;

    fn claim_single_instance(&self, show: bool) -> Instance;
    fn start_tray(&self) -> (TrayIcon, Receiver<TrayMessage>);
    fn autostart_folder(&self) -> Option<PathBuf>;
    fn read_autostart(&self, folder: &Path) -> Option<OpenAs>;
    fn write_autostart(&self, folder: &Path, program: &Path, choice: Option<OpenAs>) -> Result<()>;
    fn current_program(&self) -> Result<PathBuf>;

    fn application_dirs(&self) -> Vec<PathBuf>;
    fn icon_dirs(&self) -> Vec<PathBuf>;
    fn cache_folder(&self) -> Option<PathBuf>;

    fn configure_background_command(&self, command: &mut Command);
    fn bun_executable_name(&self) -> &'static str;
    fn set_private_file_permissions(&self, path: &Path);
    fn create_private_dir(&self, path: &Path) -> std::io::Result<()>;
}

pub fn current() -> &'static dyn Platform {
    #[cfg(target_os = "linux")]
    {
        &linux::LINUX
    }
    #[cfg(windows)]
    {
        &windows::WINDOWS
    }
    #[cfg(not(any(target_os = "linux", windows)))]
    {
        &unsupported::UNSUPPORTED
    }
}

#[cfg(test)]
pub fn test_shell() -> Command {
    #[cfg(target_os = "linux")]
    {
        linux::process::test_shell()
    }
    #[cfg(windows)]
    {
        windows::process::test_shell()
    }
    #[cfg(not(any(target_os = "linux", windows)))]
    {
        unsupported::test_shell()
    }
}

#[cfg(test)]
pub struct FakePlatform {
    pub capabilities: PlatformCapabilities,
}

#[cfg(test)]
impl FakePlatform {
    pub const fn linux() -> Self {
        Self {
            capabilities: PlatformCapabilities {
                tray_supported: true,
                autostart_supported: true,
                app_routing_supported: true,
                audio_backends: &[("pipewire", "PipeWire"), ("pulse", "Pulse")],
                default_audio_backend: "pipewire",
                default_capture_device: "dot_bridge_out.monitor",
                default_playback_device: "dot_bridge_in",
                requires_manual_devices: false,
                client_title_bar_shadow_px: 40.0,
                title_bar_switches_live: true,
            },
        }
    }

    pub const fn windows() -> Self {
        Self {
            capabilities: PlatformCapabilities {
                tray_supported: false,
                autostart_supported: false,
                app_routing_supported: false,
                audio_backends: &[("windows", "Windows")],
                default_audio_backend: "windows",
                default_capture_device: "",
                default_playback_device: "",
                requires_manual_devices: true,
                client_title_bar_shadow_px: 0.0,
                title_bar_switches_live: false,
            },
        }
    }
}

#[cfg(test)]
impl Platform for FakePlatform {
    fn capabilities(&self) -> PlatformCapabilities {
        self.capabilities
    }

    fn claim_single_instance(&self, _: bool) -> Instance {
        Instance::First(async_channel::unbounded().1)
    }

    fn start_tray(&self) -> (TrayIcon, Receiver<TrayMessage>) {
        let (icon, _) = TrayIcon::detached();
        (icon, async_channel::unbounded().1)
    }

    fn autostart_folder(&self) -> Option<PathBuf> {
        None
    }

    fn read_autostart(&self, _: &Path) -> Option<OpenAs> {
        None
    }

    fn write_autostart(&self, _: &Path, _: &Path, _: Option<OpenAs>) -> Result<()> {
        Ok(())
    }

    fn current_program(&self) -> Result<PathBuf> {
        anyhow::bail!("Fake platform has no program path")
    }

    fn application_dirs(&self) -> Vec<PathBuf> {
        Vec::new()
    }

    fn icon_dirs(&self) -> Vec<PathBuf> {
        Vec::new()
    }

    fn cache_folder(&self) -> Option<PathBuf> {
        None
    }

    fn configure_background_command(&self, _: &mut Command) {}

    fn bun_executable_name(&self) -> &'static str {
        "bun"
    }

    fn set_private_file_permissions(&self, _: &Path) {}

    fn create_private_dir(&self, path: &Path) -> std::io::Result<()> {
        std::fs::create_dir_all(path)
    }
}

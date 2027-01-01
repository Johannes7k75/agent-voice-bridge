use crate::autostart::OpenAs;
use crate::single_instance::Instance;
use crate::tray::{TrayIcon, TrayMessage};
use anyhow::Result;
use async_channel::{Receiver, unbounded};
use std::path::{Path, PathBuf};
use std::process::Command;

pub static UNSUPPORTED: UnsupportedPlatform = UnsupportedPlatform;

pub struct UnsupportedPlatform;

impl super::Platform for UnsupportedPlatform {
    fn capabilities(&self) -> super::PlatformCapabilities {
        super::PlatformCapabilities {
            tray_supported: false,
            autostart_supported: false,
            app_routing_supported: false,
            audio_backends: &[("pulse", "Pulse")],
            default_audio_backend: "pulse",
            default_capture_device: "dot_bridge_out.monitor",
            default_playback_device: "dot_bridge_in",
            requires_manual_devices: false,
            client_title_bar_shadow_px: 0.0,
            title_bar_switches_live: false,
        }
    }

    fn claim_single_instance(&self, _: bool) -> Instance {
        Instance::First(unbounded().1)
    }

    fn start_tray(&self) -> (TrayIcon, Receiver<TrayMessage>) {
        let (icon, _) = TrayIcon::detached();
        (icon, unbounded().1)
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
        Ok(std::env::current_exe()?)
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

#[cfg(test)]
pub fn test_shell() -> Command {
    Command::new("sh")
}

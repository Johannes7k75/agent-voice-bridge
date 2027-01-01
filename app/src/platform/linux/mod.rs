use crate::autostart::OpenAs;
use crate::single_instance::Instance;
use crate::tray::{TrayIcon, TrayMessage};
use anyhow::Result;
use async_channel::Receiver;
use std::path::{Path, PathBuf};
use std::process::Command;

pub mod app_catalog;
pub mod autostart;
pub mod process;
pub mod single_instance;
pub mod tray;

pub static LINUX: LinuxPlatform = LinuxPlatform;

pub struct LinuxPlatform;

impl super::Platform for LinuxPlatform {
    fn capabilities(&self) -> super::PlatformCapabilities {
        super::PlatformCapabilities {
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
        }
    }

    fn claim_single_instance(&self, show: bool) -> Instance {
        single_instance::claim(show)
    }

    fn start_tray(&self) -> (TrayIcon, Receiver<TrayMessage>) {
        let (icon, states) = TrayIcon::detached();
        let (sender, messages) = async_channel::unbounded();
        std::thread::spawn(move || tray::run(&states, &sender));
        (icon, messages)
    }

    fn autostart_folder(&self) -> Option<PathBuf> {
        autostart::folder()
    }

    fn read_autostart(&self, folder: &Path) -> Option<OpenAs> {
        autostart::read(folder)
    }

    fn write_autostart(&self, folder: &Path, program: &Path, choice: Option<OpenAs>) -> Result<()> {
        autostart::write(folder, program, choice)
    }

    fn current_program(&self) -> Result<PathBuf> {
        autostart::program()
    }

    fn application_dirs(&self) -> Vec<PathBuf> {
        app_catalog::application_dirs()
    }

    fn icon_dirs(&self) -> Vec<PathBuf> {
        app_catalog::icon_dirs()
    }

    fn cache_folder(&self) -> Option<PathBuf> {
        process::cache_folder()
    }

    fn configure_background_command(&self, command: &mut Command) {
        process::configure_background_command(command);
    }

    fn bun_executable_name(&self) -> &'static str {
        "bun"
    }

    fn set_private_file_permissions(&self, path: &Path) {
        process::set_private_file_permissions(path);
    }

    fn create_private_dir(&self, path: &Path) -> std::io::Result<()> {
        process::create_private_dir(path)
    }
}

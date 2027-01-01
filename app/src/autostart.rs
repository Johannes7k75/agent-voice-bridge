//! Starts the window at login. The desktop's own autostart file is the only place that knows about
//! it, so a change in the system settings counts as well.

use anyhow::Result;
use std::path::{Path, PathBuf};

/// How the window opens, at login or on request.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum OpenAs {
    #[default]
    Window,
    Minimized,
    Tray,
}

impl OpenAs {
    pub const ALL: [Self; 3] = [Self::Window, Self::Minimized, Self::Tray];

    pub fn argument(self) -> &'static str {
        match self {
            Self::Window => "window",
            Self::Minimized => "minimized",
            Self::Tray => "tray",
        }
    }

    pub fn from_argument(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|way| way.argument() == name)
    }
}

pub fn folder() -> Option<PathBuf> {
    crate::platform::current().autostart_folder()
}

/// Nothing if the window does not start at login.
pub fn read(folder: &Path) -> Option<OpenAs> {
    crate::platform::current().read_autostart(folder)
}

pub fn write(folder: &Path, program: &Path, choice: Option<OpenAs>) -> Result<()> {
    crate::platform::current().write_autostart(folder, program, choice)
}

pub fn program() -> Result<PathBuf> {
    crate::platform::current().current_program()
}

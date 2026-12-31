//! Starts the window at login. The desktop's own autostart file is the only place that knows about
//! it, so a change in the system settings counts as well.

use crate::i18n::t;
use anyhow::{Context as _, Result};
use std::path::{Path, PathBuf};
use std::{env, fs};

pub const IS_SUPPORTED: bool = cfg!(target_os = "linux");

const FILE: &str = "dot-voice-bridge.desktop";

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
    let configured = env::var_os("XDG_CONFIG_HOME").map(PathBuf::from);
    let base = configured
        .filter(|path| path.is_absolute())
        .or_else(|| Some(env::home_dir()?.join(".config")))?;
    IS_SUPPORTED.then(|| base.join("autostart"))
}

/// Nothing if the window does not start at login.
pub fn read(folder: &Path) -> Option<OpenAs> {
    let text = fs::read_to_string(folder.join(FILE)).ok()?;
    let value = |key: &str| {
        text.lines()
            .find_map(|line| line.strip_prefix(key)?.trim_start().strip_prefix('='))
            .map(str::trim)
    };
    if value("Hidden") == Some("true") || value("X-GNOME-Autostart-enabled") == Some("false") {
        return None;
    }
    let argument = value("Exec")?.rsplit(' ').next()?;
    Some(OpenAs::from_argument(argument).unwrap_or_default())
}

pub fn write(folder: &Path, program: &Path, choice: Option<OpenAs>) -> Result<()> {
    let path = folder.join(FILE);
    let failed = || t("The autostart could not be changed");
    let Some(way) = choice else {
        return match fs::remove_file(&path) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                Err(error).with_context(failed)
            }
            _ => Ok(()),
        };
    };
    let entry = format!(
        "[Desktop Entry]\nType=Application\nName={}\nExec={} --start {}\nTerminal=false\n",
        crate::window::TITLE,
        quoted(program),
        way.argument(),
    );
    fs::create_dir_all(folder).with_context(failed)?;
    fs::write(&path, entry).with_context(failed)
}

/// This program. Linux marks its file as deleted once a new version has replaced it.
pub fn program() -> Result<PathBuf> {
    let current = env::current_exe()?;
    let text = current.to_string_lossy();
    let path = PathBuf::from(text.strip_suffix(" (deleted)").unwrap_or(&text));
    anyhow::ensure!(path.is_file(), "{}", t("The program file was not found"));
    Ok(path)
}

/// As the rules for desktop entries ask for. Backslashes are read twice.
fn quoted(program: &Path) -> String {
    let mut text = String::from('"');
    for letter in program.to_string_lossy().chars() {
        match letter {
            '\\' => text.push_str(r"\\\\"),
            '"' | '`' | '$' => text.extend(['\\', '\\', letter]),
            '%' => text.push_str("%%"),
            _ => text.push(letter),
        }
    }
    text + "\""
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_choice_is_kept_in_the_file_and_can_be_taken_back() {
        let folder = env::temp_dir().join(format!("dvb-autostart-{}", std::process::id()));
        let program = Path::new("/a folder/100%/app");
        assert_eq!(read(&folder), None);
        write(&folder, program, None).unwrap();
        for way in OpenAs::ALL {
            write(&folder, program, Some(way)).unwrap();
            assert_eq!(read(&folder), Some(way));
        }
        let path = folder.join(FILE);
        let text = fs::read_to_string(&path).unwrap();
        assert!(text.contains("Exec=\"/a folder/100%%/app\" --start tray\n"));

        // This is how KDE and others switch it off.
        fs::write(&path, format!("{text}Hidden=true\n")).unwrap();
        assert_eq!(read(&folder), None);
        write(&folder, program, None).unwrap();
        assert!(!path.exists());
        fs::remove_dir(&folder).unwrap();
    }
}

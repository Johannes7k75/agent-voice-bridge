use std::os::windows::process::CommandExt as _;
use std::path::{Path, PathBuf};
use std::process::Command;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub fn cache_folder() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .map(|folder| folder.join("dot-voice-bridge"))
}

/// Windows would otherwise open a black console window next to this one.
pub fn configure_background_command(command: &mut Command) {
    command.creation_flags(CREATE_NO_WINDOW);
}

pub fn set_private_file_permissions(_: &Path) {}

pub fn create_private_dir(path: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(path)
}

/// Windows has a shell from Git, which is not in the search path.
#[cfg(test)]
pub fn test_shell() -> Command {
    let from_git = Path::new(r"C:\Program Files\Git\bin\sh.exe");
    Command::new(if from_git.is_file() {
        from_git
    } else {
        Path::new("sh")
    })
}

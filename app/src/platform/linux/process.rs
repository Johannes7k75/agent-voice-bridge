use std::os::unix::fs::{DirBuilderExt as _, PermissionsExt as _};
use std::path::{Path, PathBuf};
use std::process::Command;

pub fn cache_folder() -> Option<PathBuf> {
    let from = |name| std::env::var_os(name).map(PathBuf::from);
    let folder = from("XDG_CACHE_HOME").or_else(|| Some(from("HOME")?.join(".cache")));
    Some(
        folder
            .filter(|path| path.is_absolute())?
            .join("dot-voice-bridge"),
    )
}

pub fn configure_background_command(_: &mut Command) {}

pub fn set_private_file_permissions(path: &Path) {
    let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
}

pub fn create_private_dir(path: &Path) -> std::io::Result<()> {
    let mut builder = std::fs::DirBuilder::new();
    builder.recursive(true).mode(0o700);
    builder.create(path)
}

#[cfg(test)]
pub fn test_shell() -> Command {
    Command::new("sh")
}

//! Keeps answers from Discord on disk, so that the settings show them at once and ask rarely.

use serde::Serialize;
use serde::de::DeserializeOwned;
use std::hash::{DefaultHasher, Hash as _, Hasher as _};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

const HOUR: Duration = Duration::from_secs(60 * 60);
/// Channels and rights change more often than pictures.
pub const SERVERS_STAY_FRESH: Duration = HOUR;
pub const USERS_STAY_FRESH: Duration = HOUR.saturating_mul(24);
/// Nobody has asked for it for so long that it is probably no longer needed.
const FORGOTTEN: Duration = HOUR.saturating_mul(24 * 30);

pub fn default_folder() -> Option<PathBuf> {
    let from = |name| std::env::var_os(name).map(PathBuf::from);
    let folder = if cfg!(windows) {
        from("LOCALAPPDATA")
    } else {
        from("XDG_CACHE_HOME").or_else(|| Some(from("HOME")?.join(".cache")))
    };
    Some(
        folder
            .filter(|path| path.is_absolute())?
            .join("dot-voice-bridge"),
    )
}

/// Each token has its own list. The token itself must not be readable from the name.
pub fn servers_key(token: &str) -> String {
    let mut hasher = DefaultHasher::new();
    token.hash(&mut hasher);
    format!("servers-{:016x}", hasher.finish())
}

pub fn user_key(id: &str) -> String {
    format!("user-{id}")
}

pub struct Cached<T> {
    pub answer: T,
    pub is_fresh: bool,
}

/// Unreadable files count as missing: Discord still knows the answer.
pub fn read<T: DeserializeOwned>(folder: &Path, key: &str, fresh: Duration) -> Option<Cached<T>> {
    let path = file(folder, key)?;
    let answer = serde_json::from_slice(&std::fs::read(&path).ok()?).ok()?;
    Some(Cached {
        answer,
        is_fresh: age(&path).is_some_and(|age| age < fresh),
    })
}

/// Without the file everything still works, only slower.
pub fn write<T: Serialize>(folder: &Path, key: &str, answer: &T) {
    let _ = try_write(folder, key, answer);
}

fn try_write<T: Serialize>(folder: &Path, key: &str, answer: &T) -> Option<()> {
    let path = file(folder, key)?;
    let mut builder = std::fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.create(folder).ok()?;
    remove_forgotten(folder);
    // Another window never reads half a file.
    let unfinished = path.with_extension(format!("{}.tmp", std::process::id()));
    std::fs::write(&unfinished, serde_json::to_vec(answer).ok()?).ok()?;
    std::fs::rename(unfinished, path).ok()
}

/// Only keys that cannot leave the folder.
fn file(folder: &Path, key: &str) -> Option<PathBuf> {
    let is_safe = key.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    is_safe.then(|| folder.join(format!("{key}.json")))
}

/// Nothing if the clock was changed.
fn age(path: &Path) -> Option<Duration> {
    let changed = std::fs::metadata(path).and_then(|data| data.modified());
    SystemTime::now().duration_since(changed.ok()?).ok()
}

fn remove_forgotten(folder: &Path) {
    for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        let name = entry.file_name();
        let is_ours = ["servers-", "user-"]
            .iter()
            .any(|start| name.to_string_lossy().starts_with(start));
        if is_ours && age(&entry.path()).is_some_and(|age| age > FORGOTTEN) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn answers_get_old_and_are_removed_in_the_end() {
        let folder = std::env::temp_dir().join(format!("directory-cache-{}", std::process::id()));
        let read = |key: &str| read::<u8>(&folder, key, HOUR).map(|it| (it.answer, it.is_fresh));
        assert_eq!(read("user-1"), None);
        write(&folder, "user-1", &7u8);
        assert_eq!(read("user-1"), Some((7, true)));

        let make_older = |age: Duration| {
            let file = std::fs::File::options()
                .write(true)
                .open(folder.join("user-1.json"))
                .unwrap();
            file.set_modified(SystemTime::now() - age).unwrap();
        };
        make_older(HOUR * 2);
        write(&folder, "user-2", &8u8);
        assert_eq!(read("user-1"), Some((7, false)));
        make_older(FORGOTTEN * 2);
        write(&folder, "user-2", &8u8);
        assert_eq!((read("user-1"), read("user-2")), (None, Some((8, true))));

        std::fs::write(folder.join("user-2.json"), "{").unwrap();
        assert_eq!(read("user-2"), None, "broken");
        write(&folder, "../user-3", &9u8);
        assert!(!folder.join("../user-3.json").exists());
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn the_token_is_not_in_the_name() {
        let key = servers_key("secret.token");
        assert!(!key.contains("secret") && key != servers_key("other.token"));
    }
}

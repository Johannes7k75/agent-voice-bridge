//! Finds the project folder and Bun, also when the window was not started from a terminal.

use anyhow::{Context as _, Result};
use std::env;
use std::path::{Path, PathBuf};

const PROJECT_VARIABLE: &str = "DOT_VOICE_BRIDGE_DIR";
const PROJECT_MARKER: &str = "src/commands/bridge.ts";
const BUN: &str = if cfg!(windows) { "bun.exe" } else { "bun" };

/// The folder from `DOT_VOICE_BRIDGE_DIR`, or the first one above this program or the current
/// folder that contains the bridge.
pub fn project_folder() -> Result<PathBuf> {
    let configured = env::var_os(PROJECT_VARIABLE).map(PathBuf::from);
    let program = env::current_exe().ok();
    let current = env::current_dir().ok();
    [configured, program, current]
        .iter()
        .flatten()
        .find_map(|start| find_upwards(start))
        .with_context(|| {
            format!(
                "Der Ordner der Bridge wurde nicht gefunden. {PROJECT_VARIABLE} kann ihn nennen."
            )
        })
}

pub fn bun() -> Result<PathBuf> {
    let search_path = env::var_os("PATH").unwrap_or_default();
    let home = env::home_dir().unwrap_or_default();
    env::split_paths(&search_path)
        .chain([home.join(".bun/bin"), home.join(".local/share/mise/shims")])
        .map(|folder| folder.join(BUN))
        .find(|candidate| candidate.is_file())
        .context("Bun wurde nicht gefunden. Installation: https://bun.com")
}

fn find_upwards(start: &Path) -> Option<PathBuf> {
    start
        .ancestors()
        .find(|folder| folder.join(PROJECT_MARKER).is_file())
        .map(Path::to_path_buf)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_project_is_found_from_any_folder_inside_it() {
        let app = Path::new(env!("CARGO_MANIFEST_DIR"));
        let expected = app.parent().map(Path::to_path_buf);
        assert_eq!(find_upwards(&app.join("target/release/app")), expected);
        assert_eq!(find_upwards(Path::new("/")), None);
    }
}

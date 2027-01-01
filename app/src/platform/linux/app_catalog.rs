use std::path::PathBuf;

const HICOLOR_SIZES: &[&str] = &["512x512/apps", "256x256/apps", "128x128/apps", "64x64/apps"];

pub fn application_dirs() -> Vec<PathBuf> {
    let home = std::env::home_dir();
    let xdg = std::env::var_os("XDG_DATA_HOME")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .or_else(|| home.as_ref().map(|h| h.join(".local/share")));
    let mut dirs = Vec::new();
    if let Some(xdg) = xdg {
        dirs.push(xdg.join("applications"));
    }
    dirs.push(PathBuf::from("/usr/local/share/applications"));
    dirs.push(PathBuf::from("/usr/share/applications"));
    dirs.push(PathBuf::from("/var/lib/flatpak/exports/share/applications"));
    if let Some(home) = home {
        dirs.push(home.join(".local/share/flatpak/exports/share/applications"));
    }
    dirs
}

pub fn icon_dirs() -> Vec<PathBuf> {
    let home = std::env::home_dir();
    let xdg = std::env::var_os("XDG_DATA_HOME")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .or_else(|| home.as_ref().map(|h| h.join(".local/share")));
    let mut bases = Vec::new();
    if let Some(xdg) = xdg {
        bases.push(xdg.join("icons/hicolor"));
    }
    bases.push(PathBuf::from("/usr/local/share/icons/hicolor"));
    bases.push(PathBuf::from("/usr/share/icons/hicolor"));
    bases.push(PathBuf::from(
        "/var/lib/flatpak/exports/share/icons/hicolor",
    ));
    if let Some(home) = home {
        bases.push(home.join(".local/share/flatpak/exports/share/icons/hicolor"));
    }
    let mut dirs = Vec::new();
    for base in bases {
        for size in HICOLOR_SIZES {
            dirs.push(base.join(size));
        }
    }
    dirs.push(PathBuf::from("/usr/share/pixmaps"));
    dirs
}

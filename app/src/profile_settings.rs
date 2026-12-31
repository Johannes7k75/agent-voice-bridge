//! User-editable Discord nickname and avatar settings shared with the TypeScript bridge.
//! Stored outside the repository at `$XDG_CONFIG_HOME/dot-voice-bridge/profiles.json`.

use crate::mode::Assistant;
use anyhow::{Context as _, Result};
use serde::{Deserialize, Serialize};
use std::cell::RefCell;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::time::{Duration, Instant};

const RASTER_EXTENSIONS: &[&str] = &["png", "webp", "jpg", "jpeg", "gif"];
const DESKTOP_ENTRIES_AGE: Duration = Duration::from_secs(5);
const MAX_AVATAR_BYTES: u64 = 8 * 1024 * 1024;
const HICOLOR_SIZES: &[&str] = &["512x512/apps", "256x256/apps", "128x128/apps", "64x64/apps"];

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProfileOverride {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    /// What the window calls it at the top. Discord never sees it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bar_name: Option<String>,
    #[serde(default, alias = "useDefault")]
    pub use_default: bool,
}

impl ProfileOverride {
    pub fn normalized(name: &str, icon: &str, use_default: bool) -> Self {
        let name = clean_text(name).map(|value| clamp_nickname(&value));
        let icon = clean_text(icon);
        Self {
            name,
            icon,
            bar_name: None,
            use_default,
        }
    }

    pub fn with_bar_name(self, bar_name: Option<&str>) -> Self {
        Self {
            bar_name: bar_name
                .and_then(clean_text)
                .map(|value| clamp_nickname(&value)),
            ..self
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(from = "StoredSettings")]
pub struct ProfileSettings {
    /// By the ID of the app. Those of the assistants are always there.
    pub apps: BTreeMap<String, ProfileOverride>,
}

impl Default for ProfileSettings {
    fn default() -> Self {
        let ids = Assistant::ALL.iter().map(|assistant| assistant.app_id());
        Self {
            apps: ids.map(|id| (id.to_string(), usual_look(id))).collect(),
        }
    }
}

/// Older files keep the assistants beside the apps.
#[derive(Deserialize)]
struct StoredSettings {
    claude: Option<ProfileOverride>,
    chatgpt: Option<ProfileOverride>,
    #[serde(default)]
    apps: BTreeMap<String, ProfileOverride>,
}

impl From<StoredSettings> for ProfileSettings {
    fn from(stored: StoredSettings) -> Self {
        let mut apps = Self::default().apps;
        if let Some(entry) = stored.claude {
            apps.insert(Assistant::Claude.app_id().into(), entry);
        }
        if let Some(mut entry) = stored.chatgpt {
            // There, no name and no picture meant the look of the bot account.
            entry.use_default |= entry.name.is_none() && entry.icon.is_none();
            apps.insert(Assistant::ChatGpt.app_id().into(), entry);
        }
        apps.extend(stored.apps);
        Self { apps }
    }
}

/// How an app looks as long as nobody has changed it: with ChatGPT, like the bot account.
pub fn usual_look(app_id: &str) -> ProfileOverride {
    ProfileOverride {
        use_default: app_id == Assistant::ChatGpt.app_id(),
        ..ProfileOverride::default()
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedProfilePreview {
    /// `None` means the bot keeps its own Discord account name.
    pub name: Option<String>,
    /// Valid raster image file path to show as avatar, if any.
    pub icon: Option<PathBuf>,
    pub use_default: bool,
}

pub fn default_config_path() -> Option<PathBuf> {
    let base = std::env::var_os("XDG_CONFIG_HOME")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .or_else(|| std::env::home_dir().map(|home| home.join(".config")))?;
    Some(base.join("dot-voice-bridge").join("profiles.json"))
}

pub fn load_default() -> ProfileSettings {
    default_config_path()
        .map(|path| load_from(&path))
        .unwrap_or_default()
}

pub fn load_from(path: &Path) -> ProfileSettings {
    fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

pub fn save_default(settings: &ProfileSettings) -> Result<()> {
    let path = default_config_path().context("Config folder not found.")?;
    save_to(&path, settings)
}

pub fn save_to(path: &Path, settings: &ProfileSettings) -> Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let json = serde_json::to_string_pretty(settings)?;
    fs::write(path, format!("{json}\n"))?;
    Ok(())
}

pub fn find_app_override<'a>(
    settings: &'a ProfileSettings,
    app_id: &str,
) -> Option<(&'a str, &'a ProfileOverride)> {
    if let Some((key, value)) = settings.apps.get_key_value(app_id) {
        return Some((key.as_str(), value));
    }
    let needle = app_id.to_lowercase();
    settings
        .apps
        .iter()
        .find(|(key, _)| key.to_lowercase() == needle)
        .map(|(key, value)| (key.as_str(), value))
}

/// Also finds the entry of the same app under its other name: a running app may call itself
/// `antigravity-app` although it is installed as `antigravity`.
pub fn find_same_app<'a>(
    settings: &'a ProfileSettings,
    app_id: &str,
    app_name: Option<&str>,
) -> Option<(&'a str, &'a ProfileOverride)> {
    find_same_app_in(settings, app_id, app_name, &default_application_dirs())
}

fn find_same_app_in<'a>(
    settings: &'a ProfileSettings,
    app_id: &str,
    app_name: Option<&str>,
    dirs: &[PathBuf],
) -> Option<(&'a str, &'a ProfileOverride)> {
    find_app_override(settings, app_id).or_else(|| {
        let file = find_desktop_entry(app_id, app_name, dirs)?.file_name;
        let is_same = |id: &str| {
            find_desktop_entry(id, None, dirs).is_some_and(|entry| entry.file_name == file)
        };
        let (id, entry) = settings.apps.iter().find(|(id, _)| is_same(id))?;
        Some((id.as_str(), entry))
    })
}

pub fn resolve_assistant_preview(
    assistant: Assistant,
    settings: &ProfileSettings,
) -> ResolvedProfilePreview {
    resolve_app_preview(assistant.app_id(), Some(assistant.name()), settings)
}

pub fn resolve_app_preview(
    app_id: &str,
    fallback_name: Option<&str>,
    settings: &ProfileSettings,
) -> ResolvedProfilePreview {
    let entry = find_same_app(settings, app_id, fallback_name).map(|(_, value)| value);
    if entry.is_some_and(|item| item.use_default) {
        return ResolvedProfilePreview {
            name: None,
            icon: None,
            use_default: true,
        };
    }

    let desktop = find_desktop_entry(app_id, fallback_name, &default_application_dirs());
    let icon_dirs = default_icon_dirs();
    let name = entry
        .and_then(|item| item.name.as_deref())
        .and_then(clean_text)
        .or_else(|| desktop.as_ref().and_then(|d| d.name.clone()))
        .or_else(|| fallback_name.and_then(clean_text))
        .unwrap_or_else(|| app_id.to_string());
    let name = clamp_nickname(&name);

    let custom_icon = entry
        .and_then(|item| item.icon.as_deref())
        .and_then(|candidate| resolve_icon_candidate(candidate, &icon_dirs));
    let icon = custom_icon.or_else(|| {
        let mut candidates = Vec::new();
        if let Some(desktop_icon) = desktop.as_ref().and_then(|d| d.icon.as_deref()) {
            candidates.push(desktop_icon.to_string());
            candidates.push(desktop_icon.to_lowercase());
        }
        candidates.push(app_id.to_string());
        candidates.push(app_id.to_lowercase());
        candidates
            .into_iter()
            .find_map(|candidate| resolve_icon_candidate(&candidate, &icon_dirs))
    });

    ResolvedProfilePreview {
        name: Some(name),
        icon,
        use_default: false,
    }
}

pub fn valid_avatar_path(path: &Path) -> Option<PathBuf> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    if !RASTER_EXTENSIONS.contains(&ext.as_str()) {
        return None;
    }
    let metadata = fs::metadata(path).ok()?;
    if metadata.is_file() && metadata.len() > 0 && metadata.len() <= MAX_AVATAR_BYTES {
        Some(path.to_path_buf())
    } else {
        None
    }
}

fn clean_text(value: &str) -> Option<String> {
    let trimmed = value.trim();
    (!trimmed.is_empty()).then(|| trimmed.to_string())
}

fn clamp_nickname(name: &str) -> String {
    name.trim()
        .chars()
        .take(32)
        .collect::<String>()
        .trim()
        .to_string()
}

#[derive(Clone, Default)]
struct DesktopEntry {
    stem: String,
    file_name: String,
    name: Option<String>,
    exec_base: Option<String>,
    icon: Option<String>,
    wm_class: Option<String>,
    no_display: bool,
}

/// Linux only: none on other systems.
fn default_application_dirs() -> Vec<PathBuf> {
    if !cfg!(target_os = "linux") {
        return Vec::new();
    }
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

/// Linux only: none on other systems.
fn default_icon_dirs() -> Vec<PathBuf> {
    if !cfg!(target_os = "linux") {
        return Vec::new();
    }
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

fn resolve_icon_candidate(candidate: &str, icon_dirs: &[PathBuf]) -> Option<PathBuf> {
    let trimmed = candidate.trim();
    if trimmed.is_empty() {
        return None;
    }
    let path = Path::new(trimmed);
    if path.is_absolute() {
        return valid_avatar_path(path);
    }
    for dir in icon_dirs {
        let exact = dir.join(trimmed);
        if let Some(valid) = valid_avatar_path(&exact) {
            return Some(valid);
        }
        for ext in RASTER_EXTENSIONS {
            let with_ext = dir.join(format!("{trimmed}.{ext}"));
            if let Some(valid) = valid_avatar_path(&with_ext) {
                return Some(valid);
            }
        }
    }
    None
}

fn find_desktop_entry(
    app_id: &str,
    fallback_name: Option<&str>,
    dirs: &[PathBuf],
) -> Option<DesktopEntry> {
    let id_lower = app_id.to_lowercase();
    let without_suffix = id_lower
        .strip_suffix("-app")
        .or_else(|| id_lower.strip_suffix("-bin"))
        .unwrap_or(&id_lower);
    let fallback_lower = fallback_name.map(|value| value.trim().to_lowercase());
    let entries = desktop_entries(dirs);
    let mut best: Option<(&DesktopEntry, i32)> = None;

    for entry in entries.iter() {
        let stem_lower = entry.stem.to_lowercase();
        let mut score = if entry
            .exec_base
            .as_deref()
            .is_some_and(|exec| exec.to_lowercase() == id_lower)
        {
            300
        } else if stem_lower == id_lower || stem_lower.ends_with(&format!(".{id_lower}")) {
            200
        } else if entry
            .wm_class
            .as_deref()
            .is_some_and(|wm| wm.to_lowercase() == id_lower)
            || entry
                .name
                .as_deref()
                .is_some_and(|name| name.to_lowercase() == id_lower)
            || fallback_lower.as_deref().is_some_and(|fb| {
                entry
                    .wm_class
                    .as_deref()
                    .is_some_and(|wm| wm.to_lowercase() == fb)
                    || entry
                        .name
                        .as_deref()
                        .is_some_and(|name| name.to_lowercase() == fb)
            })
        {
            100
        } else if stem_lower == without_suffix
            || entry
                .exec_base
                .as_deref()
                .is_some_and(|exec| exec.to_lowercase() == without_suffix)
        {
            50
        } else {
            0
        };
        if score == 0 {
            continue;
        }
        if !entry.no_display {
            score += 20;
        }
        if !entry
            .file_name
            .to_lowercase()
            .ends_with("-url-handler.desktop")
        {
            score += 10;
        }
        if best
            .as_ref()
            .is_none_or(|(_, best_score)| score > *best_score)
        {
            best = Some((entry, score));
        }
    }
    best.map(|(entry, _)| entry.clone())
}

/// The window asks for these while drawing, so they are only read again after a while.
fn desktop_entries(dirs: &[PathBuf]) -> Rc<Vec<DesktopEntry>> {
    type Cached = (Instant, Vec<PathBuf>, Rc<Vec<DesktopEntry>>);
    thread_local!(static CACHE: RefCell<Option<Cached>> = const { RefCell::new(None) });
    CACHE.with_borrow_mut(|cache| {
        if let Some((read_at, read_dirs, entries)) = cache
            && read_at.elapsed() < DESKTOP_ENTRIES_AGE
            && read_dirs.as_slice() == dirs
        {
            return entries.clone();
        }
        let files = dirs
            .iter()
            .filter_map(|dir| fs::read_dir(dir).ok())
            .flatten();
        let entries = files.flatten().filter_map(|file| {
            let path = file.path();
            let file_name = path.file_name()?.to_str()?;
            file_name
                .ends_with(".desktop")
                .then(|| parse_desktop_file(&path, file_name))?
        });
        let entries = Rc::new(entries.collect::<Vec<_>>());
        *cache = Some((Instant::now(), dirs.to_vec(), entries.clone()));
        entries
    })
}

fn parse_desktop_file(path: &Path, file_name: &str) -> Option<DesktopEntry> {
    let content = fs::read_to_string(path).ok()?;
    let mut in_entry = false;
    let mut entry = DesktopEntry {
        stem: file_name.trim_end_matches(".desktop").to_string(),
        file_name: file_name.to_string(),
        ..Default::default()
    };
    for raw in content.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            if in_entry {
                break;
            }
            in_entry = line == "[Desktop Entry]";
            continue;
        }
        if !in_entry {
            continue;
        }
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        let (key, value) = (key.trim(), value.trim());
        if value.is_empty() {
            continue;
        }
        match key {
            "Name" => entry.name = Some(value.to_string()),
            "Exec" => entry.exec_base = extract_exec_base(value),
            "Icon" => entry.icon = Some(value.to_string()),
            "StartupWMClass" => entry.wm_class = Some(value.to_string()),
            "NoDisplay" => entry.no_display = value.eq_ignore_ascii_case("true"),
            _ => {}
        }
    }
    Some(entry)
}

fn extract_exec_base(exec: &str) -> Option<String> {
    let mut tokens = Vec::new();
    let mut current = String::new();
    let mut quote = None;
    for ch in exec.chars() {
        if let Some(q) = quote {
            if ch == q {
                quote = None;
            } else {
                current.push(ch);
            }
        } else if ch == '"' || ch == '\'' {
            quote = Some(ch);
        } else if ch.is_whitespace() {
            if !current.is_empty() {
                tokens.push(std::mem::take(&mut current));
            }
        } else {
            current.push(ch);
        }
    }
    if !current.is_empty() {
        tokens.push(current);
    }
    let mut index = 0;
    if tokens.get(index).map(String::as_str) == Some("env") {
        index += 1;
    }
    while let Some(token) = tokens.get(index) {
        let is_env_var = token.split_once('=').is_some_and(|(key, _)| {
            !key.is_empty() && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
        });
        if is_env_var {
            index += 1;
        } else {
            break;
        }
    }
    let command = tokens.get(index)?;
    let base = Path::new(command).file_name()?.to_str()?.to_string();
    if base == "flatpak" && tokens.get(index + 1).map(String::as_str) == Some("run") {
        return tokens
            .iter()
            .skip(index + 2)
            .find(|arg| !arg.starts_with('-'))
            .cloned();
    }
    Some(base)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_and_loads_profile_settings_in_camel_case_json() {
        let dir =
            std::env::temp_dir().join(format!("dot-voice-bridge-prof-{}", std::process::id()));
        let path = dir.join("profiles.json");
        let mut settings = ProfileSettings::default();
        settings.apps.insert(
            "claude-desktop".into(),
            ProfileOverride::normalized("Claude Live", "/tmp/c.png", false),
        );
        settings.apps.insert(
            "antigravity".into(),
            ProfileOverride::normalized("AGY", "/tmp/agy.png", false),
        );
        save_to(&path, &settings).unwrap();
        let text = fs::read_to_string(&path).unwrap();
        assert!(text.contains("\"use_default\""));
        let loaded = load_from(&path);
        assert_eq!(loaded, settings);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn older_files_with_the_assistants_beside_the_apps_keep_their_meaning() {
        let read = |text: &str| serde_json::from_str::<ProfileSettings>(text).unwrap();
        assert_eq!(read("{}"), ProfileSettings::default());
        let unchanged = r#"{"claude":{"use_default":false},"chatgpt":{"use_default":false}}"#;
        assert_eq!(read(unchanged), ProfileSettings::default());
        assert!(read(r#"{"chatgpt":{"useDefault":true}}"#).apps["chatgpt"].use_default);
        let named = read(r#"{"claude":{"name":"Clawd"},"chatgpt":{"name":"GPT"}}"#);
        assert_eq!(named.apps["claude-desktop"].name.as_deref(), Some("Clawd"));
        assert!(!named.apps["chatgpt"].use_default);
        let shown = read(r#"{"apps":{"chatgpt":{"use_default":false}}}"#);
        assert!(!shown.apps["chatgpt"].use_default);
    }

    #[test]
    fn one_app_with_two_names_is_recognized() {
        let dir = std::env::temp_dir().join(format!("same-app-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let entry = "[Desktop Entry]\nName=Antigravity\nExec=/usr/bin/antigravity %U\n";
        fs::write(dir.join("antigravity.desktop"), entry).unwrap();
        let dirs = [dir.clone()];
        let finds = |saved: &str, id: &str, name: Option<&str>| {
            let mut settings = ProfileSettings::default();
            settings
                .apps
                .insert(saved.into(), ProfileOverride::default());
            find_same_app_in(&settings, id, name, &dirs).is_some()
        };
        assert!(finds("antigravity", "antigravity-app", Some("Antigravity")));
        assert!(finds("antigravity-app", "antigravity", None));
        assert!(!finds("firefox", "antigravity", None));
        assert!(!finds("firefox", "chromium", None));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn custom_app_override_wins_and_use_default_clears_preview() {
        let mut settings = ProfileSettings::default();
        settings.apps.insert(
            "antigravity".into(),
            ProfileOverride::normalized("My AGY", "", false),
        );
        let preview = resolve_app_preview("Antigravity", Some("Fallback"), &settings);
        assert_eq!(preview.name.as_deref(), Some("My AGY"));
        assert!(!preview.use_default);

        settings.apps.insert(
            "antigravity".into(),
            ProfileOverride::normalized("Ignored", "", true),
        );
        let default_preview = resolve_app_preview("antigravity", Some("Fallback"), &settings);
        assert!(default_preview.use_default);
        assert!(default_preview.name.is_none());
        assert!(default_preview.icon.is_none());
    }
}

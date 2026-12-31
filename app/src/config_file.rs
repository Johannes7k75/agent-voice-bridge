//! Unified TOML configuration (`config.toml`), stored outside the repository with `0600`
//! permissions. Contains Discord bot profiles and app nickname/avatar mappings.

use crate::i18n::t;
use crate::mode::Assistant;
use crate::profile_settings::{self, ProfileSettings};
use anyhow::{Context as _, Result};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::io::Write as _;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct UserEntry {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default)]
    pub may_assign_work: bool,
    /// Stays in the list, but is treated like somebody who is not listed.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub disabled: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BotProfileConfig {
    #[serde(default = "default_profile_label")]
    pub label: String,
    #[serde(default)]
    pub bot_token: String,
    #[serde(default)]
    pub guild_id: String,
    #[serde(default)]
    pub channel_id: String,
    #[serde(default)]
    pub consent_confirmed: bool,
    /// Others may be in the channel, but are not forwarded. Otherwise the bot leaves.
    #[serde(default)]
    pub ignore_unlisted_users: bool,
    #[serde(default = "default_audio_backend")]
    pub audio_backend: String,
    #[serde(default = "default_capture_device")]
    pub capture_device: String,
    #[serde(default = "default_playback_device")]
    pub playback_device: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub python: Option<String>,
    #[serde(default)]
    pub speaker_tags: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub floor_enabled: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub floor_hold_ms: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub floor_max_wait_ms: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub floor_turn_ms: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub barge_in_ms: Option<u32>,
    #[serde(default = "default_barge_in_rms")]
    pub barge_in_rms: u32,
    #[serde(default = "default_agent_vad_rms", alias = "dot_vad_rms")]
    pub agent_vad_rms: u32,
    #[serde(default)]
    pub users: Vec<UserEntry>,
}

impl Default for BotProfileConfig {
    fn default() -> Self {
        Self {
            label: default_profile_label(),
            bot_token: String::new(),
            guild_id: String::new(),
            channel_id: String::new(),
            consent_confirmed: false,
            ignore_unlisted_users: false,
            audio_backend: default_audio_backend(),
            capture_device: default_capture_device(),
            playback_device: default_playback_device(),
            python: None,
            speaker_tags: false,
            floor_enabled: None,
            floor_hold_ms: None,
            floor_max_wait_ms: None,
            floor_turn_ms: None,
            barge_in_ms: None,
            barge_in_rms: default_barge_in_rms(),
            agent_vad_rms: default_agent_vad_rms(),
            users: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AppConfig {
    #[serde(default = "default_profile_id")]
    pub default_profile: String,
    /// Without one, the environment decides.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub language: Option<String>,
    /// Use the title bar of the desktop instead of the window's own one.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub system_title_bar: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub hide_tray_icon: bool,
    /// Closing the window leaves the program and a running call in the tray.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub close_to_tray: bool,
    /// `mute`, `window` or `nothing`. Anything else counts as not set.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tray_click: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tray_double_click: Option<String>,
    /// What the window offers at the top, see `mode_bar`. Without it, all modes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode_bar: Option<Vec<String>>,
    #[serde(default)]
    pub profiles: BTreeMap<String, BotProfileConfig>,
    #[serde(default)]
    pub mappings: ProfileSettings,
}

impl Default for AppConfig {
    fn default() -> Self {
        let mut profiles = BTreeMap::new();
        profiles.insert(default_profile_id(), BotProfileConfig::default());
        Self {
            default_profile: default_profile_id(),
            language: None,
            system_title_bar: false,
            hide_tray_icon: false,
            close_to_tray: false,
            tray_click: None,
            tray_double_click: None,
            mode_bar: None,
            profiles,
            mappings: ProfileSettings::default(),
        }
    }
}

impl AppConfig {
    /// Ensures at least one profile exists and `default_profile` points to a valid entry.
    pub fn normalize(&mut self) {
        if self.profiles.is_empty() {
            self.profiles
                .insert(default_profile_id(), BotProfileConfig::default());
        }
        if !self.profiles.contains_key(&self.default_profile)
            && let Some(first) = self.profiles.keys().next().cloned()
        {
            self.default_profile = first;
        }
    }

    pub fn profile_ids(&self) -> Vec<String> {
        self.profiles.keys().cloned().collect()
    }

    pub fn profile_label(&self, id: &str) -> String {
        self.profiles
            .get(id)
            .map(|p| {
                if p.label.trim().is_empty() {
                    id.to_string()
                } else {
                    p.label.clone()
                }
            })
            .unwrap_or_else(|| id.to_string())
    }
}

pub fn default_config_path() -> Option<PathBuf> {
    if let Some(override_path) = std::env::var_os("AGENT_VOICE_BRIDGE_CONFIG")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
    {
        return Some(override_path);
    }
    let base = std::env::var_os("XDG_CONFIG_HOME")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .or_else(|| std::env::home_dir().map(|home| home.join(".config")))?;
    Some(base.join("dot-voice-bridge").join("config.toml"))
}

/// Loads `config.toml`, or starts with an empty profile without touching the disk. Also tells
/// whether the settings come from the file.
pub fn load(config_path: Option<&Path>) -> (AppConfig, bool) {
    if let Some(path) = config_path
        && path.is_file()
        && let Ok(text) = fs::read_to_string(path)
        && let Ok(mut config) = toml::from_str::<AppConfig>(&text)
    {
        config.normalize();
        return (config, true);
    }

    let mut config = AppConfig {
        default_profile: default_profile_id(),
        profiles: BTreeMap::new(),
        mappings: profile_settings::load_default(),
        ..AppConfig::default()
    };
    config.normalize();
    (config, false)
}

/// The file as it is now and what it says. Without a file there is nothing to read.
pub fn read(path: &Path) -> Result<Option<(String, AppConfig)>> {
    let text = match fs::read_to_string(path) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.into()),
    };
    let mut config: AppConfig =
        toml::from_str(&text).map_err(|_| anyhow::anyhow!(t("config.notReadable")))?;
    config.normalize();
    Ok(Some((text, config)))
}

pub fn save_to(path: &Path, config: &AppConfig) -> Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let text = toml::to_string_pretty(config).context(t("config.notSerializable"))?;
    fs::write(path, text).context(t("config.notSaved"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

/// The bridge only goes by the file, so it must say how the assistants look. Missing entries are
/// put at its end, which leaves everything else as it is, also comments.
pub fn add_missing_assistants(path: &Path) -> Result<()> {
    let Some((text, config)) = read(path)? else {
        return Ok(());
    };
    let stored: toml::Table = toml::from_str(&text)?;
    let mappings = stored.get("mappings").and_then(toml::Value::as_table);
    let apps = mappings
        .and_then(|mappings| mappings.get("apps"))
        .and_then(toml::Value::as_table);
    let mut missing = String::new();
    // Older files keep the assistants beside the apps, under these names.
    for (assistant, older) in [
        (Assistant::Claude, "claude"),
        (Assistant::ChatGpt, "chatgpt"),
    ] {
        let id = assistant.app_id();
        let is_there = mappings.is_some_and(|mappings| mappings.contains_key(older))
            || apps.is_some_and(|apps| apps.keys().any(|key| key.eq_ignore_ascii_case(id)));
        if !is_there {
            let use_default = profile_settings::usual_look(id).use_default;
            missing += &format!("\n[mappings.apps.{id}]\nuse_default = {use_default}\n");
        }
    }
    if missing.is_empty() {
        return Ok(());
    }
    if !text.ends_with('\n') {
        missing.insert(0, '\n');
    }
    // Tables in a single line cannot be continued. Such a file stays as it is.
    let mut completed: AppConfig = toml::from_str(&format!("{text}{missing}"))?;
    completed.normalize();
    anyhow::ensure!(completed == config, "The settings would change.");
    let mut file = fs::OpenOptions::new().append(true).open(path)?;
    file.write_all(missing.as_bytes())?;
    Ok(())
}

pub fn validate_profile(profile: &BotProfileConfig) -> Result<()> {
    if !(35..=10_000).contains(&profile.barge_in_rms) {
        anyhow::bail!("{}", t("audio.interruptOutOfRange"));
    }
    if !(10..=5_000).contains(&profile.agent_vad_rms) {
        anyhow::bail!("{}", t("audio.audibleOutOfRange"));
    }
    Ok(())
}

pub fn is_valid_discord_id(id: &str) -> bool {
    let trimmed = id.trim();
    (17..=20).contains(&trimmed.len()) && trimmed.chars().all(|ch| ch.is_ascii_digit())
}

fn default_profile_id() -> String {
    "default".into()
}

fn default_profile_label() -> String {
    "Default".into()
}

fn default_audio_backend() -> String {
    if cfg!(windows) {
        "windows".into()
    } else {
        "pipewire".into()
    }
}

/// What the agent says. In Claude mode, the bridge uses separate devices instead of these two.
/// Windows has numbers instead of names, which only the user can choose.
pub const DEFAULT_CAPTURE_DEVICE: &str = if cfg!(windows) {
    ""
} else {
    "dot_bridge_out.monitor"
};
/// What the agent hears.
pub const DEFAULT_PLAYBACK_DEVICE: &str = if cfg!(windows) { "" } else { "dot_bridge_in" };

fn default_capture_device() -> String {
    DEFAULT_CAPTURE_DEVICE.into()
}

fn default_playback_device() -> String {
    DEFAULT_PLAYBACK_DEVICE.into()
}

fn default_barge_in_rms() -> u32 {
    35
}

fn default_agent_vad_rms() -> u32 {
    80
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("dot-voice-bridge-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn the_old_name_of_the_agent_threshold_is_read_and_replaced() {
        let old = "bot_token = \"x\"\ndot_vad_rms = 200";
        let profile: BotProfileConfig = toml::from_str(old).unwrap();
        assert_eq!(profile.agent_vad_rms, 200);
        let saved = toml::to_string(&profile).unwrap();
        assert!(saved.contains("agent_vad_rms = 200") && !saved.contains("dot_vad_rms"));
    }

    #[test]
    fn saves_and_loads_toml_with_private_permissions() {
        let dir = temp_dir("toml-roundtrip");
        let path = dir.join("config.toml");
        let mut config = AppConfig {
            language: Some("de".into()),
            system_title_bar: true,
            ..AppConfig::default()
        };
        let profile = config.profiles.get_mut("default").unwrap();
        profile.ignore_unlisted_users = true;
        profile.bot_token = "secret-token".into();
        profile.guild_id = "111111111111111111".into();
        profile.channel_id = "222222222222222222".into();
        profile.consent_confirmed = true;
        profile.users.push(UserEntry {
            id: "333333333333333333".into(),
            name: Some("Anna".into()),
            may_assign_work: true,
            disabled: true,
        });
        save_to(&path, &config).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt as _;
            let mode = fs::metadata(&path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }
        let (loaded, from_toml) = load(Some(&path));
        assert!(from_toml);
        assert_eq!(loaded, config);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn missing_entries_of_the_assistants_are_added_and_the_rest_stays() {
        let dir = temp_dir("missing-assistants");
        let path = dir.join("config.toml");
        let complete = |text: &str| {
            fs::write(&path, text).unwrap();
            let result = add_missing_assistants(&path);
            (result.is_ok(), fs::read_to_string(&path).unwrap())
        };
        const CLAUDE: &str = "\n[mappings.apps.claude-desktop]\nuse_default = false\n";
        const CHATGPT: &str = "\n[mappings.apps.chatgpt]\nuse_default = true\n";

        let by_hand = "# By hand\n[profiles.default] # mine\nlabel = \"A\"";
        let completed = format!("{by_hand}\n{CLAUDE}{CHATGPT}");
        assert_eq!(complete(by_hand), (true, completed.clone()));
        assert_eq!(complete(&completed), (true, completed.clone()));

        let named = "[mappings.apps.ChatGPT]\nname = \"GPT\"\n";
        assert_eq!(complete(named), (true, format!("{named}{CLAUDE}")));
        let older = "[mappings.claude]\nname = \"C\"\n[mappings.chatgpt]\nuse_default = false\n";
        assert_eq!(complete(older), (true, older.to_string()));
        for unchangeable in ["mappings = { apps = {} }\n", "not toml"] {
            assert_eq!(complete(unchangeable), (false, unchangeable.to_string()));
        }

        fs::remove_file(&path).unwrap();
        add_missing_assistants(&path).unwrap();
        assert!(!path.exists(), "without a file nothing is written");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn without_a_file_there_is_one_empty_profile() {
        let (config, from_toml) = load(Some(Path::new("/does/not/exist/config.toml")));
        assert!(!from_toml);
        assert_eq!(config.profiles.len(), 1);
        assert!(config.profiles["default"].users.is_empty());
        assert!(!config.profiles["default"].consent_confirmed);
    }
}

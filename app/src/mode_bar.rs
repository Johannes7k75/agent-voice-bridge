//! What can be chosen directly at the top of the window: the modes and apps of the user's choice.

use crate::config_file::AppConfig;
use crate::mode::{Assistant, Mode};

const APP_PREFIX: &str = "app:";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BarItem {
    Claude,
    ChatGpt,
    /// The app is chosen in the window.
    Manual,
    /// The manual mode with this app.
    App(String),
}

impl From<Mode> for BarItem {
    fn from(mode: Mode) -> Self {
        match mode {
            Mode::Claude => BarItem::Claude,
            Mode::ChatGpt => BarItem::ChatGpt,
            Mode::Manual => BarItem::Manual,
        }
    }
}

impl BarItem {
    /// The assistants have modes of their own.
    pub fn for_app(id: &str) -> Self {
        match Assistant::from_app_id(id) {
            Some(Assistant::Claude) => BarItem::Claude,
            Some(Assistant::ChatGpt) => BarItem::ChatGpt,
            None => BarItem::App(id.into()),
        }
    }

    pub fn mode(&self) -> Mode {
        match self {
            BarItem::Claude => Mode::Claude,
            BarItem::ChatGpt => Mode::ChatGpt,
            BarItem::Manual | BarItem::App(_) => Mode::Manual,
        }
    }

    /// How the settings file calls it.
    fn key(&self) -> String {
        match self {
            BarItem::Claude => "claude".into(),
            BarItem::ChatGpt => "chatgpt".into(),
            BarItem::Manual => "manual".into(),
            BarItem::App(id) => format!("{APP_PREFIX}{id}"),
        }
    }

    fn from_key(key: &str) -> Option<Self> {
        match key {
            "claude" => Some(BarItem::Claude),
            "chatgpt" => Some(BarItem::ChatGpt),
            "manual" => Some(BarItem::Manual),
            _ => key
                .strip_prefix(APP_PREFIX)
                .filter(|id| !id.is_empty())
                .map(|id| BarItem::App(id.into())),
        }
    }

    /// Following an app relies on PipeWire.
    fn is_available(&self) -> bool {
        match self {
            BarItem::App(_) => cfg!(target_os = "linux"),
            item => Mode::AVAILABLE.contains(&item.mode()),
        }
    }
}

fn usual() -> Vec<BarItem> {
    Mode::AVAILABLE.iter().copied().map(Into::into).collect()
}

/// Never empty: without a usable choice, the modes are shown.
pub fn items(config: &AppConfig) -> Vec<BarItem> {
    let mut items = Vec::new();
    for key in config.mode_bar.iter().flatten() {
        if let Some(item) = BarItem::from_key(key)
            && item.is_available()
            && !items.contains(&item)
        {
            items.push(item);
        }
    }
    if items.is_empty() { usual() } else { items }
}

/// Everything that can be shown: the modes, the apps with a mapping and whatever is shown already.
pub fn candidates(config: &AppConfig) -> Vec<BarItem> {
    let mut all = usual();
    for item in config.mappings.apps.keys().map(|id| BarItem::for_app(id)) {
        if item.is_available() && !all.contains(&item) {
            all.push(item);
        }
    }
    for item in items(config) {
        if !all.contains(&item) {
            all.push(item);
        }
    }
    all
}

/// Shows or hides an item. The last one stays.
pub fn set_shown(config: &mut AppConfig, item: &BarItem, shown: bool) {
    let mut items = items(config);
    if shown == items.contains(item) {
        return;
    }
    if !shown {
        items.retain(|other| other != item);
    } else if items.last() == Some(&BarItem::Manual) {
        // The manual choice stays at the end.
        items.insert(items.len() - 1, item.clone());
    } else {
        items.push(item.clone());
    }
    if !items.is_empty() {
        save(config, &items);
    }
}

/// Swaps an item with its neighbour.
pub fn shift(config: &mut AppConfig, item: &BarItem, forward: bool) {
    let mut items = items(config);
    let Some(index) = items.iter().position(|other| other == item) else {
        return;
    };
    let other = if forward {
        Some(index + 1)
    } else {
        index.checked_sub(1)
    };
    if let Some(other) = other.filter(|other| *other < items.len()) {
        items.swap(index, other);
        save(config, &items);
    }
}

/// Puts an item where the other one is. The ones in between move up.
pub fn move_to(config: &mut AppConfig, item: &BarItem, target: &BarItem) {
    let mut items = items(config);
    let position = |wanted| items.iter().position(|other| other == wanted);
    if let (Some(from), Some(to)) = (position(item), position(target))
        && from != to
    {
        let item = items.remove(from);
        items.insert(to, item);
        save(config, &items);
    }
}

fn save(config: &mut AppConfig, items: &[BarItem]) {
    config.mode_bar = (items != usual()).then(|| items.iter().map(BarItem::key).collect());
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app(id: &str) -> BarItem {
        BarItem::App(id.into())
    }

    #[test]
    fn without_a_choice_the_modes_are_shown() {
        let mut config = AppConfig::default();
        assert_eq!(items(&config), usual());
        config.mode_bar = Some(vec!["unknown".into(), "app:".into()]);
        assert_eq!(items(&config), usual());
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn apps_and_modes_can_be_shown_and_hidden() {
        let mut config = AppConfig::default();
        set_shown(&mut config, &app("firefox"), true);
        set_shown(&mut config, &BarItem::ChatGpt, false);
        let expected = ["claude", "app:firefox", "manual"].map(String::from);
        assert_eq!(config.mode_bar.as_deref(), Some(expected.as_slice()));
        assert_eq!(
            items(&config),
            [BarItem::Claude, app("firefox"), BarItem::Manual]
        );

        for item in [BarItem::Claude, BarItem::Manual, app("firefox")] {
            set_shown(&mut config, &item, false);
        }
        assert_eq!(items(&config), [app("firefox")], "the last one stays");
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn items_can_change_places() {
        let mut config = AppConfig::default();
        shift(&mut config, &BarItem::Claude, false);
        shift(&mut config, &BarItem::Manual, true);
        shift(&mut config, &app("firefox"), true);
        assert_eq!(config.mode_bar, None, "nothing to swap with");
        shift(&mut config, &BarItem::Claude, true);
        assert_eq!(
            items(&config),
            [BarItem::ChatGpt, BarItem::Claude, BarItem::Manual]
        );
        shift(&mut config, &BarItem::Claude, false);
        assert_eq!(items(&config), usual());
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn an_item_can_be_put_anywhere() {
        let mut config = AppConfig::default();
        let [claude, chatgpt, manual] = [BarItem::Claude, BarItem::ChatGpt, BarItem::Manual];
        move_to(&mut config, &claude, &claude);
        move_to(&mut config, &claude, &app("firefox"));
        move_to(&mut config, &app("firefox"), &claude);
        assert_eq!(config.mode_bar, None, "only shown items have a place");
        move_to(&mut config, &claude, &manual);
        assert_eq!(items(&config), [chatgpt, manual, claude.clone()]);
        move_to(&mut config, &claude, &BarItem::ChatGpt);
        assert_eq!(items(&config), usual());
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn the_usual_bar_is_not_saved() {
        let mut config = AppConfig::default();
        set_shown(&mut config, &app("firefox"), true);
        set_shown(&mut config, &app("firefox"), false);
        assert_eq!(config.mode_bar, None);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn apps_with_a_mapping_are_offered_and_shown_ones_stay_visible() {
        let mut config = AppConfig {
            mode_bar: Some(vec!["app:gone".into(), "app:gone".into()]),
            ..AppConfig::default()
        };
        let apps = &mut config.mappings.apps;
        apps.insert("firefox".into(), Default::default());
        assert_eq!(items(&config), [app("gone")]);
        let mut expected = usual();
        expected.extend([app("firefox"), app("gone")]);
        assert_eq!(candidates(&config), expected);
    }

    #[test]
    fn the_choice_survives_the_settings_file() {
        let mut config = AppConfig::default();
        set_shown(&mut config, &app("firefox"), true);
        let text = toml::to_string_pretty(&config).unwrap();
        let read: AppConfig = toml::from_str(&text).unwrap();
        assert_eq!(items(&read), items(&config));
    }
}

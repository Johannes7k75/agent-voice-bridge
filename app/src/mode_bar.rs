//! What can be chosen directly at the top of the window: configured apps and manual selection.

use crate::config_file::AppConfig;

const APP_PREFIX: &str = "app:";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BarItem {
    /// The app is chosen in the window.
    Manual,
    /// Follow this app directly.
    App(String),
}

impl BarItem {
    pub fn for_app(id: &str) -> Self {
        BarItem::App(id.into())
    }

    pub fn app_id(&self) -> Option<&str> {
        match self {
            BarItem::App(id) => Some(id.as_str()),
            BarItem::Manual => None,
        }
    }

    /// Parses the value passed to `--remote`.
    pub fn from_remote_argument(name: &str) -> Option<Self> {
        Self::from_remote_argument_for(
            name,
            crate::platform::current()
                .capabilities()
                .app_routing_supported,
        )
    }

    pub fn from_remote_argument_for(name: &str, app_routing: bool) -> Option<Self> {
        let trimmed = name.trim();
        if trimmed == "manual" {
            return Some(BarItem::Manual);
        }
        if trimmed.is_empty() || trimmed.starts_with('-') {
            return None;
        }
        app_routing.then(|| BarItem::App(trimmed.into()))
    }

    /// How the settings file calls it.
    fn key(&self) -> String {
        match self {
            BarItem::Manual => "manual".into(),
            BarItem::App(id) => format!("{APP_PREFIX}{id}"),
        }
    }

    fn from_key(key: &str) -> Option<Self> {
        match key {
            "manual" => Some(BarItem::Manual),
            _ => key
                .strip_prefix(APP_PREFIX)
                .filter(|id| !id.is_empty())
                .map(|id| BarItem::App(id.into())),
        }
    }

    /// Following an app relies on platform app routing (PipeWire on Linux).
    fn is_available(&self, app_routing: bool) -> bool {
        match self {
            BarItem::Manual => true,
            BarItem::App(_) => app_routing,
        }
    }
}

fn app_routing() -> bool {
    crate::platform::current()
        .capabilities()
        .app_routing_supported
}

fn usual(config: &AppConfig, app_routing: bool) -> Vec<BarItem> {
    let mut all = Vec::new();
    if app_routing {
        all.extend(config.mappings.apps.keys().cloned().map(BarItem::App));
    }
    all.push(BarItem::Manual);
    all
}

/// Never empty: without a usable choice, the configured apps and manual mode are shown.
pub fn items(config: &AppConfig) -> Vec<BarItem> {
    items_for(config, app_routing())
}

pub fn items_for(config: &AppConfig, app_routing: bool) -> Vec<BarItem> {
    let mut items = Vec::new();
    for key in config.mode_bar.iter().flatten() {
        if let Some(item) = BarItem::from_key(key)
            && item.is_available(app_routing)
            && !items.contains(&item)
        {
            items.push(item);
        }
    }
    if items.is_empty() {
        usual(config, app_routing)
    } else {
        items
    }
}

/// Everything that can be shown: the configured apps, manual mode, and whatever is shown already.
pub fn candidates(config: &AppConfig) -> Vec<BarItem> {
    candidates_for(config, app_routing())
}

pub fn candidates_for(config: &AppConfig, app_routing: bool) -> Vec<BarItem> {
    let mut all = usual(config, app_routing);
    for item in items_for(config, app_routing) {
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
    let usual = usual(config, app_routing());
    config.mode_bar = (items != usual).then(|| items.iter().map(BarItem::key).collect());
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app(id: &str) -> BarItem {
        BarItem::App(id.into())
    }

    fn config_with_apps(ids: &[&str]) -> AppConfig {
        let mut config = AppConfig::default();
        for id in ids {
            config
                .mappings
                .apps
                .insert((*id).into(), Default::default());
        }
        config
    }

    #[test]
    fn without_a_choice_the_configured_apps_and_manual_are_shown() {
        let mut config = config_with_apps(&["chatgpt", "claude-desktop"]);
        assert_eq!(items(&config), usual(&config, app_routing()));
        config.mode_bar = Some(vec!["unknown".into(), "app:".into()]);
        assert_eq!(items(&config), usual(&config, app_routing()));
        assert_eq!(items_for(&config, false), [BarItem::Manual]);
        assert_eq!(BarItem::from_remote_argument_for("firefox", false), None);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn apps_and_manual_can_be_shown_and_hidden() {
        let mut config = config_with_apps(&["chatgpt", "claude-desktop"]);
        let claude = app("claude-desktop");
        let chatgpt = app("chatgpt");
        set_shown(&mut config, &app("firefox"), true);
        set_shown(&mut config, &chatgpt, false);
        let expected = ["app:claude-desktop", "app:firefox", "manual"].map(String::from);
        assert_eq!(config.mode_bar.as_deref(), Some(expected.as_slice()));
        assert_eq!(
            items(&config),
            [claude.clone(), app("firefox"), BarItem::Manual]
        );

        for item in [claude, BarItem::Manual, app("firefox")] {
            set_shown(&mut config, &item, false);
        }
        assert_eq!(items(&config), [app("firefox")], "the last one stays");
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn items_can_change_places() {
        let mut config = config_with_apps(&["chatgpt", "claude-desktop"]);
        let claude = app("claude-desktop");
        let chatgpt = app("chatgpt");
        shift(&mut config, &chatgpt, false);
        shift(&mut config, &BarItem::Manual, true);
        shift(&mut config, &app("firefox"), true);
        assert_eq!(config.mode_bar, None, "nothing to swap with");
        shift(&mut config, &chatgpt, true);
        assert_eq!(items(&config), [claude, chatgpt.clone(), BarItem::Manual]);
        shift(&mut config, &chatgpt, false);
        assert_eq!(items(&config), usual(&config, true));
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn an_item_can_be_put_anywhere() {
        let mut config = config_with_apps(&["chatgpt", "claude-desktop"]);
        let [chatgpt, claude, manual] = [app("chatgpt"), app("claude-desktop"), BarItem::Manual];
        move_to(&mut config, &chatgpt, &chatgpt);
        move_to(&mut config, &chatgpt, &app("firefox"));
        move_to(&mut config, &app("firefox"), &chatgpt);
        assert_eq!(config.mode_bar, None, "only shown items have a place");
        move_to(&mut config, &chatgpt, &manual);
        assert_eq!(items(&config), [claude, manual, chatgpt.clone()]);
        move_to(&mut config, &chatgpt, &app("claude-desktop"));
        assert_eq!(items(&config), usual(&config, true));
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn the_usual_bar_is_not_saved() {
        let mut config = config_with_apps(&["chatgpt", "claude-desktop"]);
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
        let mut expected = usual(&config, true);
        expected.push(app("gone"));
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

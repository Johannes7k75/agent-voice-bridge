//! Active PipeWire audio apps that can be routed through the manual bridge.

use crate::i18n::t;
use anyhow::{Context as _, Result};
use gpui_kit::component::select::SelectItem;
use gpui_kit::component::{Icon, IconName, h_flex};
use gpui_kit::prelude::*;
use gpui_kit::{AnyElement, App, Div, ObjectFit, SharedString, Window, div, img, px};
use serde::Deserialize;
use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveApp {
    pub id: String,
    pub name: String,
    pub has_output: bool,
    pub has_input: bool,
    pub running: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub enum AppChoice {
    App(String),
    #[default]
    ManualDevices,
}

impl AppChoice {
    pub fn app_id(&self) -> Option<&str> {
        match self {
            AppChoice::App(id) => Some(id.as_str()),
            AppChoice::ManualDevices => None,
        }
    }
}

#[derive(Debug, Clone)]
pub struct AppOption {
    pub choice: AppChoice,
    pub label: SharedString,
    pub icon: Option<PathBuf>,
    pub search_key: String,
}

impl AppOption {
    /// The picture as Discord will show it, then the name.
    fn row(&self) -> Div {
        let is_app = self.choice != AppChoice::ManualDevices;
        row(is_app, self.icon.as_deref(), &self.label)
    }
}

/// An app without a picture gets the usual one.
fn row(is_app: bool, icon: Option<&Path>, label: &SharedString) -> Div {
    let picture = is_app.then(|| match icon {
        Some(path) => img(path.to_path_buf())
            .size(px(18.))
            .flex_none()
            .rounded_full()
            .object_fit(ObjectFit::Cover)
            .into_any_element(),
        None => Icon::new(IconName::Bot).size(px(18.)).into_any_element(),
    });
    h_flex()
        .min_w_0()
        .gap_2()
        .children(picture)
        .child(div().min_w_0().truncate().child(label.clone()))
}

/// The entry for apps that are not running. No app has an empty ID.
pub const OTHER_APP: &str = "";

/// An app that can get a look of its own.
#[derive(Debug, Clone)]
pub struct OfferedApp {
    id: String,
    label: SharedString,
    icon: Option<PathBuf>,
    /// Everything that finds this entry besides its label.
    search_key: String,
}

impl OfferedApp {
    pub fn new(app: &ActiveApp, (name, icon): Look) -> Self {
        Self {
            id: app.id.clone(),
            label: format!("{name} · {}", app.id).into(),
            icon,
            search_key: app.name.to_lowercase(),
        }
    }

    pub fn other() -> Self {
        Self {
            id: OTHER_APP.into(),
            label: t("Other app …").into(),
            icon: None,
            search_key: String::new(),
        }
    }
}

impl SelectItem for OfferedApp {
    type Value = String;

    fn title(&self) -> SharedString {
        self.label.clone()
    }

    fn display_title(&self) -> Option<AnyElement> {
        Some(row(self.id != OTHER_APP, self.icon.as_deref(), &self.label).into_any_element())
    }

    fn render(&self, _: &mut Window, _: &mut App) -> impl IntoElement {
        row(self.id != OTHER_APP, self.icon.as_deref(), &self.label)
    }

    fn value(&self) -> &Self::Value {
        &self.id
    }

    fn matches(&self, query: &str) -> bool {
        let query = query.trim().to_lowercase();
        self.label.to_lowercase().contains(&query) || self.search_key.contains(&query)
    }
}

impl SelectItem for AppOption {
    type Value = AppChoice;

    fn title(&self) -> SharedString {
        self.label.clone()
    }

    fn display_title(&self) -> Option<AnyElement> {
        Some(self.row().into_any_element())
    }

    fn render(&self, _: &mut Window, _: &mut App) -> impl IntoElement {
        self.row()
    }

    fn value(&self) -> &Self::Value {
        &self.choice
    }

    fn matches(&self, query: &str) -> bool {
        let needle = query.to_lowercase();
        self.label.to_lowercase().contains(&needle)
            || self.search_key.to_lowercase().contains(&needle)
    }
}

/// Name and picture of an app, from its ID and the name it calls itself.
pub type Look = (String, Option<PathBuf>);

/// Builds the dropdown options, keeping a currently selected app visible even if it paused.
pub fn build_options(
    apps: &[ActiveApp],
    selected: &AppChoice,
    look: impl Fn(&str, Option<&str>) -> Look,
) -> Vec<AppOption> {
    let mut entries = Vec::new();
    if let AppChoice::App(id) = selected
        && !apps.iter().any(|app| app.id == *id)
    {
        entries.push((id.as_str(), "", None, look(id, None)));
    }
    entries.extend(apps.iter().map(|app| {
        let look = look(&app.id, Some(&app.name));
        (app.id.as_str(), app.name.as_str(), directions(app), look)
    }));

    let mut options: Vec<_> = entries
        .iter()
        .map(|(id, own_name, directions, (name, icon))| {
            let same_name = entries.iter().filter(|(.., (other, _))| other == name);
            let mut label = name.clone();
            if same_name.count() > 1 {
                label += &format!(" · {id}");
            }
            if let Some(directions) = directions {
                label += &format!(" ({directions})");
            }
            AppOption {
                choice: AppChoice::App(id.to_string()),
                label: label.into(),
                icon: icon.clone(),
                search_key: format!("{own_name} {id}"),
            }
        })
        .collect();
    options.push(AppOption {
        choice: AppChoice::ManualDevices,
        label: t("None (manual audio routing)").into(),
        icon: None,
        search_key: "manual none devices".into(),
    });
    options
}

fn directions(app: &ActiveApp) -> Option<&'static str> {
    match (app.has_output, app.has_input) {
        (true, true) => Some(t("Output + Mic")),
        (true, false) => Some(t("Output")),
        (false, true) => Some(t("Mic")),
        (false, false) => None,
    }
}

/// Lists active PipeWire audio apps using the project's `list-apps` command.
#[cfg(target_os = "linux")]
pub fn list_active_apps(bun: &Path, project: &Path) -> Result<Vec<ActiveApp>> {
    let output = Command::new(bun)
        .arg(project.join("src/commands/list-apps.ts"))
        .arg("--json")
        .current_dir(project)
        .output()
        .context(t("Active apps could not be listed."))?;
    if !output.status.success() {
        let reason = String::from_utf8_lossy(&output.stderr);
        let reason = reason.trim();
        if reason.is_empty() {
            anyhow::bail!("{}", t("Active apps could not be listed."));
        }
        anyhow::bail!("{reason}");
    }
    serde_json::from_slice(&output.stdout).context(t("Active app list could not be parsed."))
}

#[cfg(not(target_os = "linux"))]
pub fn list_active_apps(_bun: &Path, _project: &Path) -> Result<Vec<ActiveApp>> {
    Ok(Vec::new())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app(id: &str, name: &str, has_output: bool, has_input: bool) -> ActiveApp {
        ActiveApp {
            id: id.into(),
            name: name.into(),
            has_output,
            has_input,
            running: true,
        }
    }

    #[test]
    fn options_include_directions_selected_fallback_and_manual_devices() {
        let apps = [
            app("antigravity", "Antigravity", true, true),
            app("firefox", "Firefox", true, false),
            app("obs", "OBS", false, true),
        ];
        let look = |id: &str, name: Option<&str>| (name.unwrap_or(id).to_string(), None);
        let options = build_options(&apps, &AppChoice::App("paused-app".into()), look);
        assert_eq!(options.len(), 5);
        assert_eq!(options[0].choice, AppChoice::App("paused-app".into()));
        assert_eq!(options[1].label.as_ref(), "Antigravity (Output + Mic)");
        assert_eq!(options[2].label.as_ref(), "Firefox (Output)");
        assert_eq!(options[3].label.as_ref(), "OBS (Mic)");
        assert_eq!(options[4].choice, AppChoice::ManualDevices);
        assert_eq!(options[4].label.as_ref(), "None (manual audio routing)");
        assert!(options[1].matches("ANTI"));
    }

    #[test]
    fn options_look_as_on_discord_and_stay_distinguishable() {
        let apps = [
            app("chrome", "Chromium", true, false),
            app("electron", "Chromium", true, false),
            app("player", "Player", true, false),
        ];
        let look = |id: &str, name: Option<&str>| match id {
            "player" => ("DJ".into(), Some("/dj.png".into())),
            _ => (name.unwrap_or(id).to_string(), None),
        };
        let options = build_options(&apps, &AppChoice::ManualDevices, look);
        assert_eq!(options[0].label.as_ref(), "Chromium · chrome (Output)");
        assert_eq!(options[1].label.as_ref(), "Chromium · electron (Output)");
        assert_eq!(options[2].label.as_ref(), "DJ (Output)");
        assert_eq!(options[2].icon.as_deref(), Some(Path::new("/dj.png")));
        assert!(options[2].matches("play"), "the usual name is still found");
    }

    #[test]
    fn offered_apps_show_name_and_id_and_are_found_by_their_own_name() {
        let chromium = app("com.discordapp.Discord", "Chromium", true, true);
        let offered = OfferedApp::new(&chromium, ("Discord".into(), Some("/d.png".into())));
        assert_eq!(offered.title().as_ref(), "Discord · com.discordapp.Discord");
        assert_eq!(offered.icon.as_deref(), Some(Path::new("/d.png")));
        assert!(offered.matches("chrom") && offered.matches(" DISCORD "));
        assert!(!offered.matches("firefox"));
        assert_eq!(OfferedApp::other().value(), OTHER_APP);
    }

    #[test]
    fn active_app_json_deserializes_camel_case_fields() {
        let json = r#"[{"id":"antigravity","name":"Antigravity","hasOutput":true,"hasInput":true,"running":false}]"#;
        let parsed: Vec<ActiveApp> = serde_json::from_str(json).unwrap();
        assert_eq!(
            parsed,
            vec![ActiveApp {
                id: "antigravity".into(),
                name: "Antigravity".into(),
                has_output: true,
                has_input: true,
                running: false,
            }]
        );
    }
}

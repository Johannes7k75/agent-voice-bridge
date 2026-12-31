//! How the bot looks for each app. A click on a picture or a name changes it right there.

use super::*;
use crate::active_apps::{OTHER_APP, OfferedApp};
use crate::discord_directory::is_speaker_name;
use gpui_kit::canvas;
use gpui_kit::component::input::Escape;
use std::collections::BTreeMap;

/// An app that is being prepared. It only joins the list when the user says so.
pub(super) struct NewApp {
    select: Entity<SelectState<SearchableVec<OfferedApp>>>,
    /// Shows the field for the ID.
    is_other: bool,
    /// Under which IDs the apps of the list are running right now, if not under the saved one.
    running_ids: BTreeMap<String, Vec<String>>,
    /// ID and look of the card.
    pub card: Option<(String, ProfileOverride)>,
    _subscriptions: [Subscription; 2],
}

impl NewApp {
    pub fn new(
        id_input: &Entity<InputState>,
        window: &mut Window,
        cx: &mut Context<BridgeWindow>,
    ) -> Self {
        let options = SearchableVec::new(Vec::<OfferedApp>::new());
        let select = cx.new(|cx| SelectState::new(options, None, window, cx).searchable(true));
        let subscriptions = [
            cx.subscribe_in(
                &select,
                window,
                |view,
                 _,
                 SelectEvent::Confirm(id): &SelectEvent<SearchableVec<OfferedApp>>,
                 window,
                 cx| {
                    if let Some(id) = id {
                        view.choose_new_app(id, window, cx);
                    }
                },
            ),
            cx.subscribe_in(id_input, window, |view, _, event, window, cx| {
                if matches!(event, InputEvent::PressEnter { .. }) {
                    view.prepare_other_app(window, cx);
                }
            }),
        ];
        Self {
            select,
            is_other: false,
            running_ids: BTreeMap::new(),
            card: None,
            _subscriptions: subscriptions,
        }
    }
}

/// Whose look on Discord is meant.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum MappingKey {
    Assistant(Assistant),
    App(String),
    /// The app that is not in the list yet.
    NewApp,
}

/// The name that is being edited in place.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum EditedName {
    /// The name on Discord.
    Mapping(MappingKey),
    /// The name at the top of the window.
    Bar(MappingKey),
    /// ID of an allowed user of the current profile.
    User(String),
}

impl BridgeWindow {
    fn mapping(&self, key: &MappingKey) -> ProfileOverride {
        let mappings = &self.draft_config.mappings;
        match key {
            MappingKey::Assistant(Assistant::Claude) => mappings.claude.clone(),
            MappingKey::Assistant(Assistant::ChatGpt) => mappings.chatgpt.clone(),
            MappingKey::App(id) => mappings.apps.get(id).cloned().unwrap_or_default(),
            MappingKey::NewApp => match &self.new_app.card {
                Some((_, entry)) => entry.clone(),
                None => ProfileOverride::default(),
            },
        }
    }

    fn set_mapping(&mut self, key: &MappingKey, entry: ProfileOverride) {
        let mappings = &mut self.draft_config.mappings;
        match key {
            MappingKey::Assistant(Assistant::Claude) => mappings.claude = entry,
            MappingKey::Assistant(Assistant::ChatGpt) => mappings.chatgpt = entry,
            MappingKey::App(id) => {
                mappings.apps.insert(id.clone(), entry);
            }
            MappingKey::NewApp => {
                if let Some((_, current)) = &mut self.new_app.card {
                    *current = entry;
                }
            }
        }
    }

    fn mapping_preview(&self, key: &MappingKey) -> ResolvedProfilePreview {
        let mappings = &self.draft_config.mappings;
        match key {
            MappingKey::Assistant(assistant) => resolve_assistant_preview(*assistant, mappings),
            MappingKey::App(id) => resolve_app_preview(id, self.app_name(id), mappings),
            MappingKey::NewApp => {
                let (id, entry) = self.new_app.card.clone().unwrap_or_default();
                let only_this = ProfileSettings {
                    apps: [(id.clone(), entry)].into(),
                    ..ProfileSettings::default()
                };
                resolve_app_preview(&id, self.app_name(&id), &only_this)
            }
        }
    }

    fn mapping_bar_name(&self, key: &MappingKey) -> String {
        let mappings = &self.draft_config.mappings;
        match key {
            MappingKey::Assistant(Assistant::Claude) => self.bar_label(&BarItem::Claude, mappings),
            MappingKey::Assistant(Assistant::ChatGpt) => {
                self.bar_label(&BarItem::ChatGpt, mappings)
            }
            MappingKey::App(id) => self.bar_label(&BarItem::App(id.clone()), mappings),
            MappingKey::NewApp => {
                let (id, entry) = self.new_app.card.clone().unwrap_or_default();
                let name = entry.bar_name.or_else(|| self.mapping_preview(key).name);
                name.unwrap_or(id)
            }
        }
    }

    pub(super) fn app_name(&self, id: &str) -> Option<&str> {
        let app = self.active_apps.iter().find(|app| app.id == id)?;
        Some(&app.name)
    }

    pub(super) fn edit_name(
        &mut self,
        target: EditedName,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if !self.finish_name(cx) {
            return;
        }
        let name = match &target {
            EditedName::Mapping(key) => self.mapping_preview(key).name,
            EditedName::Bar(key) => Some(self.mapping_bar_name(key)),
            EditedName::User(id) => self.draft_user(id).and_then(|user| user.name.clone()),
        };
        self.name_input.update(cx, |state, cx| {
            state.set_value(name.unwrap_or_default(), window, cx);
            state.focus(window, cx);
        });
        self.edited_name = Some(target);
        cx.notify();
    }

    /// Takes over the edited name. An empty one means the usual name. Returns false if the name is
    /// not possible; the field then stays open.
    pub(super) fn finish_name(&mut self, cx: &mut Context<Self>) -> bool {
        let Some(target) = self.edited_name.clone() else {
            return true;
        };
        let name = self.name_input.read(cx).value().trim().to_string();
        match &target {
            EditedName::Mapping(key) => {
                if self.mapping_preview(key).name.as_deref() != Some(&name) {
                    let entry = self.mapping(key);
                    let icon = entry.icon.unwrap_or_default();
                    // A name of its own and the look of the bot account exclude each other.
                    let use_default = entry.use_default && name.is_empty();
                    let entry = ProfileOverride::normalized(&name, &icon, use_default)
                        .with_bar_name(entry.bar_name.as_deref());
                    self.set_mapping(key, entry);
                }
            }
            EditedName::Bar(key) => {
                if self.mapping_bar_name(key) != name {
                    let entry = self.mapping(key).with_bar_name(Some(&name));
                    self.set_mapping(key, entry);
                }
            }
            EditedName::User(id) => {
                if !name.is_empty() && !is_speaker_name(&name) {
                    self.settings_error = Some(super::connection::invalid_name());
                    cx.notify();
                    return false;
                }
                if let Some(user) = self.draft_user(id) {
                    user.name = (!name.is_empty()).then_some(name);
                }
            }
        }
        self.edited_name = None;
        self.settings_error = None;
        cx.notify();
        true
    }

    fn draft_user(&mut self, id: &str) -> Option<&mut UserEntry> {
        let profile = self.draft_config.profiles.get_mut(&self.draft_profile_id)?;
        profile.users.iter_mut().find(|user| user.id == id)
    }

    fn choose_avatar(&mut self, key: MappingKey, window: &mut Window, cx: &mut Context<Self>) {
        let receiver = cx.prompt_for_paths(PathPromptOptions {
            files: true,
            directories: false,
            multiple: false,
            prompt: Some(t("Select avatar image").into()),
        });
        cx.spawn_in(window, async move |view, cx| {
            let paths = receiver.await.ok().and_then(Result::ok).flatten();
            let Some(path) = paths.and_then(|paths| paths.into_iter().next()) else {
                return;
            };
            let _ = view.update(cx, |view, cx| view.set_avatar(&key, &path, cx));
        })
        .detach();
    }

    pub(super) fn set_avatar(
        &mut self,
        key: &MappingKey,
        path: &std::path::Path,
        cx: &mut Context<Self>,
    ) {
        let entry = self.mapping(key);
        let name = entry.name.unwrap_or_default();
        let entry = ProfileOverride::normalized(&name, &path.to_string_lossy(), false)
            .with_bar_name(entry.bar_name.as_deref());
        self.set_mapping(key, entry);
        // Unusable files are left out, and then the usual picture would silently stay.
        self.settings_error = (self.mapping_preview(key).icon.as_deref() != Some(path))
            .then(|| t("This file cannot be used as an avatar.").to_string());
        cx.notify();
    }

    /// Offers the running apps that have no card yet.
    pub(super) fn sync_new_apps(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let mut options: Vec<_> = self
            .active_apps
            .iter()
            .filter(|app| {
                find_same_app(&self.draft_config.mappings, &app.id, Some(&app.name)).is_none()
            })
            .map(|app| {
                OfferedApp::new(
                    app,
                    app_look(&app.id, Some(&app.name), &self.draft_config.mappings),
                )
            })
            .collect();
        options.push(OfferedApp::other());
        self.new_app.running_ids.clear();
        for app in &self.active_apps {
            let saved = find_same_app(&self.draft_config.mappings, &app.id, Some(&app.name));
            if let Some((id, _)) = saved
                && id != app.id
            {
                let ids = self.new_app.running_ids.entry(id.to_string()).or_default();
                ids.push(app.id.clone());
            }
        }
        let chosen = match &self.new_app.card {
            _ if self.new_app.is_other => Some(OTHER_APP.to_string()),
            Some((id, _)) => Some(id.clone()),
            None => None,
        };
        self.new_app.select.update(cx, |state, cx| {
            state.set_items(SearchableVec::new(options), window, cx);
            match chosen {
                Some(id) => state.set_selected_value(&id, window, cx),
                None => state.set_selected_index(None, window, cx),
            }
        });
        cx.notify();
    }

    pub fn choose_new_app(&mut self, id: &str, window: &mut Window, cx: &mut Context<Self>) {
        self.discard_new_app(window, cx);
        self.new_app.is_other = id == OTHER_APP;
        if self.new_app.is_other {
            self.map_id_input
                .update(cx, |state, cx| state.focus(window, cx));
        } else {
            self.new_app.card = Some((id.into(), ProfileOverride::default()));
        }
        self.sync_new_apps(window, cx);
    }

    /// Name and picture come from the installed app, if there is one with this ID.
    fn prepare_other_app(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let id = self.map_id_input.read(cx).value().trim().to_string();
        self.settings_error = if id.is_empty() {
            Some(t("Enter an app ID first.").to_string())
        } else if find_same_app(&self.draft_config.mappings, &id, self.app_name(&id)).is_some() {
            Some(t("This app is already in the list.").to_string())
        } else {
            self.edited_name = None;
            self.new_app.card = Some((id, ProfileOverride::default()));
            None
        };
        self.sync_new_apps(window, cx);
    }

    pub(super) fn discard_new_app(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(EditedName::Mapping(key) | EditedName::Bar(key)) = &self.edited_name
            && *key == MappingKey::NewApp
        {
            self.edited_name = None;
        }
        self.new_app.card = None;
        self.new_app.is_other = false;
        self.settings_error = None;
        self.map_id_input
            .update(cx, |s, cx| s.set_value("", window, cx));
        self.sync_new_apps(window, cx);
    }

    /// The app whose look can be edited from the main page, with the name it calls itself.
    pub(super) fn editable_app(&self) -> Option<(String, Option<String>)> {
        let id = match self.chosen() {
            BarItem::App(id) => id,
            BarItem::Manual => self.manual_app.app_id()?,
            BarItem::Claude | BarItem::ChatGpt => return None,
        };
        Some((id.to_string(), self.app_name(id).map(String::from)))
    }

    /// Leads to the card of this app in the settings. A new one joins the list, but like every
    /// change there it only counts once it is saved.
    pub(super) fn edit_app(
        &mut self,
        (id, name): (String, Option<String>),
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.settings_tab = SettingsTab::Mappings;
        self.open_settings(window, cx);
        let mappings = &mut self.draft_config.mappings;
        let saved = find_same_app(mappings, &id, name.as_deref()).map(|(id, _)| id.to_string());
        let id = saved.unwrap_or_else(|| {
            mappings.apps.insert(id.clone(), ProfileOverride::default());
            id
        });
        self.sync_new_apps(window, cx);
        self.edit_name(EditedName::Mapping(MappingKey::App(id)), window, cx);
        self.reveals_name.set(true);
    }

    /// Scrolls the settings so that the name field stands in the middle, once its place is known.
    fn reveal_name(&self) -> impl IntoElement {
        let (scroll, is_wanted) = (self.settings_scroll.clone(), self.reveals_name.clone());
        canvas(
            move |field, window, _| {
                if is_wanted.take() {
                    let page = scroll.bounds();
                    if field.top() < page.top() || field.bottom() > page.bottom() {
                        let mut offset = scroll.offset();
                        offset.y += page.center().y - field.center().y;
                        offset.y = offset.y.clamp(-scroll.max_offset().y, px(0.));
                        scroll.set_offset(offset);
                        window.request_animation_frame();
                    }
                }
            },
            |_, _, _, _| {},
        )
        .absolute()
        .size_full()
    }

    pub(super) fn add_new_app(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if !self.finish_name(cx) {
            return;
        }
        if let Some((id, entry)) = self.new_app.card.take() {
            self.draft_config.mappings.apps.insert(id, entry);
        }
        self.discard_new_app(window, cx);
    }

    /// A name that turns into a text field when clicked.
    pub(super) fn render_name(
        &self,
        id: impl Into<gpui_kit::ElementId>,
        name: String,
        target: EditedName,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        if self.edited_name.as_ref() == Some(&target) {
            return div()
                .id("name-input")
                .test_support()
                .relative()
                .w_full()
                .child(self.reveal_name())
                .child(Input::new(&self.name_input).small())
                .on_mouse_down_out(cx.listener(|view, _, _, cx| {
                    view.finish_name(cx);
                }))
                .on_action(cx.listener(|view, _: &Escape, _, cx| {
                    view.edited_name = None;
                    view.settings_error = None;
                    cx.notify();
                }))
                .into_any_element();
        }
        let hover = cx.theme().muted;
        h_flex()
            .id(id)
            .test_support()
            .min_w_0()
            .gap_1p5()
            .px_1()
            .rounded_sm()
            .cursor_pointer()
            .hover(move |style| style.bg(hover))
            .child(div().min_w_0().truncate().child(name))
            .child(
                Icon::empty()
                    .path(PENCIL)
                    .xsmall()
                    .text_color(cx.theme().muted_foreground),
            )
            .on_click(cx.listener(move |view, _, window, cx| {
                view.edit_name(target.clone(), window, cx);
            }))
            .into_any_element()
    }

    pub(super) fn render_mappings_tab(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let apps = &self.draft_config.mappings.apps;
        let keys = [Assistant::Claude, Assistant::ChatGpt]
            .map(MappingKey::Assistant)
            .into_iter()
            .chain(apps.keys().cloned().map(MappingKey::App));
        let cards: Vec<_> = keys
            .enumerate()
            .map(|(index, key)| self.render_mapping_card(index, key, cx).into_any_element())
            .collect();
        v_flex()
            .gap_2p5()
            .child(
                div()
                    .text_xs()
                    .text_color(cx.theme().muted_foreground)
                    .child(t(
                        "Click a picture or a name to change it. Changes apply to the next call.",
                    )),
            )
            .children(cards)
            .child(self.render_new_app(cx))
    }

    fn render_new_app(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let id_field = h_flex()
            .gap_1p5()
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .child(Input::new(&self.map_id_input).small()),
            )
            .child(
                Button::new("prepare-app")
                    .small()
                    .label(t("Look up"))
                    .on_click(cx.listener(|view, _, window, cx| {
                        view.prepare_other_app(window, cx);
                    })),
            );
        let buttons = h_flex()
            .justify_end()
            .gap_2()
            .child(
                Button::new("discard-app")
                    .ghost()
                    .small()
                    .label(t("Discard"))
                    .on_click(cx.listener(|view, _, window, cx| {
                        view.discard_new_app(window, cx);
                    })),
            )
            .child(
                Button::new("add-app")
                    .primary()
                    .small()
                    .icon(Icon::empty().path(PLUS))
                    .label(t("Add app"))
                    .on_click(cx.listener(|view, _, window, cx| view.add_new_app(window, cx))),
            );
        v_flex()
            .gap_2p5()
            .child(heading(t("Add another app"), cx))
            .pt_2()
            .child(
                h_flex()
                    .gap_1p5()
                    .child(
                        div().flex_1().min_w_0().child(
                            Select::new(&self.new_app.select)
                                .id("new-app")
                                .small()
                                .placeholder(t("Choose an app …"))
                                .search_placeholder(t("Name or ID")),
                        ),
                    )
                    .child(
                        Button::new("reload-apps")
                            .ghost()
                            .small()
                            .icon(Icon::empty().path(REFRESH_CW))
                            .loading(self.loading_apps)
                            .tooltip(t("Look for running apps again"))
                            .on_click(cx.listener(|view, _, window, cx| {
                                view.refresh_apps(window, cx);
                            })),
                    ),
            )
            .when(self.new_app.is_other, |section| section.child(id_field))
            .when(self.new_app.card.is_some(), |section| {
                section
                    .child(self.render_mapping_card(usize::MAX, MappingKey::NewApp, cx))
                    .child(buttons)
            })
    }

    fn render_mapping_card(
        &self,
        index: usize,
        key: MappingKey,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let preview = self.mapping_preview(&key);
        let entry = self.mapping(&key);
        let name = preview
            .name
            .unwrap_or_else(|| t("Name of the bot account").to_string());
        let app = match &key {
            MappingKey::Assistant(assistant) => format!("{} {}", t("Shown with"), assistant.name()),
            MappingKey::App(id) => {
                let mut ids = vec![id.as_str()];
                ids.extend(
                    self.new_app
                        .running_ids
                        .get(id)
                        .into_iter()
                        .flatten()
                        .map(String::as_str),
                );
                format!("{}: {}", t("App ID"), ids.join(", "))
            }
            MappingKey::NewApp => match &self.new_app.card {
                Some((id, _)) => format!("{}: {id}", t("App ID")),
                None => String::new(),
            },
        };
        let (avatar_key, default_key, last_key) = (key.clone(), key.clone(), key.clone());
        let is_app = matches!(key, MappingKey::App(_));
        let is_changed = key != MappingKey::NewApp && entry != ProfileOverride::default();
        let accent = cx.theme().primary;
        let bar_name = self.render_name(
            ("mapping-bar-name", index),
            self.mapping_bar_name(&key),
            EditedName::Bar(key.clone()),
            cx,
        );
        let discord_name =
            self.render_name(("mapping-name", index), name, EditedName::Mapping(key), cx);

        h_flex()
            .gap_3()
            .p_3()
            .rounded_md()
            .border_1()
            .border_color(cx.theme().border)
            .child(
                div()
                    .id(("avatar", index))
                    .test_support()
                    .flex_none()
                    .rounded_full()
                    .border_2()
                    .border_color(gpui_kit::transparent_black())
                    .cursor_pointer()
                    .hover(move |style| style.border_color(accent).opacity(0.8))
                    .tooltip(|window, cx| Tooltip::new(t("Change picture")).build(window, cx))
                    .child(avatar_badge(preview.icon.as_deref(), 40., cx))
                    .on_click(cx.listener(move |view, _, window, cx| {
                        view.choose_avatar(avatar_key.clone(), window, cx);
                    })),
            )
            .child(
                v_flex()
                    .flex_1()
                    .min_w_0()
                    .items_start()
                    .child(named(t("Discord"), discord_name, cx))
                    .child(named(t("Bar"), bar_name, cx))
                    .child(
                        div()
                            .px_1()
                            .text_xs()
                            .text_color(cx.theme().muted_foreground)
                            .truncate()
                            .child(app),
                    ),
            )
            // Without a look of its own there is nothing to switch.
            .when(entry.use_default || !preview.use_default, |card| {
                card.child(
                    Switch::new(("show-mapping", index))
                        .small()
                        .checked(!entry.use_default)
                        .label(t("Show like this"))
                        .tooltip(t("Switched off, the bot keeps its own name and picture."))
                        .on_click(cx.listener(move |view, is_on: &bool, _, cx| {
                            let mut entry = view.mapping(&default_key);
                            entry.use_default = !is_on;
                            view.set_mapping(&default_key, entry);
                            cx.notify();
                        })),
                )
            })
            .when(is_app || is_changed, |card| {
                let (icon, tooltip) = if is_app {
                    (TRASH, t("Remove"))
                } else {
                    (UNDO, t("Reset"))
                };
                card.child(
                    Button::new(("reset-mapping", index))
                        .ghost()
                        .small()
                        .icon(Icon::empty().path(icon))
                        .tooltip(tooltip)
                        .on_click(cx.listener(move |view, _, window, cx| {
                            view.edited_name = None;
                            if let MappingKey::App(id) = &last_key {
                                view.draft_config.mappings.apps.remove(id);
                                let item = BarItem::App(id.clone());
                                mode_bar::set_shown(&mut view.draft_config, &item, false);
                            } else {
                                view.set_mapping(&last_key, ProfileOverride::default());
                            }
                            view.sync_new_apps(window, cx);
                        })),
                )
            })
    }
}

/// One of the two names of an app and where it is shown.
fn named(place: &'static str, name: AnyElement, cx: &App) -> Div {
    h_flex()
        .w_full()
        .child(
            div()
                .flex_none()
                .w(px(52.))
                .px_1()
                .text_xs()
                .text_color(cx.theme().muted_foreground)
                .child(place),
        )
        .child(h_flex().flex_1().min_w_0().child(name))
}

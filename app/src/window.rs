//! The window: shows the session, switches modes cleanly, and edits `config.toml` settings.

use crate::active_apps::{ActiveApp, AppChoice, AppOption, Look, build_options};
use crate::assets::{
    ARROW_UP_RIGHT, MIC_OFF, PENCIL, PLUS, REFRESH_CW, SETTINGS, STAR, TRASH, UNDO,
};
use crate::autostart::{self, OpenAs};
use crate::bridge_event::{BridgeEvent, Level, Phase, Voice};
use crate::bridge_process::{BridgeProcess, MuteTarget, Update};
use crate::config_file::{self, AppConfig, BotProfileConfig, UserEntry};
use crate::directory_cache;
use crate::discord_directory::{self, Directory};
use crate::i18n::{self, Language, t};
use crate::locations;
use crate::mode::{Assistant, Mode};
use crate::mode_bar::{self, BarItem};
use crate::profile_settings::{
    ProfileOverride, ProfileSettings, ResolvedProfilePreview, find_same_app, resolve_app_preview,
    resolve_assistant_preview,
};
use crate::remote;
use crate::session::{Entry, Session, Status};
use crate::turns::Turn;
use anyhow::Result;

use async_channel::Receiver;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::component::scroll::ScrollableElement as _;
use gpui_kit::component::select::{SearchableVec, Select, SelectEvent, SelectState};
use gpui_kit::component::switch::Switch;
use gpui_kit::component::tab::{Tab, TabBar};
use gpui_kit::component::tooltip::Tooltip;
use gpui_kit::component::{
    ActiveTheme as _, Disableable as _, Icon, IconName, IndexPath, Selectable as _, Sizable as _,
    Theme, h_flex, v_flex,
};
use gpui_kit::prelude::*;
use gpui_kit::{
    AnyElement, AnyWindowHandle, App, Bounds, Context, Div, Entity, FontWeight, Hsla, MouseButton,
    ObjectFit, PathPromptOptions, ScrollHandle, Subscription, Task, TestSupportExt as _,
    TitlebarOptions, Window, WindowBounds, WindowOptions, div, img, px, relative, size,
};

use std::cell::Cell;
use std::path::PathBuf;
use std::rc::Rc;
use std::time::{Duration, Instant};

mod activity;
mod audio_settings;
mod background;
mod bar_editor;
mod channel_picker;
mod connection;
mod general;
mod leftovers;
mod mappings;
mod person_picker;
mod title_bar;

use activity::ActivityTab;
pub use background::open;
use connection::Connection;
use leftovers::{CheckLeftovers, Leftovers, check_leftovers};
use mappings::{EditedName, NewApp};
use person_picker::People;

/// A shorter press switches, a longer one only mutes while it lasts.
const HOLD: Duration = Duration::from_millis(400);

pub(crate) const TITLE: &str = "Agent Voice Bridge";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum SettingsTab {
    #[default]
    Profiles,
    Mappings,
    General,
}

/// Where the settings are, what they say, and whether they come from `config.toml`.
fn load_config() -> (Option<PathBuf>, AppConfig, bool) {
    let path = config_file::default_config_path();
    let project = locations::project_folder().ok();
    let (config, from_toml) = config_file::load_or_import(path.as_deref(), project.as_deref());
    (path, config, from_toml)
}

fn start_bridge(
    mode: Mode,
    assistant: Assistant,
    target_app: Option<&str>,
    profile_id: Option<&str>,
) -> Result<(BridgeProcess, Receiver<Update>)> {
    BridgeProcess::start(
        &locations::bun()?,
        &locations::project_folder()?,
        mode,
        assistant,
        target_app,
        profile_id,
    )
}

fn default_list_apps() -> Result<Vec<ActiveApp>> {
    crate::active_apps::list_active_apps(&locations::bun()?, &locations::project_folder()?)
}

/// Starts the command of a mode. Tests put a harmless one here.
pub type StartBridge =
    fn(Mode, Assistant, Option<&str>, Option<&str>) -> Result<(BridgeProcess, Receiver<Update>)>;

/// Lists active audio apps for the manual selector. Tests put a harmless one here.
pub type ListApps = fn() -> Result<Vec<ActiveApp>>;

pub struct BridgeWindow {
    /// Nothing while the program only runs in the tray.
    window: Option<AnyWindowHandle>,
    pub session: Session,
    /// What runs or starts next. Public for the example pictures, like `session`.
    pub selection: BarItem,
    /// Chosen while something else runs. It applies after a restart.
    pending: Option<BarItem>,
    bar_scroll: ScrollHandle,
    settings_scroll: ScrollHandle,
    /// The setting whose explanation is unfolded.
    open_help: Option<&'static str>,
    /// The name field is still to be scrolled into sight.
    reveals_name: Rc<Cell<bool>>,
    /// Public for the example pictures.
    pub edits_bar: bool,
    /// The bar and the selection when its editor was opened, for “Cancel”.
    bar_before: Option<(Option<Vec<String>>, BarItem)>,
    restart_requested: bool,
    /// Legacy assistant fallback used only when no `config.toml` profile is active.
    manual_assistant: Assistant,
    manual_app: AppChoice,
    active_apps: Vec<ActiveApp>,
    app_select: Entity<SelectState<SearchableVec<AppOption>>>,
    list_apps: ListApps,
    loading_apps: bool,
    _app_select_sub: Subscription,
    _refresh_apps: Task<()>,
    // Saved runtime configuration
    config: AppConfig,
    config_path: Option<PathBuf>,
    /// The file as it was read or saved last. Shows whether somebody has edited it since.
    known_file: Option<String>,
    use_toml_profile: bool,
    selected_profile_id: String,
    // Settings page draft state
    show_settings: bool,
    pub settings_tab: SettingsTab,
    draft_config: AppConfig,
    draft_profile_id: String,
    settings_error: Option<String>,
    // Bot profile form inputs
    profile_label_input: Entity<InputState>,
    profile_token_input: Entity<InputState>,
    profile_guild_input: Entity<InputState>,
    profile_channel_input: Entity<InputState>,
    profile_consent: bool,
    profile_backend: String,
    /// Whether the devices were chosen by hand.
    own_devices: bool,
    profile_capture_input: Entity<InputState>,
    profile_playback_input: Entity<InputState>,
    profile_speaker_tags: bool,
    profile_barge_in_rms_input: Entity<InputState>,
    profile_vad_rms_input: Entity<InputState>,
    pub new_user_id_input: Entity<InputState>,
    new_user_name_input: Entity<InputState>,
    /// How the settings ask Discord for names. Public for the example pictures.
    pub directory: Directory,
    /// Without one, nothing from Discord is kept on disk.
    cache_folder: Option<PathBuf>,
    connection: Connection,
    people: People,
    /// Decided when the window opened. Linux asks the desktop instead.
    has_own_title_bar: bool,
    check_leftovers: CheckLeftovers,
    leftovers: Leftovers,
    is_repairing: bool,
    _leftovers: Task<()>,
    autostart_folder: Option<PathBuf>,
    draft_autostart: Option<OpenAs>,
    activity_tab: ActivityTab,
    shows_all_voices: bool,
    // App mappings
    map_id_input: Entity<InputState>,
    new_app: NewApp,
    /// Used by the one name that is being edited.
    name_input: Entity<InputState>,
    edited_name: Option<EditedName>,
    _name_sub: Subscription,
    // Running bridge
    start_bridge: StartBridge,
    bridge: Option<BridgeProcess>,
    /// Kept so that the next window can go on reading.
    updates: Option<Receiver<Update>>,
    _updates: Task<()>,
    close_when_ended: bool,
    muted_by_press: Option<Instant>,
    is_remote: bool,
    _input_end: Task<()>,
}

impl BridgeWindow {
    pub fn new(start_bridge: StartBridge, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let (config_path, config, from_toml) = load_config();
        i18n::set_language(Language::resolve(config.language.as_deref()));
        let mut view = Self::with_dependencies(
            start_bridge,
            default_list_apps,
            config_path,
            config,
            from_toml,
            window,
            cx,
        );
        view.directory = Directory::REAL;
        view.cache_folder = directory_cache::default_folder();
        view.autostart_folder = autostart::folder();
        view.check_leftovers = check_leftovers;
        view
    }

    pub fn with_app_loader(
        start_bridge: StartBridge,
        list_apps: ListApps,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        Self::with_dependencies(
            start_bridge,
            list_apps,
            None,
            AppConfig::default(),
            false,
            window,
            cx,
        )
    }

    pub fn with_dependencies(
        start_bridge: StartBridge,
        list_apps: ListApps,
        config_path: Option<PathBuf>,
        mut config: AppConfig,
        from_toml: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        Theme::sync_system_appearance(Some(window), cx);
        cx.observe_window_appearance(window, |_, window, cx| {
            Theme::sync_system_appearance(Some(window), cx);
        })
        .detach();
        config.normalize();
        let selected_profile_id = config.default_profile.clone();
        let selection = mode_bar::items(&config).swap_remove(0);
        let manual_app = AppChoice::default();
        let options =
            SearchableVec::new(build_options(&[], &manual_app, |id, _| (id.into(), None)));
        let app_select = cx.new(|cx| {
            SelectState::new(options, Some(IndexPath::default()), window, cx).searchable(true)
        });
        let app_select_sub = cx.subscribe(
            &app_select,
            |view, _, event: &SelectEvent<SearchableVec<AppOption>>, cx| {
                let SelectEvent::Confirm(choice) = event;
                view.manual_app = choice.clone().unwrap_or(AppChoice::ManualDevices);
                cx.notify();
            },
        );
        let draft = config.profiles[&selected_profile_id].clone();
        let profile_label_input = cx.new(|cx| {
            InputState::new(window, cx)
                .placeholder("Default")
                .default_value(draft.label.clone())
        });
        let profile_token_input = cx.new(|cx| {
            InputState::new(window, cx)
                .placeholder(t("Discord bot token"))
                .masked(true)
                .default_value(draft.bot_token.clone())
        });
        let profile_guild_input = cx.new(|cx| {
            InputState::new(window, cx)
                .placeholder("123456789012345678")
                .default_value(draft.guild_id.clone())
        });
        let profile_channel_input = cx.new(|cx| {
            InputState::new(window, cx)
                .placeholder("123456789012345678")
                .default_value(draft.channel_id.clone())
        });
        let profile_capture_input = cx.new(|cx| {
            InputState::new(window, cx)
                .placeholder(config_file::DEFAULT_CAPTURE_DEVICE)
                .default_value(draft.capture_device.clone())
        });
        let profile_playback_input = cx.new(|cx| {
            InputState::new(window, cx)
                .placeholder(config_file::DEFAULT_PLAYBACK_DEVICE)
                .default_value(draft.playback_device.clone())
        });
        let profile_barge_in_rms_input = cx.new(|cx| {
            InputState::new(window, cx)
                .placeholder("35")
                .default_value(draft.barge_in_rms.to_string())
        });
        let profile_vad_rms_input = cx.new(|cx| {
            InputState::new(window, cx)
                .placeholder("80")
                .default_value(draft.agent_vad_rms.to_string())
        });
        let new_user_id_input = cx.new(|cx| {
            InputState::new(window, cx).placeholder(t("Search for a name or enter an ID"))
        });
        let new_user_name_input = cx.new(|cx| InputState::new(window, cx).placeholder(t("Name")));
        let map_id_input =
            cx.new(|cx| InputState::new(window, cx).placeholder(t("App ID, e.g. firefox")));
        let new_app = NewApp::new(&map_id_input, window, cx);
        let name_input = cx.new(|cx| InputState::new(window, cx));
        let name_sub = cx.subscribe(&name_input, |view, _, event: &InputEvent, cx| {
            if matches!(event, InputEvent::PressEnter { .. } | InputEvent::Blur) {
                view.finish_name(cx);
            }
        });
        let connection = Connection::new(&profile_token_input, window, cx);
        let people = People::new(&new_user_id_input, &new_user_name_input, window, cx);

        Self {
            window: Some(window.window_handle()),
            session: Session::default(),
            selection,
            pending: None,
            bar_scroll: ScrollHandle::new(),
            settings_scroll: ScrollHandle::new(),
            open_help: None,
            reveals_name: Rc::default(),
            edits_bar: false,
            bar_before: None,
            restart_requested: false,
            manual_assistant: Assistant::default(),
            manual_app,
            active_apps: Vec::new(),
            app_select,
            list_apps,
            loading_apps: false,
            _app_select_sub: app_select_sub,
            _refresh_apps: Task::ready(()),
            draft_config: config.clone(),
            draft_profile_id: selected_profile_id.clone(),
            show_settings: false,
            settings_tab: SettingsTab::default(),
            settings_error: None,
            profile_consent: draft.consent_confirmed,
            own_devices: audio_settings::has_own_devices(
                &draft.capture_device,
                &draft.playback_device,
            ),
            profile_backend: draft.audio_backend,
            profile_speaker_tags: draft.speaker_tags,
            profile_label_input,
            profile_token_input,
            profile_guild_input,
            profile_channel_input,
            profile_capture_input,
            profile_playback_input,
            profile_barge_in_rms_input,
            profile_vad_rms_input,
            new_user_id_input,
            new_user_name_input,
            directory: Directory::EMPTY,
            cache_folder: None,
            connection,
            people,
            has_own_title_bar: false,
            check_leftovers: |_| Ok(Leftovers::default()),
            leftovers: Leftovers::default(),
            is_repairing: false,
            _leftovers: Task::ready(()),
            autostart_folder: None,
            draft_autostart: None,
            activity_tab: ActivityTab::default(),
            shows_all_voices: false,
            map_id_input,
            new_app,
            name_input,
            edited_name: None,
            _name_sub: name_sub,
            config,
            config_path,
            known_file: None,
            use_toml_profile: from_toml,
            selected_profile_id,
            start_bridge,
            bridge: None,
            updates: None,
            _updates: Task::ready(()),
            close_when_ended: false,
            muted_by_press: None,
            is_remote: false,
            _input_end: Task::ready(()),
        }
    }

    pub fn set_active_apps(
        &mut self,
        apps: Vec<ActiveApp>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.active_apps = apps;
        let options = SearchableVec::new(self.app_options());
        let selected = self.manual_app.clone();
        self.app_select.update(cx, |state, cx| {
            state.set_items(options, window, cx);
            state.set_selected_value(&selected, window, cx);
        });
        self.sync_new_apps(window, cx);
    }

    fn refresh_apps(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        #[cfg(target_os = "linux")]
        {
            let list_apps = self.list_apps;
            self.loading_apps = true;
            let (sender, receiver) = async_channel::bounded(1);
            std::thread::spawn(move || {
                let _ = sender.send_blocking(list_apps());
            });
            self._refresh_apps = cx.spawn_in(window, async move |view, cx| {
                let result = receiver.recv().await.ok();
                let _ = view.update_in(cx, |view, window, cx| {
                    let apps = match result {
                        Some(Ok(apps)) => apps,
                        _ => Vec::new(),
                    };
                    view.loading_apps = false;
                    view.set_active_apps(apps, window, cx);
                });
            });
            cx.notify();
        }
        #[cfg(not(target_os = "linux"))]
        {
            let _ = (window, cx);
        }
    }

    /// The window then belongs to this one call: both end together.
    fn start_for_other_program(
        &mut self,
        mode: Mode,
        input_end: Receiver<()>,
        cx: &mut Context<Self>,
    ) {
        self.is_remote = true;
        self.selection = mode.into();
        self._input_end = cx.spawn(async move |view, cx| {
            let _ = input_end.recv().await;
            let _ = view.update(cx, |view, cx| view.stop(cx));
        });
        self.start(cx);
    }

    fn start(&mut self, cx: &mut Context<Self>) {
        // The mode undoes them itself before it changes anything.
        self.leftovers = Leftovers::default();
        self._leftovers = Task::ready(());
        self.session.start();
        let target_app = self.target_app();
        let profile_id = self
            .use_toml_profile
            .then_some(self.selected_profile_id.as_str());
        match (self.start_bridge)(
            self.selection.mode(),
            self.manual_assistant,
            target_app.as_deref(),
            profile_id,
        ) {
            Ok((bridge, updates)) => {
                self.bridge = Some(bridge);
                self.updates = Some(updates);
                self.follow(cx);
                self.in_window(cx, |view, window, cx| view.load_voice_pictures(window, cx));
            }
            Err(error) => self.fail(&format!("{error:#}"), cx),
        }
        cx.notify();
    }

    fn fail(&mut self, reason: &str, cx: &mut Context<Self>) {
        self.session.fail(reason);
        if self.is_remote {
            remote::repeat(&BridgeEvent::Message {
                level: Level::Error,
                text: reason.into(),
            });
            self.close(cx);
        }
    }

    /// Works without a window, so that a call goes on in the tray.
    fn follow(&mut self, cx: &mut Context<Self>) {
        let Some(updates) = self.updates.clone() else {
            return;
        };
        self._updates = cx.spawn(async move |view, cx| {
            while let Ok(update) = updates.recv().await {
                if view.update(cx, |view, cx| view.apply(update, cx)).is_err() {
                    return; // The program is ending.
                }
            }
        });
    }

    fn apply(&mut self, update: Update, cx: &mut Context<Self>) {
        if let (true, Update::Event(event)) = (self.is_remote, &update) {
            remote::repeat(event);
        }
        self.session.apply(update);
        if !self.session.is_running() {
            if self.close_when_ended || self.is_remote {
                self.close(cx);
            } else {
                if self.session.status == (Status::Ended { success: false }) {
                    self.look_for_leftovers(false, cx);
                }
                self.selection = self.chosen().clone();
                self.pending = None;
                self.keep_selection();
                if self.selection.mode() == Mode::Manual {
                    self.in_window(cx, |view, window, cx| view.refresh_apps(window, cx));
                }
                if std::mem::take(&mut self.restart_requested) {
                    self.start(cx);
                }
            }
        }
        cx.notify();
    }

    fn stop(&mut self, cx: &mut Context<Self>) {
        if let Some(bridge) = &mut self.bridge {
            bridge.stop();
        }
        self.session.request_stop();
        cx.notify();
    }

    fn press_mute(&mut self, cx: &mut Context<Self>) {
        if self.session.muted {
            self.set_muted(false, MuteTarget::Everybody, cx);
        } else {
            self.muted_by_press = Some(Instant::now());
            self.set_muted(true, MuteTarget::Everybody, cx);
        }
    }

    fn release_mute(&mut self, cx: &mut Context<Self>) {
        let pressed_at = self.muted_by_press.take();
        if pressed_at.is_some_and(|since| since.elapsed() >= HOLD) {
            self.set_muted(false, MuteTarget::Everybody, cx);
        }
    }

    fn set_muted(&mut self, muted: bool, target: MuteTarget, cx: &mut Context<Self>) {
        if let Some(bridge) = &mut self.bridge
            && let Err(error) = bridge.set_muted(muted, target)
        {
            self.session.record(Level::Error, &format!("{error:#}"));
        }
        cx.notify();
    }

    fn select(&mut self, target: BarItem, window: &mut Window, cx: &mut Context<Self>) {
        if self.is_remote {
            return;
        }
        if self.session.is_running() {
            self.pending = (target != self.selection).then_some(target);
        } else {
            self.selection = target;
        }
        if self.chosen().mode() == Mode::Manual {
            self.refresh_apps(window, cx);
        }
        cx.notify();
    }

    fn chosen(&self) -> &BarItem {
        self.pending.as_ref().unwrap_or(&self.selection)
    }

    /// The app that the manual mode follows.
    fn target_app(&self) -> Option<String> {
        match &self.selection {
            // A running app may have another ID than the one in the settings.
            BarItem::App(id) => {
                let is_same = |app: &&ActiveApp| {
                    find_same_app(&self.config.mappings, &app.id, Some(&app.name))
                        .is_some_and(|(saved, _)| saved == id)
                };
                let is_running = self.active_apps.iter().any(|app| app.id == *id);
                let other = self.active_apps.iter().find(is_same);
                let running = other.filter(|_| !is_running);
                Some(running.map_or_else(|| id.clone(), |app| app.id.clone()))
            }
            BarItem::Manual => self.manual_app.app_id().map(String::from),
            BarItem::Claude | BarItem::ChatGpt => None,
        }
    }

    /// What is running stays selected, even if it is no longer shown otherwise.
    fn keep_selection(&mut self) {
        let mut items = mode_bar::items(&self.config);
        self.pending.take_if(|item| !items.contains(item));
        if !self.session.is_running() && !items.contains(&self.selection) {
            self.selection = items.swap_remove(0);
        }
    }

    /// It may be scrolled away in a new window.
    fn show_selection_in_bar(&self) {
        let items = mode_bar::items(&self.config);
        let index = items.iter().position(|item| item == self.chosen());
        self.bar_scroll.scroll_to_item(index.unwrap_or(items.len()));
    }

    fn bar_label(&self, item: &BarItem, mappings: &ProfileSettings) -> String {
        let entry = match item {
            BarItem::Claude => Some(&mappings.claude),
            BarItem::ChatGpt => Some(&mappings.chatgpt),
            BarItem::App(id) => {
                find_same_app(mappings, id, self.app_name(id)).map(|(_, entry)| entry)
            }
            BarItem::Manual => None,
        };
        if let Some(name) = entry.and_then(|entry| entry.bar_name.as_ref()) {
            return name.clone();
        }
        match item {
            BarItem::App(id) => {
                let name = self.app_name(id);
                resolve_app_preview(id, name, mappings)
                    .name
                    .unwrap_or_else(|| name.unwrap_or(id).to_string())
            }
            item => item.mode().name().to_string(),
        }
    }

    /// Ends the running mode and starts the chosen one after the cleanup.
    fn restart(&mut self, cx: &mut Context<Self>) {
        self.restart_requested = true;
        self.stop(cx);
    }

    pub fn open_settings(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let reading = self.reload_config();
        self.draft_config = self.config.clone();
        self.draft_config.normalize();
        self.draft_profile_id = if self
            .draft_config
            .profiles
            .contains_key(&self.selected_profile_id)
        {
            self.selected_profile_id.clone()
        } else {
            self.draft_config.default_profile.clone()
        };
        self.sync_profile_inputs(window, cx);
        self.edited_name = None;
        self.open_help = None;
        self.edits_bar = false;
        self.discard_new_app(window, cx);
        self.draft_autostart = self.autostart_folder.as_deref().and_then(autostart::read);
        self.settings_error = reading.err().map(|error| format!("{error:#}"));
        self.show_settings = true;
        self.refresh_apps(window, cx);
        cx.notify();
    }

    /// The file can also be edited by hand.
    fn reload_config(&mut self) -> anyhow::Result<()> {
        self.known_file = None;
        let Some(path) = &self.config_path else {
            return Ok(());
        };
        if let Some((text, config)) = config_file::read(path)? {
            self.known_file = Some(text);
            self.config = config;
            self.use_toml_profile = true;
            self.keep_selected_profile();
        }
        Ok(())
    }

    fn keep_selected_profile(&mut self) {
        if !self.config.profiles.contains_key(&self.selected_profile_id) {
            self.selected_profile_id = self.config.default_profile.clone();
        }
        self.keep_selection();
    }

    fn cancel_settings(&mut self, cx: &mut Context<Self>) {
        self.show_settings = false;
        self.settings_error = None;
        cx.notify();
    }

    fn save_settings(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if !self.finish_name(cx) {
            return;
        }
        if self.new_app.card.is_some() {
            self.settings_tab = SettingsTab::Mappings;
            self.settings_error = Some(t("Add or discard the new app first.").to_string());
            cx.notify();
            return;
        }
        if let Err(error) = self.commit_profile_inputs_to_draft(cx) {
            self.settings_error = Some(error);
            cx.notify();
            return;
        }
        self.draft_config.normalize();

        if let Some(path) = &self.config_path {
            if std::fs::read_to_string(path).ok() != self.known_file {
                let text = t("config.toml was edited elsewhere. Cancel and reopen the settings.");
                self.settings_error = Some(text.to_string());
                cx.notify();
                return;
            }
            if let Err(error) = config_file::save_to(path, &self.draft_config) {
                self.settings_error = Some(format!("{error:#}"));
                cx.notify();
                return;
            }
        }

        if let Err(error) = self.save_autostart() {
            self.settings_error = Some(format!("{error:#}"));
            cx.notify();
            return;
        }

        self.config = self.draft_config.clone();
        self.keep_selected_profile();
        if self.config_path.is_some() {
            self.use_toml_profile = true;
        }
        self.settings_error = None;
        self.show_settings = false;
        i18n::set_language(Language::resolve(self.config.language.as_deref()));
        self.translate_inputs(window, cx);
        self.apply_title_bar(window);
        let config = self.config.clone();
        cx.defer(move |cx| background::apply_tray(&config, cx));
        cx.notify();
    }

    /// Everything else is translated while drawing.
    fn translate_inputs(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        for (input, text) in [
            (&self.profile_token_input, t("Discord bot token")),
            (
                &self.new_user_id_input,
                t("Search for a name or enter an ID"),
            ),
            (&self.new_user_name_input, t("Name")),
            (&self.map_id_input, t("App ID, e.g. firefox")),
            (
                &self.connection.id_input,
                t("Search, or paste a server or channel ID"),
            ),
        ] {
            input.update(cx, |state, cx| state.set_placeholder(text, window, cx));
        }
        self.set_active_apps(self.active_apps.clone(), window, cx);
    }

    fn sync_profile_inputs(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(profile) = self
            .draft_config
            .profiles
            .get(&self.draft_profile_id)
            .cloned()
        else {
            return;
        };
        self.profile_label_input
            .update(cx, |s, cx| s.set_value(profile.label, window, cx));
        self.profile_token_input
            .update(cx, |s, cx| s.set_value(profile.bot_token, window, cx));
        self.profile_guild_input
            .update(cx, |s, cx| s.set_value(profile.guild_id, window, cx));
        self.profile_channel_input
            .update(cx, |s, cx| s.set_value(profile.channel_id, window, cx));
        self.profile_consent = profile.consent_confirmed;
        self.profile_backend = profile.audio_backend;
        self.own_devices =
            audio_settings::has_own_devices(&profile.capture_device, &profile.playback_device);
        self.profile_capture_input
            .update(cx, |s, cx| s.set_value(profile.capture_device, window, cx));
        self.profile_playback_input
            .update(cx, |s, cx| s.set_value(profile.playback_device, window, cx));
        self.profile_speaker_tags = profile.speaker_tags;
        self.profile_barge_in_rms_input.update(cx, |s, cx| {
            s.set_value(profile.barge_in_rms.to_string(), window, cx);
        });
        self.profile_vad_rms_input.update(cx, |s, cx| {
            s.set_value(profile.agent_vad_rms.to_string(), window, cx);
        });
        self.new_user_id_input
            .update(cx, |s, cx| s.set_value(String::new(), window, cx));
        self.new_user_name_input
            .update(cx, |s, cx| s.set_value(String::new(), window, cx));
        self.reset_connection(window, cx);
    }

    fn commit_profile_inputs_to_draft(&mut self, cx: &App) -> std::result::Result<(), String> {
        let barge_in_rms = self
            .profile_barge_in_rms_input
            .read(cx)
            .value()
            .trim()
            .parse::<u32>()
            .map_err(|_| t("“Interrupt from” must be between 35 and 10000.").to_string())?;
        let agent_vad_rms = self
            .profile_vad_rms_input
            .read(cx)
            .value()
            .trim()
            .parse::<u32>()
            .map_err(|_| t("“Agent audible from” must be between 10 and 5000.").to_string())?;
        let Some(profile) = self.draft_config.profiles.get_mut(&self.draft_profile_id) else {
            return Ok(());
        };
        let label = self.profile_label_input.read(cx).value().trim().to_string();
        profile.label = if label.is_empty() {
            self.draft_profile_id.clone()
        } else {
            label
        };
        profile.bot_token = self.profile_token_input.read(cx).value().trim().to_string();
        profile.guild_id = self.profile_guild_input.read(cx).value().trim().to_string();
        profile.channel_id = self
            .profile_channel_input
            .read(cx)
            .value()
            .trim()
            .to_string();
        profile.consent_confirmed = self.profile_consent;
        profile.audio_backend = self.profile_backend.clone();
        profile.capture_device = self
            .profile_capture_input
            .read(cx)
            .value()
            .trim()
            .to_string();
        profile.playback_device = self
            .profile_playback_input
            .read(cx)
            .value()
            .trim()
            .to_string();
        profile.speaker_tags = self.profile_speaker_tags;
        profile.barge_in_rms = barge_in_rms;
        profile.agent_vad_rms = agent_vad_rms;
        config_file::validate_profile(profile).map_err(|err| format!("{err:#}"))
    }

    fn select_draft_profile(&mut self, id: String, window: &mut Window, cx: &mut Context<Self>) {
        if id == self.draft_profile_id || !self.draft_config.profiles.contains_key(&id) {
            return;
        }
        if let Err(error) = self.commit_profile_inputs_to_draft(cx) {
            self.settings_error = Some(error);
            cx.notify();
            return;
        }
        self.draft_profile_id = id;
        self.edited_name = None;
        self.settings_error = None;
        self.sync_profile_inputs(window, cx);
        cx.notify();
    }

    fn add_draft_profile(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if let Err(error) = self.commit_profile_inputs_to_draft(cx) {
            self.settings_error = Some(error);
            cx.notify();
            return;
        }
        let mut index = self.draft_config.profiles.len() + 1;
        let id = loop {
            let candidate = format!("profile-{index}");
            if !self.draft_config.profiles.contains_key(&candidate) {
                break candidate;
            }
            index += 1;
        };
        self.draft_config.profiles.insert(
            id.clone(),
            BotProfileConfig {
                label: format!("{} {index}", t("Profile")),
                ..BotProfileConfig::default()
            },
        );
        self.draft_profile_id = id;
        self.edited_name = None;
        self.settings_error = None;
        self.sync_profile_inputs(window, cx);
        cx.notify();
    }

    fn delete_draft_profile(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.draft_config.profiles.len() <= 1 {
            return;
        }
        self.draft_config.profiles.remove(&self.draft_profile_id);
        self.draft_config.normalize();
        self.draft_profile_id = self.draft_config.default_profile.clone();
        self.settings_error = None;
        self.sync_profile_inputs(window, cx);
        cx.notify();
    }

    fn description(&self) -> &'static str {
        match &self.selection {
            BarItem::App(_) => t("Waits for sound of this app and connects it to Discord."),
            item => item.mode().description(),
        }
    }

    fn selected_app_name(&self) -> Option<&str> {
        let id = self.manual_app.app_id()?;
        self.active_apps
            .iter()
            .find(|app| app.id == id)
            .map(|app| app.name.as_str())
    }

    fn app_options(&self) -> Vec<AppOption> {
        build_options(&self.active_apps, &self.manual_app, |id, name| {
            app_look(id, name, &self.config.mappings)
        })
    }

    fn selected_app_display(&self) -> String {
        let mut options = self.app_options().into_iter();
        let selected = options.find(|option| option.choice == self.manual_app);
        selected.map_or_else(String::new, |option| option.label.to_string())
    }

    fn look_on_discord(&self, item: &BarItem) -> ResolvedProfilePreview {
        let mappings = &self.config.mappings;
        match item {
            BarItem::Claude => resolve_assistant_preview(Assistant::Claude, mappings),
            BarItem::ChatGpt => resolve_assistant_preview(Assistant::ChatGpt, mappings),
            BarItem::App(id) => resolve_app_preview(id, self.app_name(id), mappings),
            BarItem::Manual => match &self.manual_app {
                AppChoice::App(id) => {
                    resolve_app_preview(id, self.selected_app_name(), &self.config.mappings)
                }
                AppChoice::ManualDevices => {
                    resolve_assistant_preview(self.manual_assistant, &self.config.mappings)
                }
            },
        }
    }
}

fn running_dot(cx: &App) -> Div {
    div()
        .flex_none()
        .size(px(7.))
        .rounded_full()
        .bg(cx.theme().success)
}

/// How an app will appear on Discord, as far as that is known.
fn app_look(id: &str, name: Option<&str>, mappings: &ProfileSettings) -> Look {
    let preview = resolve_app_preview(id, name, mappings);
    let name = preview.name.or_else(|| name.map(String::from));
    (name.unwrap_or_else(|| id.into()), preview.icon)
}

impl Render for BridgeWindow {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let content = self.render_content(cx);
        self.with_title_bar(content, window, cx)
    }
}

impl BridgeWindow {
    fn render_content(&self, cx: &mut Context<Self>) -> Div {
        let root = v_flex()
            .size_full()
            .bg(cx.theme().background)
            .text_color(cx.theme().foreground)
            .text_sm()
            .p_5()
            .gap_4();
        if self.show_settings {
            return root
                .relative()
                .child(self.render_settings(cx))
                .children(self.render_channel_picker(cx))
                .children(self.render_person_picker(cx));
        }
        root.child(self.render_status(cx))
            .child(self.render_controls(cx))
            .when(
                self.session.status == Status::Running(Phase::Connected),
                |content| content.child(self.render_mute(cx)),
            )
            .children(self.render_leftovers(cx))
            .child(self.render_checks(cx))
            .child(self.render_activity(cx))
    }
}

impl BridgeWindow {
    fn render_status(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let (text, color) = status_label(self.session.status, cx);
        let duration = self.session.connected_at.map(|since| since.elapsed());
        h_flex()
            .justify_between()
            .gap_2()
            .child(
                h_flex()
                    .gap_2p5()
                    .child(div().size_2p5().rounded_full().bg(color))
                    .child(
                        div()
                            .text_lg()
                            .font_weight(FontWeight::SEMIBOLD)
                            .child(text),
                    ),
            )
            .child(
                h_flex()
                    .gap_2()
                    .children(duration.map(|duration| {
                        div()
                            .text_color(cx.theme().muted_foreground)
                            .child(format_duration(duration.as_secs()))
                    }))
                    .when(!self.is_remote, |actions| {
                        actions.child(
                            Button::new("toggle-settings")
                                .ghost()
                                .small()
                                .icon(Icon::empty().path(SETTINGS))
                                .label(t("Settings"))
                                .on_click(cx.listener(|view, _, window, cx| {
                                    view.open_settings(window, cx);
                                })),
                        )
                    }),
            )
    }

    fn render_controls(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let is_running = self.session.is_running();
        let chosen = self.chosen();
        let mut items = mode_bar::items(&self.config);
        if !items.contains(&self.selection) {
            items.push(self.selection.clone());
        }
        let selected = items.iter().position(|item| item == chosen);
        // With many entries, a list beside the bar shows those that are scrolled away.
        let has_menu = items.len() > Mode::AVAILABLE.len();
        let labels: Vec<_> = items
            .iter()
            .map(|item| {
                let runs = is_running && *item == self.selection;
                (self.bar_label(item, &self.config.mappings), runs)
            })
            .collect();
        let tabs = TabBar::new("mode")
            .min_w_0()
            .max_w_full()
            .segmented()
            .selected_index(selected.unwrap_or(0))
            .children(labels.into_iter().map(|(label, runs)| {
                Tab::new()
                    .label(label)
                    .disabled(self.is_remote)
                    // Whatever is chosen, this one is in use.
                    .when(runs, |tab| {
                        tab.prefix(
                            div()
                                .id("running-mode")
                                .test_support()
                                // In the margin of the label, so that the bar stays as wide.
                                .relative()
                                .w_0()
                                .child(running_dot(cx).absolute().left(px(3.)).top(px(-3.5))),
                        )
                    })
            }))
            .menu(has_menu)
            .track_scroll(&self.bar_scroll)
            .on_click(cx.listener(move |view, index: &usize, window, cx| {
                if let Some(item) = items.get(*index) {
                    view.bar_scroll.scroll_to_item(*index);
                    view.select(item.clone(), window, cx);
                }
            }));
        // Elsewhere there is only the manual mode.
        let can_edit_bar = cfg!(target_os = "linux") && !self.is_remote;
        let choose_app = *chosen == BarItem::Manual
            && (!is_running || self.pending.is_some())
            && !self.is_remote;
        let multiple_profiles = self.config.profiles.len() > 1;
        // The running call still shows the people of its own profile.
        let choose_profile = multiple_profiles && !is_running;
        let profile_ids = self.config.profile_ids();
        let selected_profile_idx = profile_ids
            .iter()
            .position(|id| *id == self.selected_profile_id)
            .unwrap_or(0);
        let profile_labels: Vec<String> = profile_ids
            .iter()
            .map(|id| self.config.profile_label(id))
            .collect();
        let editable_app = self.editable_app().filter(|_| !self.is_remote);
        let editable_app = editable_app.map(|app| {
            let has_card = find_same_app(&self.config.mappings, &app.0, app.1.as_deref()).is_some();
            let (icon, tooltip) = if has_card {
                (PENCIL, t("Edit name and picture"))
            } else {
                (PLUS, t("Add to the app mappings and edit"))
            };
            (app, icon, tooltip)
        });
        // Already as it will be, even while something else still runs.
        let preview = self.look_on_discord(chosen);
        let profile_name = preview
            .name
            .clone()
            .unwrap_or_else(|| t("Bot default").to_string());
        let summary_primary = match chosen {
            BarItem::Manual => format!("{}: {}", t("Active app"), self.selected_app_display()),
            item => self.bar_label(item, &self.config.mappings),
        };
        let summary_secondary = if multiple_profiles {
            format!(
                "{}: {} · {}: {}",
                t("Discord profile"),
                profile_name,
                t("Bot profile"),
                self.config.profile_label(&self.selected_profile_id)
            )
        } else {
            format!("{}: {}", t("Discord profile"), profile_name)
        };

        v_flex()
            .gap_3()
            .child(
                h_flex()
                    .justify_between()
                    .gap_3()
                    .child(
                        h_flex()
                            .flex_1()
                            .min_w_0()
                            .gap_1()
                            .child(h_flex().min_w_0().child(tabs))
                            .when(can_edit_bar, |bar| {
                                bar.child(
                                    Button::new("edit-bar")
                                        .ghost()
                                        .small()
                                        .flex_none()
                                        .icon(Icon::empty().path(PENCIL))
                                        .selected(self.edits_bar)
                                        .tooltip(t("Choose what stands here"))
                                        .on_click(cx.listener(|view, _, window, cx| {
                                            view.toggle_bar_editor(window, cx);
                                        })),
                                )
                            }),
                    )
                    .child(div().flex_none().child(self.render_button(cx))),
            )
            .when(can_edit_bar && self.edits_bar, |controls| {
                controls.child(self.render_bar_editor(cx))
            })
            .when_some(self.pending.as_ref(), |controls, item| {
                controls.child(self.render_restart(item, cx))
            })
            .when(choose_app, |controls| {
                #[cfg(target_os = "linux")]
                {
                    controls
                        .child(
                            h_flex()
                                .id("app-choice")
                                .test_support()
                                .items_center()
                                .gap_2p5()
                                .child(
                                    div()
                                        .w(px(44.))
                                        .flex_shrink_0()
                                        .text_color(cx.theme().muted_foreground)
                                        .child(t("App")),
                                )
                                .child(
                                    div().flex_1().min_w_0().child(
                                        Select::new(&self.app_select)
                                            .id("app-select")
                                            .small()
                                            .placeholder(t("Select an active app …"))
                                            .search_placeholder(t("Filter apps …")),
                                    ),
                                )
                                .child(
                                    Button::new("refresh-apps")
                                        .ghost()
                                        .small()
                                        .icon(Icon::empty().path(REFRESH_CW))
                                        .loading(self.loading_apps)
                                        .on_click(cx.listener(|view, _, window, cx| {
                                            view.refresh_apps(window, cx);
                                        })),
                                ),
                        )
                        .when(choose_profile, |controls| {
                            controls.child(
                                h_flex()
                                    .id("profile-choice")
                                    .test_support()
                                    .items_center()
                                    .gap_2p5()
                                    .child(
                                        div()
                                            .w(px(44.))
                                            .flex_shrink_0()
                                            .text_color(cx.theme().muted_foreground)
                                            .child(t("Profile")),
                                    )
                                    .child(
                                        TabBar::new("bot-profile")
                                            .segmented()
                                            .selected_index(selected_profile_idx)
                                            .children(
                                                profile_labels
                                                    .into_iter()
                                                    .map(|label| Tab::new().label(label)),
                                            )
                                            .on_click(cx.listener(
                                                move |view, index: &usize, _, cx| {
                                                    if let Some(id) = profile_ids.get(*index) {
                                                        view.selected_profile_id = id.clone();
                                                        view.manual_assistant = if id == "claude" {
                                                            Assistant::Claude
                                                        } else {
                                                            Assistant::ChatGpt
                                                        };
                                                        cx.notify();
                                                    }
                                                },
                                            )),
                                    ),
                            )
                        })
                }
                #[cfg(not(target_os = "linux"))]
                {
                    controls.when(choose_profile, |controls| {
                        controls.child(
                            h_flex()
                                .id("profile-choice")
                                .test_support()
                                .items_center()
                                .gap_2p5()
                                .child(
                                    div()
                                        .w(px(44.))
                                        .flex_shrink_0()
                                        .text_color(cx.theme().muted_foreground)
                                        .child(t("Profile")),
                                )
                                .child(
                                    TabBar::new("bot-profile")
                                        .segmented()
                                        .selected_index(selected_profile_idx)
                                        .children(
                                            profile_labels
                                                .into_iter()
                                                .map(|label| Tab::new().label(label)),
                                        )
                                        .on_click(cx.listener(
                                            move |view, index: &usize, _, cx| {
                                                if let Some(id) = profile_ids.get(*index) {
                                                    view.selected_profile_id = id.clone();
                                                    view.manual_assistant = if id == "claude" {
                                                        Assistant::Claude
                                                    } else {
                                                        Assistant::ChatGpt
                                                    };
                                                    cx.notify();
                                                }
                                            },
                                        )),
                                ),
                        )
                    })
                }
            })
            .child(
                h_flex()
                    .id("active-summary")
                    .test_support()
                    .items_center()
                    .gap_2p5()
                    .px_3()
                    .py_2()
                    .rounded_md()
                    .bg(cx.theme().muted.opacity(0.45))
                    .child(avatar_badge(preview.icon.as_deref(), 28., cx))
                    .child(
                        v_flex()
                            .flex_1()
                            .min_w_0()
                            .gap_0p5()
                            .child(
                                div()
                                    .font_weight(FontWeight::MEDIUM)
                                    .truncate()
                                    .child(summary_primary),
                            )
                            .child(
                                div()
                                    .text_xs()
                                    .text_color(cx.theme().muted_foreground)
                                    .truncate()
                                    .child(summary_secondary),
                            ),
                    )
                    .children(editable_app.map(|(app, icon, tooltip)| {
                        Button::new("edit-app")
                            .ghost()
                            .small()
                            .flex_none()
                            .icon(Icon::empty().path(icon))
                            .tooltip(tooltip)
                            .on_click(cx.listener(move |view, _, window, cx| {
                                view.edit_app(app.clone(), window, cx);
                            }))
                    })),
            )
            .when(
                self.is_remote || self.session.status != Status::Running(Phase::Connected),
                |controls| {
                    controls.child(div().text_color(cx.theme().muted_foreground).child(
                        if self.is_remote {
                            t("Started by an assistant. This window closes after the call.")
                        } else {
                            self.description()
                        },
                    ))
                },
            )
    }

    fn render_settings(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let tab_index = match self.settings_tab {
            SettingsTab::Profiles => 0,
            SettingsTab::Mappings => 1,
            SettingsTab::General => 2,
        };
        let header = h_flex()
            .flex_wrap()
            .justify_between()
            .items_center()
            .gap_3()
            .child(
                div()
                    .text_lg()
                    .font_weight(FontWeight::SEMIBOLD)
                    .child(t("Settings")),
            )
            .child(
                TabBar::new("settings-tab")
                    .segmented()
                    .selected_index(tab_index)
                    .child(Tab::new().label(t("Bot Profiles")))
                    .child(Tab::new().label(t("App Mappings")))
                    .child(Tab::new().label(t("General")))
                    .on_click(cx.listener(|view, index: &usize, _, cx| {
                        view.settings_tab = match *index {
                            0 => SettingsTab::Profiles,
                            1 => SettingsTab::Mappings,
                            _ => SettingsTab::General,
                        };
                        view.settings_error = None;
                        cx.notify();
                    })),
            );

        let page = match self.settings_tab {
            SettingsTab::Profiles => self.render_profiles_tab(cx).into_any_element(),
            SettingsTab::Mappings => self.render_mappings_tab(cx).into_any_element(),
            SettingsTab::General => self.render_general_tab(cx).into_any_element(),
        };
        let body = div()
            .relative()
            .flex_1()
            .min_h_0()
            .child(
                div()
                    .id("settings-scroll")
                    .size_full()
                    .overflow_y_scroll()
                    .track_scroll(&self.settings_scroll)
                    .child(page),
            )
            .vertical_scrollbar(&self.settings_scroll);

        let footer_hint = if let Some(error) = &self.settings_error {
            div()
                .flex_1()
                .min_w_0()
                .text_xs()
                .text_color(cx.theme().danger)
                .child(error.clone())
        } else {
            div().flex_1()
        };
        let file = self.config_path.clone().filter(|path| path.is_file());
        let open_file = Button::new("open-config")
            .ghost()
            .small()
            .disabled(file.is_none())
            .tooltip(t("Open in the default editor"))
            .label("config.toml")
            .child(Icon::empty().path(ARROW_UP_RIGHT).xsmall())
            .on_click(move |_, _, cx| {
                if let Some(path) = &file {
                    cx.open_with_system(path);
                }
            });

        let footer = h_flex()
            .pt_3()
            .border_t_1()
            .border_color(cx.theme().border)
            .justify_between()
            .items_center()
            .gap_3()
            .child(open_file)
            .child(footer_hint)
            .child(
                h_flex()
                    .gap_2()
                    .child(
                        Button::new("settings-cancel")
                            .ghost()
                            .small()
                            .label(t("Cancel"))
                            .on_click(cx.listener(|view, _, _, cx| view.cancel_settings(cx))),
                    )
                    .child(
                        Button::new("settings-save")
                            .primary()
                            .small()
                            .label(t("Save"))
                            .on_click(
                                cx.listener(|view, _, window, cx| view.save_settings(window, cx)),
                            ),
                    ),
            );

        v_flex()
            .id("settings-page")
            .test_support()
            .flex_1()
            .min_h_0()
            .gap_4()
            .child(header)
            .child(body)
            .child(footer)
    }

    fn render_profiles_tab(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let profile_ids = self.draft_config.profile_ids();
        let can_delete = profile_ids.len() > 1;
        let is_default = self.draft_config.default_profile == self.draft_profile_id;

        let selector = h_flex()
            .flex_wrap()
            .items_center()
            .gap_1p5()
            .children(profile_ids.into_iter().enumerate().map(|(index, id)| {
                let label = self.draft_config.profile_label(&id);
                let is_marked = can_delete && id == self.draft_config.default_profile;
                Button::new(("draft-profile", index))
                    .small()
                    .selected(id == self.draft_profile_id)
                    .when(is_marked, |tab| tab.icon(Icon::empty().path(STAR)))
                    .label(label)
                    .on_click(cx.listener(move |view, _, window, cx| {
                        view.select_draft_profile(id.clone(), window, cx);
                    }))
            }))
            .child(
                Button::new("add-profile")
                    .ghost()
                    .small()
                    .icon(Icon::empty().path(PLUS))
                    .tooltip(t("New profile"))
                    .on_click(cx.listener(|view, _, window, cx| {
                        view.add_draft_profile(window, cx);
                    })),
            );

        // One single profile is always the default and cannot be deleted.
        let actions = h_flex()
            .ml_auto()
            .gap_1()
            .when(!is_default, |actions| {
                actions.child(
                    Button::new("set-default-profile")
                        .ghost()
                        .small()
                        .icon(Icon::empty().path(STAR))
                        .label(t("Use as default"))
                        .on_click(cx.listener(|view, _, _, cx| {
                            view.draft_config.default_profile = view.draft_profile_id.clone();
                            cx.notify();
                        })),
                )
            })
            .child(
                Button::new("delete-profile")
                    .ghost()
                    .small()
                    .icon(Icon::empty().path(TRASH))
                    .label(t("Delete"))
                    .on_click(cx.listener(|view, _, window, cx| {
                        view.delete_draft_profile(window, cx);
                    })),
            );
        let selector = selector.when(can_delete, |selector| selector.child(actions));

        let connection_card = card(cx)
            .child(
                div()
                    .font_weight(FontWeight::MEDIUM)
                    .child(t("Discord connection")),
            )
            .child(profile_field(
                t("Profile name"),
                Input::new(&self.profile_label_input).small(),
                cx,
            ))
            .child(profile_field(
                t("Bot token"),
                Input::new(&self.profile_token_input).small().mask_toggle(),
                cx,
            ))
            .child(self.render_connection_fields(cx));

        let users_card = card(cx)
            .child(
                div()
                    .font_weight(FontWeight::MEDIUM)
                    .child(t("Allowed users")),
            )
            .child(self.render_others(cx))
            .child(self.render_people(cx))
            .child(
                Switch::new("profile-consent")
                    .small()
                    .checked(self.profile_consent)
                    .label(t("Everyone on this list agreed"))
                    .tooltip(t(
                        "Their voices are sent to Claude or ChatGPT. Without this, no call starts.",
                    ))
                    .on_click(cx.listener(|view, is_on: &bool, _, cx| {
                        view.profile_consent = *is_on;
                        cx.notify();
                    })),
            );

        v_flex()
            .gap_3()
            .child(selector)
            .child(connection_card)
            .child(users_card)
            .child(self.render_audio_card(cx))
    }

    /// What happens when somebody who is not listed joins.
    fn render_others(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let ignores = self
            .draft_config
            .profiles
            .get(&self.draft_profile_id)
            .is_some_and(|profile| profile.ignore_unlisted_users);
        v_flex()
            .gap_2()
            .pb_1()
            .child(profile_field(
                t("If others join"),
                choice(TabBar::new("unlisted-users")
                    .segmented()
                    .selected_index(usize::from(ignores))
                    .child(Tab::new().label(t("Leave channel")))
                    .child(Tab::new().label(t("Ignore them")))
                    .on_click(cx.listener(|view, index: &usize, _, cx| {
                        let id = &view.draft_profile_id;
                        if let Some(profile) = view.draft_config.profiles.get_mut(id) {
                            profile.ignore_unlisted_users = *index == 1;
                        }
                        cx.notify();
                    }))),
                cx,
            ))
            .child(
                div()
                    .text_xs()
                    .text_color(cx.theme().muted_foreground)
                    .child(if ignores {
                        t("Only people on this list are forwarded. Others stay unheard, but they hear the assistant.")
                    } else {
                        t("Only people on this list are forwarded. If somebody else joins, the bot leaves the channel.")
                    }),
            )
    }

    fn render_button(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let button = Button::new("start-stop");
        match self.session.status {
            Status::Stopping => button
                .label(t("Cleaning up …"))
                .loading(true)
                .disabled(true),
            Status::Running(_) => button
                .danger()
                .label(t("Stop"))
                .icon(IconName::Square)
                .on_click(cx.listener(|view, _, _, cx| view.stop(cx))),
            Status::Ready | Status::Ended { .. } => button
                .primary()
                .label(t("Start"))
                .icon(IconName::Play)
                .on_click(cx.listener(|view, _, _, cx| view.start(cx))),
        }
    }

    fn render_restart(&self, item: &BarItem, cx: &mut Context<Self>) -> impl IntoElement {
        let label = |item| self.bar_label(item, &self.config.mappings);
        let running = label(&self.selection);
        v_flex()
            .id("restart-hint")
            .test_support()
            .gap_2()
            .child(
                h_flex()
                    .gap_1p5()
                    .text_xs()
                    .text_color(cx.theme().muted_foreground)
                    .child(running_dot(cx))
                    .child(format!("{} {running}", t("Still running:"))),
            )
            .child(
                h_flex()
                    .gap_2()
                    .child(
                        Button::new("keep-running")
                            .outline()
                            .small()
                            .flex_1()
                            .icon(Icon::empty().path(UNDO))
                            .label(format!("{} {running}", t("Back to")))
                            .on_click(cx.listener(|view, _, window, cx| {
                                view.select(view.selection.clone(), window, cx);
                                view.show_selection_in_bar();
                            })),
                    )
                    .child(
                        Button::new("restart")
                            .primary()
                            .small()
                            .flex_1()
                            .icon(Icon::empty().path(REFRESH_CW))
                            .label(format!("{} {}", t("Restart with"), label(item)))
                            .disabled(self.session.status == Status::Stopping)
                            .on_click(cx.listener(|view, _, _, cx| view.restart(cx))),
                    ),
            )
    }

    fn render_mute(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme();
        let (label, background, foreground) = if self.session.muted {
            (
                t("Muted – the assistant cannot hear anyone"),
                theme.danger,
                theme.background,
            )
        } else {
            (t("Mute"), theme.secondary, theme.secondary_foreground)
        };
        v_flex()
            .gap_1p5()
            .child(
                h_flex()
                    .id("mute")
                    .test_support()
                    .justify_center()
                    .py_2p5()
                    .rounded_md()
                    .cursor_pointer()
                    .bg(background)
                    .text_color(foreground)
                    .font_weight(FontWeight::MEDIUM)
                    .child(label)
                    .on_mouse_down(
                        MouseButton::Left,
                        cx.listener(|view, _, _, cx| view.press_mute(cx)),
                    )
                    .on_mouse_up(
                        MouseButton::Left,
                        cx.listener(|view, _, _, cx| view.release_mute(cx)),
                    )
                    .on_mouse_up_out(
                        MouseButton::Left,
                        cx.listener(|view, _, _, cx| view.release_mute(cx)),
                    ),
            )
            .child(
                div()
                    .text_xs()
                    .text_color(theme.muted_foreground)
                    .child(t("Click to toggle, or hold to mute only while pressed.")),
            )
    }

    fn render_checks(&self, cx: &App) -> impl IntoElement {
        h_flex()
            .gap_5()
            .child(if self.session.consent_confirmed {
                confirmed(t("Consent confirmed"), cx)
            } else {
                unconfirmed(t("Consent not checked"), cx)
            })
            .child(if self.session.routes_verified {
                confirmed(t("Audio routes verified"), cx)
            } else {
                unconfirmed(t("Audio routes not verified"), cx)
            })
    }
}

fn status_label(status: Status, cx: &App) -> (&'static str, Hsla) {
    let theme = cx.theme();
    match status {
        Status::Ready => (t("Ready"), theme.muted_foreground),
        Status::Running(Phase::Connected) => (t("Connected"), theme.success),
        Status::Running(Phase::Waiting) => (t("Waiting for a call"), theme.warning),
        Status::Running(_) => (t("Connecting"), theme.warning),
        Status::Stopping => (t("Cleaning up"), theme.warning),
        Status::Ended { success: true } => (t("Stopped"), theme.muted_foreground),
        Status::Ended { success: false } => (t("Stopped with an error"), theme.danger),
    }
}

fn heading(title: &'static str, cx: &App) -> Div {
    div()
        .flex_none()
        .pb_1p5()
        .border_b_1()
        .border_color(cx.theme().border)
        .font_weight(FontWeight::MEDIUM)
        .child(title)
}

fn confirmed(text: &'static str, cx: &App) -> Div {
    let icon = Icon::new(IconName::CircleCheck).text_color(cx.theme().success);
    h_flex().gap_1p5().child(icon.small()).child(text)
}

fn unconfirmed(text: &'static str, cx: &App) -> Div {
    h_flex()
        .gap_1p5()
        .text_color(cx.theme().muted_foreground)
        .child(Icon::new(IconName::Minus).small())
        .child(text)
}

fn card(cx: &App) -> Div {
    v_flex()
        .gap_2()
        .p_3()
        .rounded_md()
        .border_1()
        .border_color(cx.theme().border)
}

fn avatar_badge(icon: Option<&std::path::Path>, size_px: f32, cx: &App) -> AnyElement {
    if let Some(path) = icon {
        img(path.to_path_buf())
            .size(px(size_px))
            .flex_shrink_0()
            .rounded_full()
            .object_fit(ObjectFit::Cover)
            .into_any_element()
    } else {
        div()
            .size(px(size_px))
            .flex_shrink_0()
            .rounded_full()
            .bg(cx.theme().muted)
            .flex()
            .items_center()
            .justify_center()
            .child(
                Icon::new(IconName::Bot)
                    .small()
                    .text_color(cx.theme().muted_foreground),
            )
            .into_any_element()
    }
}

/// As wide as its tabs. On its own, the bar would fill the whole row.
fn choice(tabs: TabBar) -> Div {
    h_flex().child(tabs)
}

fn profile_field(label: &'static str, field: impl IntoElement, cx: &App) -> Div {
    h_flex()
        .items_center()
        .gap_2()
        .child(
            div()
                .w(px(88.))
                .flex_shrink_0()
                .text_xs()
                .text_color(cx.theme().muted_foreground)
                .child(label),
        )
        .child(div().flex_1().min_w_0().child(field))
}

fn format_duration(seconds: u64) -> String {
    let (hours, minutes) = (seconds / 3600, seconds / 60 % 60);
    format!("{hours:02}:{minutes:02}:{:02}", seconds % 60)
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;
    use gpui_kit::test::TestWindowExt as _;
    use gpui_kit::{AnyWindowHandle, Entity, TestAppContext};
    use std::process::Command;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::time::Duration;

    pub(super) fn start_stand_in(
        _: Mode,
        _: Assistant,
        _: Option<&str>,
        _: Option<&str>,
    ) -> Result<(BridgeProcess, Receiver<Update>)> {
        let mut command = Command::new("sh");
        command.args([
            "-c",
            r#"echo '{"type":"check","check":"consent","text":""}'
               echo '{"type":"phase","phase":"connected","text":"Verbunden"}'
               voices='{"type":"voices","assistant":{"name":"Assistent","level":0,"speaking":false},"participants":[{"name":"Anna","level":0,"speaking":false,"muted":'
               echo "${voices}false}]}"
               agent='{"type":"voices","assistant":{"name":"Assistent","level":0,"speaking":false,"muted":'
               sed -u -e "s/.*\"muted\":\([a-z]*\),\"name\":\"Anna\".*/${voices}\1}]}/" \
                 -e "s/.*\"muted\":\([a-z]*\),\"target\":\"assistant\".*/${agent}\1},\"participants\":[]}/" \
                 -e 's/"mute"/"muted"/'
               echo '{"type":"phase","phase":"stopped","text":"Aus"}'"#,
        ]);
        BridgeProcess::spawn(command)
    }

    fn start_nothing(
        _: Mode,
        _: Assistant,
        _: Option<&str>,
        _: Option<&str>,
    ) -> Result<(BridgeProcess, Receiver<Update>)> {
        anyhow::bail!("Bun wurde nicht gefunden")
    }

    fn empty_apps() -> Result<Vec<ActiveApp>> {
        Ok(Vec::new())
    }

    fn sample_apps() -> Result<Vec<ActiveApp>> {
        Ok(vec![ActiveApp {
            id: "antigravity".into(),
            name: "Antigravity".into(),
            has_output: true,
            has_input: true,
            running: true,
        }])
    }

    static CAPTURED_APP: std::sync::Mutex<Option<Option<String>>> = std::sync::Mutex::new(None);

    fn start_capturing(
        mode: Mode,
        assistant: Assistant,
        target_app: Option<&str>,
        profile_id: Option<&str>,
    ) -> Result<(BridgeProcess, Receiver<Update>)> {
        *CAPTURED_APP.lock().unwrap() = Some(target_app.map(str::to_string));
        start_stand_in(mode, assistant, target_app, profile_id)
    }

    pub(super) async fn open_window(
        start_bridge: StartBridge,
        cx: &mut TestAppContext,
    ) -> (AnyWindowHandle, Entity<BridgeWindow>) {
        open_window_with_apps(start_bridge, empty_apps, cx).await
    }

    async fn open_window_with_apps(
        start_bridge: StartBridge,
        list_apps: ListApps,
        cx: &mut TestAppContext,
    ) -> (AnyWindowHandle, Entity<BridgeWindow>) {
        cx.executor().allow_parking();
        cx.update(gpui_kit::init);
        let options = WindowOptions::default();
        cx.update(|cx| {
            gpui_kit::open_window(options, cx, move |window, cx| {
                cx.new(|cx| BridgeWindow::with_app_loader(start_bridge, list_apps, window, cx))
            })
        })
        .await
        .unwrap()
    }

    fn may_close(
        window: AnyWindowHandle,
        view: &Entity<BridgeWindow>,
        cx: &mut TestAppContext,
    ) -> bool {
        window
            .update(cx, |_, window, cx| {
                view.update(cx, |view, cx| view.may_close(window, cx))
            })
            .unwrap()
    }

    fn click_button(window: AnyWindowHandle, cx: &mut TestAppContext) {
        window
            .update(cx, |_, window, cx| {
                window.render_frame(cx);
                window.click("start-stop", cx);
            })
            .unwrap();
    }

    pub(super) async fn wait_for(
        view: &Entity<BridgeWindow>,
        status: Status,
        cx: &mut TestAppContext,
    ) {
        for _ in 0..200 {
            cx.run_until_parked();
            if view.read_with(cx, |view, _| view.session.status) == status {
                return;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        panic!("the window never showed {status:?}");
    }

    #[gpui_kit::test]
    async fn the_button_starts_and_stops_the_bridge(cx: &mut TestAppContext) {
        let (window, view) = open_window(start_stand_in, cx).await;
        click_button(window, cx);
        wait_for(&view, Status::Running(Phase::Connected), cx).await;
        assert!(view.read_with(cx, |view, _| view.session.consent_confirmed));
        click_button(window, cx);
        wait_for(&view, Status::Ended { success: true }, cx).await;
    }

    async fn wait_for_muted(view: &Entity<BridgeWindow>, muted: bool, cx: &mut TestAppContext) {
        for _ in 0..200 {
            cx.run_until_parked();
            if view.read_with(cx, |view, _| view.session.muted) == muted {
                return;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        panic!("muted never became {muted}");
    }

    #[gpui_kit::test]
    async fn a_click_switches_and_a_long_press_mutes_only_while_it_lasts(cx: &mut TestAppContext) {
        let (window, view) = open_window(start_stand_in, cx).await;
        click_button(window, cx);
        wait_for(&view, Status::Running(Phase::Connected), cx).await;
        for muted in [true, false] {
            window
                .update(cx, |_, window, cx| {
                    window.render_frame(cx);
                    window.click("mute", cx);
                })
                .unwrap();
            wait_for_muted(&view, muted, cx).await;
        }

        view.update(cx, |view, cx| view.press_mute(cx));
        wait_for_muted(&view, true, cx).await;
        std::thread::sleep(HOLD);
        view.update(cx, |view, cx| view.release_mute(cx));
        wait_for_muted(&view, false, cx).await;
    }

    #[gpui_kit::test]
    async fn a_click_on_the_agent_mutes_only_the_agent(cx: &mut TestAppContext) {
        let (window, view) = open_window(start_stand_in, cx).await;
        click_button(window, cx);
        let agent_is_muted = |view: &BridgeWindow| view.session.voices.first().map(|it| it.muted);
        for expected in [false, true, false] {
            for _ in 0..200 {
                cx.run_until_parked();
                if view.read_with(cx, |view, _| agent_is_muted(view)) == Some(expected) {
                    break;
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            view.read_with(cx, |view, _| {
                assert_eq!(agent_is_muted(view), Some(expected));
                assert!(!view.session.muted, "the agent still hears everybody");
            });
            window
                .update(cx, |_, window, cx| {
                    window.render_frame(cx);
                    window.click(("voice", 0usize), cx);
                })
                .unwrap();
        }
    }

    /// Remembers who is muted: the agent, Anna and Ben.
    fn start_group(
        _: Mode,
        _: Assistant,
        _: Option<&str>,
        _: Option<&str>,
    ) -> Result<(BridgeProcess, Receiver<Update>)> {
        let mut command = Command::new("sh");
        command.args([
            "-c",
            r#"agent=false anna=false ben=false
               voice() { printf '{"name":"%s","level":0,"speaking":false,"muted":%s}' "$1" "$2"; }
               tell() { echo "{\"type\":\"voices\",\"assistant\":$(voice Agent $agent),\"participants\":[$(voice Anna $anna),$(voice Ben $ben)]}"; }
               echo '{"type":"phase","phase":"connected","text":""}'
               tell
               while read -r line; do
                 case "$line" in *'"muted":true'*) muted=true ;; *) muted=false ;; esac
                 case "$line" in
                   *'"target":"assistant"'*) agent=$muted ;;
                   *'"name":"Anna"'*) anna=$muted ;;
                   *'"name":"Ben"'*) ben=$muted ;;
                 esac
                 tell
               done"#,
        ]);
        BridgeProcess::spawn(command)
    }

    #[gpui_kit::test]
    async fn a_click_on_a_heading_mutes_the_whole_group(cx: &mut TestAppContext) {
        let (window, view) = open_window(start_group, cx).await;
        click_button(window, cx);
        // Who is muted before each click: the agent, Anna and Ben.
        let steps = [
            ("mute-people", [false, false, false]),
            ("mute-agent", [false, true, true]),
            ("mute-people", [true, true, true]),
            ("mute-agent", [true, false, false]),
            ("anna", [false, false, false]),
            // With one of them muted already, the others follow.
            ("mute-people", [false, true, false]),
            ("mute-people", [false, true, true]),
            ("", [false, false, false]),
        ];
        for (step, (clicked, expected)) in steps.into_iter().enumerate() {
            let muted = |view: &BridgeWindow| -> Vec<bool> {
                view.session
                    .voices
                    .iter()
                    .map(|voice| voice.muted)
                    .collect()
            };
            for _ in 0..200 {
                cx.run_until_parked();
                if view.read_with(cx, |view, _| muted(view)) == expected {
                    break;
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            view.read_with(cx, |view, _| {
                assert_eq!(muted(view), expected, "before click {step}");
                assert!(!view.session.muted);
            });
            window
                .update(cx, |_, window, cx| {
                    window.render_frame(cx);
                    match clicked {
                        "" => {}
                        "anna" => window.click(("voice", 1usize), cx),
                        heading => window.click(heading, cx),
                    }
                })
                .unwrap();
        }
    }

    #[gpui_kit::test]
    async fn a_click_on_a_person_mutes_only_that_person(cx: &mut TestAppContext) {
        let (window, view) = open_window(start_stand_in, cx).await;
        click_button(window, cx);
        let anna_is_muted = |view: &BridgeWindow| view.session.voices.get(1).map(|anna| anna.muted);
        for expected in [false, true, false] {
            for _ in 0..200 {
                cx.run_until_parked();
                if view.read_with(cx, |view, _| anna_is_muted(view)) == Some(expected) {
                    break;
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            view.read_with(cx, |view, _| {
                assert_eq!(anna_is_muted(view), Some(expected));
                assert!(!view.session.muted, "everybody else is still heard");
            });
            window
                .update(cx, |_, window, cx| {
                    window.render_frame(cx);
                    window.click(("voice", 1usize), cx);
                })
                .unwrap();
        }
    }

    #[gpui_kit::test]
    async fn the_manual_mode_hides_profile_switcher_for_single_profile(cx: &mut TestAppContext) {
        let (window, view) = open_window(start_stand_in, cx).await;
        let has = |id: &'static str, window: AnyWindowHandle, cx: &mut TestAppContext| {
            window
                .update(cx, |_, window, cx| {
                    window.render_frame(cx);
                    window.try_find(id).is_some()
                })
                .unwrap()
        };
        assert!(!has("app-choice", window, cx));
        view.update(cx, |view, _| view.selection = BarItem::Manual);
        assert!(has("app-choice", window, cx));
        assert!(!has("profile-choice", window, cx));

        view.update(cx, |view, _| {
            view.config
                .profiles
                .insert("second".into(), BotProfileConfig::default());
        });
        assert!(has("profile-choice", window, cx));

        click_button(window, cx);
        wait_for(&view, Status::Running(Phase::Connected), cx).await;
        assert!(!has("app-choice", window, cx));
    }

    #[gpui_kit::test]
    async fn selecting_an_active_app_passes_its_id_and_refresh_loads_entries(
        cx: &mut TestAppContext,
    ) {
        *CAPTURED_APP.lock().unwrap() = None;
        let (window, view) = open_window_with_apps(start_capturing, sample_apps, cx).await;
        view.update(cx, |view, _| view.selection = BarItem::Manual);
        window
            .update(cx, |_, window, cx| {
                window.render_frame(cx);
                window.click("refresh-apps", cx);
            })
            .unwrap();
        for _ in 0..200 {
            cx.run_until_parked();
            if !view.read_with(cx, |view, _| view.loading_apps) {
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(!view.read_with(cx, |view, _| view.loading_apps));
        window
            .update(cx, |_, window, cx| {
                view.update(cx, |view, cx| {
                    let choice = AppChoice::App("antigravity".into());
                    view.app_select.update(cx, |state, cx| {
                        state.set_selected_value(&choice, window, cx);
                        cx.emit(SelectEvent::Confirm(Some(choice)));
                    });
                });
            })
            .unwrap();
        click_button(window, cx);
        wait_for(&view, Status::Running(Phase::Connected), cx).await;
        assert_eq!(
            CAPTURED_APP.lock().unwrap().clone(),
            Some(Some("antigravity".into()))
        );
        assert!(view.read_with(cx, |view, _| {
            view.selected_app_display().contains("Antigravity")
        }));
        assert!(
            window
                .update(cx, |_, window, cx| {
                    window.render_frame(cx);
                    window.try_find("active-summary").is_some()
                })
                .unwrap()
        );
    }

    fn click_mode(window: AnyWindowHandle, index: usize, cx: &mut TestAppContext) {
        window
            .update(cx, |_, window, cx| {
                window.render_frame(cx);
                window.within("mode").click(index, cx);
            })
            .unwrap();
        cx.run_until_parked();
    }

    fn offers_restart(window: AnyWindowHandle, cx: &mut TestAppContext) -> bool {
        window
            .update(cx, |_, window, cx| {
                window.render_frame(cx);
                window.try_find("restart").is_some()
            })
            .unwrap()
    }

    #[gpui_kit::test]
    async fn another_mode_only_starts_with_the_restart_button(cx: &mut TestAppContext) {
        let (window, view) = open_window(start_stand_in, cx).await;
        let connected = Status::Running(Phase::Connected);
        click_button(window, cx);
        wait_for(&view, connected, cx).await;
        assert!(!offers_restart(window, cx));

        click_mode(window, 1, cx);
        assert!(offers_restart(window, cx));
        view.read_with(cx, |view, _| {
            assert_eq!(view.selection, BarItem::Claude);
            assert_eq!(view.session.status, connected);
        });
        click_mode(window, 0, cx);
        assert!(!offers_restart(window, cx));

        // The mark stays where the call runs, and one click leads back there.
        let mark = |cx: &mut TestAppContext| {
            window
                .update(cx, |_, window, cx| {
                    window.render_frame(cx);
                    let mark = window.within("mode").try_find("running-mode");
                    mark.map(|mark| mark.bounds().left())
                })
                .unwrap()
        };
        let before = mark(cx);
        assert!(before.is_some());
        click_mode(window, 2, cx);
        assert_eq!(mark(cx), before);
        window
            .update(cx, |_, window, cx| {
                window.render_frame(cx);
                window.click("keep-running", cx);
            })
            .unwrap();
        assert!(!offers_restart(window, cx));
        view.read_with(cx, |view, _| {
            assert_eq!(view.chosen(), &BarItem::Claude);
            assert_eq!(view.session.status, connected);
        });

        click_mode(window, 1, cx);
        window
            .update(cx, |_, window, cx| {
                window.render_frame(cx);
                window.click("restart", cx);
            })
            .unwrap();
        assert_eq!(
            view.read_with(cx, |view, _| view.session.status),
            Status::Stopping
        );
        wait_for(&view, connected, cx).await;
        view.read_with(cx, |view, _| assert_eq!(view.selection, BarItem::ChatGpt));
        assert!(!offers_restart(window, cx));
    }

    #[gpui_kit::test]
    async fn stopping_keeps_the_choice_but_starts_nothing(cx: &mut TestAppContext) {
        let (window, view) = open_window(start_stand_in, cx).await;
        click_button(window, cx);
        wait_for(&view, Status::Running(Phase::Connected), cx).await;
        click_mode(window, 1, cx);
        click_button(window, cx);
        wait_for(&view, Status::Ended { success: true }, cx).await;
        cx.run_until_parked();
        view.read_with(cx, |view, _| {
            assert_eq!(view.selection, BarItem::ChatGpt);
            assert_eq!(view.session.status, Status::Ended { success: true });
        });
        assert!(!offers_restart(window, cx));
    }

    #[gpui_kit::test]
    async fn settings_cancel_discards_and_save_commits_users_and_mappings(cx: &mut TestAppContext) {
        let (window, view) = open_window(start_stand_in, cx).await;
        window
            .update(cx, |_, window, cx| {
                view.update(cx, |view, cx| {
                    view.open_settings(window, cx);
                    view.choose_member(anna(), window, cx);
                    view.add_chosen_person(window, cx);
                    view.cancel_settings(cx);
                    assert!(view.config.profiles["default"].users.is_empty());

                    view.open_settings(window, cx);
                    view.choose_member(anna(), window, cx);
                    view.add_chosen_person(window, cx);
                    view.choose_new_app("antigravity", window, cx);
                    let key = mappings::MappingKey::NewApp;
                    view.edit_name(EditedName::Mapping(key), window, cx);
                    view.name_input
                        .update(cx, |s, cx| s.set_value("AGY Bot", window, cx));
                    view.save_settings(window, cx);
                    assert!(view.show_settings, "the new app is not lost silently");
                    assert!(view.draft_config.mappings.apps.is_empty());
                    view.add_new_app(window, cx);
                    view.save_settings(window, cx);

                    assert!(!view.show_settings);
                    assert_eq!(view.config.profiles["default"].users.len(), 1);
                    assert_eq!(
                        view.config.mappings.apps["antigravity"].name.as_deref(),
                        Some("AGY Bot")
                    );
                });
            })
            .unwrap();
    }

    const SERVER: &str = "111111111111111111";
    const TALK: &str = "222222222222222221";
    const GAMES: &str = "222222222222222222";
    const CLOSED: &str = "222222222222222223";
    const ANNA: &str = "333333333333333333";

    /// Discord cannot be asked about this one.
    const UNREACHABLE: &str = "444444444444444444";

    fn anna() -> crate::discord_directory::Member {
        crate::discord_directory::Member {
            id: ANNA.into(),
            name: "Anna ✨".into(),
            username: "anna_01".into(),
            bot: false,
            suggested_name: "Anna".into(),
            on_server: true,
            icon: Some(Vec::new()),
        }
    }

    const EXAMPLE_DIRECTORY: Directory = Directory {
        servers: |token| {
            anyhow::ensure!(token == "token", "HTTP 401");
            let channel = |id: &str, name: &str| crate::discord_directory::Channel {
                id: id.into(),
                name: name.into(),
                kind: crate::discord_directory::ChannelKind::Voice,
                category: String::new(),
                can_join: name != "Closed",
            };
            Ok(vec![crate::discord_directory::Server {
                id: SERVER.into(),
                name: "Friends".into(),
                icon: None,
                channels: vec![
                    channel(TALK, "Talk"),
                    channel(GAMES, "Games"),
                    channel(CLOSED, "Closed"),
                ],
            }])
        },
        members: |_, _, query| {
            anyhow::ensure!(query != UNREACHABLE, "offline");
            Ok(crate::discord_directory::FoundMembers {
                members: Vec::from_iter(["ann", ANNA].contains(&query).then(anna)),
                may_list: !query.is_empty(),
            })
        },
        users: |_, ids| {
            assert_eq!(ids, [ANNA]);
            Ok(vec![anna()])
        },
    };

    async fn open_settings_with_token(
        token: &str,
        cx: &mut TestAppContext,
    ) -> (AnyWindowHandle, Entity<BridgeWindow>) {
        let (window, view) = open_window(start_stand_in, cx).await;
        window
            .update(cx, |_, window, cx| {
                view.update(cx, |view, cx| {
                    view.directory = EXAMPLE_DIRECTORY;
                    let profile = view.config.profiles.get_mut("default").unwrap();
                    profile.bot_token = token.into();
                    view.open_settings(window, cx);
                });
            })
            .unwrap();
        wait_until(&view, |view| !view.connection.loading, cx);
        (window, view)
    }

    fn wait_until(
        view: &Entity<BridgeWindow>,
        is_done: impl Fn(&BridgeWindow) -> bool,
        cx: &mut TestAppContext,
    ) {
        for _ in 0..200 {
            cx.executor().advance_clock(Duration::from_millis(400));
            cx.run_until_parked();
            if view.read_with(cx, |view, _| is_done(view)) {
                return;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        panic!("the settings never got there");
    }

    #[gpui_kit::test]
    async fn channels_are_chosen_with_clicks_or_by_a_pasted_id(cx: &mut TestAppContext) {
        let (window, view) = open_settings_with_token("token", cx).await;
        let ids = |view: &BridgeWindow, cx: &App| {
            (
                BridgeWindow::text(&view.profile_guild_input, cx),
                BridgeWindow::text(&view.profile_channel_input, cx),
            )
        };
        let paste = |id: &str, window: &mut Window, cx: &mut App| {
            view.update(cx, |view, cx| {
                view.connection
                    .id_input
                    .update(cx, |s, cx| s.set_value(id.to_string(), window, cx));
                view.use_pasted_id(window, cx);
            });
        };
        window
            .update(cx, |_, window, cx| {
                window.render_frame(cx);
                window.click("chosen-channel", cx);
                window.render_frame(cx);
                window.click(("channel", 1usize), cx);
                view.read_with(cx, |view, cx| {
                    assert_eq!(ids(view, cx), (SERVER.into(), GAMES.into()));
                    assert!(view.connection.picker.is_none(), "it closes by itself");
                });

                view.update(cx, |view, cx| view.open_channel_picker(window, cx));
                for refused in ["999999999999999999", CLOSED] {
                    paste(refused, window, cx);
                    view.read_with(cx, |view, _| assert!(view.connection.problem.is_some()));
                }
                paste(SERVER, window, cx);
                view.read_with(cx, |view, cx| {
                    assert!(
                        view.connection.picker.is_some(),
                        "a server alone is not enough"
                    );
                    assert_eq!(ids(view, cx), (SERVER.into(), GAMES.into()));
                });
                paste(TALK, window, cx);
                view.read_with(cx, |view, cx| {
                    assert_eq!(ids(view, cx), (SERVER.into(), TALK.into()));
                    assert!(view.connection.picker.is_none());
                });
            })
            .unwrap();
    }

    #[gpui_kit::test]
    async fn answers_from_discord_are_kept_until_somebody_reloads(cx: &mut TestAppContext) {
        static ASKED: [AtomicUsize; 2] = [const { AtomicUsize::new(0) }; 2];
        let asked = || ASKED.each_ref().map(|count| count.load(Ordering::SeqCst));
        let folder = std::env::temp_dir().join(format!("kept-answers-{}", std::process::id()));
        // The second window starts without anything in its memory.
        for (is_first, expected) in [(true, [1, 1]), (false, [2, 2])] {
            let (window, view) = open_window(start_stand_in, cx).await;
            let is_loaded = |view: &BridgeWindow| view.connection.servers.is_some();
            window
                .update(cx, |_, window, cx| {
                    view.update(cx, |view, cx| {
                        view.cache_folder = Some(folder.clone());
                        view.directory = Directory {
                            servers: |token| {
                                ASKED[0].fetch_add(1, Ordering::SeqCst);
                                (EXAMPLE_DIRECTORY.servers)(token)
                            },
                            users: |_, _| {
                                ASKED[1].fetch_add(1, Ordering::SeqCst);
                                // A person without a picture is not asked for again and again.
                                let icon = None;
                                Ok(vec![crate::discord_directory::Member { icon, ..anna() }])
                            },
                            ..EXAMPLE_DIRECTORY
                        };
                        let profile = view.config.profiles.get_mut("default").unwrap();
                        profile.bot_token = "token".into();
                        profile.users = vec![UserEntry {
                            id: ANNA.into(),
                            ..Default::default()
                        }];
                        view.open_settings(window, cx);
                        assert_eq!(is_loaded(view), !is_first, "at once if it is known");
                        if !is_first {
                            assert_eq!(asked(), [1, 1]);
                            view.load_servers(true, window, cx);
                            assert!(is_loaded(view), "it stays visible meanwhile");
                        }
                    });
                })
                .unwrap();
            for _ in 0..200 {
                cx.run_until_parked();
                let is_done = view.read_with(cx, |view, _| {
                    let kept = directory_cache::user_key(ANNA) + ".json";
                    !view.connection.loading && folder.join(kept).exists()
                });
                if is_done && asked() == expected {
                    break;
                }
                std::thread::sleep(Duration::from_millis(5));
            }
            assert_eq!(asked(), expected);
            view.read_with(cx, |view, _| assert!(is_loaded(view)));
        }
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[gpui_kit::test]
    async fn without_an_answer_from_discord_ids_can_still_be_typed(cx: &mut TestAppContext) {
        let (_, view) = open_settings_with_token("wrong", cx).await;
        view.read_with(cx, |view, _| {
            assert!(view.connection.servers.is_none());
            assert_eq!(view.connection.problem.as_deref(), Some("HTTP 401"));
        });
    }

    fn search(
        text: &str,
        window: AnyWindowHandle,
        view: &Entity<BridgeWindow>,
        cx: &mut TestAppContext,
    ) {
        window
            .update(cx, |_, window, cx| {
                view.update(cx, |view, cx| {
                    view.new_user_id_input
                        .update(cx, |s, cx| s.set_value(text.to_string(), window, cx));
                    view.search_members(window, cx);
                });
            })
            .unwrap();
    }

    #[gpui_kit::test]
    async fn a_pasted_id_shows_who_it_is_before_anybody_is_added(cx: &mut TestAppContext) {
        let (window, view) = open_settings_with_token("token", cx).await;
        window
            .update(cx, |_, window, cx| {
                view.update(cx, |view, cx| {
                    view.choose_channel(SERVER, TALK, window, cx);
                });
                window.render_frame(cx);
                window.click("add-user", cx);
            })
            .unwrap();
        wait_until(&view, |view| !view.people.may_list, cx);
        let users = |view: &BridgeWindow| view.draft_config.profiles["default"].users.len();

        search("555555555555555555", window, &view, cx);
        wait_until(&view, |view| view.people.problem.is_some(), cx);
        view.read_with(cx, |view, _| assert_eq!(view.people.chosen, None));

        for (id, is_known) in [(ANNA, true), (UNREACHABLE, false)] {
            search(id, window, &view, cx);
            wait_until(&view, |view| view.people.chosen.is_some(), cx);
            window
                .update(cx, |_, window, cx| {
                    window.render_frame(cx);
                    view.read_with(cx, |view, _| {
                        assert_eq!(view.people.problem.is_none(), is_known);
                        assert_eq!(view.people.pictures.contains_key(id), is_known);
                        assert_eq!(users(view), 0);
                    });
                    window.click("back-to-people", cx);
                    view.read_with(cx, |view, _| assert_eq!(view.people.chosen, None));
                })
                .unwrap();
        }

        search(ANNA, window, &view, cx);
        wait_until(&view, |view| view.people.chosen.is_some(), cx);
        window
            .update(cx, |_, window, cx| {
                window.render_frame(cx);
                window.press("escape", cx);
                view.read_with(cx, |view, _| {
                    assert!(!view.people.is_open && view.people.chosen.is_none());
                    assert_eq!(users(view), 0, "closing adds nobody");
                });
            })
            .unwrap();
    }

    #[gpui_kit::test]
    async fn the_own_title_bar_only_shows_without_the_one_of_the_desktop(cx: &mut TestAppContext) {
        let (window, view) = open_window(start_stand_in, cx).await;
        let has_close_button = |cx: &mut TestAppContext| {
            window
                .update(cx, |_, window, cx| {
                    window.render_frame(cx);
                    window.try_find("close").is_some()
                })
                .unwrap()
        };
        assert!(!has_close_button(cx));
        if !cfg!(target_os = "linux") {
            return;
        }
        let tiling = gpui_kit::Tiling::default();
        cx.simulate_window_decorations_change(window, gpui_kit::Decorations::Client { tiling });
        assert!(has_close_button(cx));

        click_button(window, cx);
        wait_for(&view, Status::Running(Phase::Connected), cx).await;
        window
            .update(cx, |_, window, cx| {
                window.render_frame(cx);
                window.click("close", cx);
            })
            .unwrap();
        view.read_with(cx, |view, _| {
            assert!(view.close_when_ended, "the call is ended properly first");
        });
    }

    #[gpui_kit::test]
    async fn leftovers_are_offered_and_undone_only_on_request(cx: &mut TestAppContext) {
        let (window, view) = open_window(start_stand_in, cx).await;
        view.update(cx, |view, cx| {
            view.check_leftovers = |repair| {
                Ok(Leftovers {
                    found: 3,
                    repaired: repair,
                    ..Leftovers::default()
                })
            };
            view.look_for_leftovers(false, cx);
        });
        cx.run_until_parked();
        window
            .update(cx, |_, window, cx| {
                window.render_frame(cx);
                window.click("repair-leftovers", cx);
            })
            .unwrap();
        cx.run_until_parked();
        window
            .update(cx, |_, window, cx| {
                window.render_frame(cx);
                assert!(window.try_find("repair-leftovers").is_none());
            })
            .unwrap();
    }

    #[gpui_kit::test]
    async fn many_voices_can_be_unfolded_and_the_lists_are_switched(cx: &mut TestAppContext) {
        let (window, view) = open_window(start_stand_in, cx).await;
        let voice = |name: String| Voice {
            name,
            level: 0.5,
            speaking: true,
            muted: false,
        };
        window
            .update(cx, |_, window, cx| {
                view.update(cx, |view, _| {
                    view.session.voices = (0..9).map(|n| voice(format!("Voice {n}"))).collect();
                });
                window.render_frame(cx);
                assert!(window.try_find(("voice", 5usize)).is_some());
                assert!(window.try_find(("voice", 6usize)).is_none());
                window.click("unfold-voices", cx);
                window.render_frame(cx);
                assert!(window.try_find(("voice", 8usize)).is_some());
                window.within("activity").click(1usize, cx);
                view.read_with(cx, |view, _| {
                    assert_eq!(view.activity_tab, ActivityTab::SpokeLast);
                });
            })
            .unwrap();
    }

    #[gpui_kit::test]
    async fn saved_people_get_their_picture_when_the_settings_open(cx: &mut TestAppContext) {
        let (window, view) = open_window(start_stand_in, cx).await;
        window
            .update(cx, |_, window, cx| {
                view.update(cx, |view, cx| {
                    view.directory = EXAMPLE_DIRECTORY;
                    let profile = view.config.profiles.get_mut("default").unwrap();
                    profile.bot_token = "token".into();
                    profile.users = vec![UserEntry {
                        id: ANNA.into(),
                        name: None,
                        may_assign_work: false,
                        disabled: false,
                    }];
                    view.open_settings(window, cx);
                });
            })
            .unwrap();
        wait_until(&view, |view| view.people.pictures.contains_key(ANNA), cx);
        window
            .update(cx, |_, window, cx| {
                window.render_frame(cx);
                window.click(("user-dm", 0usize), cx);
                view.read_with(cx, |view, _| {
                    assert!(view.draft_config.profiles["default"].users[0].may_assign_work);
                });
            })
            .unwrap();
    }

    #[gpui_kit::test]
    async fn people_are_searched_chosen_and_renamed_with_clicks(cx: &mut TestAppContext) {
        let (window, view) = open_settings_with_token("token", cx).await;
        window
            .update(cx, |_, window, cx| {
                view.update(cx, |view, cx| {
                    view.choose_channel(SERVER, TALK, window, cx);
                    view.open_person_picker(window, cx);
                });
            })
            .unwrap();
        search("ann", window, &view, cx);
        wait_until(&view, |view| !view.people.found.is_empty(), cx);
        window
            .update(cx, |_, window, cx| {
                window.render_frame(cx);
                window.click(("member", 0usize), cx);
                window.render_frame(cx);
                window.click("add-chosen", cx);
                window.render_frame(cx);
                window.click(("user-name", 0usize), cx);
                view.update(cx, |view, cx| {
                    let user = view.draft_config.profiles["default"].users[0].clone();
                    assert_eq!(
                        (user.id.as_str(), user.name.as_deref()),
                        (ANNA, Some("Anna"))
                    );
                    assert_eq!(view.edited_name, Some(EditedName::User(ANNA.into())));
                    let rename = |view: &mut BridgeWindow,
                                  name: &str,
                                  window: &mut Window,
                                  cx: &mut Context<BridgeWindow>| {
                        view.name_input
                            .update(cx, |s, cx| s.set_value(name.to_string(), window, cx));
                        view.finish_name(cx)
                    };
                    assert!(
                        !rename(view, "A, B", window, cx),
                        "commas would break the list"
                    );
                    assert!(rename(view, "Annika", window, cx));
                    let user = &view.draft_config.profiles["default"].users[0];
                    assert_eq!(user.name.as_deref(), Some("Annika"));
                });
            })
            .unwrap();
    }

    #[gpui_kit::test]
    async fn saving_never_overwrites_a_file_that_was_edited_by_hand(cx: &mut TestAppContext) {
        const BY_HAND: &str = "[profiles.default]\nlabel = \"By hand\"\n";
        let (window, view) = open_window(start_stand_in, cx).await;
        let path = std::env::temp_dir().join(format!("edited-{}.toml", std::process::id()));
        config_file::save_to(&path, &AppConfig::default()).unwrap();
        window
            .update(cx, |_, window, cx| {
                view.update(cx, |view, cx| {
                    view.config_path = Some(path.clone());
                    view.open_settings(window, cx);
                    for edited in [BY_HAND, "not toml"] {
                        std::fs::write(&path, edited).unwrap();
                        view.save_settings(window, cx);
                        assert!(view.settings_error.is_some());
                        assert_eq!(std::fs::read_to_string(&path).unwrap(), edited);
                    }
                    view.open_settings(window, cx);
                    assert!(view.settings_error.is_some(), "a damaged file is reported");
                    view.save_settings(window, cx);
                    assert_eq!(std::fs::read_to_string(&path).unwrap(), "not toml");

                    std::fs::write(&path, BY_HAND).unwrap();
                    view.open_settings(window, cx);
                    view.save_settings(window, cx);
                    assert!(!view.show_settings);
                    assert_eq!(view.config.profiles["default"].label, "By hand");
                });
            })
            .unwrap();
        std::fs::remove_file(path).unwrap();
    }

    #[gpui_kit::test]
    async fn escape_drops_an_edited_name_and_a_click_elsewhere_keeps_it(cx: &mut TestAppContext) {
        let (window, view) = open_settings_with_token("token", cx).await;
        let name = |view: &BridgeWindow| view.draft_config.mappings.claude.name.clone();
        window
            .update(cx, |_, window, cx| {
                view.update(cx, |view, _| view.settings_tab = SettingsTab::Mappings);
                for (leaves_with_escape, expected) in [(true, None), (false, Some("Clawd"))] {
                    window.render_frame(cx);
                    window.click(("mapping-name", 0usize), cx);
                    window.render_frame(cx);
                    view.update(cx, |view, cx| {
                        view.name_input
                            .update(cx, |s, cx| s.set_value("Clawd", window, cx));
                    });
                    window.render_frame(cx);
                    if leaves_with_escape {
                        window.press("escape", cx);
                    } else {
                        window.click("settings-page", cx); // An empty spot in the middle.
                    }
                    view.read_with(cx, |view, _| {
                        assert_eq!(view.edited_name, None);
                        assert_eq!(name(view).as_deref(), expected);
                    });
                }

                view.update(cx, |view, cx| {
                    view.settings_tab = SettingsTab::Profiles;
                    view.open_channel_picker(window, cx);
                });
                window.render_frame(cx);
                window.press("escape", cx);
                view.read_with(cx, |view, _| assert!(view.connection.picker.is_none()));
            })
            .unwrap();
    }

    #[gpui_kit::test]
    async fn an_unknown_app_gets_a_plain_card_that_can_be_discarded(cx: &mut TestAppContext) {
        let (window, view) = open_settings_with_token("token", cx).await;
        window
            .update(cx, |_, window, cx| {
                view.update(cx, |view, cx| {
                    view.settings_tab = SettingsTab::Mappings;
                    view.choose_new_app("", window, cx);
                    view.map_id_input
                        .update(cx, |s, cx| s.set_value("no-such-app", window, cx));
                });
                window.render_frame(cx);
                window.click("prepare-app", cx);
                view.read_with(cx, |view, _| {
                    let card = view.new_app.card.clone();
                    assert_eq!(
                        card,
                        Some(("no-such-app".into(), ProfileOverride::default()))
                    );
                });
                window.render_frame(cx);
                window.click("discard-app", cx);
                view.read_with(cx, |view, _| {
                    assert!(view.new_app.card.is_none());
                    assert!(view.draft_config.mappings.apps.is_empty());
                });
            })
            .unwrap();
    }

    #[gpui_kit::test]
    async fn changing_the_bar_saves_it_and_leaves_the_rest_of_the_file(cx: &mut TestAppContext) {
        let path = std::env::temp_dir().join(format!("bar-editor-{}.toml", std::process::id()));
        let mut config = AppConfig {
            language: Some("en".into()),
            ..AppConfig::default()
        };
        let (_, view) = open_window(start_stand_in, cx).await;
        config_file::save_to(&path, &config).unwrap();
        view.update(cx, |view, cx| {
            view.config_path = Some(path.clone());
            // Somebody has edited the file since the window read it.
            config.close_to_tray = true;
            config_file::save_to(&path, &config).unwrap();
            view.change_bar(|config| mode_bar::shift(config, &BarItem::Claude, true), cx);
            assert_eq!(view.settings_error, None);
        });
        let (_, saved) = config_file::read(&path).unwrap().unwrap();
        assert_eq!(mode_bar::items(&saved)[0], BarItem::ChatGpt);
        assert!(saved.close_to_tray && saved.language.as_deref() == Some("en"));

        std::fs::write(&path, "not = [valid").unwrap();
        view.update(cx, |view, cx| {
            view.change_bar(|config| mode_bar::shift(config, &BarItem::Claude, true), cx);
            assert!(view.settings_error.is_some());
        });
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "not = [valid");
        std::fs::remove_file(path).unwrap();
    }

    #[gpui_kit::test]
    async fn bar_rows_move_by_dragging_and_with_the_arrows(cx: &mut TestAppContext) {
        let (window, view) = open_window_with_apps(start_stand_in, sample_apps, cx).await;
        let [claude, chatgpt, manual] = [BarItem::Claude, BarItem::ChatGpt, BarItem::Manual];
        let expect = |expected: [&BarItem; 3], cx: &mut TestAppContext| {
            cx.run_until_parked();
            view.read_with(cx, |view, _| {
                let items = mode_bar::items(&view.config);
                assert_eq!(items.iter().collect::<Vec<_>>(), expected);
            });
        };
        let act = |act: &dyn Fn(&mut Window, &mut App), cx: &mut TestAppContext| {
            window
                .update(cx, |_, window, cx| {
                    window.render_frame(cx);
                    act(window, cx);
                    window.render_frame(cx);
                })
                .unwrap();
        };
        let drag = |from: usize, to: usize, cx: &mut TestAppContext| {
            act(
                &|window, cx| window.drag_to(("bar-row", from), ("bar-row", to), cx),
                cx,
            );
        };
        act(&|window, cx| window.click("edit-bar", cx), cx);
        drag(0, 2, cx);
        expect([&chatgpt, &manual, &claude], cx);
        drag(2, 1, cx);
        expect([&chatgpt, &claude, &manual], cx);
        act(
            &|window, _| {
                let top = |id: gpui_kit::ElementId| window.find(id).bounds().top();
                let divider = top("bar-divider".into());
                assert!(top(("bar-row", 2usize).into()) < divider);
                assert!(divider < top(("bar-row", 3usize).into()));
            },
            cx,
        );
        // Below the shown ones there is no place, and hidden ones cannot be moved.
        drag(0, 3, cx);
        drag(3, 0, cx);
        expect([&chatgpt, &claude, &manual], cx);
        act(&|window, cx| window.click(("bar-up", 1usize), cx), cx);
        expect([&claude, &chatgpt, &manual], cx);
    }

    #[gpui_kit::test]
    async fn the_card_of_an_app_leads_to_its_look(cx: &mut TestAppContext) {
        let (window, view) = open_window_with_apps(start_stand_in, sample_apps, cx).await;
        let id = "antigravity".to_string();
        let has_button = |window: &mut Window, cx: &mut App| {
            window.render_frame(cx);
            window.try_find("edit-app").is_some()
        };
        let edits = |view: &BridgeWindow| {
            let key = mappings::MappingKey::App("antigravity".into());
            view.settings_tab == SettingsTab::Mappings
                && view.edited_name == Some(EditedName::Mapping(key))
        };
        window
            .update(cx, |_, window, cx| {
                assert!(!has_button(window, cx), "Claude is no app to choose");
                view.update(cx, |view, _| {
                    view.selection = BarItem::Manual;
                    // Enough to fill the page.
                    for index in 0..12 {
                        let apps = &mut view.config.mappings.apps;
                        apps.insert(format!("a-{index}"), ProfileOverride::default());
                    }
                });
                assert!(!has_button(window, cx), "no app is chosen");
                view.update(cx, |view, _| view.manual_app = AppChoice::App(id.clone()));

                // Cancelled, nothing is added.
                assert!(has_button(window, cx));
                window.click("edit-app", cx);
                view.update(cx, |view, cx| {
                    assert!(view.show_settings && edits(view));
                    assert!(view.draft_config.mappings.apps.contains_key(&id));
                    view.cancel_settings(cx);
                    assert!(!view.config.mappings.apps.contains_key(&id));
                });

                assert!(has_button(window, cx));
                window.click("edit-app", cx);
                view.update(cx, |view, cx| {
                    view.name_input
                        .update(cx, |state, cx| state.set_value("AGY", window, cx));
                    view.save_settings(window, cx);
                    let saved = &view.config.mappings.apps[&id];
                    assert_eq!(saved.name.as_deref(), Some("AGY"));
                });

                // Now it only leads there.
                assert!(has_button(window, cx));
                window.click("edit-app", cx);
                view.read_with(cx, |view, _| {
                    assert!(edits(view));
                    assert_eq!(view.draft_config.mappings, view.config.mappings);
                });
            })
            .unwrap();
        cx.run_until_parked();
        window
            .update(cx, |_, window, cx| {
                for _ in 0..3 {
                    window.render_frame(cx);
                }
                let height = window.viewport_size().height;
                let field = window.find("name-input").bounds();
                assert!(
                    field.top() > px(0.) && field.bottom() < height,
                    "the card is in sight: {field:?} of {height:?}"
                );
            })
            .unwrap();
    }

    #[gpui_kit::test]
    async fn explanations_show_at_the_pointer_and_stay_after_a_click(cx: &mut TestAppContext) {
        let (window, view) = open_window(start_stand_in, cx).await;
        let shown = |cx: &mut TestAppContext| {
            cx.executor().advance_clock(Duration::from_secs(1));
            cx.run_until_parked();
            window
                .update(cx, |_, window, cx| {
                    window.render_frame(cx);
                    ["help-tooltip", "help-text"].map(|id| window.try_find(id).is_some())
                })
                .unwrap()
        };
        let act = |cx: &mut TestAppContext, action: &dyn Fn(&mut Window, &mut App)| {
            window
                .update(cx, |_, window, cx| {
                    window.render_frame(cx);
                    action(window, cx);
                })
                .unwrap();
        };
        act(cx, &|window, cx| {
            view.update(cx, |view, cx| view.open_settings(window, cx))
        });
        assert_eq!(shown(cx), [false, false]);
        act(cx, &|window, cx| window.hover("help-interrupt", cx));
        assert_eq!(shown(cx), [true, false]);
        act(cx, &|window, cx| window.click("help-interrupt", cx));
        assert_eq!(shown(cx), [false, true]);
        act(cx, &|window, cx| window.hover("settings-save", cx));
        assert_eq!(shown(cx), [false, true], "it stays");
        act(cx, &|window, cx| window.click("help-text", cx));
        assert_eq!(shown(cx), [false, true], "the text can be clicked");
        act(cx, &|window, cx| {
            window.click_at("settings-page", gpui_kit::point(px(2.), px(2.)), cx);
        });
        assert_eq!(shown(cx), [false, false], "a click elsewhere closes it");
    }

    #[gpui_kit::test]
    async fn cancel_brings_the_bar_back_as_it_was(cx: &mut TestAppContext) {
        let path = std::env::temp_dir().join(format!("bar-cancel-{}.toml", std::process::id()));
        let before = vec!["manual".to_string(), "claude".into(), "chatgpt".into()];
        let config = AppConfig {
            mode_bar: Some(before.clone()),
            ..AppConfig::default()
        };
        config_file::save_to(&path, &config).unwrap();
        let (window, view) = open_window(start_stand_in, cx).await;
        view.update(cx, |view, _| {
            view.config_path = Some(path.clone());
            view.config = config;
            view.selection = BarItem::Claude;
        });
        let click = |ids: &[gpui_kit::ElementId], cx: &mut TestAppContext| {
            window
                .update(cx, |_, window, cx| {
                    for id in ids {
                        window.render_frame(cx);
                        window.click(id.clone(), cx);
                    }
                    window.render_frame(cx);
                    assert!(window.try_find("bar-editor").is_none());
                })
                .unwrap();
            cx.run_until_parked();
            config_file::read(&path).unwrap().unwrap().1.mode_bar
        };
        let (down, hide) = (("bar-down", 0usize).into(), ("bar-item", 0usize).into());
        // Claude moves to the front and is hidden, although it is selected.
        let saved = click(
            &["edit-bar".into(), down, hide, "cancel-bar-editor".into()],
            cx,
        );
        assert_eq!(saved, Some(before.clone()));
        view.read_with(cx, |view, _| {
            assert_eq!(view.config.mode_bar, Some(before.clone()));
            assert_eq!(view.selection, BarItem::Claude);
        });
        // What was accepted once is no longer taken back.
        let down = ("bar-down", 0usize).into();
        let accepted = click(&["edit-bar".into(), down, "close-bar-editor".into()], cx);
        assert_ne!(accepted, Some(before));
        assert_eq!(
            click(&["edit-bar".into(), "cancel-bar-editor".into()], cx),
            accepted
        );
        std::fs::remove_file(path).unwrap();
    }

    #[gpui_kit::test]
    async fn a_chosen_app_appears_in_the_bar_and_starts_directly(cx: &mut TestAppContext) {
        static STARTED: std::sync::Mutex<Option<(Mode, Option<String>)>> =
            std::sync::Mutex::new(None);
        fn start(
            mode: Mode,
            assistant: Assistant,
            app: Option<&str>,
            profile: Option<&str>,
        ) -> Result<(BridgeProcess, Receiver<Update>)> {
            *STARTED.lock().unwrap() = Some((mode, app.map(str::to_string)));
            start_stand_in(mode, assistant, app, profile)
        }
        let (window, view) = open_window_with_apps(start, sample_apps, cx).await;
        window
            .update(cx, |_, window, cx| {
                view.update(cx, |view, _| {
                    let apps = &mut view.config.mappings.apps;
                    apps.insert("some-player".into(), ProfileOverride::default());
                });
                for id in [
                    gpui_kit::ElementId::from("edit-bar"),
                    ("bar-item", 3usize).into(), // The app after the three modes.
                    ("bar-item", 1usize).into(), // ChatGPT
                    "close-bar-editor".into(),
                ] {
                    window.render_frame(cx);
                    window.click(id, cx);
                }
                window.render_frame(cx);
                assert!(window.try_find("bar-editor").is_none());
            })
            .unwrap();
        let app = BarItem::App("some-player".into());
        view.read_with(cx, |view, _| {
            let expected = [BarItem::Claude, app.clone(), BarItem::Manual];
            assert_eq!(mode_bar::items(&view.config), expected);
        });

        click_mode(window, 1, cx);
        view.read_with(cx, |view, _| assert_eq!(view.selection, app));
        click_button(window, cx);
        wait_for(&view, Status::Running(Phase::Connected), cx).await;
        let started = STARTED.lock().unwrap().clone();
        assert_eq!(started, Some((Mode::Manual, Some("some-player".into()))));

        // Hidden during the call, it stays visible until the call has ended.
        view.update(cx, |view, _| {
            mode_bar::set_shown(&mut view.config, &app, false);
            view.keep_selection();
            assert_eq!(view.selection, app);
        });
        click_button(window, cx);
        wait_for(&view, Status::Ended { success: true }, cx).await;
        view.read_with(cx, |view, _| assert_eq!(view.selection, BarItem::Claude));
    }

    #[gpui_kit::test]
    async fn a_click_on_the_name_of_an_assistant_edits_its_nickname(cx: &mut TestAppContext) {
        let (window, view) = open_settings_with_token("token", cx).await;
        window
            .update(cx, |_, window, cx| {
                view.update(cx, |view, _| view.settings_tab = SettingsTab::Mappings);
                window.render_frame(cx);
                window.click(("mapping-name", 0usize), cx);
                view.update(cx, |view, cx| {
                    assert_eq!(view.name_input.read(cx).value(), "Claude");
                    assert!(view.finish_name(cx));
                    let claude = &view.draft_config.mappings.claude;
                    assert_eq!(*claude, ProfileOverride::default(), "unchanged");

                    let key = mappings::MappingKey::Assistant(Assistant::Claude);
                    view.edit_name(EditedName::Mapping(key.clone()), window, cx);
                    view.name_input
                        .update(cx, |s, cx| s.set_value("Clawd", window, cx));
                    assert!(view.finish_name(cx));
                    view.set_avatar(&key, std::path::Path::new("/not/there.png"), cx);
                    assert!(view.settings_error.is_some());
                    let claude = &view.draft_config.mappings.claude;
                    assert_eq!(claude.name.as_deref(), Some("Clawd"));
                });
            })
            .unwrap();
    }

    #[gpui_kit::test]
    async fn an_app_has_its_own_name_for_the_bar(cx: &mut TestAppContext) {
        let (window, view) = open_settings_with_token("token", cx).await;
        window
            .update(cx, |_, window, cx| {
                view.update(cx, |view, _| {
                    let apps = &mut view.draft_config.mappings.apps;
                    apps.insert("some-player".into(), ProfileOverride::default());
                    view.settings_tab = SettingsTab::Mappings;
                });
                let key = mappings::MappingKey::App("some-player".into());
                let item = BarItem::App("some-player".into());
                let mut rename = |target: EditedName, name: &str, cx: &mut App| {
                    view.update(cx, |view, cx| {
                        view.edit_name(target, window, cx);
                        view.name_input
                            .update(cx, |s, cx| s.set_value(name, window, cx));
                        assert!(view.finish_name(cx));
                        let mappings = &view.draft_config.mappings;
                        let entry = mappings.apps["some-player"].clone();
                        (entry.name, view.bar_label(&item, mappings))
                    })
                };
                let (on_discord, in_bar) = rename(EditedName::Bar(key.clone()), "Music", cx);
                assert_eq!((on_discord, in_bar.as_str()), (None, "Music"));
                let (on_discord, in_bar) = rename(EditedName::Mapping(key.clone()), "DJ", cx);
                assert_eq!(
                    (on_discord.as_deref(), in_bar.as_str()),
                    (Some("DJ"), "Music")
                );
                // Without a name of its own, the bar shows the one of Discord.
                let (_, in_bar) = rename(EditedName::Bar(key), "", cx);
                assert_eq!(in_bar, "DJ");
            })
            .unwrap();
    }

    #[gpui_kit::test]
    async fn automatic_devices_replace_those_chosen_by_hand(cx: &mut TestAppContext) {
        let (window, view) = open_settings_with_token("token", cx).await;
        window
            .update(cx, |_, window, cx| {
                assert!(!view.read(cx).own_devices);
                for (choice, capture) in [(1, "headset"), (0, "dot_bridge_out.monitor")] {
                    window.render_frame(cx);
                    window.within("audio-devices").click(choice, cx);
                    view.update(cx, |view, cx| {
                        assert_eq!(view.own_devices, choice == 1);
                        if view.own_devices {
                            let template = BridgeWindow::text(&view.profile_capture_input, cx);
                            assert_eq!(template, "{name}_bridge_out");
                            view.profile_capture_input
                                .update(cx, |s, cx| s.set_value(capture, window, cx));
                        }
                        view.commit_profile_inputs_to_draft(cx).unwrap();
                        let profile = &view.draft_config.profiles["default"];
                        assert_eq!(profile.capture_device, capture);
                    });
                }
            })
            .unwrap();
    }

    #[gpui_kit::test]
    async fn a_failed_start_is_explained(cx: &mut TestAppContext) {
        let (window, view) = open_window(start_nothing, cx).await;
        click_button(window, cx);
        view.read_with(cx, |view, _| {
            assert_eq!(view.session.status, Status::Ended { success: false });
            assert_eq!(view.session.history[0].text, "Bun wurde nicht gefunden");
        });
    }

    #[gpui_kit::test]
    async fn closing_waits_for_the_cleanup_but_not_a_second_time(cx: &mut TestAppContext) {
        let (window, view) = open_window(start_stand_in, cx).await;
        assert!(may_close(window, &view, cx));
        click_button(window, cx);
        wait_for(&view, Status::Running(Phase::Connected), cx).await;
        assert!(!may_close(window, &view, cx));
        assert!(may_close(window, &view, cx));
        wait_for(&view, Status::Ended { success: true }, cx).await;
        assert!(
            cx.windows().is_empty(),
            "the window closes after the cleanup"
        );
    }

    #[gpui_kit::test]
    async fn a_window_opened_by_another_program_ends_with_its_input(cx: &mut TestAppContext) {
        let (window, view) = open_window(start_stand_in, cx).await;
        let (other_program, input_end) = async_channel::bounded(1);
        window
            .update(cx, |_, _, cx| {
                view.update(cx, |view, cx| {
                    view.start_for_other_program(Mode::Manual, input_end, cx);
                });
            })
            .unwrap();
        wait_for(&view, Status::Running(Phase::Connected), cx).await;
        drop(other_program);
        wait_for(&view, Status::Ended { success: true }, cx).await;
        assert!(cx.windows().is_empty());
    }

    #[test]
    fn durations_are_readable() {
        assert_eq!(format_duration(3723), "01:02:03");
    }
}

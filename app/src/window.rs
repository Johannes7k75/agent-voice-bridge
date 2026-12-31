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
    if let Some(path) = &path {
        // Nothing is lost if it fails: the entries are written again with the next change.
        let _ = config_file::add_missing_assistants(path);
    }
    let (config, from_toml) = config_file::load(path.as_deref());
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
                .placeholder(t("connection.tokenPlaceholder"))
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
        let new_user_id_input =
            cx.new(|cx| InputState::new(window, cx).placeholder(t("people.searchPlaceholder")));
        let new_user_name_input =
            cx.new(|cx| InputState::new(window, cx).placeholder(t("common.name")));
        let map_id_input =
            cx.new(|cx| InputState::new(window, cx).placeholder(t("mappings.appIdExample")));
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

    /// Linux only: other systems have no list of apps.
    fn refresh_apps(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if !cfg!(target_os = "linux") {
            return;
        }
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
            BarItem::Claude => mappings.apps.get(Assistant::Claude.app_id()),
            BarItem::ChatGpt => mappings.apps.get(Assistant::ChatGpt.app_id()),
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
            self.settings_error = Some(t("mappings.unfinished").to_string());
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
                let text = t("config.editedElsewhere");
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
            (&self.profile_token_input, t("connection.tokenPlaceholder")),
            (&self.new_user_id_input, t("people.searchPlaceholder")),
            (&self.new_user_name_input, t("common.name")),
            (&self.map_id_input, t("mappings.appIdExample")),
            (&self.connection.id_input, t("connection.searchPlaceholder")),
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
            .map_err(|_| t("audio.interruptOutOfRange").to_string())?;
        let agent_vad_rms = self
            .profile_vad_rms_input
            .read(cx)
            .value()
            .trim()
            .parse::<u32>()
            .map_err(|_| t("audio.audibleOutOfRange").to_string())?;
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
                label: format!("{} {index}", t("profiles.profile")),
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
            BarItem::App(_) => t("window.waitsForApp"),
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
            .children(self.render_listeners(cx))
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
                                .label(t("common.settings"))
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
        let editable_app = self.editable_app().filter(|_| !self.is_remote);
        let editable_app = editable_app.map(|app| {
            let has_card = find_same_app(&self.config.mappings, &app.0, app.1.as_deref()).is_some();
            let (icon, tooltip) = if has_card {
                (PENCIL, t("window.editLook"))
            } else {
                (PLUS, t("window.addMapping"))
            };
            (app, icon, tooltip)
        });
        // Already as it will be, even while something else still runs.
        let preview = self.look_on_discord(chosen);
        let profile_name = preview
            .name
            .clone()
            .unwrap_or_else(|| t("window.botDefault").to_string());
        let summary_primary = match chosen {
            BarItem::Manual => {
                format!("{}: {}", t("window.activeApp"), self.selected_app_display())
            }
            item => self.bar_label(item, &self.config.mappings),
        };
        let summary_secondary = if multiple_profiles {
            format!(
                "{}: {} · {}: {}",
                t("window.discordProfile"),
                profile_name,
                t("profiles.botProfile"),
                self.config.profile_label(&self.selected_profile_id)
            )
        } else {
            format!("{}: {}", t("window.discordProfile"), profile_name)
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
                                        .tooltip(t("barEditor.open"))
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
                let controls = controls.child(self.render_app_choice(cx));
                controls.when(choose_profile, |controls| {
                    controls.child(self.render_profile_choice(cx))
                })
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
                            t("window.startedByAssistant")
                        } else {
                            self.description()
                        },
                    ))
                },
            )
    }

    #[cfg(target_os = "linux")]
    fn render_app_choice(&self, cx: &mut Context<Self>) -> impl IntoElement {
        choice_row("app-choice", t("window.app"), cx)
            .child(
                div().flex_1().min_w_0().child(
                    Select::new(&self.app_select)
                        .id("app-select")
                        .small()
                        .placeholder(t("apps.select"))
                        .search_placeholder(t("apps.filter")),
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
            )
    }

    fn render_profile_choice(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let ids = self.config.profile_ids();
        let selected = ids.iter().position(|id| *id == self.selected_profile_id);
        let labels: Vec<String> = ids.iter().map(|id| self.config.profile_label(id)).collect();
        choice_row("profile-choice", t("profiles.profile"), cx).child(
            TabBar::new("bot-profile")
                .segmented()
                .selected_index(selected.unwrap_or(0))
                .children(labels.into_iter().map(|label| Tab::new().label(label)))
                .on_click(cx.listener(move |view, index: &usize, _, cx| {
                    if let Some(id) = ids.get(*index) {
                        view.selected_profile_id = id.clone();
                        view.manual_assistant = if id == "claude" {
                            Assistant::Claude
                        } else {
                            Assistant::ChatGpt
                        };
                        cx.notify();
                    }
                })),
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
                    .child(t("common.settings")),
            )
            .child(
                TabBar::new("settings-tab")
                    .segmented()
                    .selected_index(tab_index)
                    .child(Tab::new().label(t("profiles.heading")))
                    .child(Tab::new().label(t("mappings.heading")))
                    .child(Tab::new().label(t("general.heading")))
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
            .tooltip(t("config.openInEditor"))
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
                            .label(t("common.cancel"))
                            .on_click(cx.listener(|view, _, _, cx| view.cancel_settings(cx))),
                    )
                    .child(
                        Button::new("settings-save")
                            .primary()
                            .small()
                            .label(t("common.save"))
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
                    .tooltip(t("profiles.new"))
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
                        .label(t("profiles.useAsDefault"))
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
                    .label(t("common.delete"))
                    .on_click(cx.listener(|view, _, window, cx| {
                        view.delete_draft_profile(window, cx);
                    })),
            );
        let selector = selector.when(can_delete, |selector| selector.child(actions));

        let connection_card = card(cx)
            .child(
                div()
                    .font_weight(FontWeight::MEDIUM)
                    .child(t("connection.heading")),
            )
            .child(profile_field(
                t("profiles.name"),
                Input::new(&self.profile_label_input).small(),
                cx,
            ))
            .child(profile_field(
                t("connection.token"),
                Input::new(&self.profile_token_input).small().mask_toggle(),
                cx,
            ))
            .child(self.render_connection_fields(cx));

        let users_card = card(cx)
            .child(
                div()
                    .font_weight(FontWeight::MEDIUM)
                    .child(t("people.heading")),
            )
            .child(self.render_others(cx))
            .child(self.render_people(cx))
            .child(
                Switch::new("profile-consent")
                    .small()
                    .checked(self.profile_consent)
                    .label(t("people.consent"))
                    .tooltip(t("people.consentHint"))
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
                t("people.strangers.heading"),
                choice(
                    TabBar::new("unlisted-users")
                        .segmented()
                        .selected_index(usize::from(ignores))
                        .child(Tab::new().label(t("people.strangers.leave")))
                        .child(Tab::new().label(t("people.strangers.ignore")))
                        .on_click(cx.listener(|view, index: &usize, _, cx| {
                            let id = &view.draft_profile_id;
                            if let Some(profile) = view.draft_config.profiles.get_mut(id) {
                                profile.ignore_unlisted_users = *index == 1;
                            }
                            cx.notify();
                        })),
                ),
                cx,
            ))
            .child(
                div()
                    .text_xs()
                    .text_color(cx.theme().muted_foreground)
                    .child(if ignores {
                        t("people.strangers.ignoreHint")
                    } else {
                        t("people.strangers.leaveHint")
                    }),
            )
    }

    fn render_button(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let button = Button::new("start-stop");
        match self.session.status {
            Status::Stopping => button
                .label(t("mode.cleaningUp"))
                .loading(true)
                .disabled(true),
            Status::Running(_) => button
                .danger()
                .label(t("window.stop"))
                .icon(IconName::Square)
                .on_click(cx.listener(|view, _, _, cx| view.stop(cx))),
            Status::Ready | Status::Ended { .. } => button
                .primary()
                .label(t("window.start"))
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
                    .child(format!("{} {running}", t("window.stillRunning"))),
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
                            .label(format!("{} {running}", t("window.backTo")))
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
                            .label(format!("{} {}", t("window.restartWith"), label(item)))
                            .disabled(self.session.status == Status::Stopping)
                            .on_click(cx.listener(|view, _, _, cx| view.restart(cx))),
                    ),
            )
    }

    fn render_mute(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme();
        let (label, background, foreground) = if self.session.muted {
            (t("window.mutedNotice"), theme.danger, theme.background)
        } else {
            (
                t("common.mute"),
                theme.secondary,
                theme.secondary_foreground,
            )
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
                    .child(t("window.muteHint")),
            )
    }

    /// Who else hears the call, as long as somebody does.
    fn render_listeners(&self, cx: &App) -> Option<impl IntoElement> {
        let notice = self.session.listeners_notice()?;
        Some(
            div()
                .id("listeners")
                .test_support()
                .text_color(cx.theme().warning)
                .child(notice),
        )
    }

    fn render_checks(&self, cx: &App) -> impl IntoElement {
        h_flex()
            .gap_5()
            .child(if self.session.consent_confirmed {
                confirmed(t("window.consentConfirmed"), cx)
            } else {
                unconfirmed(t("window.consentUnchecked"), cx)
            })
            .child(if self.session.routes_verified {
                confirmed(t("bridge.routesVerified"), cx)
            } else {
                unconfirmed(t("window.routesUnverified"), cx)
            })
    }
}

fn status_label(status: Status, cx: &App) -> (&'static str, Hsla) {
    let theme = cx.theme();
    match status {
        Status::Ready => (t("state.ready"), theme.muted_foreground),
        Status::Running(Phase::Connected) => (t("state.connected"), theme.success),
        Status::Running(Phase::Waiting) => (t("state.waiting"), theme.warning),
        Status::Running(_) => (t("state.connecting"), theme.warning),
        Status::Stopping => (t("state.cleaningUp"), theme.warning),
        Status::Ended { success: true } => (t("state.stopped"), theme.muted_foreground),
        Status::Ended { success: false } => (t("state.failed"), theme.danger),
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

/// A line to choose something for the manual mode, with aligned labels.
fn choice_row(id: &'static str, label: &'static str, cx: &App) -> impl IntoElement + ParentElement {
    h_flex()
        .id(id)
        .test_support()
        .items_center()
        .gap_2p5()
        .child(
            div()
                .w(px(44.))
                .flex_shrink_0()
                .text_color(cx.theme().muted_foreground)
                .child(label),
        )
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

#[cfg(test)]
mod tests;

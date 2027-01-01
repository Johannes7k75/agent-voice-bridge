//! Keeps the program running without its window: the tray icon stays, and so does a running call.

use super::*;
use crate::autostart::OpenAs;
use crate::tray::{Look, TrayIcon, TrayMessage, TrayState};
use gpui_kit::{AnyWindowHandle, Global, QuitMode, WeakEntity};

/// A second click within this time makes it a double click.
const DOUBLE_CLICK: Duration = Duration::from_millis(300);
/// The desktop's panel may restart, or start later than this program.
const TRAY_PATIENCE: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum TrayAction {
    Mute,
    Window,
    Nothing,
}

impl TrayAction {
    pub(super) const ALL: [Self; 3] = [Self::Mute, Self::Window, Self::Nothing];

    pub(super) fn name(self) -> &'static str {
        match self {
            Self::Mute => "mute",
            Self::Window => "window",
            Self::Nothing => "nothing",
        }
    }

    pub(super) fn for_click(config: &AppConfig) -> Self {
        Self::find(config.tray_click.as_deref(), Self::Mute)
    }

    pub(super) fn for_double_click(config: &AppConfig) -> Self {
        Self::find(config.tray_double_click.as_deref(), Self::Window)
    }

    fn find(name: Option<&str>, usual: Self) -> Self {
        let known = Self::ALL.into_iter();
        known
            .into_iter()
            .find(|action| Some(action.name()) == name)
            .unwrap_or(usual)
    }
}

/// Lives as long as the program, while the window comes and goes.
pub(super) struct Background {
    /// Stays when the window is closed into the tray, and with it the call.
    view: Option<Entity<BridgeWindow>>,
    is_opening: bool,
    /// The window about to close is only hidden.
    hides: bool,
    bounds: Option<WindowBounds>,
    tray: Option<TrayIcon>,
    /// Whether the desktop really shows the icon.
    is_shown: bool,
    closes_to_tray: bool,
    click: TrayAction,
    double_click: TrayAction,
    pending_click: Option<Task<()>>,
    _messages: Task<()>,
    _patience: Task<()>,
}

impl Global for Background {}

impl Background {
    fn new(config: &AppConfig) -> Self {
        Self {
            view: None,
            is_opening: false,
            hides: false,
            bounds: None,
            tray: None,
            is_shown: false,
            closes_to_tray: config.close_to_tray,
            click: TrayAction::for_click(config),
            double_click: TrayAction::for_double_click(config),
            pending_click: None,
            _messages: Task::ready(()),
            _patience: Task::ready(()),
        }
    }
}

/// Opens the window or only the tray icon. Another program can request a mode, which then starts at
/// once; that window has no tray icon and ends with its call.
/// `repeated` tells that the program was started once more.
pub fn open(start: remote::Start, repeated: Option<Receiver<()>>, cx: &mut App) {
    gpui_kit::init(cx);
    // Without Bun, no call can start either, and the window says so then.
    let _ = migrate_config();
    let config = load_config().1;
    i18n::set_language(Language::resolve(config.language.as_deref()));
    install(&config, cx);
    match start {
        remote::Start::Call(mode) => open_window(Some(mode), false, cx),
        remote::Start::Open(way) => {
            apply_tray(&config, cx);
            let has_tray = cx.global::<Background>().tray.is_some();
            if way != OpenAs::Tray || !has_tray {
                open_window(None, way != OpenAs::Window, cx);
            }
        }
    }
    if let Some(repeated) = repeated {
        cx.spawn(async move |cx| {
            while repeated.recv().await.is_ok() {
                cx.update(show_window);
            }
        })
        .detach();
    }
}

/// Renames former names in the settings file before the window reads it. Otherwise it would not know
/// them, and saving would remove them. The project's own command does it, so that there is one rule.
fn migrate_config() -> Result<()> {
    let project = locations::project_folder()?;
    let mut command = std::process::Command::new(locations::bun()?);
    command
        .arg(project.join("src/commands/migrate-config.ts"))
        .current_dir(&project);
    platform::current().configure_background_command(&mut command);
    command.output()?;
    Ok(())
}

fn install(config: &AppConfig, cx: &mut App) {
    cx.set_quit_mode(QuitMode::Explicit);
    cx.set_global(Background::new(config));
    cx.on_window_closed(|cx, _| {
        if std::mem::take(&mut cx.global_mut::<Background>().hides) {
            refresh_tray(cx);
            reopen_without_tray(cx);
        } else {
            cx.quit();
        }
    })
    .detach();
}

/// Follows the settings: shows or removes the icon and remembers what clicks do.
pub(super) fn apply_tray(config: &AppConfig, cx: &mut App) {
    if !cx.has_global::<Background>() {
        return;
    }
    let background = cx.global_mut::<Background>();
    background.closes_to_tray = config.close_to_tray;
    background.click = TrayAction::for_click(config);
    background.double_click = TrayAction::for_double_click(config);
    if config.hide_tray_icon || !platform::current().capabilities().tray_supported {
        background.tray = None;
        background.is_shown = false;
        background._messages = Task::ready(());
    } else if background.tray.is_none() {
        let (icon, messages) = TrayIcon::start();
        background.tray = Some(icon);
        let following = cx.spawn(async move |cx| {
            while let Ok(message) = messages.recv().await {
                cx.update(|cx| receive(message, cx));
            }
        });
        cx.global_mut::<Background>()._messages = following;
    }
    // Also for the language of the menu.
    if let Some(tray) = &mut cx.global_mut::<Background>().tray {
        tray.forget();
    }
    refresh_tray(cx);
}

fn receive(message: TrayMessage, cx: &mut App) {
    match message {
        TrayMessage::Click => click(cx),
        TrayMessage::ToggleWindow => toggle_window(cx),
        TrayMessage::ToggleMute => toggle_mute(cx),
        TrayMessage::Quit => quit(cx),
        TrayMessage::Shown(is_shown) => {
            cx.global_mut::<Background>().is_shown = is_shown;
            reopen_without_tray(cx);
        }
    }
}

/// The desktop reports every click by itself.
fn click(cx: &mut App) {
    let background = cx.global_mut::<Background>();
    let (single, double) = (background.click, background.double_click);
    if background.pending_click.take().is_some() {
        act(double, cx);
    } else if double == TrayAction::Nothing {
        act(single, cx);
    } else {
        let waiting = cx.spawn(async move |cx| {
            cx.background_executor().timer(DOUBLE_CLICK).await;
            cx.update(|cx| {
                if let Some(this) = cx.global_mut::<Background>().pending_click.take() {
                    this.detach();
                    act(single, cx);
                }
            });
        });
        cx.global_mut::<Background>().pending_click = Some(waiting);
    }
}

fn act(action: TrayAction, cx: &mut App) {
    match action {
        TrayAction::Mute => toggle_mute(cx),
        TrayAction::Window => toggle_window(cx),
        TrayAction::Nothing => {}
    }
}

fn toggle_mute(cx: &mut App) {
    if let Some(view) = cx.global::<Background>().view.clone() {
        view.update(cx, |view, cx| {
            if view.session.status == Status::Running(Phase::Connected) {
                view.set_muted(!view.session.muted, MuteTarget::Everybody, cx);
            }
        });
    }
}

fn toggle_window(cx: &mut App) {
    let Some(window) = current_window(cx) else {
        return open_window(None, false, cx);
    };
    let _ = window.update(cx, |_, window, cx| {
        // Without a visible icon there would be no way back.
        if cx.global::<Background>().is_shown {
            hide(window, cx);
            window.remove_window();
        }
    });
}

fn show_window(cx: &mut App) {
    match current_window(cx) {
        Some(window) => {
            let _ = window.update(cx, |_, window, _| window.activate_window());
        }
        None => open_window(None, false, cx),
    }
}

/// A running call is ended properly first.
fn quit(cx: &mut App) {
    let view = cx.global::<Background>().view.clone();
    let may_quit = view.is_none_or(|view| view.update(cx, |view, cx| view.end_before_closing(cx)));
    if may_quit {
        cx.quit();
    }
}

fn current_window(cx: &App) -> Option<AnyWindowHandle> {
    let background = cx.global::<Background>();
    background.view.as_ref()?.read(cx).window
}

/// Notes that the window about to close is only hidden. The call goes on.
fn hide(window: &Window, cx: &mut App) {
    let background = cx.global_mut::<Background>();
    background.hides = true;
    background.bounds = Some(window.window_bounds());
    if let Some(view) = background.view.clone() {
        view.update(cx, |view, _| view.window = None);
    }
}

fn refresh_tray(cx: &mut App) {
    let background = cx.global::<Background>();
    let mut state = TrayState::default();
    if let Some(view) = &background.view {
        let view = view.read(cx);
        state.has_window = view.window.is_some();
        if view.session.status == Status::Running(Phase::Connected) {
            state.look = if view.session.muted {
                Look::Muted
            } else {
                Look::Connected
            };
        }
    }
    if let Some(tray) = &mut cx.global_mut::<Background>().tray {
        tray.show(state);
    }
}

/// Never leaves a program behind that nobody can see or stop.
fn reopen_without_tray(cx: &mut App) {
    if cx.global::<Background>().is_shown {
        cx.global_mut::<Background>()._patience = Task::ready(());
        return;
    }
    let waiting = cx.spawn(async move |cx| {
        cx.background_executor().timer(TRAY_PATIENCE).await;
        cx.update(|cx| {
            if !cx.global::<Background>().is_shown && current_window(cx).is_none() {
                open_window(None, false, cx);
            }
        });
    });
    cx.global_mut::<Background>()._patience = waiting;
}

fn open_window(requested: Option<BarItem>, minimized: bool, cx: &mut App) {
    if std::mem::replace(&mut cx.global_mut::<Background>().is_opening, true) {
        return;
    }
    let is_own = !load_config().1.system_title_bar;
    let shadow = title_bar::shadow(is_own, platform::current().capabilities());
    let usual = Bounds::centered(None, size(px(500.) + shadow, px(830.) + shadow), cx);
    let bounds = cx.global::<Background>().bounds;
    let options = WindowOptions {
        window_bounds: Some(bounds.unwrap_or(WindowBounds::Windowed(usual))),
        window_min_size: Some(size(px(420.) + shadow, px(660.) + shadow)),
        app_id: Some("dot-voice-bridge".into()),
        ..title_bar::window_options(is_own)
    };
    gpui_kit::open_window(options, cx, move |window, cx| {
        let view = cx.new(|cx| {
            let mut view = BridgeWindow::new(start_bridge, window, cx);
            view.has_own_title_bar = is_own;
            view
        });
        adopt(&view, window, cx);
        view.update(cx, |view, cx| {
            if let Some(mode) = requested {
                view.start_for_other_program(mode, remote::input_end(), cx);
            } else if !view.session.is_running() {
                view.look_for_leftovers(false, cx);
            }
        });
        if minimized {
            // The desktop only minimizes a window that it already shows.
            window.on_next_frame(|window, _| window.minimize_window());
        }
        view
    })
    .detach_and_log_err(cx);
}

/// Makes this the program's window. It takes over the call of the hidden one.
fn adopt(view: &Entity<BridgeWindow>, window: &mut Window, cx: &mut App) {
    let background = cx.global_mut::<Background>();
    background.is_opening = false;
    if let Some(old) = background.view.replace(view.clone()) {
        view.update(cx, |view, cx| view.take_over(&old, cx));
    }
    let closing: WeakEntity<_> = view.downgrade();
    window.on_window_should_close(cx, move |window, cx| {
        closing
            .update(cx, |view, cx| view.may_close(window, cx))
            .unwrap_or(true)
    });
    cx.observe(view, |_, cx| refresh_tray(cx)).detach();
    refresh_tray(cx);
}

impl BridgeWindow {
    /// Whether the window may close now, either into the tray or together with the program.
    pub(super) fn may_close(&mut self, window: &Window, cx: &mut Context<Self>) -> bool {
        let hides = !self.is_remote
            && !self.close_when_ended
            && cx
                .try_global::<Background>()
                .is_some_and(|background| background.closes_to_tray && background.is_shown);
        if hides {
            // This view is in use right now.
            let background = cx.global_mut::<Background>();
            background.hides = true;
            background.bounds = Some(window.window_bounds());
            self.window = None;
            return true;
        }
        self.end_before_closing(cx)
    }

    fn end_before_closing(&mut self, cx: &mut Context<Self>) -> bool {
        if !self.session.is_running() || self.close_when_ended {
            return true;
        }
        self.pending = None;
        self.restart_requested = false;
        self.close_when_ended = true;
        self.stop(cx);
        false
    }

    /// Continues where the hidden window stopped.
    fn take_over(&mut self, old: &Entity<Self>, cx: &mut Context<Self>) {
        old.update(cx, |old, _| {
            // Two readers would share the updates between them.
            old._updates = Task::ready(());
            self.session = std::mem::take(&mut old.session);
            self.bridge = old.bridge.take();
            self.updates = old.updates.take();
            self.selection = old.selection.clone();
            self.pending = old.pending.take();
            self.restart_requested = std::mem::take(&mut old.restart_requested);
            self.close_when_ended = old.close_when_ended;
            self.manual_app = old.manual_app.clone();
            self.selected_profile_id = old.selected_profile_id.clone();
            self.activity_tab = old.activity_tab;
            self.shows_all_voices = old.shows_all_voices;
            self.people.pictures = std::mem::take(&mut old.people.pictures);
        });
        self.keep_selected_profile();
        self.show_selection_in_bar();
        self.follow(cx);
        if self.selection == BarItem::Manual {
            self.in_window(cx, |view, window, cx| view.refresh_apps(window, cx));
        }
    }

    /// Does something that needs the window, or nothing while it is hidden.
    pub(super) fn in_window(
        &self,
        cx: &mut Context<Self>,
        action: impl FnOnce(&mut Self, &mut Window, &mut Context<Self>) + 'static,
    ) {
        let Some(window) = self.window else {
            return;
        };
        let view = cx.weak_entity();
        cx.defer(move |cx| {
            let _ = window.update(cx, |_, window, cx| {
                view.update(cx, |view, cx| action(view, window, cx))
            });
        });
    }

    /// Ends the program, with or without a window.
    pub(super) fn close(&self, cx: &mut Context<Self>) {
        if self.window.is_some() {
            self.in_window(cx, |_, window, _| window.remove_window());
        } else {
            cx.quit();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::{open_window as open_test_window, start_stand_in, wait_for};
    use super::*;
    use gpui_kit::TestAppContext;

    const CONNECTED: Status = Status::Running(Phase::Connected);

    /// A program with a tray icon that nobody sees, and a call that is running.
    async fn start(
        config: AppConfig,
        cx: &mut TestAppContext,
    ) -> (Entity<BridgeWindow>, Receiver<TrayState>) {
        let (window, view) = open_test_window(start_stand_in, cx).await;
        let (icon, states) = TrayIcon::detached();
        window
            .update(cx, |_, window, cx| {
                install(&config, cx);
                let background = cx.global_mut::<Background>();
                background.tray = Some(icon);
                background.is_shown = true;
                adopt(&view, window, cx);
                view.update(cx, |view, cx| view.start(cx));
            })
            .unwrap();
        wait_for(&view, CONNECTED, cx).await;
        (view, states)
    }

    fn close_to_tray() -> AppConfig {
        AppConfig {
            close_to_tray: true,
            ..AppConfig::default()
        }
    }

    /// Whether the window closed at once.
    fn press_x(view: &Entity<BridgeWindow>, cx: &mut TestAppContext) -> bool {
        let window = view.read_with(cx, |view, _| view.window).unwrap();
        let closes = window
            .update(cx, |_, window, cx| {
                let closes = view.update(cx, |view, cx| view.may_close(window, cx));
                if closes {
                    window.remove_window();
                }
                closes
            })
            .unwrap();
        cx.run_until_parked();
        closes
    }

    fn last(states: &Receiver<TrayState>) -> TrayState {
        std::iter::from_fn(|| states.try_recv().ok())
            .last()
            .unwrap()
    }

    async fn wait_for_mute(view: &Entity<BridgeWindow>, muted: bool, cx: &mut TestAppContext) {
        for _ in 0..200 {
            cx.run_until_parked();
            if view.read_with(cx, |view, _| view.session.muted) == muted {
                return;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        panic!("muting was not confirmed");
    }

    #[gpui_kit::test]
    async fn a_call_goes_on_in_the_tray_and_the_next_window_takes_it_over(cx: &mut TestAppContext) {
        let (view, states) = start(close_to_tray(), cx).await;
        assert!(press_x(&view, cx));
        assert!(cx.windows().is_empty());
        let connected = TrayState {
            look: Look::Connected,
            has_window: false,
        };
        assert_eq!(last(&states), connected);

        cx.update(|cx| receive(TrayMessage::ToggleMute, cx));
        wait_for_mute(&view, true, cx).await;
        assert_eq!(last(&states).look, Look::Muted);

        let (window, next) = open_test_window(start_stand_in, cx).await;
        window
            .update(cx, |_, window, cx| adopt(&next, window, cx))
            .unwrap();
        next.read_with(cx, |next, _| {
            assert!(next.session.status == CONNECTED && next.session.muted);
        });
        assert!(last(&states).has_window);
        cx.update(|cx| receive(TrayMessage::ToggleMute, cx));
        wait_for_mute(&next, false, cx).await;

        // Quitting ends the call properly first.
        assert!(!next.update(cx, |next, cx| next.end_before_closing(cx)));
        wait_for(&next, Status::Ended { success: true }, cx).await;
    }

    #[gpui_kit::test]
    async fn x_ends_the_call_without_the_setting(cx: &mut TestAppContext) {
        let (view, _states) = start(AppConfig::default(), cx).await;
        assert!(!press_x(&view, cx), "the window waits for the cleanup");
        wait_for(&view, Status::Ended { success: true }, cx).await;
    }

    #[gpui_kit::test]
    async fn x_ends_the_call_if_nobody_can_see_the_icon(cx: &mut TestAppContext) {
        let (view, _states) = start(close_to_tray(), cx).await;
        cx.update(|cx| cx.global_mut::<Background>().is_shown = false);
        assert!(!press_x(&view, cx));
        wait_for(&view, Status::Ended { success: true }, cx).await;
    }

    #[gpui_kit::test]
    async fn a_hidden_window_comes_back_if_the_icon_is_gone(cx: &mut TestAppContext) {
        let (view, _states) = start(close_to_tray(), cx).await;
        assert!(press_x(&view, cx));
        cx.update(|cx| receive(TrayMessage::Shown(false), cx));
        cx.run_until_parked();
        assert!(
            !cx.read(|cx| cx.global::<Background>().is_opening),
            "the panel may restart"
        );
        cx.update(|cx| receive(TrayMessage::Shown(true), cx));
        cx.executor().advance_clock(TRAY_PATIENCE);
        cx.run_until_parked();
        assert!(cx.windows().is_empty());
    }

    #[gpui_kit::test]
    async fn one_click_mutes_and_two_clicks_close_the_window(cx: &mut TestAppContext) {
        let (view, _states) = start(close_to_tray(), cx).await;
        cx.update(|cx| receive(TrayMessage::Click, cx));
        cx.run_until_parked();
        assert!(!view.read_with(cx, |view, _| view.session.muted));
        cx.executor().advance_clock(DOUBLE_CLICK);
        wait_for_mute(&view, true, cx).await;

        cx.update(|cx| receive(TrayMessage::Click, cx));
        cx.update(|cx| receive(TrayMessage::Click, cx));
        cx.run_until_parked();
        assert!(cx.windows().is_empty());
        cx.executor().advance_clock(DOUBLE_CLICK);
        cx.run_until_parked();
        assert!(
            view.read_with(cx, |view, _| view.session.muted),
            "no third action"
        );
    }

    #[test]
    fn unknown_actions_count_as_not_set() {
        let config = AppConfig {
            tray_click: Some("dance".into()),
            tray_double_click: Some("nothing".into()),
            ..AppConfig::default()
        };
        assert_eq!(TrayAction::for_click(&config), TrayAction::Mute);
        assert_eq!(TrayAction::for_double_click(&config), TrayAction::Nothing);
    }
}

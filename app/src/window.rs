//! The window: shows the session and turns clicks into starting and stopping.

use crate::assets::MIC_OFF;
use crate::bridge_event::{BridgeEvent, Level, Phase, Voice};
use crate::bridge_process::{BridgeProcess, Update};
use crate::locations;
use crate::mode::Mode;
use crate::remote;
use crate::session::{Entry, Session, Status};
use crate::turns::Turn;
use anyhow::Result;

use async_channel::Receiver;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::scroll::ScrollableElement as _;
use gpui_kit::component::tab::{Tab, TabBar};
use gpui_kit::component::{
    ActiveTheme as _, Disableable as _, Icon, IconName, Sizable as _, Theme, h_flex, v_flex,
};
use gpui_kit::prelude::*;
use gpui_kit::{
    AnyElement, App, Bounds, Context, Div, FontWeight, Hsla, MouseButton, Task,
    TestSupportExt as _, TitlebarOptions, Window, WindowBounds, WindowOptions, div, px, relative,
    size,
};

use std::time::{Duration, Instant};

/// So many of the latest turns are shown.
const SHOWN_TURNS: usize = 6;
/// A shorter press switches, a longer one only mutes while it lasts.
const HOLD: Duration = Duration::from_millis(400);

const TITLE: &str = "Dot Voice Bridge";

/// Opens the only window. The program ends with it. Another program can request a mode, which then
/// starts at once.
pub fn open(requested: Option<Mode>, cx: &mut App) {
    gpui_kit::init(cx);
    cx.on_window_closed(|cx, _| cx.quit()).detach();
    let bounds = Bounds::centered(None, size(px(480.), px(640.)), cx);
    let options = WindowOptions {
        window_bounds: Some(WindowBounds::Windowed(bounds)),
        window_min_size: Some(size(px(400.), px(480.))),
        app_id: Some("dot-voice-bridge".into()),
        titlebar: Some(TitlebarOptions {
            title: Some(TITLE.into()),
            ..Default::default()
        }),
        ..Default::default()
    };
    gpui_kit::open_window(options, cx, move |window, cx| {
        let view = cx.new(|cx| {
            let mut view = BridgeWindow::new(start_bridge, window, cx);
            if let Some(mode) = requested {
                view.start_for_other_program(mode, remote::input_end(), window, cx);
            }
            view
        });
        let closing = view.downgrade();
        window.on_window_should_close(cx, move |_, cx| {
            closing
                .update(cx, |view, cx| view.may_close(cx))
                .unwrap_or(true)
        });
        view
    })
    .detach_and_log_err(cx);
}

fn start_bridge(mode: Mode) -> Result<(BridgeProcess, Receiver<Update>)> {
    BridgeProcess::start(&locations::bun()?, &locations::project_folder()?, mode)
}

/// Starts the command of a mode. Tests put a harmless one here.
pub type StartBridge = fn(Mode) -> Result<(BridgeProcess, Receiver<Update>)>;

pub struct BridgeWindow {
    pub session: Session,
    mode: Mode,
    start_bridge: StartBridge,
    bridge: Option<BridgeProcess>,
    /// Forwards the updates of the running bridge.
    _updates: Task<()>,
    close_when_ended: bool,
    /// Since when the mute button is held, if this press has muted.
    muted_by_press: Option<Instant>,
    /// Another program opened the window and follows the call.
    is_remote: bool,
    _input_end: Task<()>,
}

impl BridgeWindow {
    pub fn new(start_bridge: StartBridge, window: &mut Window, cx: &mut Context<Self>) -> Self {
        Theme::sync_system_appearance(Some(window), cx);
        cx.observe_window_appearance(window, |_, window, cx| {
            Theme::sync_system_appearance(Some(window), cx);
        })
        .detach();
        Self {
            session: Session::default(),
            mode: Mode::AVAILABLE[0],
            start_bridge,
            bridge: None,
            _updates: Task::ready(()),
            close_when_ended: false,
            muted_by_press: None,
            is_remote: false,
            _input_end: Task::ready(()),
        }
    }

    /// The window then belongs to this one call: both end together.
    fn start_for_other_program(
        &mut self,
        mode: Mode,
        input_end: Receiver<()>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.is_remote = true;
        self.mode = mode;
        self._input_end = cx.spawn(async move |view, cx| {
            let _ = input_end.recv().await;
            let _ = view.update(cx, |view, cx| view.stop(cx));
        });
        self.start(window, cx);
    }

    fn start(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.session.start();
        match (self.start_bridge)(self.mode) {
            Ok((bridge, updates)) => {
                self.bridge = Some(bridge);
                self.follow(updates, window, cx);
            }
            Err(error) => self.fail(&format!("{error:#}"), window),
        }
        cx.notify();
    }

    fn fail(&mut self, reason: &str, window: &mut Window) {
        self.session.fail(reason);
        if self.is_remote {
            remote::repeat(&BridgeEvent::Message {
                level: Level::Error,
                text: reason.into(),
            });
            window.remove_window();
        }
    }

    fn follow(&mut self, updates: Receiver<Update>, window: &mut Window, cx: &mut Context<Self>) {
        self._updates = cx.spawn_in(window, async move |view, cx| {
            while let Ok(update) = updates.recv().await {
                let shown = view.update_in(cx, |view, window, cx| {
                    if let (true, Update::Event(event)) = (view.is_remote, &update) {
                        remote::repeat(event);
                    }
                    view.session.apply(update);
                    let closes = view.close_when_ended || view.is_remote;
                    if closes && !view.session.is_running() {
                        window.remove_window();
                    }
                    cx.notify();
                });
                if shown.is_err() {
                    return; // The window is gone.
                }
            }
        });
    }

    fn stop(&mut self, cx: &mut Context<Self>) {
        if let Some(bridge) = &mut self.bridge {
            bridge.stop();
        }
        self.session.request_stop();
        cx.notify();
    }

    /// Mutes at once, not only when the button is released.
    fn press_mute(&mut self, cx: &mut Context<Self>) {
        if self.session.muted {
            self.set_muted(false, None, cx);
        } else {
            self.muted_by_press = Some(Instant::now());
            self.set_muted(true, None, cx);
        }
    }

    fn release_mute(&mut self, cx: &mut Context<Self>) {
        let pressed_at = self.muted_by_press.take();
        if pressed_at.is_some_and(|since| since.elapsed() >= HOLD) {
            self.set_muted(false, None, cx);
        }
    }

    fn set_muted(&mut self, muted: bool, name: Option<&str>, cx: &mut Context<Self>) {
        if let Some(bridge) = &mut self.bridge
            && let Err(error) = bridge.set_muted(muted, name)
        {
            self.session.record(Level::Error, &format!("{error:#}"));
        }
        cx.notify();
    }

    /// A running bridge is stopped first, so that problems while cleaning up can still be seen.
    /// Whoever closes the window twice does not have to wait; the bridge cleans up on its own.
    fn may_close(&mut self, cx: &mut Context<Self>) -> bool {
        if !self.session.is_running() || self.close_when_ended {
            return true;
        }
        self.close_when_ended = true;
        self.stop(cx);
        false
    }
}

impl Render for BridgeWindow {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        v_flex()
            .size_full()
            .bg(cx.theme().background)
            .text_color(cx.theme().foreground)
            .text_sm()
            .p_5()
            .gap_5()
            .child(self.render_status(cx))
            .child(self.render_controls(cx))
            .when(
                self.session.status == Status::Running(Phase::Connected),
                |content| content.child(self.render_mute(cx)),
            )
            .child(self.render_checks(cx))
            .child(
                v_flex()
                    .flex_1()
                    .min_h_0()
                    .gap_5()
                    .child(self.render_voices(cx))
                    .child(self.render_turns(cx))
                    .child(self.render_history(cx))
                    .overflow_y_scrollbar(),
            )
    }
}

impl BridgeWindow {
    fn render_status(&self, cx: &App) -> impl IntoElement {
        let (text, color) = status_label(self.session.status, cx);
        let duration = self.session.connected_at.map(|since| since.elapsed());
        h_flex()
            .justify_between()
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
            .children(duration.map(|duration| {
                div()
                    .text_color(cx.theme().muted_foreground)
                    .child(format_duration(duration.as_secs()))
            }))
    }

    fn render_controls(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let is_running = self.session.is_running();
        let selected = Mode::AVAILABLE.iter().position(|mode| *mode == self.mode);
        let tabs = TabBar::new("mode")
            .segmented()
            .selected_index(selected.unwrap_or(0))
            .children(
                Mode::AVAILABLE
                    .iter()
                    .map(|mode| Tab::new().label(mode.name()).disabled(is_running)),
            )
            .on_click(cx.listener(|view, index: &usize, _, cx| {
                view.mode = Mode::AVAILABLE[*index];
                cx.notify();
            }));
        v_flex()
            .gap_3()
            .child(
                h_flex()
                    .justify_between()
                    .gap_3()
                    .child(tabs)
                    .child(self.render_button(cx)),
            )
            .child(
                div()
                    .text_color(cx.theme().muted_foreground)
                    .child(if self.is_remote {
                        "Von einem Assistenten gestartet. Das Fenster schließt sich nach dem Anruf."
                    } else {
                        self.mode.description()
                    }),
            )
    }

    fn render_button(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let button = Button::new("start-stop");
        match self.session.status {
            Status::Stopping => button.label("Räumt auf …").loading(true).disabled(true),
            Status::Running(_) => button
                .danger()
                .label("Stoppen")
                .icon(IconName::Square)
                .on_click(cx.listener(|view, _, _, cx| view.stop(cx))),
            Status::Ready | Status::Ended { .. } => button
                .primary()
                .label("Starten")
                .icon(IconName::Play)
                .on_click(cx.listener(|view, _, window, cx| view.start(window, cx))),
        }
    }

    fn render_mute(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme();
        let (label, background, foreground) = if self.session.muted {
            (
                "Stumm – der Assistent hört nichts",
                theme.danger,
                theme.background,
            )
        } else {
            ("Stummschalten", theme.secondary, theme.secondary_foreground)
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
                    .child("Klicken schaltet um, gedrückt halten gilt nur so lange."),
            )
    }

    fn render_checks(&self, cx: &App) -> impl IntoElement {
        h_flex()
            .gap_5()
            .child(if self.session.consent_confirmed {
                confirmed("Zustimmung bestätigt", cx)
            } else {
                unconfirmed("Zustimmung nicht geprüft", cx)
            })
            .child(if self.session.routes_verified {
                confirmed("Audiowege geprüft", cx)
            } else {
                unconfirmed("Audiowege nicht geprüft", cx)
            })
    }

    fn render_voices(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let voices = &self.session.voices;
        section("Stimmen", cx).child(if voices.is_empty() {
            hint(
                "Sobald die Bridge verbunden ist, siehst du hier, wer spricht.",
                cx,
            )
        } else {
            v_flex()
                .gap_2p5()
                .children(voices.iter().enumerate().map(|(index, voice)| {
                    let row = voice_row(index, voice, cx);
                    if index == 0 {
                        return row.into_any_element();
                    }
                    let (name, muted) = (voice.name.clone(), voice.muted);
                    row.cursor_pointer()
                        .on_click(cx.listener(move |view, _, _, cx| {
                            view.set_muted(!muted, Some(&name), cx);
                        }))
                        .into_any_element()
                }))
                .when(voices.len() > 1, |rows| {
                    rows.child(
                        div()
                            .text_xs()
                            .text_color(cx.theme().muted_foreground)
                            .child("Auf eine Person klicken schaltet nur sie stumm."),
                    )
                })
                .into_any_element()
        })
    }

    /// The newest entry comes first, so that it is visible without scrolling.
    fn render_turns(&self, cx: &App) -> impl IntoElement {
        let turns: Vec<_> = self.session.turns.latest().take(SHOWN_TURNS).collect();
        section("Zuletzt gesprochen", cx).child(if turns.is_empty() {
            hint("Noch niemand hat gesprochen.", cx)
        } else {
            v_flex()
                .gap_1p5()
                .children(turns.into_iter().map(|turn| turn_row(turn, cx)))
                .into_any_element()
        })
    }

    fn render_history(&self, cx: &App) -> impl IntoElement {
        let history = &self.session.history;
        section("Verlauf", cx).child(if history.is_empty() {
            hint("Noch nichts passiert.", cx)
        } else {
            v_flex()
                .gap_1p5()
                .children(history.iter().rev().map(|entry| history_row(entry, cx)))
                .into_any_element()
        })
    }
}

fn status_label(status: Status, cx: &App) -> (&'static str, Hsla) {
    let theme = cx.theme();
    match status {
        Status::Ready => ("Bereit", theme.muted_foreground),
        Status::Running(Phase::Connected) => ("Verbunden", theme.success),
        Status::Running(Phase::Waiting) => ("Wartet auf Anruf", theme.warning),
        Status::Running(_) => ("Verbindet", theme.warning),
        Status::Stopping => ("Räumt auf", theme.warning),
        Status::Ended { success: true } => ("Beendet", theme.muted_foreground),
        Status::Ended { success: false } => ("Mit Fehler beendet", theme.danger),
    }
}

fn section(title: &'static str, cx: &App) -> Div {
    v_flex().gap_2p5().child(
        div()
            .pb_1p5()
            .border_b_1()
            .border_color(cx.theme().border)
            .font_weight(FontWeight::MEDIUM)
            .child(title),
    )
}

fn hint(text: &'static str, cx: &App) -> AnyElement {
    div()
        .text_color(cx.theme().muted_foreground)
        .child(text)
        .into_any_element()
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

/// The assistant comes first, then everybody else.
fn voice_row(
    index: usize,
    voice: &Voice,
    cx: &App,
) -> impl StatefulInteractiveElement + Styled + IntoElement + use<> {
    let theme = cx.theme();
    let (color, state) = match voice {
        Voice { muted: true, .. } => (theme.danger, "stumm"),
        Voice { speaking: true, .. } => (theme.success, "spricht"),
        _ => (theme.muted_foreground, ""),
    };
    let icon = match index {
        _ if voice.muted => Icon::empty().path(MIC_OFF),
        0 => Icon::new(IconName::Bot),
        _ => Icon::new(IconName::User),
    };
    let level = voice.level.clamp(0., 1.);
    h_flex()
        .id(("voice", index))
        .test_support()
        .gap_2p5()
        .child(icon.small().text_color(color))
        .child(div().w(px(130.)).truncate().child(voice.name.clone()))
        .child(
            div()
                .flex_1()
                .h(px(6.))
                .rounded_full()
                .overflow_hidden()
                .bg(theme.muted)
                .child(div().h_full().w(relative(level)).rounded_full().bg(color)),
        )
        .child(
            div()
                .w(px(48.))
                .text_right()
                .text_xs()
                .text_color(color)
                .child(state),
        )
}

fn turn_row(turn: &Turn, cx: &App) -> impl IntoElement {
    let muted = cx.theme().muted_foreground;
    let seconds = turn.duration().as_secs_f32().round() as u64;
    h_flex()
        .gap_3()
        .child(div().flex_none().text_color(muted).child(turn.time.clone()))
        .child(div().flex_1().min_w_0().truncate().child(turn.name.clone()))
        .child(div().flex_none().text_color(muted).child(format!(
            "{}:{:02} min",
            seconds / 60,
            seconds % 60
        )))
}

fn history_row(entry: &Entry, cx: &App) -> impl IntoElement {
    let theme = cx.theme();
    let color = match entry.level {
        Level::Info => theme.foreground,
        Level::Warning => theme.warning,
        Level::Error => theme.danger,
    };
    h_flex()
        .items_start()
        .gap_3()
        .child(
            div()
                .flex_none()
                .text_color(theme.muted_foreground)
                .child(entry.time.clone()),
        )
        .child(
            div()
                .flex_1()
                .min_w_0()
                .text_color(color)
                .child(entry.text.clone()),
        )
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
    use std::time::Duration;

    /// Behaves like a mode: reports its phases, waits for the end of its input and cleans up.
    fn start_stand_in(_: Mode) -> Result<(BridgeProcess, Receiver<Update>)> {
        let mut command = Command::new("sh");
        command.args([
            "-c",
            r#"echo '{"type":"check","check":"consent","text":""}'
               echo '{"type":"phase","phase":"connected","text":"Verbunden"}'
               voices='{"type":"voices","assistant":{"name":"Assistent","level":0,"speaking":false},"participants":[{"name":"Anna","level":0,"speaking":false,"muted":'
               echo "${voices}false}]}"
               sed -u -e "s/.*\"muted\":\([a-z]*\),\"name\":\"Anna\".*/${voices}\1}]}/" -e 's/"mute"/"muted"/'
               echo '{"type":"phase","phase":"stopped","text":"Aus"}'"#,
        ]);
        BridgeProcess::spawn(command)
    }

    fn start_nothing(_: Mode) -> Result<(BridgeProcess, Receiver<Update>)> {
        anyhow::bail!("Bun wurde nicht gefunden")
    }

    async fn open_window(
        start_bridge: StartBridge,
        cx: &mut TestAppContext,
    ) -> (AnyWindowHandle, Entity<BridgeWindow>) {
        cx.executor().allow_parking();
        cx.update(gpui_kit::init);
        let options = WindowOptions::default();
        cx.update(|cx| {
            gpui_kit::open_window(options, cx, move |window, cx| {
                cx.new(|cx| BridgeWindow::new(start_bridge, window, cx))
            })
        })
        .await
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

    /// The stand-in is a real process, so its answers need real time.
    async fn wait_for(view: &Entity<BridgeWindow>, status: Status, cx: &mut TestAppContext) {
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
        assert!(view.update(cx, |view, cx| view.may_close(cx)));
        click_button(window, cx);
        wait_for(&view, Status::Running(Phase::Connected), cx).await;
        assert!(!view.update(cx, |view, cx| view.may_close(cx)));
        assert!(view.update(cx, |view, cx| view.may_close(cx)));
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
            .update(cx, |_, window, cx| {
                view.update(cx, |view, cx| {
                    view.start_for_other_program(Mode::Manual, input_end, window, cx);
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

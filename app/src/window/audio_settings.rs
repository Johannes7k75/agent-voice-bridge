//! The audio part of a bot profile, with words instead of names from the source code.

use super::*;
use crate::assets::HELP;
use config_file::{DEFAULT_CAPTURE_DEVICE, DEFAULT_PLAYBACK_DEVICE};
use gpui_kit::Anchor;
use gpui_kit::component::popover::Popover;

/// On Windows, the numbers of the devices always have to be entered.
pub(super) fn has_own_devices(capture: &str, playback: &str) -> bool {
    cfg!(windows) || (capture, playback) != (DEFAULT_CAPTURE_DEVICE, DEFAULT_PLAYBACK_DEVICE)
}

const BACKENDS: &[(&str, &str)] = if cfg!(windows) {
    &[("windows", "Windows")]
} else {
    &[("pipewire", "PipeWire"), ("pulse", "Pulse")]
};

/// `{name}` stands for the app, see `src/pipewire/bridge-sinks.ts`.
const CUSTOM_DEVICES: [&str; 2] = ["{name}_bridge_out", "{name}_bridge_in"];

impl BridgeWindow {
    pub(super) fn render_audio_card(&self, cx: &mut Context<Self>) -> Div {
        let backend = BACKENDS
            .iter()
            .position(|(value, _)| *value == self.profile_backend)
            .unwrap_or(0);
        card(cx)
            .child(
                div()
                    .font_weight(FontWeight::MEDIUM)
                    .child(t("audio.heading")),
            )
            .when(BACKENDS.len() > 1, |card| {
                card.child(
                    self.explained(
                        "help-sound-system",
                        profile_field(
                            t("audio.soundSystem"),
                            choice(
                                TabBar::new("audio-backend")
                                    .segmented()
                                    .selected_index(backend)
                                    .children(
                                        BACKENDS.iter().map(|(_, label)| Tab::new().label(*label)),
                                    )
                                    .on_click(cx.listener(|view, index: &usize, _, cx| {
                                        if let Some((value, _)) = BACKENDS.get(*index) {
                                            view.profile_backend = (*value).to_string();
                                            cx.notify();
                                        }
                                    })),
                            ),
                            cx,
                        ),
                        t("audio.soundSystemHint"),
                        cx,
                    ),
                )
                .child(
                    self.explained(
                        "help-devices",
                        profile_field(
                            t("audio.devices"),
                            choice(
                                TabBar::new("audio-devices")
                                    .segmented()
                                    .selected_index(usize::from(self.own_devices))
                                    .child(Tab::new().label(t("audio.automatic")))
                                    .child(Tab::new().label(t("audio.custom")))
                                    .on_click(cx.listener(|view, index: &usize, window, cx| {
                                        view.choose_own_devices(*index == 1, window, cx);
                                    })),
                            ),
                            cx,
                        ),
                        t("audio.devicesHint"),
                        cx,
                    ),
                )
            })
            .child(if self.own_devices {
                self.render_own_devices(cx)
            } else {
                self.render_automatic_devices(cx)
            })
            .child(self.explained(
                "help-interrupt",
                profile_field(
                    t("audio.interruptFrom"),
                    Input::new(&self.profile_barge_in_rms_input).small(),
                    cx,
                ),
                t("audio.interruptFromHint"),
                cx,
            ))
            .child(self.explained(
                "help-audible",
                profile_field(
                    t("audio.audibleFrom"),
                    Input::new(&self.profile_vad_rms_input).small(),
                    cx,
                ),
                t("audio.audibleFromHint"),
                cx,
            ))
            .child(
                self.explained(
                    "help-names",
                    Switch::new("profile-speaker-tags")
                        .small()
                        .checked(self.profile_speaker_tags)
                        .label(t("audio.announceSpeakers"))
                        .on_click(cx.listener(|view, is_on: &bool, _, cx| {
                            view.profile_speaker_tags = *is_on;
                            cx.notify();
                        })),
                    t("audio.announceSpeakersHint"),
                    cx,
                ),
            )
    }

    /// The question mark beside the setting explains it while the pointer rests on it. After a
    /// click, the text stays until the next click elsewhere.
    fn explained(
        &self,
        id: &'static str,
        setting: impl IntoElement,
        text: &'static str,
        cx: &mut Context<Self>,
    ) -> Div {
        let is_open = self.open_help == Some(id);
        let button = Button::new(id)
            .ghost()
            .xsmall()
            .icon(Icon::empty().path(HELP));
        let view = cx.entity();
        h_flex()
            .gap_1p5()
            .child(div().flex_1().min_w_0().child(setting))
            .child(
                div()
                    .id((id, 0usize))
                    .flex_none()
                    .when(!is_open, |mark| {
                        mark.tooltip(move |window, cx| {
                            Tooltip::element(move |_, _| {
                                explanation(text).id("help-tooltip").test_support()
                            })
                            .build(window, cx)
                        })
                    })
                    .child(
                        Popover::new((id, 1usize))
                            .anchor(Anchor::TopRight)
                            .px_2()
                            .py_0p5()
                            .open(is_open)
                            .on_open_change(move |is_open, _, cx| {
                                view.update(cx, |view, cx| {
                                    view.open_help = is_open.then_some(id);
                                    cx.notify();
                                });
                            })
                            .trigger(button)
                            .content(move |_, _, _| {
                                explanation(text).id("help-text").test_support()
                            }),
                    ),
            )
    }

    fn choose_own_devices(&mut self, own: bool, window: &mut Window, cx: &mut Context<Self>) {
        if own == self.own_devices {
            return;
        }
        self.own_devices = own;
        // Custom names start as a template of the automatic ones.
        let names = if own {
            CUSTOM_DEVICES
        } else {
            [DEFAULT_CAPTURE_DEVICE, DEFAULT_PLAYBACK_DEVICE]
        };
        let inputs = [&self.profile_capture_input, &self.profile_playback_input];
        for (input, name) in inputs.into_iter().zip(names) {
            input.update(cx, |state, cx| state.set_value(name, window, cx));
        }
        cx.notify();
    }

    fn render_own_devices(&self, cx: &App) -> Div {
        let inputs = [&self.profile_capture_input, &self.profile_playback_input];
        let suits_claude = inputs
            .iter()
            .all(|input| input.read(cx).value().contains("{name}"));
        let text = if cfg!(windows) {
            Some(t("audio.deviceNumbersHint"))
        } else {
            (!suits_claude).then(|| t("audio.nameNeededForClaude"))
        };
        v_flex()
            .gap_2()
            .child(profile_field(
                t("audio.fromAgent"),
                Input::new(&self.profile_capture_input).small(),
                cx,
            ))
            .child(profile_field(
                t("audio.toAgent"),
                Input::new(&self.profile_playback_input).small(),
                cx,
            ))
            .children(text.map(|text| hint(text, cx)))
    }

    /// `src/pipewire/bridge-sinks.ts` makes the real names.
    fn render_automatic_devices(&self, cx: &App) -> Div {
        let devices = |who: &'static str, app: &str| {
            let names = format!("{app}_bridge_out → Discord → {app}_bridge_in");
            profile_field(who, div().text_xs().child(names), cx)
        };
        v_flex()
            .gap_1()
            .child(devices(t("audio.withApp"), t("audio.appPlaceholder")))
            .child(devices(t("audio.withoutApp"), "dot"))
    }
}

/// Explains the setting above it.
fn hint(text: &'static str, cx: &App) -> Div {
    div()
        .text_xs()
        .text_color(cx.theme().muted_foreground)
        .child(text)
}

/// A question mark opens it. Narrow enough for the smallest window.
fn explanation(text: &'static str) -> Div {
    div().w(px(300.)).py_1().text_xs().child(text)
}

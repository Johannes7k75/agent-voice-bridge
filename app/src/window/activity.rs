//! Who is in the call, who spoke last, and what has happened.

use super::channel_picker::badge;
use super::*;

const SHOWN_TURNS: usize = 50;
/// The assistant and five people. The others can be unfolded.
const SHOWN_VOICES: usize = 6;
const PICTURE_SIZE: f32 = 28.;
/// The highlight under the mouse reaches this far beyond the picture and the text.
const ROW_PADDING: gpui_kit::Pixels = px(8.);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub(super) enum ActivityTab {
    #[default]
    History,
    SpokeLast,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Group {
    Agent,
    People,
}

impl Group {
    /// The first voice is the assistant.
    fn voices(self, voices: &[Voice]) -> &[Voice] {
        let (agent, people) = voices.split_at(voices.len().min(1));
        match self {
            Self::Agent => agent,
            Self::People => people,
        }
    }
}

impl BridgeWindow {
    /// The voices stay where they are, only the list below them moves.
    pub(super) fn render_activity(&self, cx: &mut Context<Self>) -> Div {
        v_flex()
            .flex_1()
            .min_h_0()
            .gap_4()
            .child(self.render_voices(cx))
            .child(self.render_lists(cx))
    }

    fn render_voices(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let voices = &self.session.voices;
        let muted = cx.theme().muted_foreground;
        if voices.is_empty() {
            let title = heading(t("activity.voices"), cx);
            let text = t("activity.beforeConnection");
            let hint = div().text_color(muted).child(text);
            return v_flex().flex_none().gap_2p5().child(title).child(hint);
        }
        let shown = if self.shows_all_voices {
            voices.len()
        } else {
            SHOWN_VOICES
        };
        let mut rows: Vec<_> = voices
            .iter()
            .take(shown)
            .enumerate()
            .map(|(index, voice)| self.render_voice(index, voice, cx))
            .collect();
        let agent = rows.remove(0);
        let nobody = rows.is_empty();
        v_flex()
            .min_h(px(152.))
            .gap_1()
            .child(self.render_group(Group::Agent, cx))
            .child(div().flex_none().mx(-ROW_PADDING).child(agent))
            .child(
                div()
                    .flex_none()
                    .pt_1p5()
                    .child(self.render_group(Group::People, cx)),
            )
            .when(nobody, |content| content.child(t("activity.nobodyHere")))
            .child(
                v_flex()
                    .id("voices")
                    .mx(-ROW_PADDING)
                    .min_h_0()
                    .gap_0p5()
                    .overflow_y_scroll()
                    .children(rows),
            )
            .when(voices.len() > SHOWN_VOICES, |content| {
                let label = if self.shows_all_voices {
                    t("activity.showFewer").to_string()
                } else {
                    format!(
                        "{} (+{})",
                        t("activity.showEverybody"),
                        voices.len() - SHOWN_VOICES
                    )
                };
                content.child(
                    h_flex().flex_none().child(
                        Button::new("unfold-voices")
                            .ghost()
                            .small()
                            .label(label)
                            .on_click(cx.listener(|view, _, _, cx| {
                                view.shows_all_voices = !view.shows_all_voices;
                                cx.notify();
                            })),
                    ),
                )
            })
    }

    /// The heading of a group. A click mutes everybody in it, or nobody if all of them are muted.
    fn render_group(&self, group: Group, cx: &mut Context<Self>) -> AnyElement {
        let theme = cx.theme();
        let (id, title, hint) = match group {
            Group::Agent => ("mute-agent", t("activity.agent"), t("activity.toggleAgent")),
            Group::People => (
                "mute-people",
                t("activity.people"),
                t("activity.toggleEverybody"),
            ),
        };
        let label = h_flex()
            .id(id)
            .test_support()
            .gap_1()
            .py_0p5()
            .text_xs()
            .text_color(theme.muted_foreground)
            .child(title);
        let voices = group.voices(&self.session.voices);
        if voices.is_empty() {
            return label.into_any_element();
        }
        let (hover, danger) = (theme.foreground, theme.danger);
        let all_muted = voices.iter().all(|voice| voice.muted);
        let row = label
            .cursor_pointer()
            .hover(move |style| style.text_color(hover))
            .when(all_muted, |label| {
                label.child(Icon::empty().path(MIC_OFF).xsmall().text_color(danger))
            })
            .tooltip(move |window, cx| Tooltip::new(hint).build(window, cx))
            .on_click(cx.listener(move |view, _, _, cx| view.toggle_group(group, cx)));
        h_flex().flex_none().child(row).into_any_element()
    }

    /// People are muted one by one, so that a single one can be unmuted again afterwards.
    fn toggle_group(&mut self, group: Group, cx: &mut Context<Self>) {
        let voices = group.voices(&self.session.voices);
        let mute = voices.iter().any(|voice| !voice.muted);
        let changed: Vec<String> = voices
            .iter()
            .filter(|voice| voice.muted != mute)
            .map(|voice| voice.name.clone())
            .collect();
        for name in &changed {
            let target = match group {
                Group::Agent => MuteTarget::Assistant,
                Group::People => MuteTarget::Person(name),
            };
            self.set_muted(mute, target, cx);
        }
    }

    /// Like in Discord: a green ring around whoever speaks, a crossed out microphone on whoever is
    /// muted. The first voice is the assistant.
    fn render_voice(&self, index: usize, voice: &Voice, cx: &mut Context<Self>) -> AnyElement {
        let theme = cx.theme();
        let (color, state) = match voice {
            Voice { muted: true, .. } => (theme.danger, t("voices.muted")),
            Voice { speaking: true, .. } => (theme.success, t("voices.speaking")),
            _ => (theme.muted_foreground, ""),
        };
        let is_speaking = voice.speaking && !voice.muted;
        let picture = div()
            .relative()
            .flex_none()
            .p(px(2.))
            .rounded_full()
            .border_2()
            .border_color(if is_speaking {
                theme.success
            } else {
                gpui_kit::transparent_black()
            })
            .child(self.voice_picture(index, voice, cx))
            .when(voice.muted, |picture| {
                picture.child(
                    div()
                        .absolute()
                        .inset(px(2.))
                        .rounded_full()
                        .bg(gpui_kit::black().opacity(0.6))
                        .flex()
                        .items_center()
                        .justify_center()
                        .child(Icon::empty().path(MIC_OFF).small().text_color(theme.danger)),
                )
            });
        let level = voice.level.clamp(0., 1.);
        let hover = theme.muted.opacity(0.5);
        let row = h_flex()
            .id(("voice", index))
            .test_support()
            .flex_none()
            .gap_2()
            .py_0p5()
            .px(ROW_PADDING)
            .rounded_md()
            .child(picture)
            .child(div().w(px(120.)).truncate().child(voice.name.clone()))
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
                    .w(px(64.))
                    .flex_shrink_0()
                    .whitespace_nowrap()
                    .text_right()
                    .text_xs()
                    .text_color(color)
                    .child(state),
            );
        let (name, muted) = (voice.name.clone(), voice.muted);
        let hint = if index == 0 {
            t("activity.muteAgentHint")
        } else {
            t("activity.mutePersonHint")
        };
        row.cursor_pointer()
            .hover(move |style| style.bg(hover))
            .tooltip(move |window, cx| Tooltip::new(hint).build(window, cx))
            .on_click(cx.listener(move |view, _, _, cx| {
                let target = match index {
                    0 => MuteTarget::Assistant,
                    _ => MuteTarget::Person(&name),
                };
                view.set_muted(!muted, target, cx);
            }))
            .into_any_element()
    }

    /// The bridge only tells the names, which are unique in the settings.
    fn voice_picture(&self, index: usize, voice: &Voice, cx: &App) -> AnyElement {
        if index == 0 {
            let icon = self.look_on_discord(&self.selection).icon;
            return avatar_badge(icon.as_deref(), PICTURE_SIZE, cx);
        }
        let profile = self.config.profiles.get(&self.selected_profile_id);
        let users = profile.map_or(&[][..], |profile| &profile.users);
        let mut same_name = users
            .iter()
            .filter(|user| user.name.as_deref() == Some(&voice.name));
        // With a name twice, nobody gets the picture of somebody else.
        let picture = match (same_name.next(), same_name.next()) {
            (Some(user), None) => self.people.pictures.get(&user.id),
            _ => None,
        };
        badge(picture, &voice.name, PICTURE_SIZE, true, cx)
    }

    fn render_lists(&self, cx: &mut Context<Self>) -> Div {
        let tabs = [ActivityTab::History, ActivityTab::SpokeLast];
        let index = tabs.iter().position(|tab| *tab == self.activity_tab);
        let list = match self.activity_tab {
            ActivityTab::History => self.render_history(cx),
            ActivityTab::SpokeLast => self.render_turns(cx),
        };
        v_flex()
            .flex_1()
            .min_h(px(110.))
            .gap_2p5()
            .child(choice(
                TabBar::new("activity")
                    .segmented()
                    .selected_index(index.unwrap_or_default())
                    .children(
                        [t("activity.history"), t("activity.spokeLast")]
                            .map(|label| Tab::new().label(label)),
                    )
                    .on_click(cx.listener(move |view, index: &usize, _, cx| {
                        view.activity_tab = tabs.get(*index).copied().unwrap_or_default();
                        cx.notify();
                    })),
            ))
            .child(div().flex_1().min_h_0().child(list.overflow_y_scrollbar()))
    }

    /// The newest entry comes first, so that it is visible without scrolling.
    fn render_turns(&self, cx: &App) -> Div {
        let turns: Vec<_> = self.session.turns.latest().take(SHOWN_TURNS).collect();
        if turns.is_empty() {
            return empty(t("activity.nobodySpoke"), cx);
        }
        let rows = turns.into_iter().map(|turn| turn_row(turn, cx));
        v_flex().gap_1p5().children(rows)
    }

    fn render_history(&self, cx: &App) -> Div {
        let history = &self.session.history;
        if history.is_empty() {
            return empty(t("activity.nothingHappened"), cx);
        }
        let rows = history.iter().rev().map(|entry| history_row(entry, cx));
        v_flex().gap_1p5().children(rows)
    }
}

fn empty(text: &'static str, cx: &App) -> Div {
    div().text_color(cx.theme().muted_foreground).child(text)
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

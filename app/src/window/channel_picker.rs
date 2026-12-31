//! Shows the servers of the bot with their voice channels, similar to Discord itself.

use super::*;
use crate::assets::{LOCK, PODIUM, VOLUME_2, X};
use crate::discord_directory::{Channel, ChannelKind, Server};
use gpui_kit::Image;
use gpui_kit::component::input::Escape;
use std::sync::Arc;

impl BridgeWindow {
    pub fn open_channel_picker(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.connection.picker = Some(Self::text(&self.profile_guild_input, cx));
        self.connection.problem = None;
        self.connection.id_input.update(cx, |state, cx| {
            state.set_value("", window, cx);
            state.focus(window, cx);
        });
        cx.notify();
    }

    fn close_channel_picker(&mut self, cx: &mut Context<Self>) {
        self.connection.picker = None;
        self.connection.problem = None;
        cx.notify();
    }

    pub(super) fn choose_channel(
        &mut self,
        server: &str,
        channel: &str,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        for (input, id) in [
            (&self.profile_guild_input, server),
            (&self.profile_channel_input, channel),
        ] {
            let id = id.to_string();
            input.update(cx, |s, cx| s.set_value(id, window, cx));
        }
        self.people.forget();
        self.close_channel_picker(cx);
    }

    /// A pasted ID of a channel chooses it at once, one of a server shows its channels.
    pub(super) fn use_pasted_id(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let id = Self::text(&self.connection.id_input, cx);
        self.connection.problem = None;
        if config_file::is_valid_discord_id(&id) {
            let servers = self.connection.servers.as_deref().unwrap_or_default();
            match discord_directory::resolve(servers, &id) {
                Some((server, Some(channel))) if channel.is_usable() => {
                    let (server, channel) = (server.id.clone(), channel.id.clone());
                    return self.choose_channel(&server, &channel, window, cx);
                }
                Some((server, None)) => {
                    self.connection.picker = Some(server.id.clone());
                    self.connection
                        .id_input
                        .update(cx, |s, cx| s.set_value("", window, cx));
                }
                Some((_, Some(_))) => {
                    let text = t("The bot cannot speak in this channel.");
                    self.connection.problem = Some(text.to_string());
                }
                None => {
                    let text = t("The bot sees no server or voice channel with this ID.");
                    self.connection.problem = Some(text.to_string());
                }
            }
        }
        cx.notify();
    }

    /// What is chosen now. A click opens the picker.
    pub(super) fn render_chosen_channel(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let (server_id, channel_id) = (
            Self::text(&self.profile_guild_input, cx),
            Self::text(&self.profile_channel_input, cx),
        );
        let servers = self.connection.servers.as_deref().unwrap_or_default();
        let server = servers.iter().find(|server| server.id == server_id);
        let channel = server.and_then(|server| server.channels.iter().find(|c| c.id == channel_id));
        let (title, detail) = match (server, channel) {
            _ if self.connection.servers.is_none() => (
                t("Loading servers and channels …").to_string(),
                String::new(),
            ),
            _ if channel_id.is_empty() => {
                (t("Choose a voice channel …").to_string(), String::new())
            }
            (Some(server), Some(channel)) => (channel.name.clone(), server.name.clone()),
            _ => (
                channel_id,
                t("The bot does not see this channel.").to_string(),
            ),
        };
        let muted = cx.theme().muted_foreground;
        let hover = cx.theme().muted;
        h_flex()
            .id("chosen-channel")
            .test_support()
            .gap_2p5()
            .px_2()
            .py_1p5()
            .rounded_md()
            .border_1()
            .border_color(cx.theme().border)
            .cursor_pointer()
            .hover(move |style| style.bg(hover))
            .when_some(server, |tile, server| {
                tile.child(self.server_badge(server, cx))
            })
            .child(
                v_flex()
                    .flex_1()
                    .min_w_0()
                    .child(div().truncate().child(title))
                    .when(!detail.is_empty(), |text| {
                        text.child(div().text_xs().text_color(muted).truncate().child(detail))
                    }),
            )
            .child(Icon::new(IconName::ChevronRight).small().text_color(muted))
            .on_click(cx.listener(|view, _, window, cx| view.open_channel_picker(window, cx)))
    }

    /// Covers the settings. Nothing when it is closed.
    pub(super) fn render_channel_picker(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        let browsed = self.connection.picker.as_deref()?;
        let query = Self::text(&self.connection.id_input, cx).to_lowercase();
        let query = if config_file::is_valid_discord_id(&query) {
            String::new()
        } else {
            query
        };
        let found = matching_servers(self.connection.servers.as_deref()?, &query);
        let shown = found
            .iter()
            .find(|(server, _)| server.id == browsed)
            .or(found.first());
        let shown_id = shown.map(|(server, _)| server.id.clone());

        let servers = v_flex()
            .id("picker-servers")
            .w(px(150.))
            .flex_none()
            .h_full()
            .pr_2()
            .gap_1()
            .border_r_1()
            .border_color(cx.theme().border)
            .overflow_y_scroll()
            .children(found.iter().enumerate().map(|(index, (server, _))| {
                self.render_server(index, server, shown_id.as_ref() == Some(&server.id), cx)
            }));
        let channels = v_flex()
            .id("picker-channels")
            .flex_1()
            .min_w_0()
            .h_full()
            .pl_2()
            .gap_0p5()
            .overflow_y_scroll()
            .when(
                shown.is_none_or(|(_, channels)| channels.is_empty()),
                |list| {
                    list.child(
                        div()
                            .p_2()
                            .text_xs()
                            .text_color(cx.theme().muted_foreground)
                            .child(t("No voice channel found.")),
                    )
                },
            )
            .when_some(shown, |list, (server, channels)| {
                list.children(self.render_channels(server, channels, cx))
            });
        let content = v_flex()
            .flex_1()
            .min_h_0()
            .gap_3()
            .child(Input::new(&self.connection.id_input).small())
            .when_some(self.connection.problem.clone(), |content, problem| {
                content.child(div().text_xs().text_color(cx.theme().danger).child(problem))
            })
            .child(
                h_flex()
                    .flex_1()
                    .min_h_0()
                    .items_start()
                    .child(servers)
                    .child(channels),
            );
        let reload = self.render_reload(cx).into_any_element();
        let title = t("Choose a voice channel");
        let close = Self::close_channel_picker;
        Some(self.render_overlay("channel-picker", title, Some(reload), close, content, cx))
    }

    /// A window inside the window. Escape, the cross and a click next to it close it.
    pub(super) fn render_overlay(
        &self,
        id: &'static str,
        title: &'static str,
        action: Option<AnyElement>,
        close: fn(&mut Self, &mut Context<Self>),
        content: Div,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let header = h_flex()
            .justify_between()
            .child(div().font_weight(FontWeight::SEMIBOLD).child(title))
            .child(
                h_flex().gap_1().children(action).child(
                    Button::new("close-picker")
                        .ghost()
                        .small()
                        .icon(Icon::empty().path(X))
                        .tooltip(t("Close"))
                        .on_click(cx.listener(move |view, _, _, cx| close(view, cx))),
                ),
            );
        let panel = v_flex()
            .id(id)
            .test_support()
            .size_full()
            .max_h(px(520.))
            .gap_3()
            .p_4()
            .rounded_lg()
            .border_1()
            .border_color(cx.theme().border)
            .bg(cx.theme().background)
            .shadow_lg()
            .on_mouse_down_out(cx.listener(move |view, _, _, cx| close(view, cx)))
            .child(header)
            .child(content);
        div()
            .absolute()
            .inset_0()
            .occlude()
            .flex()
            .items_center()
            .p_4()
            .bg(gpui_kit::black().opacity(0.6))
            .on_action(cx.listener(move |view, _: &Escape, _, cx| close(view, cx)))
            .child(panel)
            .into_any_element()
    }

    fn render_server(
        &self,
        index: usize,
        server: &Server,
        is_shown: bool,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let id = server.id.clone();
        let hover = cx.theme().muted;
        h_flex()
            .id(("server", index))
            .test_support()
            .flex_none()
            .gap_2()
            .p_1p5()
            .rounded_md()
            .cursor_pointer()
            .hover(move |style| style.bg(hover))
            .when(is_shown, |row| row.bg(hover))
            .child(self.server_badge(server, cx))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .child(server.name.clone()),
            )
            .on_click(cx.listener(move |view, _, _, cx| {
                view.connection.picker = Some(id.clone());
                cx.notify();
            }))
    }

    /// The channels below the headings they have in Discord.
    fn render_channels(
        &self,
        server: &Server,
        channels: &[&Channel],
        cx: &mut Context<Self>,
    ) -> Vec<AnyElement> {
        let chosen = Self::text(&self.profile_channel_input, cx);
        let muted = cx.theme().muted_foreground;
        let hover = cx.theme().muted;
        let mut rows = Vec::new();
        let mut category = "";
        for (index, channel) in channels.iter().enumerate() {
            if channel.category != category {
                category = &channel.category;
                rows.push(
                    div()
                        .flex_none()
                        .px_2()
                        .pt_2()
                        .text_xs()
                        .text_color(muted)
                        .truncate()
                        .child(channel.category.clone())
                        .into_any_element(),
                );
            }
            let (icon, hint) = match channel.kind {
                ChannelKind::Stage => (PODIUM, Some(t("Stage, not supported"))),
                ChannelKind::Voice if !channel.can_join => (LOCK, Some(t("No access"))),
                ChannelKind::Voice => (VOLUME_2, None),
            };
            let row = h_flex()
                .id(("channel", index))
                .test_support()
                .flex_none()
                .gap_2()
                .px_2()
                .py_1p5()
                .rounded_md()
                .child(Icon::empty().path(icon).small().text_color(muted))
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .truncate()
                        .child(channel.name.clone()),
                )
                .when_some(hint, |row, hint| {
                    row.child(div().flex_none().text_xs().text_color(muted).child(hint))
                });
            if !channel.is_usable() {
                rows.push(row.opacity(0.6).into_any_element());
                continue;
            }
            let (server_id, channel_id) = (server.id.clone(), channel.id.clone());
            rows.push(
                row.cursor_pointer()
                    .hover(move |style| style.bg(hover))
                    .when(channel.id == chosen, |row| {
                        row.bg(hover).child(Icon::new(IconName::Check).small())
                    })
                    .on_click(cx.listener(move |view, _, window, cx| {
                        view.choose_channel(&server_id, &channel_id, window, cx);
                    }))
                    .into_any_element(),
            );
        }
        rows
    }

    fn server_badge(&self, server: &Server, cx: &App) -> AnyElement {
        let picture = self.connection.icons.get(&server.id);
        badge(picture, &server.name, 28., false, cx)
    }
}

/// A picture, or the first letter of the name like in Discord.
pub(super) fn badge(
    picture: Option<&Arc<Image>>,
    name: &str,
    size: f32,
    is_round: bool,
    cx: &App,
) -> AnyElement {
    let radius = px(if is_round { size / 2. } else { 6. });
    if let Some(picture) = picture {
        return img(picture.clone())
            .size(px(size))
            .flex_none()
            .rounded(radius)
            .into_any_element();
    }
    let letter: String = name.chars().take(1).collect();
    div()
        .size(px(size))
        .flex_none()
        .rounded(radius)
        .bg(cx.theme().accent)
        .flex()
        .items_center()
        .justify_center()
        .child(letter.to_uppercase())
        .into_any_element()
}

/// A server that matches by its own name shows all channels, otherwise only the matching ones.
fn matching_servers<'a>(servers: &'a [Server], query: &str) -> Vec<(&'a Server, Vec<&'a Channel>)> {
    let matches = |name: &str| name.to_lowercase().contains(query);
    servers
        .iter()
        .filter_map(|server| {
            let all = matches(&server.name);
            let channels = server.channels.iter().filter(|c| all || matches(&c.name));
            let channels: Vec<_> = channels.collect();
            (all || !channels.is_empty()).then_some((server, channels))
        })
        .collect()
}

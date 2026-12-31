//! Settings of the Discord connection: choosing server, channel and people instead of typing IDs.

use super::*;
use crate::discord_directory::{self, Server};
use gpui_kit::{Image, ImageFormat};
use std::collections::HashMap;
use std::sync::Arc;

pub(super) struct Connection {
    /// Nothing until Discord has answered.
    pub servers: Option<Vec<Server>>,
    pub loading: bool,
    /// The token of the last request.
    asked_token: String,
    pub problem: Option<String>,
    pub icons: HashMap<String, Arc<Image>>,
    /// The server whose channels the open picker shows. Can be an unknown one.
    pub picker: Option<String>,
    pub id_input: Entity<InputState>,
    load: Task<()>,
    _subscriptions: [Subscription; 2],
}

impl Connection {
    pub fn new(
        token_input: &Entity<InputState>,
        window: &mut Window,
        cx: &mut Context<BridgeWindow>,
    ) -> Self {
        let id_input = cx.new(|cx| {
            InputState::new(window, cx).placeholder(t("Search, or paste a server or channel ID"))
        });
        let subscriptions = [
            cx.subscribe_in(&id_input, window, |view, _, event, window, cx| {
                if matches!(event, InputEvent::Change | InputEvent::PressEnter { .. }) {
                    view.use_pasted_id(window, cx);
                }
            }),
            cx.subscribe_in(token_input, window, |view, _, event, window, cx| {
                if matches!(event, InputEvent::PressEnter { .. } | InputEvent::Blur)
                    && Self::is_new_token(view, cx)
                {
                    view.load_servers(false, window, cx);
                }
            }),
        ];
        Self {
            servers: None,
            loading: false,
            asked_token: String::new(),
            problem: None,
            icons: HashMap::new(),
            picker: None,
            id_input,
            load: Task::ready(()),
            _subscriptions: subscriptions,
        }
    }

    fn is_new_token(view: &BridgeWindow, cx: &App) -> bool {
        BridgeWindow::text(&view.profile_token_input, cx) != view.connection.asked_token
    }
}

/// Runs slow work beside the window.
pub(super) fn in_background<T: Send + 'static>(
    work: impl FnOnce() -> T + Send + 'static,
) -> Receiver<T> {
    let (sender, receiver) = async_channel::bounded(1);
    std::thread::spawn(move || {
        let _ = sender.send_blocking(work());
    });
    receiver
}

impl BridgeWindow {
    pub(super) fn text(input: &Entity<InputState>, cx: &App) -> String {
        input.read(cx).value().trim().to_string()
    }

    /// Forgets everything about the previous profile and asks for the lists of this one.
    pub(super) fn reset_connection(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.connection.servers = None;
        self.people.forget();
        self.connection.picker = None;
        self.connection
            .id_input
            .update(cx, |s, cx| s.set_value("", window, cx));
        self.load_servers(false, window, cx);
    }

    /// Shows what is known at once. Discord is only asked if that is old or `ask_again` is set.
    pub(super) fn load_servers(
        &mut self,
        ask_again: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let token = Self::text(&self.profile_token_input, cx);
        self.connection.problem = None;
        self.connection.asked_token.clone_from(&token);
        self.connection.loading = !token.is_empty();
        if token.is_empty() {
            self.connection.servers = None;
            self.connection.load = Task::ready(());
            return cx.notify();
        }
        self.load_user_pictures(ask_again, window, cx);
        let key = directory_cache::servers_key(&token);
        let cached = self.cache_folder.as_ref().and_then(|folder| {
            directory_cache::read(folder, &key, directory_cache::SERVERS_STAY_FRESH)
        });
        if let Some(cached) = cached
            && !ask_again
        {
            self.show_servers(cached.answer, window, cx);
            if cached.is_fresh {
                self.connection.loading = false;
                self.connection.load = Task::ready(());
                return;
            }
        }
        let servers = self.directory.servers;
        let answer = in_background(move || servers(&token));
        // A newer request replaces this one, so an old answer never gets through.
        self.connection.load = cx.spawn_in(window, async move |view, cx| {
            let Ok(answer) = answer.recv().await else {
                return;
            };
            let _ = view.update_in(cx, |view, window, cx| {
                view.connection.loading = false;
                match answer {
                    Ok(servers) => {
                        if let Some(folder) = &view.cache_folder {
                            directory_cache::write(folder, &key, &servers);
                        }
                        view.show_servers(servers, window, cx);
                    }
                    Err(error) => {
                        view.connection.servers = None;
                        view.connection.problem = Some(format!("{error:#}"));
                    }
                }
                cx.notify();
            });
        });
        cx.notify();
    }

    fn show_servers(&mut self, servers: Vec<Server>, window: &mut Window, cx: &mut Context<Self>) {
        let channel = Self::text(&self.profile_channel_input, cx);
        if Self::text(&self.profile_guild_input, cx).is_empty()
            && let Some((server, Some(_))) = discord_directory::resolve(&servers, &channel)
        {
            let id = server.id.clone();
            self.profile_guild_input
                .update(cx, |s, cx| s.set_value(id, window, cx));
        }
        self.connection.icons = servers
            .iter()
            .filter_map(|server| {
                let image = Image::from_bytes(ImageFormat::Png, server.icon.clone()?);
                Some((server.id.clone(), Arc::new(image)))
            })
            .collect();
        self.connection.servers = Some(servers);
        cx.notify();
    }

    pub(super) fn render_reload(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        Button::new("load-servers")
            .ghost()
            .small()
            .icon(Icon::empty().path(REFRESH_CW))
            .loading(self.connection.loading)
            .tooltip(t("Load servers and channels"))
            .on_click(cx.listener(|view, _, window, cx| view.load_servers(true, window, cx)))
    }

    /// Without the lists from Discord, the IDs can still be typed.
    pub(super) fn render_connection_fields(&self, cx: &mut Context<Self>) -> Div {
        let fields = v_flex().gap_2();
        if self.connection.servers.is_some() || self.connection.loading {
            let chosen = self.render_chosen_channel(cx);
            return fields.child(profile_field(t("Voice channel"), chosen, cx));
        }
        let hint = Self::text(&self.profile_token_input, cx)
            .is_empty()
            .then(|| t("Enter the bot token first, then you can choose server and channel from a list. Or enter both IDs here:"));
        let muted = cx.theme().muted_foreground;
        let server = h_flex()
            .gap_1p5()
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .child(Input::new(&self.profile_guild_input).small()),
            )
            .child(self.render_reload(cx));
        fields
            .children(hint.map(|hint| div().text_xs().text_color(muted).child(hint)))
            .child(profile_field(t("Server ID"), server, cx))
            .child(profile_field(
                t("Channel ID"),
                Input::new(&self.profile_channel_input).small(),
                cx,
            ))
            .when_some(self.connection.problem.clone(), |fields, problem| {
                fields.child(div().text_xs().text_color(cx.theme().danger).child(problem))
            })
    }
}

pub(super) fn invalid_name() -> String {
    t("Names start with a letter and have up to 24 letters, digits, spaces or . _ -").to_string()
}

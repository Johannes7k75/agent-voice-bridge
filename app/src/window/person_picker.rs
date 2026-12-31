//! People whose voices are forwarded: their cards, and choosing another one from Discord.

use super::channel_picker::badge;
use super::connection::{in_background, invalid_name};
use super::*;
use crate::discord_directory::{Member, is_speaker_name};
use gpui_kit::{Image, ImageFormat};
use std::collections::HashMap;
use std::sync::Arc;

const SEARCH_DELAY: Duration = Duration::from_millis(350);
/// Everybody else is found by typing.
const MAX_SHOWN: usize = 100;
/// Discord never lists more, so a list of this length may not be complete.
const MAX_LISTED: usize = 1000;

pub(super) struct People {
    pub is_open: bool,
    /// Matches of the typed name, or everybody.
    pub found: Vec<Member>,
    /// Everybody on the server, if Discord lists them for this bot.
    everybody: Option<Vec<Member>>,
    pub may_list: bool,
    searching: bool,
    /// Shown first, and only added with another click.
    pub chosen: Option<Member>,
    pub problem: Option<String>,
    pub pictures: HashMap<String, Arc<Image>>,
    search: Task<()>,
    load_pictures: Task<()>,
    _subscriptions: [Subscription; 2],
}

impl People {
    pub fn new(
        query_input: &Entity<InputState>,
        name_input: &Entity<InputState>,
        window: &mut Window,
        cx: &mut Context<BridgeWindow>,
    ) -> Self {
        let subscriptions = [
            cx.subscribe_in(query_input, window, |view, _, event, window, cx| {
                if matches!(event, InputEvent::Change) {
                    view.search_members(window, cx);
                }
            }),
            cx.subscribe_in(name_input, window, |view, _, event, window, cx| {
                if matches!(event, InputEvent::PressEnter { .. }) {
                    view.add_chosen_person(window, cx);
                }
            }),
        ];
        Self {
            is_open: false,
            found: Vec::new(),
            everybody: None,
            may_list: true,
            searching: false,
            chosen: None,
            problem: None,
            pictures: HashMap::new(),
            search: Task::ready(()),
            load_pictures: Task::ready(()),
            _subscriptions: subscriptions,
        }
    }

    /// Everything found belongs to one bot and one server. Pictures stay, they belong to people.
    pub fn forget(&mut self) {
        self.is_open = false;
        self.found.clear();
        self.everybody = None;
        self.may_list = true;
        self.searching = false;
        self.chosen = None;
        self.problem = None;
        self.search = Task::ready(());
    }

    fn keep_pictures(&mut self, members: &mut [Member]) {
        for member in members {
            if let Some(bytes) = member.icon.take() {
                let image = Arc::new(Image::from_bytes(ImageFormat::Png, bytes));
                self.pictures.insert(member.id.clone(), image);
            }
        }
    }
}

impl BridgeWindow {
    fn draft_users(&self) -> &[UserEntry] {
        let profile = self.draft_config.profiles.get(&self.draft_profile_id);
        profile.map_or(&[], |profile| &profile.users)
    }

    /// The settings only hold IDs and names of the people. Pictures are only decoration.
    pub(super) fn load_user_pictures(
        &mut self,
        ask_again: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let token = Self::text(&self.profile_token_input, cx);
        self.load_pictures(token, self.draft_users().to_vec(), ask_again, window, cx);
    }

    /// For the voices on the main page.
    pub(super) fn load_voice_pictures(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(profile) = self.config.profiles.get(&self.selected_profile_id) {
            let (token, users) = (profile.bot_token.clone(), profile.users.clone());
            self.load_pictures(token, users, false, window, cx);
        }
    }

    /// Takes the picture from the disk if it is there. An old one is shown but asked for again.
    fn is_picture_known(&mut self, id: &str) -> bool {
        if self.people.pictures.contains_key(id) {
            return true;
        }
        let cached = self.cache_folder.as_ref().and_then(|folder| {
            let key = directory_cache::user_key(id);
            directory_cache::read::<Member>(folder, &key, directory_cache::USERS_STAY_FRESH)
        });
        cached.is_some_and(|cached| {
            self.people.keep_pictures(&mut [cached.answer]);
            cached.is_fresh
        })
    }

    fn load_pictures(
        &mut self,
        token: String,
        users: Vec<UserEntry>,
        ask_again: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let missing: Vec<_> = users
            .into_iter()
            .map(|user| user.id)
            .filter(|id| ask_again || !self.is_picture_known(id))
            .collect();
        if token.is_empty() || missing.is_empty() {
            return;
        }
        let users = self.directory.users;
        let answer = in_background(move || users(&token, &missing));
        self.people.load_pictures = cx.spawn_in(window, async move |view, cx| {
            if let Ok(Ok(mut members)) = answer.recv().await {
                let _ = view.update(cx, |view, cx| {
                    if let Some(folder) = &view.cache_folder {
                        for member in &members {
                            let key = directory_cache::user_key(&member.id);
                            directory_cache::write(folder, &key, member);
                        }
                    }
                    view.people.keep_pictures(&mut members);
                    cx.notify();
                });
            }
        });
    }

    pub fn open_person_picker(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.people.is_open = true;
        self.show_people(window, cx);
    }

    /// The list, without a chosen person.
    fn show_people(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.people.chosen = None;
        self.new_user_id_input.update(cx, |state, cx| {
            state.set_value("", window, cx);
            state.focus(window, cx);
        });
        self.search_members(window, cx);
    }

    fn close_person_picker(&mut self, cx: &mut Context<Self>) {
        self.people.is_open = false;
        self.people.chosen = None;
        self.people.problem = None;
        self.people.search = Task::ready(());
        cx.notify();
    }

    /// Searches while the user is typing, but not for every single letter.
    pub fn search_members(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let query = Self::text(&self.new_user_id_input, cx);
        let token = Self::text(&self.profile_token_input, cx);
        let server = Self::text(&self.profile_guild_input, cx);
        let is_id = config_file::is_valid_discord_id(&query);
        self.people.problem = None;
        self.people.searching = false;
        self.people.search = Task::ready(());
        cx.notify();
        if is_id && token.is_empty() {
            return self.choose_unknown(query, t("Enter the bot token first."), window, cx);
        }
        if let Some(everybody) = &self.people.everybody
            && !is_id
            && (query.is_empty() || everybody.len() < MAX_LISTED)
        {
            self.people.found = matching_members(everybody, &query);
            return;
        }
        let missing = if token.is_empty() {
            Some(t("Enter the bot token first."))
        } else if server.is_empty() && !is_id {
            Some(t("Choose a voice channel first. An ID works without it."))
        } else {
            None
        };
        if let Some(missing) = missing {
            self.people.found.clear();
            self.people.problem = Some(missing.to_string());
            return;
        }
        self.people.searching = true;
        let members = self.directory.members;
        self.people.search = cx.spawn_in(window, async move |view, cx| {
            if !query.is_empty() && !is_id {
                cx.background_executor().timer(SEARCH_DELAY).await;
            }
            let asked = query.clone();
            let answer = in_background(move || members(&token, &server, &asked));
            let Ok(answer) = answer.recv().await else {
                return;
            };
            let _ = view.update_in(cx, |view, window, cx| {
                view.people.searching = false;
                cx.notify();
                let mut answer = match answer {
                    Ok(answer) => answer,
                    Err(error) if is_id => {
                        return view.choose_unknown(query, &format!("{error:#}"), window, cx);
                    }
                    Err(error) => {
                        view.people.found.clear();
                        view.people.problem = Some(format!("{error:#}"));
                        return;
                    }
                };
                view.people.keep_pictures(&mut answer.members);
                if is_id {
                    match answer.members.pop() {
                        Some(member) => view.choose_member(member, window, cx),
                        None => {
                            let text = t("Nobody on Discord has this ID.");
                            view.people.problem = Some(text.to_string());
                        }
                    }
                    return;
                }
                if query.is_empty() {
                    view.people.may_list = answer.may_list;
                    view.people.everybody = answer.may_list.then(|| answer.members.clone());
                }
                view.people.found = answer.members;
            });
        });
    }

    /// Discord could not be asked, but the ID itself is enough for the bridge.
    fn choose_unknown(
        &mut self,
        id: String,
        problem: &str,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let member = Member {
            id,
            name: String::new(),
            username: String::new(),
            bot: false,
            suggested_name: String::new(),
            on_server: false,
            icon: None,
        };
        self.choose_member(member, window, cx);
        if self.people.chosen.is_some() {
            self.people.problem = Some(problem.to_string());
        }
    }

    /// Shows who would be added. The name can still be changed.
    pub(super) fn choose_member(
        &mut self,
        member: Member,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        cx.notify();
        if self.draft_users().iter().any(|user| user.id == member.id) {
            self.people.problem = Some(t("This user ID is already listed.").to_string());
            return;
        }
        self.people.problem = None;
        let name = member.suggested_name.clone();
        self.new_user_name_input.update(cx, |state, cx| {
            state.set_value(name, window, cx);
            state.focus(window, cx);
        });
        self.people.chosen = Some(member);
    }

    pub(super) fn add_chosen_person(&mut self, _: &mut Window, cx: &mut Context<Self>) {
        let Some(id) = self.people.chosen.as_ref().map(|member| member.id.clone()) else {
            return;
        };
        cx.notify();
        let name = Self::text(&self.new_user_name_input, cx);
        if !name.is_empty() && !is_speaker_name(&name) {
            self.people.problem = Some(invalid_name());
            return;
        }
        if let Some(profile) = self.draft_config.profiles.get_mut(&self.draft_profile_id) {
            profile.users.push(UserEntry {
                id,
                name: (!name.is_empty()).then_some(name),
                may_assign_work: false,
                disabled: false,
            });
        }
        self.close_person_picker(cx);
    }

    /// The cards of all allowed people and the button for another one.
    pub(super) fn render_people(&self, cx: &mut Context<Self>) -> Div {
        let users = self.draft_users();
        let cards = users
            .iter()
            .enumerate()
            .map(|(index, user)| self.render_user(index, user, cx));
        v_flex()
            .gap_2()
            .children(cards.collect::<Vec<_>>())
            .when(!users.is_empty(), |people| {
                people.child(
                    div()
                        .text_xs()
                        .text_color(cx.theme().muted_foreground)
                        .child(t(
                            "DM tasks: Claude may treat direct messages from this person to the bot as tasks and answer them. Otherwise it only reads them. Calls are not affected.",
                        )),
                )
            })
            .child(
                Button::new("add-user")
                    .small()
                    .icon(Icon::empty().path(PLUS))
                    .label(t("Add person"))
                    .on_click(cx.listener(|view, _, window, cx| {
                        view.open_person_picker(window, cx);
                    })),
            )
    }

    fn render_user(&self, index: usize, user: &UserEntry, cx: &mut Context<Self>) -> Div {
        let name = user.name.as_deref().unwrap_or_else(|| t("Unnamed"));
        h_flex()
            .gap_2()
            .px_2()
            .py_1p5()
            .rounded_md()
            .bg(cx.theme().muted.opacity(0.35))
            .child(
                Switch::new(("user-enabled", index))
                    .small()
                    .checked(!user.disabled)
                    .tooltip(t(
                        "Switched off, this person stays in the list but counts as not listed: no voice and no direct message is passed on.",
                    ))
                    .on_click(cx.listener(move |view, is_on: &bool, _, cx| {
                        let id = &view.draft_profile_id;
                        if let Some(profile) = view.draft_config.profiles.get_mut(id)
                            && let Some(entry) = profile.users.get_mut(index)
                        {
                            entry.disabled = !is_on;
                            cx.notify();
                        }
                    })),
            )
            .child(
                div()
                    .when(user.disabled, |badge| badge.opacity(0.4))
                    .child(self.person_badge(&user.id, name, 32., cx)),
            )
            .child(
                v_flex()
                    .when(user.disabled, |text| text.opacity(0.5))
                    .flex_1()
                    .min_w_0()
                    .items_start()
                    .child(self.render_name(
                        ("user-name", index),
                        name.to_string(),
                        EditedName::User(user.id.clone()),
                        cx,
                    ))
                    .child(
                        div()
                            .px_1()
                            .text_xs()
                            .text_color(cx.theme().muted_foreground)
                            .truncate()
                            .child(user.id.clone()),
                    ),
            )
            .child(
                Switch::new(("user-dm", index))
                    .small()
                    .checked(user.may_assign_work && !user.disabled)
                    .disabled(user.disabled)
                    .label(t("DM tasks"))
                    .tooltip(t(
                        "On: Claude may work on what this person writes to the bot and answer. Publishing, deleting and the like still need your confirmation. Off: the messages are only information.",
                    ))
                    .on_click(cx.listener(move |view, is_on: &bool, _, cx| {
                        let id = &view.draft_profile_id;
                        if let Some(profile) = view.draft_config.profiles.get_mut(id)
                            && let Some(entry) = profile.users.get_mut(index)
                        {
                            entry.may_assign_work = *is_on;
                            cx.notify();
                        }
                    })),
            )
            .child(
                Button::new(("remove-user", index))
                    .ghost()
                    .small()
                    .icon(Icon::empty().path(TRASH))
                    .on_click(cx.listener(move |view, _, _, cx| {
                        let id = &view.draft_profile_id;
                        if let Some(profile) = view.draft_config.profiles.get_mut(id)
                            && index < profile.users.len()
                        {
                            profile.users.remove(index);
                            cx.notify();
                        }
                    })),
            )
    }

    fn person_badge(&self, id: &str, name: &str, size: f32, cx: &App) -> AnyElement {
        let picture = self.people.pictures.get(id);
        badge(picture, name, size, true, cx)
    }

    /// Covers the settings. Nothing when it is closed.
    pub(super) fn render_person_picker(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        if !self.people.is_open {
            return None;
        }
        let problem = self.people.problem.clone().map(|problem| {
            let color = cx.theme().danger;
            div().text_xs().text_color(color).child(problem)
        });
        let (title, content) = match &self.people.chosen {
            Some(member) => (
                t("Add this person?"),
                self.render_chosen_person(member, cx).children(problem),
            ),
            None => (
                t("Choose a person"),
                v_flex()
                    .flex_1()
                    .min_h_0()
                    .gap_3()
                    .child(Input::new(&self.new_user_id_input).small())
                    .children(problem)
                    .child(self.render_found_people(cx)),
            ),
        };
        let close = Self::close_person_picker;
        Some(self.render_overlay("person-picker", title, None, close, content, cx))
    }

    fn render_found_people(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let people = &self.people;
        let muted = cx.theme().muted_foreground;
        let hover = cx.theme().muted;
        let is_empty = Self::text(&self.new_user_id_input, cx).is_empty();
        let hint = if people.problem.is_some() {
            None
        } else if people.searching {
            Some(t("Searching …"))
        } else if !people.may_list && is_empty {
            Some(t(
                "Type a name or paste an ID. To see everybody here, switch on “Server Members Intent” for the bot in the Discord Developer Portal.",
            ))
        } else if people.found.is_empty() {
            Some(t("Nobody found."))
        } else if people.found.len() > MAX_SHOWN {
            Some(t("There are more people. Type a name to find them."))
        } else {
            None
        };
        let rows = people.found.iter().take(MAX_SHOWN).enumerate();
        let rows = rows.map(|(index, member)| {
            let is_listed = self.draft_users().iter().any(|user| user.id == member.id);
            let detail = if is_listed {
                t("Already added").to_string()
            } else {
                username(member)
            };
            let row = h_flex()
                .id(("member", index))
                .test_support()
                .flex_none()
                .gap_2()
                .px_2()
                .py_1p5()
                .rounded_md()
                .child(self.person_badge(&member.id, &member.name, 28., cx))
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .truncate()
                        .child(member.name.clone()),
                )
                .child(div().flex_none().text_xs().text_color(muted).child(detail));
            if is_listed {
                return row.opacity(0.6).into_any_element();
            }
            let member = member.clone();
            row.cursor_pointer()
                .hover(move |style| style.bg(hover))
                .on_click(cx.listener(move |view, _, window, cx| {
                    view.choose_member(member.clone(), window, cx);
                }))
                .into_any_element()
        });
        let rows: Vec<_> = rows.collect();
        v_flex()
            .id("people")
            .flex_1()
            .min_h_0()
            .gap_0p5()
            .overflow_y_scroll()
            .children(rows)
            .when_some(hint, |list, hint| {
                list.child(div().p_2().text_xs().text_color(muted).child(hint))
            })
    }

    fn render_chosen_person(&self, member: &Member, cx: &mut Context<Self>) -> Div {
        let muted = cx.theme().muted_foreground;
        let is_known = !member.username.is_empty();
        let name = if is_known {
            member.name.clone()
        } else {
            t("Unknown person").to_string()
        };
        let has_server = !Self::text(&self.profile_guild_input, cx).is_empty();
        let detail = |text: String| div().text_xs().text_color(muted).truncate().child(text);
        v_flex()
            .gap_3()
            .child(
                h_flex()
                    .gap_3()
                    .p_3()
                    .rounded_md()
                    .border_1()
                    .border_color(cx.theme().border)
                    .child(self.person_badge(&member.id, &name, 48., cx))
                    .child(
                        v_flex()
                            .flex_1()
                            .min_w_0()
                            .child(div().truncate().child(name))
                            .when(is_known, |text| text.child(detail(username(member))))
                            .child(detail(format!("{}: {}", t("Discord ID"), member.id))),
                    ),
            )
            .when(is_known && has_server && !member.on_server, |content| {
                let text = t("This person is not on the chosen server yet.");
                content.child(div().text_xs().text_color(muted).child(text))
            })
            .child(profile_field(
                t("Name"),
                Input::new(&self.new_user_name_input).small(),
                cx,
            ))
            .child(
                h_flex()
                    .justify_end()
                    .gap_2()
                    .child(
                        Button::new("back-to-people")
                            .ghost()
                            .small()
                            .label(t("Back"))
                            .on_click(cx.listener(|view, _, window, cx| {
                                view.show_people(window, cx);
                            })),
                    )
                    .child(
                        Button::new("add-chosen")
                            .primary()
                            .small()
                            .icon(Icon::empty().path(PLUS))
                            .label(t("Add"))
                            .on_click(cx.listener(|view, _, window, cx| {
                                view.add_chosen_person(window, cx);
                            })),
                    ),
            )
    }
}

fn username(member: &Member) -> String {
    if member.bot {
        format!("{} · Bot", member.username)
    } else {
        member.username.clone()
    }
}

fn matching_members(members: &[Member], query: &str) -> Vec<Member> {
    let query = query.to_lowercase();
    let matches = |name: &str| name.to_lowercase().contains(&query);
    let found = members
        .iter()
        .filter(|member| matches(&member.name) || matches(&member.username));
    found.cloned().collect()
}

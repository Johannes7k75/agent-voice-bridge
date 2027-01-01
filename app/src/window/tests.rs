use super::*;
use gpui_kit::test::TestWindowExt as _;
use gpui_kit::{AnyWindowHandle, Entity, TestAppContext};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

pub(super) fn start_stand_in(
    _: Option<&str>,
    _: Option<&str>,
) -> Result<(BridgeProcess, Receiver<Update>)> {
    let mut command = crate::bridge_process::shell();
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

fn start_nothing(_: Option<&str>, _: Option<&str>) -> Result<(BridgeProcess, Receiver<Update>)> {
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

#[cfg(target_os = "linux")]
static CAPTURED_APP: std::sync::Mutex<Option<Option<String>>> = std::sync::Mutex::new(None);

#[cfg(target_os = "linux")]
fn start_capturing(
    target_app: Option<&str>,
    profile_id: Option<&str>,
) -> Result<(BridgeProcess, Receiver<Update>)> {
    *CAPTURED_APP.lock().unwrap() = Some(target_app.map(str::to_string));
    start_stand_in(target_app, profile_id)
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

pub(super) async fn wait_for(view: &Entity<BridgeWindow>, status: Status, cx: &mut TestAppContext) {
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
fn start_group(_: Option<&str>, _: Option<&str>) -> Result<(BridgeProcess, Receiver<Update>)> {
    let mut command = crate::bridge_process::shell();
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

#[cfg(target_os = "linux")]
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
    view.update(cx, |view, _| {
        view.selection = BarItem::App("firefox".into())
    });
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

#[cfg(target_os = "linux")]
#[gpui_kit::test]
async fn selecting_an_active_app_passes_its_id_and_refresh_loads_entries(cx: &mut TestAppContext) {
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

#[cfg(target_os = "linux")]
fn click_mode(window: AnyWindowHandle, index: usize, cx: &mut TestAppContext) {
    window
        .update(cx, |_, window, cx| {
            window.render_frame(cx);
            window.within("mode").click(index, cx);
        })
        .unwrap();
    cx.run_until_parked();
}

#[cfg(target_os = "linux")]
fn offers_restart(window: AnyWindowHandle, cx: &mut TestAppContext) -> bool {
    window
        .update(cx, |_, window, cx| {
            window.render_frame(cx);
            window.try_find("restart").is_some()
        })
        .unwrap()
}

#[cfg(target_os = "linux")]
#[gpui_kit::test]
async fn another_mode_only_starts_with_the_restart_button(cx: &mut TestAppContext) {
    let (window, view) = open_window(start_stand_in, cx).await;
    let chatgpt = BarItem::App("chatgpt".into());
    let claude = BarItem::App("claude-desktop".into());
    view.update(cx, |view, _| {
        let apps = &mut view.config.mappings.apps;
        apps.insert("chatgpt".into(), ProfileOverride::default());
        apps.insert("claude-desktop".into(), ProfileOverride::default());
        view.selection = chatgpt.clone();
    });
    let connected = Status::Running(Phase::Connected);
    click_button(window, cx);
    wait_for(&view, connected, cx).await;
    assert!(!offers_restart(window, cx));

    click_mode(window, 1, cx);
    assert!(offers_restart(window, cx));
    view.read_with(cx, |view, _| {
        assert_eq!(view.selection, chatgpt);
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
        assert_eq!(view.chosen(), &chatgpt);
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
    view.read_with(cx, |view, _| assert_eq!(view.selection, claude));
    assert!(!offers_restart(window, cx));
}

#[cfg(target_os = "linux")]
#[gpui_kit::test]
async fn stopping_keeps_the_choice_but_starts_nothing(cx: &mut TestAppContext) {
    let (window, view) = open_window(start_stand_in, cx).await;
    let claude = BarItem::App("claude-desktop".into());
    view.update(cx, |view, _| {
        let apps = &mut view.config.mappings.apps;
        apps.insert("chatgpt".into(), ProfileOverride::default());
        apps.insert("claude-desktop".into(), ProfileOverride::default());
        view.selection = BarItem::App("chatgpt".into());
    });
    click_button(window, cx);
    wait_for(&view, Status::Running(Phase::Connected), cx).await;
    click_mode(window, 1, cx);
    click_button(window, cx);
    wait_for(&view, Status::Ended { success: true }, cx).await;
    cx.run_until_parked();
    view.read_with(cx, |view, _| {
        assert_eq!(view.selection, claude);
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
                assert_eq!(view.draft_config.mappings, ProfileSettings::default());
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
    let name = |view: &BridgeWindow| {
        view.draft_config.mappings.apps["claude-desktop"]
            .name
            .clone()
    };
    window
        .update(cx, |_, window, cx| {
            view.update(cx, |view, _| {
                view.draft_config
                    .mappings
                    .apps
                    .insert("claude-desktop".into(), ProfileOverride::default());
                view.settings_tab = SettingsTab::Mappings;
            });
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
                assert_eq!(view.draft_config.mappings, ProfileSettings::default());
            });
        })
        .unwrap();
}

#[cfg(target_os = "linux")]
#[gpui_kit::test]
async fn changing_the_bar_saves_it_and_leaves_the_rest_of_the_file(cx: &mut TestAppContext) {
    let path = std::env::temp_dir().join(format!("bar-editor-{}.toml", std::process::id()));
    let mut config = AppConfig {
        language: Some("en".into()),
        ..AppConfig::default()
    };
    config
        .mappings
        .apps
        .insert("chatgpt".into(), ProfileOverride::default());
    config
        .mappings
        .apps
        .insert("claude-desktop".into(), ProfileOverride::default());
    let chatgpt = BarItem::App("chatgpt".into());
    let claude = BarItem::App("claude-desktop".into());
    let (_, view) = open_window(start_stand_in, cx).await;
    config_file::save_to(&path, &config).unwrap();
    view.update(cx, |view, cx| {
        view.config_path = Some(path.clone());
        // Somebody has edited the file since the window read it.
        config.close_to_tray = true;
        config_file::save_to(&path, &config).unwrap();
        view.change_bar(|config| mode_bar::shift(config, &chatgpt, true), cx);
        assert_eq!(view.settings_error, None);
    });
    let (_, saved) = config_file::read(&path).unwrap().unwrap();
    assert_eq!(mode_bar::items(&saved)[0], claude);
    assert!(saved.close_to_tray && saved.language.as_deref() == Some("en"));

    std::fs::write(&path, "not = [valid").unwrap();
    view.update(cx, |view, cx| {
        view.change_bar(|config| mode_bar::shift(config, &chatgpt, true), cx);
        assert!(view.settings_error.is_some());
    });
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "not = [valid");
    std::fs::remove_file(path).unwrap();
}

#[cfg(target_os = "linux")]
#[gpui_kit::test]
async fn bar_rows_move_by_dragging_and_with_the_arrows(cx: &mut TestAppContext) {
    let (window, view) = open_window_with_apps(start_stand_in, sample_apps, cx).await;
    let [chatgpt, claude, manual] = [
        BarItem::App("chatgpt".into()),
        BarItem::App("claude-desktop".into()),
        BarItem::Manual,
    ];
    view.update(cx, |view, _| {
        let apps = &mut view.config.mappings.apps;
        apps.insert("chatgpt".into(), ProfileOverride::default());
        apps.insert("claude-desktop".into(), ProfileOverride::default());
    });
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
    expect([&claude, &manual, &chatgpt], cx);
    drag(2, 1, cx);
    expect([&claude, &chatgpt, &manual], cx);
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
    expect([&claude, &chatgpt, &manual], cx);
    act(&|window, cx| window.click(("bar-up", 1usize), cx), cx);
    expect([&chatgpt, &claude, &manual], cx);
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
            assert!(!has_button(window, cx), "no app is chosen");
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

#[cfg(target_os = "linux")]
#[gpui_kit::test]
async fn cancel_brings_the_bar_back_as_it_was(cx: &mut TestAppContext) {
    let path = std::env::temp_dir().join(format!("bar-cancel-{}.toml", std::process::id()));
    let before = vec![
        "manual".to_string(),
        "app:claude-desktop".into(),
        "app:chatgpt".into(),
    ];
    let claude = BarItem::App("claude-desktop".into());
    let mut config = AppConfig {
        mode_bar: Some(before.clone()),
        ..AppConfig::default()
    };
    config
        .mappings
        .apps
        .insert("claude-desktop".into(), ProfileOverride::default());
    config
        .mappings
        .apps
        .insert("chatgpt".into(), ProfileOverride::default());
    config_file::save_to(&path, &config).unwrap();
    let (window, view) = open_window(start_stand_in, cx).await;
    view.update(cx, |view, _| {
        view.config_path = Some(path.clone());
        view.config = config;
        view.selection = claude.clone();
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
        assert_eq!(view.selection, claude);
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

#[cfg(target_os = "linux")]
#[gpui_kit::test]
async fn a_chosen_app_appears_in_the_bar_and_starts_directly(cx: &mut TestAppContext) {
    static STARTED: std::sync::Mutex<Option<Option<String>>> = std::sync::Mutex::new(None);
    fn start(
        app: Option<&str>,
        profile: Option<&str>,
    ) -> Result<(BridgeProcess, Receiver<Update>)> {
        *STARTED.lock().unwrap() = Some(app.map(str::to_string));
        start_stand_in(app, profile)
    }
    let claude = BarItem::App("claude-desktop".into());
    let (window, view) = open_window_with_apps(start, sample_apps, cx).await;
    window
        .update(cx, |_, window, cx| {
            view.update(cx, |view, _| {
                let apps = &mut view.config.mappings.apps;
                apps.insert("chatgpt".into(), ProfileOverride::default());
                apps.insert("claude-desktop".into(), ProfileOverride::default());
                apps.insert("some-player".into(), ProfileOverride::default());
                view.selection = claude.clone();
            });
            for id in [
                gpui_kit::ElementId::from("edit-bar"),
                ("bar-item", 0usize).into(), // ChatGPT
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
        let expected = [claude.clone(), app.clone(), BarItem::Manual];
        assert_eq!(mode_bar::items(&view.config), expected);
    });

    click_mode(window, 1, cx);
    view.read_with(cx, |view, _| assert_eq!(view.selection, app));
    click_button(window, cx);
    wait_for(&view, Status::Running(Phase::Connected), cx).await;
    let started = STARTED.lock().unwrap().clone();
    assert_eq!(started, Some(Some("some-player".into())));

    // Hidden during the call, it stays visible until the call has ended.
    view.update(cx, |view, _| {
        mode_bar::set_shown(&mut view.config, &app, false);
        view.keep_selection();
        assert_eq!(view.selection, app);
    });
    click_button(window, cx);
    wait_for(&view, Status::Ended { success: true }, cx).await;
    view.read_with(cx, |view, _| assert_eq!(view.selection, claude));
}

#[gpui_kit::test]
async fn a_click_on_the_name_of_an_app_edits_its_nickname(cx: &mut TestAppContext) {
    let (window, view) = open_settings_with_token("token", cx).await;
    window
        .update(cx, |_, window, cx| {
            view.update(cx, |view, _| {
                view.draft_config.mappings.apps.insert(
                    "claude-desktop".into(),
                    ProfileOverride::normalized("Claude", "", false),
                );
                view.settings_tab = SettingsTab::Mappings;
            });
            window.render_frame(cx);
            window.click(("mapping-name", 0usize), cx);
            view.update(cx, |view, cx| {
                assert_eq!(view.name_input.read(cx).value(), "Claude");
                assert!(view.finish_name(cx));
                let claude = &view.draft_config.mappings.apps["claude-desktop"];
                assert_eq!(claude.name.as_deref(), Some("Claude"), "unchanged");

                let key = mappings::MappingKey::App("claude-desktop".into());
                view.edit_name(EditedName::Mapping(key.clone()), window, cx);
                view.name_input
                    .update(cx, |s, cx| s.set_value("Clawd", window, cx));
                assert!(view.finish_name(cx));
                view.set_avatar(&key, std::path::Path::new("/not/there.png"), cx);
                assert!(view.settings_error.is_some());
                let claude = &view.draft_config.mappings.apps["claude-desktop"];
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

#[cfg(target_os = "linux")]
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
                view.start_for_other_program(BarItem::Manual, input_end, cx);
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

#[gpui_kit::test]
async fn windows_capabilities_hide_linux_only_controls_and_show_device_hint(
    cx: &mut TestAppContext,
) {
    static WINDOWS_FAKE: platform::FakePlatform = platform::FakePlatform::windows();
    let (window, view) = open_window(start_stand_in, cx).await;
    window
        .update(cx, |_, window, cx| {
            view.update(cx, |view, cx| {
                view.platform = &WINDOWS_FAKE;
                view.config
                    .mappings
                    .apps
                    .insert("firefox".into(), ProfileOverride::default());
                view.selection = BarItem::Manual;
                view.own_devices = true;
                cx.notify();
            });
            window.render_frame(cx);
            assert!(window.try_find("edit-bar").is_none());
            assert!(window.try_find("app-choice").is_none());
            assert!(window.try_find("active-summary").is_some());

            view.update(cx, |view, cx| {
                view.open_settings(window, cx);
                view.settings_tab = SettingsTab::Profiles;
                view.own_devices = true;
            });
            window.render_frame(cx);
            assert!(window.try_find("device-numbers-hint").is_some());

            view.update(cx, |view, cx| {
                view.settings_tab = SettingsTab::General;
                cx.notify();
            });
            window.render_frame(cx);
            assert!(window.try_find("autostart-card").is_none());
            assert!(window.try_find("tray-card").is_none());
            assert!(window.try_find("title-bar-hint").is_some());
        })
        .unwrap();
}

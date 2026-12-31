//! Draws the window with example data into PNG files, without opening it on the screen:
//! `cargo run --example screenshot -- FOLDER`

#[cfg(not(target_os = "linux"))]
fn main() {
    eprintln!("Screenshots can only be generated on Linux.");
}

#[cfg(target_os = "linux")]
fn main() -> anyhow::Result<()> {
    screenshot::run()
}

#[cfg(target_os = "linux")]
mod screenshot {
    use anyhow::{Context as _, Result};
    use dot_voice_bridge_app::active_apps::ActiveApp;
    use dot_voice_bridge_app::assets::AppAssets;
    use dot_voice_bridge_app::bridge_event::{BridgeEvent, Voice, parse_line};
    use dot_voice_bridge_app::bridge_process::Update;
    use dot_voice_bridge_app::config_file::{AppConfig, UserEntry};
    use dot_voice_bridge_app::discord_directory::{
        Channel, ChannelKind, Directory, FoundMembers, Member, Server,
    };
    use dot_voice_bridge_app::i18n::t;
    use dot_voice_bridge_app::mode_bar::BarItem;
    use dot_voice_bridge_app::profile_settings::ProfileOverride;
    use dot_voice_bridge_app::session::Session;
    use dot_voice_bridge_app::window::{BridgeWindow, SettingsTab};
    use gpui_kit::component::{Theme, ThemeMode};
    use gpui_kit::prelude::*;
    use gpui_kit::test::TestWindowExt as _;
    use gpui_kit::{
        AnyWindowHandle, Bounds, Entity, HeadlessAppContext, Pixels, Size, WindowBounds,
        WindowOptions, platform, px, size,
    };
    use std::cell::RefCell;
    use std::path::PathBuf;
    use std::rc::Rc;
    use std::sync::Arc;
    use std::time::{Duration, Instant};

    type OpenedWindow = (AnyWindowHandle, Entity<BridgeWindow>);

    const CONNECTED: &[&str] = &[
        r#"{"type":"check","check":"consent","text":""}"#,
        r#"{"type":"phase","phase":"waiting","text":"Waiting for a call"}"#,
        r#"{"type":"phase","phase":"connecting","text":"Connecting to Discord …"}"#,
        r#"{"type":"check","check":"routes","text":""}"#,
        r#"{"type":"phase","phase":"connected","text":"Connected"}"#,
        r#"{"type":"voices","assistant":{"name":"Assistant","level":0.08,"speaking":false},"participants":[{"name":"Anna","level":0.71,"speaking":true},{"name":"Ben","level":0.22,"speaking":false}]}"#,
    ];
    const FAILED: &str = r#"{"type":"message","level":"error","text":"Unapproved participant in the voice channel. Audio stopped."}"#;

    pub fn run() -> Result<()> {
        let folder = PathBuf::from(
            std::env::args()
                .nth(1)
                .context("Destination folder missing")?,
        );
        std::fs::create_dir_all(&folder)?;
        let usual = size(px(500.), px(795.));
        let smallest = size(px(420.), px(625.));
        let claude = BarItem::App("claude-desktop".into());
        for (name, theme, window_mode, size, session) in [
            (
                "ready",
                ThemeMode::Dark,
                claude.clone(),
                usual,
                Session::default(),
            ),
            (
                "connected",
                ThemeMode::Dark,
                claude.clone(),
                usual,
                connected(),
            ),
            ("muted", ThemeMode::Dark, claude.clone(), usual, muted()),
            ("failed", ThemeMode::Light, claude.clone(), usual, failed()),
            (
                "crowded",
                ThemeMode::Light,
                claude.clone(),
                smallest,
                crowded(),
            ),
            (
                "crowded-usual",
                ThemeMode::Light,
                claude.clone(),
                usual,
                crowded(),
            ),
            (
                "manual",
                ThemeMode::Dark,
                BarItem::Manual,
                usual,
                Session::default(),
            ),
        ] {
            draw(theme, window_mode, size, session, None, None, &[])?
                .save(folder.join(name).with_extension("png"))?;
        }
        for (name, mode, choice) in [
            ("restart", claude.clone(), 1),
            ("restart-manual", claude.clone(), 2),
            ("app-list", BarItem::Manual, 2),
        ] {
            draw(
                ThemeMode::Dark,
                mode,
                smallest,
                if name == "app-list" {
                    Session::default()
                } else {
                    connected()
                },
                None,
                Some(choice),
                &[],
            )?
            .save(folder.join(name).with_extension("png"))?;
        }
        for (name, choice) in [("bar", 1), ("bar-end", 3), ("bar-editor", 1)] {
            draw(
                ThemeMode::Dark,
                claude.clone(),
                usual,
                Session::default(),
                None,
                Some(choice),
                if name == "bar-editor" {
                    &["app:claude-desktop", "app:firefox", "manual"]
                } else {
                    &[
                        "app:claude-desktop",
                        "app:firefox",
                        "app:chatgpt",
                        "app:youtube-music",
                        "app:antigravity",
                        "manual",
                    ]
                },
            )?
            .save(folder.join(name).with_extension("png"))?;
        }
        for (name, theme, tab) in [
            ("profiles", ThemeMode::Dark, SettingsTab::Profiles),
            ("own-devices", ThemeMode::Dark, SettingsTab::Profiles),
            ("picker", ThemeMode::Dark, SettingsTab::Profiles),
            ("people", ThemeMode::Dark, SettingsTab::Profiles),
            ("person", ThemeMode::Dark, SettingsTab::Profiles),
            ("no-token", ThemeMode::Dark, SettingsTab::Profiles),
            ("mappings", ThemeMode::Dark, SettingsTab::Mappings),
            ("new-app", ThemeMode::Dark, SettingsTab::Mappings),
            ("general", ThemeMode::Light, SettingsTab::General),
        ] {
            let size = size(
                px(480.),
                px(if matches!(name, "profiles" | "own-devices") {
                    1340.
                } else {
                    640.
                }),
            );
            draw(
                theme,
                claude.clone(),
                size,
                Session::default(),
                Some((tab, name)),
                None,
                &["app:claude-desktop", "app:firefox", "manual"],
            )?
            .save(folder.join(name).with_extension("png"))?;
        }
        Ok(())
    }

    const SERVER: &str = "111111111111111111";
    const CHANNEL: &str = "222222222222222222";

    const DIRECTORY: Directory = Directory {
        servers: |_| {
            let channel = |id: &str, name: &str, category: &str, kind, can_join| Channel {
                id: id.into(),
                name: name.into(),
                kind,
                category: category.into(),
                can_join,
            };
            let voice = ChannelKind::Voice;
            let server = |id: &str, name: &str, channels| Server {
                id: id.into(),
                name: name.into(),
                icon: None,
                channels,
            };
            Ok(vec![
                server(
                    SERVER,
                    "Example server",
                    vec![
                        channel("1", "Lounge", "", voice, true),
                        channel(CHANNEL, "Talk with AI", "Voice channels", voice, true),
                        channel("2", "Team only", "Voice channels", voice, false),
                        channel("3", "Town hall", "Events", ChannelKind::Stage, true),
                    ],
                ),
                server("4", "Friends", vec![]),
            ])
        },
        members: |_, _, query| {
            let found = example_people().into_iter();
            let found = found.filter(|member| query.len() < 17 || member.id == query);
            Ok(FoundMembers {
                members: found.collect(),
                may_list: true,
            })
        },
        users: |_, _| Ok(example_people()),
    };

    fn example_picture() -> Vec<u8> {
        let colors = |x, y| image::Rgba([90, 60 + 2 * x as u8, 120 + 2 * y as u8, 255]);
        let mut bytes = std::io::Cursor::new(Vec::new());
        image::RgbaImage::from_fn(64, 64, colors)
            .write_to(&mut bytes, image::ImageFormat::Png)
            .expect("writing into memory works");
        bytes.into_inner()
    }

    fn example_people() -> Vec<Member> {
        let member = |id: &str, name: &str, username: &str, bot| Member {
            id: id.into(),
            name: name.into(),
            username: username.into(),
            bot,
            suggested_name: name.into(),
            on_server: true,
            icon: (name == "Announcer").then(example_picture),
        };
        vec![
            member("333333333333333333", "Anna", "anna_01", false),
            member("444444444444444444", "Annika", "annika", false),
            member("555555555555555555", "Announcer", "announcer", true),
        ]
    }

    fn example_config() -> AppConfig {
        let mut config = AppConfig::default();
        config.mappings.apps.insert(
            "claude-desktop".into(),
            ProfileOverride::normalized("Claude", "", false),
        );
        config.mappings.apps.insert(
            "chatgpt".into(),
            ProfileOverride::normalized("ChatGPT", "", true),
        );
        config.mappings.apps.insert(
            "firefox".into(),
            ProfileOverride::default().with_bar_name(Some("Browser")),
        );
        if let Some(profile) = config.profiles.get_mut("default") {
            profile.bot_token = "example".into();
            profile.guild_id = SERVER.into();
            profile.channel_id = CHANNEL.into();
            profile.users = vec![UserEntry {
                id: "333333333333333333".into(),
                name: Some("Anna".into()),
                may_assign_work: true,
                disabled: false,
            }];
            profile.users.push(UserEntry {
                id: "444444444444444444".into(),
                name: Some("Ben".into()),
                may_assign_work: false,
                disabled: true,
            });
            let mut second = profile.clone();
            // The first profile is not set up yet.
            profile.bot_token.clear();
            second.label = format!("{} 2", t("profiles.profile"));
            config.profiles.insert("profile-2".into(), second);
        }
        config
    }

    fn connected() -> Session {
        let mut session = Session::default();
        session.start();
        for line in CONNECTED {
            session.apply(Update::Event(event(line)));
        }
        let start = Instant::now();
        for second in 0..12 {
            let speaker = Voice {
                name: ["Anna", t("voices.assistant"), "Ben"][second as usize / 4].into(),
                level: 0.5,
                speaking: true,
                muted: false,
            };
            let time = format!("14:03:{second:02}");
            let now = start + Duration::from_secs(second);
            session.turns.observe(&[speaker], now, &time);
        }
        session
    }

    fn muted() -> Session {
        let mut session = connected();
        session.apply(Update::Event(event(r#"{"type":"muted","muted":true}"#)));
        session.apply(Update::Event(event(
            r#"{"type":"listeners","names":["Nativecast"]}"#,
        )));
        session.voices[0].muted = true;
        session.voices[2].muted = true;
        session
    }

    fn failed() -> Session {
        let mut session = connected();
        session.apply(Update::Event(event(FAILED)));
        session.apply(Update::Ended { success: true });
        session
    }

    /// Many people and a long history in little space.
    fn crowded() -> Session {
        let mut session = connected();
        for _ in 0..20 {
            session.apply(Update::Event(event(FAILED)));
        }
        let voice = |name: &str| Voice {
            name: name.into(),
            level: 0.5,
            speaking: true,
            muted: false,
        };
        session.apply(Update::Event(BridgeEvent::Voices {
            assistant: voice(t("voices.assistant")),
            participants: (1..=9)
                .map(|number| voice(&format!("Participant with a long name {number}")))
                .collect(),
        }));
        session
    }

    fn event(line: &str) -> BridgeEvent {
        let mut event = parse_line(line).expect("example events are complete");
        match &mut event {
            BridgeEvent::Phase { text, .. } | BridgeEvent::Message { text, .. } => {
                let translated = match text.as_str() {
                    "Waiting for a call" => t("state.waiting"),
                    "Connecting to Discord …" => t("bridge.connecting"),
                    "Connected" => t("state.connected"),
                    "Unapproved participant in the voice channel. Audio stopped." => {
                        t("bridge.strangerStoppedAudio")
                    }
                    _ => return event,
                };
                *text = translated.into();
            }
            BridgeEvent::Voices { assistant, .. } => assistant.name = t("voices.assistant").into(),
            _ => {}
        }
        event
    }

    fn example_apps() -> Vec<ActiveApp> {
        vec![
            ActiveApp {
                id: "antigravity".into(),
                name: "Antigravity".into(),
                has_output: true,
                has_input: true,
                running: true,
            },
            ActiveApp {
                id: "firefox".into(),
                name: "Firefox".into(),
                has_output: true,
                has_input: false,
                running: true,
            },
            ActiveApp {
                id: "discord".into(),
                name: "Chromium".into(),
                has_output: true,
                has_input: true,
                running: true,
            },
        ]
    }

    /// The answers come from other threads.
    fn wait_for_answers(cx: &mut HeadlessAppContext) {
        for _ in 0..30 {
            cx.advance_clock(Duration::from_millis(40));
            cx.run_until_parked();
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    fn draw(
        theme: ThemeMode,
        window_mode: BarItem,
        size: Size<Pixels>,
        session: Session,
        settings: Option<(SettingsTab, &str)>,
        chosen_mode: Option<usize>,
        bar: &[&str],
    ) -> Result<image::RgbaImage> {
        let mut cx = HeadlessAppContext::with_platform(
            platform::current_platform(true).text_system(),
            Arc::new(AppAssets),
            platform::current_headless_renderer,
        );
        let opened: Rc<RefCell<Option<OpenedWindow>>> = Rc::default();
        cx.update(|cx| {
            gpui_kit::init(cx);
            let options = WindowOptions {
                window_bounds: Some(WindowBounds::Windowed(Bounds {
                    origin: Default::default(),
                    size,
                })),
                focus: false,
                show: false,
                ..Default::default()
            };
            fn start_nothing(
                _: Option<&str>,
                _: Option<&str>,
            ) -> Result<(
                dot_voice_bridge_app::bridge_process::BridgeProcess,
                async_channel::Receiver<Update>,
            )> {
                anyhow::bail!("Screenshot only")
            }
            let mut config = example_config();
            if !bar.is_empty() {
                config.mode_bar = Some(bar.iter().map(ToString::to_string).collect());
            }
            let window = gpui_kit::open_window(options, cx, move |window, cx| {
                cx.new(|cx| {
                    let mut view = BridgeWindow::with_dependencies(
                        start_nothing,
                        || Ok(example_apps()),
                        None,
                        config,
                        false,
                        window,
                        cx,
                    );
                    view.directory = DIRECTORY;
                    view
                })
            });
            let opened = opened.clone();
            cx.spawn(async move |_| *opened.borrow_mut() = window.await.ok())
                .detach();
        });
        cx.run_until_parked();
        let (window, view) = opened.take().context("Window did not open")?;
        cx.update(|cx| {
            Theme::change(theme, None, cx);
            view.update(cx, |view, _| {
                view.session = session;
                view.selection = window_mode.clone();
                view.edits_bar = bar.len() == 3 && settings.is_none();
            });
        });
        if window_mode == BarItem::Manual {
            cx.update_window(window, |_, window, cx| {
                view.update(cx, |view, cx| {
                    view.set_active_apps(example_apps(), window, cx);
                });
            })?;
        }
        if let Some(index) = chosen_mode {
            cx.update_window(window, |_, window, cx| {
                window.render_frame(cx);
                window.within("mode").click(index, cx);
            })?;
            wait_for_answers(&mut cx);
            if window_mode == BarItem::Manual {
                cx.update_window(window, |_, window, cx| {
                    window.render_frame(cx);
                    window.click("app-choice", cx);
                })?;
            }
        }
        if let Some((tab, name)) = settings {
            cx.update_window(window, |_, window, cx| {
                view.update(cx, |view, cx| {
                    view.settings_tab = tab;
                    view.open_settings(window, cx);
                });
            })?;
            if tab == SettingsTab::Profiles && name != "no-token" {
                cx.update_window(window, |_, window, cx| {
                    window.render_frame(cx);
                    window.click(("draft-profile", 1usize), cx);
                })?;
            }
            wait_for_answers(&mut cx);
            if tab == SettingsTab::Mappings {
                cx.update_window(window, |_, window, cx| {
                    if name == "new-app" {
                        window.render_frame(cx);
                        window.click("new-app", cx);
                        return;
                    }
                    view.update(cx, |view, cx| {
                        view.choose_new_app("antigravity", window, cx)
                    });
                })?;
            }
            cx.update_window(window, |_, window, cx| {
                view.update(cx, |view, cx| match name {
                    "picker" => view.open_channel_picker(window, cx),
                    "people" => view.open_person_picker(window, cx),
                    "person" => {
                        view.open_person_picker(window, cx);
                        view.new_user_id_input.update(cx, |input, cx| {
                            input.set_value("555555555555555555", window, cx);
                        });
                        view.search_members(window, cx);
                    }
                    _ => {}
                });
                if name == "profiles" {
                    window.render_frame(cx);
                    window.click("help-interrupt", cx);
                }
                if name == "own-devices" {
                    window.render_frame(cx);
                    window.within("audio-devices").click(1usize, cx);
                    window.render_frame(cx);
                    window.hover("help-devices", cx);
                }
            })?;
            wait_for_answers(&mut cx);
        }
        // Let the sliding mode indicator settle on the chosen mode before capturing.
        for _ in 0..10 {
            cx.advance_clock(Duration::from_millis(40));
            cx.update_window(window, |_, window, cx| window.render_frame(cx))?;
        }
        cx.capture_screenshot(window)
    }
}

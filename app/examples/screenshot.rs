//! Draws the window with example data into PNG files, without opening it on the screen:
//! `cargo run --example screenshot -- FOLDER`

#[cfg(not(target_os = "linux"))]
fn main() {
    eprintln!("Bilder lassen sich nur unter Linux erzeugen.");
}

#[cfg(target_os = "linux")]
fn main() -> anyhow::Result<()> {
    screenshot::run()
}

#[cfg(target_os = "linux")]
mod screenshot {
    use anyhow::{Context as _, Result};
    use dot_voice_bridge_app::assets::AppAssets;
    use dot_voice_bridge_app::bridge_event::{BridgeEvent, Voice, parse_line};
    use dot_voice_bridge_app::bridge_process::Update;
    use dot_voice_bridge_app::session::Session;
    use dot_voice_bridge_app::window::BridgeWindow;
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
        r#"{"type":"phase","phase":"waiting","text":"Warte höchstens 5 Minuten auf einen eindeutigen Claude-Sprachanruf."}"#,
        r#"{"type":"phase","phase":"connecting","text":"Verbinde mit Discord …"}"#,
        r#"{"type":"check","check":"routes","text":""}"#,
        r#"{"type":"phase","phase":"connected","text":"Verbunden als Claude. Nur freigegebene Teilnehmer werden weitergeleitet."}"#,
        r#"{"type":"voices","assistant":{"name":"Assistent","level":0.08,"speaking":false},"participants":[{"name":"Anna","level":0.71,"speaking":true},{"name":"Ben","level":0.22,"speaking":false}]}"#,
    ];
    const FAILED: &str = r#"{"type":"message","level":"error","text":"Nicht freigegebener Teilnehmer im Sprachkanal. Audio gestoppt."}"#;

    pub fn run() -> Result<()> {
        let folder = PathBuf::from(std::env::args().nth(1).context("Zielordner fehlt")?);
        let usual = size(px(480.), px(640.));
        let smallest = size(px(400.), px(480.));
        for (name, mode, size, session) in [
            ("ready", ThemeMode::Dark, usual, Session::default()),
            ("connected", ThemeMode::Dark, usual, connected()),
            ("muted", ThemeMode::Dark, usual, muted()),
            ("failed", ThemeMode::Light, usual, failed()),
            ("crowded", ThemeMode::Light, smallest, crowded()),
        ] {
            draw(mode, size, session)?.save(folder.join(name).with_extension("png"))?;
        }
        Ok(())
    }

    fn connected() -> Session {
        let mut session = Session::default();
        session.start();
        for line in CONNECTED {
            session.apply(Update::Event(event(line)));
        }
        let speaker = |name: &str| Voice {
            name: name.into(),
            level: 0.5,
            speaking: true,
            muted: false,
        };
        let start = Instant::now();
        for second in 0..12 {
            let name = ["Anna", "Assistent", "Ben"][second as usize / 4];
            let time = format!("14:03:{second:02}");
            session
                .turns
                .observe(&[speaker(name)], start + Duration::from_secs(second), &time);
        }
        session
    }

    fn muted() -> Session {
        let mut session = connected();
        session.apply(Update::Event(event(r#"{"type":"muted","muted":true}"#)));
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
            assistant: voice("Assistent"),
            participants: (1..=9)
                .map(|number| voice(&format!("Teilnehmer mit langem Namen {number}")))
                .collect(),
        }));
        session
    }

    fn event(line: &str) -> BridgeEvent {
        parse_line(line).expect("example events are complete")
    }

    fn draw(mode: ThemeMode, size: Size<Pixels>, session: Session) -> Result<image::RgbaImage> {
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
            let start_nothing = |_| anyhow::bail!("Nur ein Bild");
            let window = gpui_kit::open_window(options, cx, move |window, cx| {
                cx.new(|cx| BridgeWindow::new(start_nothing, window, cx))
            });
            let opened = opened.clone();
            cx.spawn(async move |_| *opened.borrow_mut() = window.await.ok())
                .detach();
        });
        cx.run_until_parked();
        let (window, view) = opened.take().context("Fenster nicht geöffnet")?;
        cx.update(|cx| {
            Theme::change(mode, None, cx);
            view.update(cx, |view, _| view.session = session);
        });
        cx.update_window(window, |_, window, cx| window.render_frame(cx))?;
        cx.capture_screenshot(window)
    }
}

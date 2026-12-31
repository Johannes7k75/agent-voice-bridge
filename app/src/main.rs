// Without this, Windows would open a console next to the window.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use dot_voice_bridge_app::autostart::OpenAs;
use dot_voice_bridge_app::remote::{self, Start};
use dot_voice_bridge_app::single_instance::{self, Instance};
use dot_voice_bridge_app::{assets::AppAssets, window};

fn main() -> anyhow::Result<()> {
    let requested = remote::requested_start(std::env::args().skip(1))?;
    let repeated = match &requested {
        Start::Call(_) => None,
        Start::Open(way) => match single_instance::claim(*way != OpenAs::Tray) {
            Instance::First(repeated) => Some(repeated),
            Instance::Other => return Ok(()),
        },
    };
    gpui_kit::application()
        .with_assets(AppAssets)
        .run(move |cx| window::open(requested, repeated, cx));
    Ok(())
}

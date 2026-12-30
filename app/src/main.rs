// Without this, Windows would open a console next to the window.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use dot_voice_bridge_app::{assets::AppAssets, remote, window};

fn main() -> anyhow::Result<()> {
    let requested = remote::requested_mode(std::env::args().skip(1))?;
    gpui_kit::application()
        .with_assets(AppAssets)
        .run(move |cx| window::open(requested, cx));
    Ok(())
}

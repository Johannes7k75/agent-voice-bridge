//! The icons of the window: those of the components and a few more.

use gpui_kit::assets::{Assets, icon_assets};
use gpui_kit::{AssetSource, Result, SharedString};
use std::borrow::Cow;

pub const MIC_OFF: &str = "icons/mic-off.svg";

icon_assets!(MoreIcons, [MicOff]);

pub struct AppAssets;

impl AssetSource for AppAssets {
    fn load(&self, path: &str) -> Result<Option<Cow<'static, [u8]>>> {
        match MoreIcons.load(path)? {
            Some(icon) => Ok(Some(icon)),
            None => Assets.load(path),
        }
    }

    fn list(&self, path: &str) -> Result<Vec<SharedString>> {
        let mut icons = Assets.list(path)?;
        icons.extend(MoreIcons.list(path)?);
        Ok(icons)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_icon_is_there() {
        for path in [MIC_OFF, "icons/user.svg", "icons/bot.svg"] {
            assert!(AppAssets.load(path).unwrap().is_some(), "{path} is missing");
        }
    }
}

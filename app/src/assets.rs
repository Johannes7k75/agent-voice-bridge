//! The icons of the window: those of the components and a few more.

use gpui_kit::assets::{Assets, icon_assets};
use gpui_kit::{AssetSource, Result, SharedString};
use std::borrow::Cow;

pub const MIC_OFF: &str = "icons/mic-off.svg";
pub const REFRESH_CW: &str = "icons/refresh-cw.svg";
pub const SETTINGS: &str = "icons/settings.svg";
pub const ARROW_UP_RIGHT: &str = "icons/arrow-up-right.svg";
pub const LOCK: &str = "icons/lock.svg";
pub const PODIUM: &str = "icons/podium.svg";
pub const VOLUME_2: &str = "icons/volume-2.svg";
pub const X: &str = "icons/x.svg";
pub const PENCIL: &str = "icons/pencil.svg";
pub const STAR: &str = "icons/star.svg";
pub const UNDO: &str = "icons/undo-2.svg";
pub const TRASH: &str = "icons/trash.svg";
pub const PLUS: &str = "icons/plus.svg";
pub const GRIP: &str = "icons/grip-vertical.svg";
pub const HELP: &str = "icons/circle-question-mark.svg";

icon_assets!(
    MoreIcons,
    [
        MicOff,
        RefreshCw,
        Settings,
        ArrowUpRight,
        Lock,
        Podium,
        Volume2,
        X,
        Pencil,
        Star,
        Undo2,
        Trash,
        Plus,
        GripVertical,
        CircleQuestionMark
    ]
);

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
        for path in [
            MIC_OFF,
            REFRESH_CW,
            SETTINGS,
            ARROW_UP_RIGHT,
            LOCK,
            PODIUM,
            VOLUME_2,
            X,
            "icons/check.svg",
            "icons/chevron-right.svg",
            PENCIL,
            STAR,
            UNDO,
            TRASH,
            PLUS,
            GRIP,
            HELP,
            "icons/user.svg",
            "icons/bot.svg",
        ] {
            assert!(AppAssets.load(path).unwrap().is_some(), "{path} is missing");
        }
    }
}

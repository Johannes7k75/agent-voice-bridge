use crate::i18n::t;
use crate::tray::{Look, TrayMessage, TrayState};
use async_channel::{Receiver, Sender};
use ksni::blocking::TrayMethods as _;
use ksni::menu::StandardItem;
use ksni::{Icon, MenuItem, OfflineReason, ToolTip, Tray};

macro_rules! pictures {
    ($name:literal) => {
        [
            &include_bytes!(concat!("../../../assets/icon/tray-", $name, "-22.png"))[..],
            &include_bytes!(concat!("../../../assets/icon/tray-", $name, "-32.png"))[..],
            &include_bytes!(concat!("../../../assets/icon/tray-", $name, "-44.png"))[..],
            &include_bytes!(concat!("../../../assets/icon/tray-", $name, "-64.png"))[..],
        ]
    };
}

struct Item {
    state: TrayState,
    messages: Sender<TrayMessage>,
}

pub fn run(states: &Receiver<TrayState>, messages: &Sender<TrayMessage>) {
    let _ = messages.try_send(TrayMessage::Shown(true));
    let item = Item {
        state: TrayState::default(),
        messages: messages.clone(),
    };
    // Right after the login, the tray may appear later than this program.
    let Ok(handle) = item.assume_sni_available(true).spawn() else {
        let _ = messages.try_send(TrayMessage::Shown(false));
        return;
    };
    while let Ok(state) = states.recv_blocking() {
        handle.update(|item| item.state = state);
    }
    handle.shutdown().wait();
}

impl Item {
    fn send(&self, message: TrayMessage) {
        let _ = self.messages.try_send(message);
    }

    fn status(&self) -> &'static str {
        match self.state.look {
            Look::Idle => t("tray.notConnected"),
            Look::Connected => t("state.connected"),
            Look::Muted => t("window.mutedNotice"),
        }
    }
}

impl Tray for Item {
    fn id(&self) -> String {
        "dot-voice-bridge".into()
    }

    fn title(&self) -> String {
        crate::window::TITLE.into()
    }

    fn icon_pixmap(&self) -> Vec<Icon> {
        icons(self.state.look)
    }

    fn tool_tip(&self) -> ToolTip {
        ToolTip {
            title: crate::window::TITLE.into(),
            description: self.status().into(),
            ..ToolTip::default()
        }
    }

    fn activate(&mut self, _: i32, _: i32) {
        self.send(TrayMessage::Click);
    }

    fn menu(&self) -> Vec<MenuItem<Self>> {
        let item = |label: &str, enabled: bool, message: TrayMessage| {
            MenuItem::from(StandardItem {
                label: label.into(),
                enabled,
                activate: Box::new(move |item: &mut Self| item.send(message)),
                ..StandardItem::default()
            })
        };
        let window = if self.state.has_window {
            t("tray.closeWindow")
        } else {
            t("tray.openWindow")
        };
        let mute = if self.state.look == Look::Muted {
            t("tray.unmute")
        } else {
            t("common.mute")
        };
        vec![
            item(window, true, TrayMessage::ToggleWindow),
            item(mute, self.state.look != Look::Idle, TrayMessage::ToggleMute),
            MenuItem::Separator,
            item(t("tray.quit"), true, TrayMessage::Quit),
        ]
    }

    fn watcher_online(&self) {
        self.send(TrayMessage::Shown(true));
    }

    fn watcher_offline(&self, _: OfflineReason) -> bool {
        self.send(TrayMessage::Shown(false));
        true
    }
}

fn icons(look: Look) -> Vec<Icon> {
    let pictures = match look {
        Look::Idle => pictures!("idle"),
        Look::Connected => pictures!("connected"),
        Look::Muted => pictures!("muted"),
    };
    pictures.into_iter().filter_map(icon).collect()
}

/// The tray wants the opacity first.
fn icon(png: &[u8]) -> Option<Icon> {
    let mut picture = image::load_from_memory(png).ok()?.into_rgba8();
    for pixel in picture.pixels_mut() {
        pixel.0.rotate_right(1);
    }
    let (width, height) = picture.dimensions();
    Some(Icon {
        width: width.try_into().ok()?,
        height: height.try_into().ok()?,
        data: picture.into_raw(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_state_has_its_own_picture_in_all_sizes() {
        let looks = [Look::Idle, Look::Connected, Look::Muted].map(icons);
        for pictures in &looks {
            assert_eq!(
                pictures.iter().map(|icon| icon.width).collect::<Vec<_>>(),
                [22, 32, 44, 64]
            );
            // The corner is empty, so the opacity comes first and is zero.
            assert!(pictures.iter().all(|icon| icon.data[0] == 0));
        }
        assert_ne!(looks[0][0].data, looks[1][0].data);
        assert_ne!(looks[1][0].data, looks[2][0].data);
    }
}

//! The icon in the system tray. It shows whether voices are passed on, and reports what was clicked.

use async_channel::{Receiver, Sender, unbounded};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Look {
    #[default]
    Idle,
    Connected,
    Muted,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct TrayState {
    pub look: Look,
    pub has_window: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrayMessage {
    Click,
    ToggleWindow,
    ToggleMute,
    Quit,
    /// Whether the desktop shows the icon at all.
    Shown(bool),
}

/// The icon disappears as soon as this is dropped.
pub struct TrayIcon {
    states: Sender<TrayState>,
    last: Option<TrayState>,
}

impl TrayIcon {
    pub fn start() -> (Self, Receiver<TrayMessage>) {
        crate::platform::current().start_tray()
    }

    /// Without a real icon, for tests.
    pub(crate) fn detached() -> (Self, Receiver<TrayState>) {
        let (states, receiver) = unbounded();
        (Self { states, last: None }, receiver)
    }

    /// Sends the next state even if it is the same.
    pub fn forget(&mut self) {
        self.last = None;
    }

    pub fn show(&mut self, state: TrayState) {
        if self.last != Some(state) {
            self.last = Some(state);
            let _ = self.states.try_send(state);
        }
    }
}

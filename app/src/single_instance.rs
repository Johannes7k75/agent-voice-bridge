//! With the tray, the program often runs without a window. Starting it again then shows the window
//! of the running one instead of a second icon.

use async_channel::Receiver;

pub enum Instance {
    /// Receives a message whenever the program is started again.
    First(Receiver<()>),
    Other,
}

/// `show`: whether an already running program opens its window.
pub fn claim(show: bool) -> Instance {
    crate::platform::current().claim_single_instance(show)
}

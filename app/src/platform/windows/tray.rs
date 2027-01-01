use crate::tray::{TrayIcon, TrayMessage};
use async_channel::{Receiver, unbounded};

pub fn start() -> (TrayIcon, Receiver<TrayMessage>) {
    let (icon, _) = TrayIcon::detached();
    (icon, unbounded().1)
}

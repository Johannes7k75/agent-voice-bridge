//! Lets another program, such as the MCP server, open the window for one call:
//! `dot-voice-bridge-app --remote claude`. The call starts at once, its events are repeated on the
//! output, and it stops as soon as the input ends. The window closes together with the call.

use crate::autostart::OpenAs;
use crate::bridge_event::BridgeEvent;
use crate::i18n::t;
use crate::mode::Mode;
use anyhow::{Context as _, Result, bail};
use async_channel::{Receiver, bounded};
use std::io::{Write as _, copy, sink, stdin, stdout};
use std::thread;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Start {
    /// Another program wants this call at once.
    Call(Mode),
    Open(OpenAs),
}

pub fn requested_start(arguments: impl IntoIterator<Item = String>) -> Result<Start> {
    let arguments: Vec<String> = arguments.into_iter().collect();
    let usage = || {
        t(
            "Usage: dot-voice-bridge-app [--remote claude|chatgpt|manual] [--start window|minimized|tray]",
        )
    };
    match arguments.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        [] => Ok(Start::Open(OpenAs::Window)),
        ["--remote", name] => Mode::from_argument(name)
            .map(Start::Call)
            .with_context(|| format!("{}: {name}", t("This mode is not available here"))),
        ["--start", name] => OpenAs::from_argument(name)
            .map(Start::Open)
            .with_context(usage),
        _ => bail!(usage()),
    }
}

/// Receives a message once the other program closes the input or is gone.
pub fn input_end() -> Receiver<()> {
    let (sender, receiver) = bounded(1);
    thread::spawn(move || {
        let _ = copy(&mut stdin(), &mut sink());
        let _ = sender.send_blocking(());
    });
    receiver
}

/// The other program may be gone already, which does not matter here.
pub fn repeat(event: &BridgeEvent) {
    if *event == BridgeEvent::Other {
        return;
    }
    if let Ok(line) = serde_json::to_string(event) {
        let _ = writeln!(stdout().lock(), "{line}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn requested(arguments: &[&str]) -> Result<Start> {
        requested_start(arguments.iter().map(|argument| argument.to_string()))
    }

    #[test]
    fn a_mode_is_started_only_on_request() {
        assert_eq!(requested(&[]).unwrap(), Start::Open(OpenAs::Window));
        assert_eq!(
            requested(&["--remote", "manual"]).unwrap(),
            Start::Call(Mode::Manual)
        );
        assert_eq!(
            requested(&["--start", "tray"]).unwrap(),
            Start::Open(OpenAs::Tray)
        );
        for wrong in [
            &["--remote"][..],
            &["--remote", "x"],
            &["--start", "x"],
            &["claude"],
        ] {
            assert!(requested(wrong).is_err());
        }
    }
}

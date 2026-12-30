//! Lets another program, such as the MCP server, open the window for one call:
//! `dot-voice-bridge-app --remote claude`. The call starts at once, its events are repeated on the
//! output, and it stops as soon as the input ends. The window closes together with the call.

use crate::bridge_event::BridgeEvent;
use crate::mode::Mode;
use anyhow::{Context as _, Result, bail};
use async_channel::{Receiver, bounded};
use std::io::{Write as _, copy, sink, stdin, stdout};
use std::thread;

/// The mode to start at once, or none if the user opened the window.
pub fn requested_mode(arguments: impl IntoIterator<Item = String>) -> Result<Option<Mode>> {
    let arguments: Vec<String> = arguments.into_iter().collect();
    match arguments.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        [] => Ok(None),
        ["--remote", name] => Mode::from_argument(name)
            .map(Some)
            .with_context(|| format!("Diesen Modus gibt es hier nicht: {name}")),
        _ => bail!("Aufruf: dot-voice-bridge-app [--remote claude|chatgpt|manual]"),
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

    fn requested(arguments: &[&str]) -> Result<Option<Mode>> {
        requested_mode(arguments.iter().map(|argument| argument.to_string()))
    }

    #[test]
    fn a_mode_is_started_only_on_request() {
        assert_eq!(requested(&[]).unwrap(), None);
        assert_eq!(
            requested(&["--remote", "manual"]).unwrap(),
            Some(Mode::Manual)
        );
        for wrong in [&["--remote"][..], &["--remote", "x"], &["claude"]] {
            assert!(requested(wrong).is_err());
        }
    }
}

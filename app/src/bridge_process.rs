//! Runs a command of the bridge and passes its events on.

use crate::bridge_event::{BridgeEvent, parse_line, warning};
use crate::i18n::t;
use crate::mode::{Assistant, Mode};
use anyhow::{Context as _, Result};
use async_channel::{Receiver, Sender, unbounded};
use serde_json::json;
use std::io::{BufRead, BufReader, Read, Write as _};
use std::path::Path;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::thread;

#[derive(Debug, Clone, PartialEq)]
pub enum Update {
    Event(BridgeEvent),
    /// The command has ended, including its cleanup.
    Ended {
        success: bool,
    },
}

/// Who is muted.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MuteTarget<'a> {
    /// The assistant hears nobody.
    Everybody,
    /// The assistant does not hear this person.
    Person(&'a str),
    /// Nobody hears the assistant.
    Assistant,
}

/// A running command. It stops as soon as this input is closed, which also happens by itself when
/// the window closes or crashes. It then puts the audio connections back on its own, so it must
/// never be killed.
pub struct BridgeProcess {
    input: Option<ChildStdin>,
}

impl BridgeProcess {
    pub fn start(
        bun: &Path,
        project: &Path,
        mode: Mode,
        assistant: Assistant,
        target_app: Option<&str>,
        profile_id: Option<&str>,
    ) -> Result<(Self, Receiver<Update>)> {
        Self::spawn(command_for(
            bun, project, mode, assistant, target_app, profile_id,
        ))
    }

    pub(crate) fn spawn(mut command: Command) -> Result<(Self, Receiver<Update>)> {
        hide_console(&mut command);
        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .context(t("The bridge could not be started"))?;
        let input = child.stdin.take();
        let (sender, updates) = unbounded();
        thread::spawn(move || follow(child, &sender));
        Ok((Self { input }, updates))
    }

    /// Only the events that follow confirm it.
    pub fn set_muted(&mut self, muted: bool, target: MuteTarget) -> Result<()> {
        let mut request = json!({ "type": "mute", "muted": muted });
        match target {
            MuteTarget::Everybody => {}
            MuteTarget::Person(name) => request["name"] = name.into(),
            MuteTarget::Assistant => request["target"] = "assistant".into(),
        }
        let input = self
            .input
            .as_mut()
            .context(t("The bridge is not running"))?;
        writeln!(input, "{request}").context(t("Muting failed"))
    }

    /// Asks the command to stop. It ends after its cleanup.
    pub fn stop(&mut self) {
        self.input = None;
    }
}

/// Builds the command for a mode. Only the manual bridge chooses an assistant and optional active
/// app; the other modes are dedicated to one app already.
fn command_for(
    bun: &Path,
    project: &Path,
    mode: Mode,
    assistant: Assistant,
    target_app: Option<&str>,
    profile_id: Option<&str>,
) -> Command {
    let mut command = Command::new(bun);
    if mode == Mode::Manual
        && let Some(app_id) = target_app
    {
        command
            .arg(project.join("src/commands/app-mode.ts"))
            .arg("--events")
            .arg("--assistant")
            .arg(assistant.argument())
            .arg("--app")
            .arg(app_id);
    } else {
        command.arg(project.join(mode.command())).arg("--events");
        if mode == Mode::Manual {
            command.arg("--assistant").arg(assistant.argument());
        }
    }
    if let Some(profile_id) = profile_id {
        command.arg("--profile").arg(profile_id);
    }
    command.current_dir(project);
    command
}

/// Reads until the command has ended. Nobody may be listening any more, which does not matter.
fn follow(mut child: Child, updates: &Sender<Update>) {
    let errors = child.stderr.take().map(|errors| {
        let updates = updates.clone();
        thread::spawn(move || forward_lines(errors, &updates, |line| Some(warning(line))))
    });
    if let Some(output) = child.stdout.take() {
        forward_lines(output, updates, parse_line);
    }
    if let Some(errors) = errors {
        let _ = errors.join();
    }
    let success = child.wait().is_ok_and(|status| status.success());
    let _ = updates.send_blocking(Update::Ended { success });
}

fn forward_lines(
    source: impl Read,
    updates: &Sender<Update>,
    parse: impl Fn(&str) -> Option<BridgeEvent>,
) {
    let mut lines = BufReader::new(source);
    let mut line = Vec::new();
    while lines
        .read_until(b'\n', &mut line)
        .is_ok_and(|length| length > 0)
    {
        if let Some(event) = parse(&String::from_utf8_lossy(&line)) {
            let _ = updates.send_blocking(Update::Event(event));
        }
        line.clear();
    }
}

/// Windows would otherwise open a black console window next to this one.
#[cfg(windows)]
fn hide_console(command: &mut Command) {
    use std::os::windows::process::CommandExt as _;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    command.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(windows))]
fn hide_console(_: &mut Command) {}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::bridge_event::{Level, Phase};

    fn shell(script: &str) -> (BridgeProcess, Receiver<Update>) {
        let mut command = Command::new("sh");
        command.args(["-c", script]);
        BridgeProcess::spawn(command).unwrap()
    }

    #[test]
    fn events_arrive_and_closing_the_input_ends_the_command_after_its_cleanup() {
        let (mut bridge, updates) = shell(
            r#"echo '{"type":"phase","phase":"waiting","text":"Warte"}'
               cat >/dev/null
               echo '{"type":"phase","phase":"stopped","text":"Aus"}'"#,
        );
        let phase = |phase, text: &str| {
            Update::Event(BridgeEvent::Phase {
                phase,
                text: text.into(),
            })
        };
        assert_eq!(updates.recv_blocking(), Ok(phase(Phase::Waiting, "Warte")));
        bridge.stop();
        assert_eq!(updates.recv_blocking(), Ok(phase(Phase::Stopped, "Aus")));
        assert_eq!(updates.recv_blocking(), Ok(Update::Ended { success: true }));
        assert!(updates.recv_blocking().is_err());
    }

    #[test]
    fn mute_requests_arrive_as_the_bridge_expects_them() {
        let (mut bridge, updates) = shell("sed -u 's/^/> /'");
        bridge.set_muted(true, MuteTarget::Everybody).unwrap();
        bridge.set_muted(false, MuteTarget::Person("Anna")).unwrap();
        bridge.set_muted(true, MuteTarget::Assistant).unwrap();
        for expected in [
            json!({ "type": "mute", "muted": true }),
            json!({ "type": "mute", "muted": false, "name": "Anna" }),
            json!({ "type": "mute", "muted": true, "target": "assistant" }),
        ] {
            let Ok(Update::Event(BridgeEvent::Message { text, .. })) = updates.recv_blocking()
            else {
                panic!("not repeated");
            };
            let request: serde_json::Value = serde_json::from_str(&text[2..]).unwrap();
            assert_eq!(request, expected);
        }
        bridge.stop();
        assert!(bridge.set_muted(true, MuteTarget::Everybody).is_err());
    }

    #[test]
    fn a_crash_is_shown_with_its_reason() {
        let (_bridge, updates) = shell("echo kaputt >&2; exit 3");
        let expected = BridgeEvent::Message {
            level: Level::Warning,
            text: "kaputt".into(),
        };
        assert_eq!(updates.recv_blocking(), Ok(Update::Event(expected)));
        assert_eq!(
            updates.recv_blocking(),
            Ok(Update::Ended { success: false })
        );
    }

    #[test]
    fn a_missing_program_is_an_error() {
        let result = BridgeProcess::spawn(Command::new("/gibt/es/nicht"));
        assert!(result.is_err());
    }

    #[test]
    fn only_the_manual_bridge_passes_the_chosen_assistant_and_app() {
        let bun = Path::new("bun");
        let project = Path::new("/project");
        let args = |mode, assistant, target_app, profile_id| {
            command_for(bun, project, mode, assistant, target_app, profile_id)
                .get_args()
                .map(|arg| arg.to_string_lossy().into_owned())
                .collect::<Vec<_>>()
        };
        assert_eq!(
            args(Mode::Manual, Assistant::Claude, None, None),
            [
                "/project/src/commands/bridge.ts",
                "--events",
                "--assistant",
                "claude"
            ]
        );
        assert_eq!(
            args(Mode::Manual, Assistant::ChatGpt, None, Some("default")),
            [
                "/project/src/commands/bridge.ts",
                "--events",
                "--assistant",
                "chatgpt",
                "--profile",
                "default"
            ]
        );
        assert_eq!(
            args(
                Mode::Manual,
                Assistant::ChatGpt,
                Some("antigravity"),
                Some("main")
            ),
            [
                "/project/src/commands/app-mode.ts",
                "--events",
                "--assistant",
                "chatgpt",
                "--app",
                "antigravity",
                "--profile",
                "main"
            ]
        );
        assert_eq!(
            args(
                Mode::Claude,
                Assistant::Claude,
                Some("antigravity"),
                Some("main")
            ),
            [
                "/project/src/commands/claude-mode.ts",
                "--events",
                "--profile",
                "main"
            ]
        );
        for mode in [Mode::Claude, Mode::ChatGpt] {
            let arguments = args(mode, Assistant::Claude, Some("antigravity"), None);
            assert!(
                !arguments
                    .iter()
                    .any(|arg| arg == "--assistant" || arg == "--app")
            );
        }
    }
}

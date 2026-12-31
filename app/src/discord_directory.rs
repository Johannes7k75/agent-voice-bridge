//! Servers, voice channels and members the bot can see, read by the project's own command.

use crate::i18n::t;
use anyhow::{Context as _, Result};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::io::Write as _;
use std::path::Path;
use std::process::{Command, Stdio};

const MAX_NAME_LENGTH: usize = 24;

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Channel {
    pub id: String,
    pub name: String,
    pub kind: ChannelKind,
    /// Heading above the channel in Discord, or empty.
    pub category: String,
    /// Whether the bot may connect and speak there.
    pub can_join: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ChannelKind {
    Voice,
    Stage,
}

impl Channel {
    pub fn is_usable(&self) -> bool {
        self.kind == ChannelKind::Voice && self.can_join
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct Server {
    pub id: String,
    pub name: String,
    /// A small PNG picture.
    pub icon: Option<Vec<u8>>,
    pub channels: Vec<Channel>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Member {
    pub id: String,
    pub name: String,
    pub username: String,
    pub bot: bool,
    /// Can be spoken aloud, or is empty.
    pub suggested_name: String,
    pub on_server: bool,
    /// A small PNG picture.
    pub icon: Option<Vec<u8>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FoundMembers {
    pub members: Vec<Member>,
    /// False if Discord does not let this bot list everybody. Searching works anyway.
    pub may_list: bool,
}

/// Access to Discord. Tests and example pictures put a harmless one here.
#[derive(Clone, Copy)]
pub struct Directory {
    /// Takes the bot token.
    pub servers: fn(&str) -> Result<Vec<Server>>,
    /// Takes the bot token, the server ID and the start of a name, a user ID or nothing.
    pub members: fn(&str, &str, &str) -> Result<FoundMembers>,
    /// Takes the bot token and user IDs.
    pub users: fn(&str, &[String]) -> Result<Vec<Member>>,
}

impl Directory {
    pub const REAL: Self = Self {
        servers: |token| ask(&json!({ "request": "servers", "token": token })),
        members: |token, server, query| {
            ask(&json!({
                "request": "members", "token": token, "serverId": server, "query": query,
            }))
        },
        users: |token, ids| ask(&json!({ "request": "users", "token": token, "ids": ids })),
    };
    pub const EMPTY: Self = Self {
        servers: |_| Ok(Vec::new()),
        members: |_, _, _| {
            Ok(FoundMembers {
                members: Vec::new(),
                may_list: true,
            })
        },
        users: |_, _| Ok(Vec::new()),
    };
}

/// The server with this ID, or the server and the channel with this ID.
pub fn resolve<'a>(servers: &'a [Server], id: &str) -> Option<(&'a Server, Option<&'a Channel>)> {
    servers.iter().find_map(|server| {
        if server.id == id {
            return Some((server, None));
        }
        let channel = server.channels.iter().find(|channel| channel.id == id)?;
        Some((server, Some(channel)))
    })
}

/// The bridge refuses to start with other names.
pub fn is_speaker_name(name: &str) -> bool {
    name.chars().count() <= MAX_NAME_LENGTH
        && name.starts_with(char::is_alphabetic)
        && name
            .chars()
            .all(|c| c.is_alphanumeric() || " ._-".contains(c))
}

fn ask<T: DeserializeOwned>(request: &serde_json::Value) -> Result<T> {
    let project = crate::locations::project_folder()?;
    run(&crate::locations::bun()?, &project, request)
}

/// The request holds the token, so it goes through standard input and never into the arguments.
fn run<T: DeserializeOwned>(bun: &Path, project: &Path, request: &serde_json::Value) -> Result<T> {
    let failed = || t("Discord could not be asked.");
    let mut command = Command::new(bun);
    command
        .arg(project.join("src/commands/discord-directory.ts"))
        .current_dir(project)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt as _;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = command.spawn().with_context(failed)?;
    if let Some(mut input) = child.stdin.take() {
        write!(input, "{request}").with_context(failed)?;
    }
    let output = child.wait_with_output().with_context(failed)?;
    if !output.status.success() {
        let reason = String::from_utf8_lossy(&output.stderr);
        let reason = reason.trim();
        anyhow::bail!("{}", if reason.is_empty() { failed() } else { reason });
    }
    serde_json::from_slice(&output.stdout).with_context(failed)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn servers() -> Vec<Server> {
        serde_json::from_str(
            r#"[{"id":"1","name":"Alpha","icon":null,"channels":[{"id":"11","name":"Talk","kind":"voice","category":"","canJoin":true}]},
                {"id":"2","name":"Beta","icon":[1,2],"channels":[
                    {"id":"21","name":"Music","kind":"stage","category":"A","canJoin":true},
                    {"id":"22","name":"Games","kind":"voice","category":"A","canJoin":false}]}]"#,
        )
        .unwrap()
    }

    #[test]
    fn an_id_is_found_as_a_server_or_as_one_of_its_channels() {
        let servers = servers();
        let found = |id| {
            resolve(&servers, id)
                .map(|(server, channel)| (server.name.as_str(), channel.map(|c| c.name.as_str())))
        };
        assert_eq!(found("2"), Some(("Beta", None)));
        assert_eq!(found("22"), Some(("Beta", Some("Games"))));
        assert_eq!(found("9"), None);
    }

    #[test]
    fn only_open_voice_channels_can_be_used() {
        let usable = |server: &Server| server.channels.iter().any(Channel::is_usable);
        assert_eq!(
            servers().iter().map(usable).collect::<Vec<_>>(),
            [true, false]
        );
    }

    #[test]
    fn only_names_the_bridge_accepts_are_allowed() {
        for name in ["Anna", "Jörg 2", "a.b_c-d"] {
            assert!(is_speaker_name(name), "{name}");
        }
        for name in [
            "",
            "2Anna",
            "Anna, Ben",
            "a:b",
            "ein viel zu langer Name hier",
        ] {
            assert!(!is_speaker_name(name), "{name}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn the_request_goes_through_the_input_and_errors_are_shown() {
        let folder = std::env::temp_dir().join(format!("directory-{}", std::process::id()));
        std::fs::create_dir_all(folder.join("src/commands")).unwrap();
        let script = folder.join("src/commands/discord-directory.ts");
        let request = json!({ "token": "secret" });
        std::fs::write(&script, "grep -q secret && echo '[]'").unwrap();
        let answer: Result<Vec<Server>> = run(Path::new("sh"), &folder, &request);
        assert_eq!(answer.unwrap(), []);
        std::fs::write(&script, "cat >/dev/null; echo 'HTTP 401' >&2; exit 1").unwrap();
        let answer: Result<Vec<Server>> = run(Path::new("sh"), &folder, &request);
        assert_eq!(answer.unwrap_err().to_string(), "HTTP 401");
        std::fs::remove_dir_all(folder).unwrap();
    }
}

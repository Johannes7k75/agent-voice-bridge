//! What the bridge reports, one JSON object per line. Counterpart of `src/reporting/events.ts`.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum BridgeEvent {
    Phase {
        phase: Phase,
        text: String,
    },
    Check {
        check: Check,
        text: String,
    },
    Message {
        level: Level,
        text: String,
    },
    Speaker {
        name: String,
    },
    /// The assistant hears nobody any more, or hears them again.
    Muted {
        muted: bool,
    },
    /// The other programs that hear the call right now, for example a screen recorder.
    Listeners {
        names: Vec<String>,
    },
    Voices {
        assistant: Voice,
        participants: Vec<Voice>,
    },
    /// Not shown here, for example the statistics.
    #[serde(other)]
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    Starting,
    Waiting,
    Connecting,
    Connected,
    Stopping,
    Stopped,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Check {
    Consent,
    Routes,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    Info,
    Warning,
    Error,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct Voice {
    pub name: String,
    /// From 0 (silent) to 1 (full scale).
    pub level: f32,
    /// True while the voice is really passed on.
    pub speaking: bool,
    /// The assistant does not hear this person, or nobody hears the assistant.
    #[serde(default)]
    pub muted: bool,
}

/// Anything that is not an event, such as a crash report, is shown as a warning.
pub fn parse_line(line: &str) -> Option<BridgeEvent> {
    if line.trim().is_empty() {
        return None;
    }
    Some(serde_json::from_str(line).unwrap_or_else(|_| warning(line)))
}

pub fn warning(text: &str) -> BridgeEvent {
    BridgeEvent::Message {
        level: Level::Warning,
        text: text.trim().to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn events_of_the_bridge_are_understood() {
        let line = r#"{"type":"voices","assistant":{"name":"Assistent","level":0.5,"speaking":true},"participants":[{"name":"Anna","level":0,"speaking":false}]}"#;
        let Some(BridgeEvent::Voices {
            assistant,
            participants,
        }) = parse_line(line)
        else {
            panic!("not recognized");
        };
        assert_eq!((assistant.level, assistant.speaking), (0.5, true));
        assert_eq!(participants[0].name, "Anna");

        let line = r#"{"type":"phase","phase":"connected","text":"Da"}"#;
        let expected = BridgeEvent::Phase {
            phase: Phase::Connected,
            text: "Da".into(),
        };
        assert_eq!(parse_line(line), Some(expected));
    }

    #[test]
    fn new_kinds_of_events_are_ignored_and_other_text_is_a_warning() {
        let statistics = r#"{"type":"statistics","framesToDiscord":1,"participants":[]}"#;
        assert_eq!(parse_line(statistics), Some(BridgeEvent::Other));
        assert_eq!(parse_line("error: boom "), Some(warning("error: boom")));
        assert_eq!(parse_line("  "), None);
    }
}

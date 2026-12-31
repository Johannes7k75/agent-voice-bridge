//! Everything the window shows about the current or last run. Contains no user interface code.

use crate::bridge_event::{BridgeEvent, Check, Level, Phase, Voice};
use crate::bridge_process::Update;
use crate::i18n::t;
use crate::turns::Turns;
use jiff::ZonedDateTime;
use std::collections::VecDeque;
use std::time::Instant;

const KEPT_ENTRIES: usize = 200;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Status {
    Ready,
    Running(Phase),
    /// The user has asked to stop, or the bridge is cleaning up.
    Stopping,
    Ended {
        success: bool,
    },
}

/// One line of the history.
#[derive(Debug, Clone, PartialEq)]
pub struct Entry {
    /// Local time as hours and minutes.
    pub time: String,
    pub level: Level,
    pub text: String,
}

#[derive(Debug)]
pub struct Session {
    pub status: Status,
    pub connected_at: Option<Instant>,
    pub consent_confirmed: bool,
    pub routes_verified: bool,
    /// Confirmed by the bridge: the assistant hears nobody.
    pub muted: bool,
    /// Other programs that hear the call.
    pub listeners: Vec<String>,
    /// The assistant first, then everybody in the voice channel.
    pub voices: Vec<Voice>,
    pub history: VecDeque<Entry>,
    /// Who spoke when.
    pub turns: Turns,
    /// An error was reported during this run.
    failed: bool,
}

impl Default for Session {
    fn default() -> Self {
        Self {
            status: Status::Ready,
            connected_at: None,
            consent_confirmed: false,
            routes_verified: false,
            muted: false,
            listeners: Vec::new(),
            voices: Vec::new(),
            history: VecDeque::new(),
            turns: Turns::default(),
            failed: false,
        }
    }
}

impl Session {
    /// A new run. The history of earlier runs stays readable.
    pub fn start(&mut self) {
        let history = std::mem::take(&mut self.history);
        let turns = std::mem::take(&mut self.turns);
        *self = Self {
            status: Status::Running(Phase::Starting),
            history,
            turns,
            ..Self::default()
        };
    }

    pub fn request_stop(&mut self) {
        if self.is_running() {
            self.status = Status::Stopping;
        }
    }

    pub fn fail(&mut self, reason: &str) {
        self.record(Level::Error, reason);
        self.end(false);
    }

    pub fn is_running(&self) -> bool {
        matches!(self.status, Status::Running(_) | Status::Stopping)
    }

    pub fn apply(&mut self, update: Update) {
        match update {
            Update::Event(event) => self.apply_event(event),
            Update::Ended { success } => self.end(success),
        }
    }

    fn apply_event(&mut self, event: BridgeEvent) {
        match event {
            BridgeEvent::Phase { phase, text } => {
                self.enter(phase);
                self.record(Level::Info, &text);
            }
            BridgeEvent::Check { check, .. } => match check {
                Check::Consent => self.consent_confirmed = true,
                Check::Routes => self.routes_verified = true,
            },
            BridgeEvent::Message { level, text } => self.record(level, &text),
            BridgeEvent::Voices {
                assistant,
                participants,
            } => {
                self.voices = vec![assistant];
                self.voices.extend(participants);
                let time = ZonedDateTime::now().strftime("%H:%M:%S").to_string();
                self.turns.observe(&self.voices, Instant::now(), &time);
            }
            BridgeEvent::Listeners { names } => {
                self.listeners = names;
                match self.listeners_notice() {
                    Some(notice) => self.record(Level::Warning, &notice),
                    None => self.record(Level::Info, t("voices.nobodyElseListens")),
                }
            }
            BridgeEvent::Muted { muted } => {
                self.muted = muted;
                self.record(
                    Level::Info,
                    if muted {
                        t("voices.assistantMuted")
                    } else {
                        t("voices.assistantUnmuted")
                    },
                );
            }
            // The voices already show who is speaking.
            BridgeEvent::Speaker { .. } | BridgeEvent::Other => {}
        }
    }

    fn enter(&mut self, phase: Phase) {
        self.connected_at = (phase == Phase::Connected).then(Instant::now);
        if phase != Phase::Connected {
            self.voices.clear();
            self.routes_verified = false;
            self.muted = false;
        }
        // Once stopping, no late event may look like a new start.
        if self.status != Status::Stopping {
            self.status = match phase {
                Phase::Stopping | Phase::Stopped => Status::Stopping,
                _ => Status::Running(phase),
            };
        }
    }

    fn end(&mut self, success: bool) {
        let success = success && !self.failed;
        self.status = Status::Ended { success };
        self.connected_at = None;
        self.consent_confirmed = false;
        self.routes_verified = false;
        self.muted = false;
        self.listeners.clear();
        self.voices.clear();
    }

    /// Says who else hears the call, if anybody does.
    pub fn listeners_notice(&self) -> Option<String> {
        (!self.listeners.is_empty())
            .then(|| t("voices.othersListen").replace("{names}", &self.listeners.join(", ")))
    }

    pub fn record(&mut self, level: Level, text: &str) {
        self.failed |= level == Level::Error;
        self.history.push_back(Entry {
            time: ZonedDateTime::now().strftime("%H:%M").to_string(),
            level,
            text: text.to_string(),
        });
        if self.history.len() > KEPT_ENTRIES {
            self.history.pop_front();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn phase(phase: Phase) -> Update {
        Update::Event(BridgeEvent::Phase {
            phase,
            text: format!("{phase:?}"),
        })
    }

    fn check(check: Check) -> Update {
        let text = String::new();
        Update::Event(BridgeEvent::Check { check, text })
    }

    fn voices(names: &[&str]) -> Update {
        let voice = |name: &str| Voice {
            name: name.into(),
            level: 0.5,
            speaking: true,
            muted: false,
        };
        Update::Event(BridgeEvent::Voices {
            assistant: voice("Assistent"),
            participants: names.iter().map(|name| voice(name)).collect(),
        })
    }

    fn connected() -> Session {
        let mut session = Session::default();
        session.start();
        for update in [
            check(Check::Consent),
            phase(Phase::Connecting),
            check(Check::Routes),
            phase(Phase::Connected),
            voices(&["Anna"]),
        ] {
            session.apply(update);
        }
        session
    }

    #[test]
    fn a_connected_call_shows_the_checks_and_the_voices() {
        let session = connected();
        assert_eq!(session.status, Status::Running(Phase::Connected));
        assert!(session.connected_at.is_some());
        assert!(session.consent_confirmed && session.routes_verified);
        assert_eq!(session.voices.len(), 2);
    }

    #[test]
    fn nothing_looks_connected_or_verified_after_the_end() {
        let mut session = connected();
        session.apply(Update::Ended { success: false });
        assert_eq!(session.status, Status::Ended { success: false });
        assert!(!session.is_running());
        assert!(!session.consent_confirmed && !session.routes_verified);
        assert!(session.connected_at.is_none() && session.voices.is_empty());
    }

    #[test]
    fn other_listeners_are_named_until_they_or_the_call_are_gone() {
        let listeners = |names: &[&str]| {
            let names = names.iter().map(|name| name.to_string()).collect();
            Update::Event(BridgeEvent::Listeners { names })
        };
        let mut session = connected();
        assert_eq!(session.listeners_notice(), None);
        session.apply(listeners(&["Nativecast", "OBS"]));
        assert!(session.is_running());
        let notice = session.listeners_notice().unwrap();
        assert!(notice.contains("Nativecast, OBS"));
        assert_eq!(session.history.back().unwrap().text, notice);
        session.apply(listeners(&[]));
        assert_eq!(session.listeners_notice(), None);
        session.apply(listeners(&["OBS"]));
        session.apply(Update::Ended { success: true });
        assert_eq!(session.listeners_notice(), None);
    }

    /// The modes end normally after their cleanup, even if the bridge had to stop for safety.
    #[test]
    fn a_run_with_an_error_does_not_count_as_a_success() {
        let mut session = connected();
        session.apply(Update::Event(BridgeEvent::Message {
            level: Level::Error,
            text: "Nicht freigegebener Teilnehmer".into(),
        }));
        session.apply(Update::Ended { success: true });
        assert_eq!(session.status, Status::Ended { success: false });
        session.start();
        session.apply(Update::Ended { success: true });
        assert_eq!(session.status, Status::Ended { success: true });
    }

    #[test]
    fn late_events_do_not_hide_that_it_is_stopping() {
        let mut session = connected();
        session.request_stop();
        session.apply(phase(Phase::Connected));
        assert_eq!(session.status, Status::Stopping);
        session.apply(phase(Phase::Stopped));
        assert!(session.is_running(), "the cleanup may still be going on");
        session.apply(Update::Ended { success: true });
        assert_eq!(session.status, Status::Ended { success: true });
    }

    #[test]
    fn the_history_survives_a_new_start_but_does_not_grow_forever() {
        let mut session = connected();
        let before = session.history.len();
        session.start();
        assert_eq!(session.history.len(), before);
        for _ in 0..500 {
            session.record(Level::Info, "x");
        }
        assert_eq!(session.history.len(), KEPT_ENTRIES);
    }
}

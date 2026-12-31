//! Who spoke when and for how long. Contains no user interface code.

use crate::bridge_event::Voice;
use std::collections::VecDeque;
use std::time::{Duration, Instant};

const KEPT_TURNS: usize = 100;
/// A shorter pause belongs to the same turn.
const PAUSE: Duration = Duration::from_millis(1500);
/// Shorter sounds are not worth a line.
const SHORTEST: Duration = Duration::from_millis(400);

#[derive(Debug, Clone, PartialEq)]
pub struct Turn {
    /// Local time of the start.
    pub time: String,
    pub name: String,
    started: Instant,
    last_heard: Instant,
}

impl Turn {
    /// From the first to the last sound.
    pub fn duration(&self) -> Duration {
        self.last_heard - self.started
    }
}

#[derive(Debug, Default)]
pub struct Turns(VecDeque<Turn>);

impl Turns {
    /// Takes note of everybody who is speaking right now. Muted people never are.
    pub fn observe(&mut self, voices: &[Voice], now: Instant, time: &str) {
        for Voice { name, .. } in voices.iter().filter(|voice| voice.speaking) {
            match self.0.iter_mut().rev().find(|turn| turn.name == *name) {
                Some(turn) if now - turn.last_heard <= PAUSE => turn.last_heard = now,
                _ => self.0.push_back(Turn {
                    time: time.to_string(),
                    name: name.clone(),
                    started: now,
                    last_heard: now,
                }),
            }
        }
        while self.0.len() > KEPT_TURNS {
            self.0.pop_front();
        }
    }

    /// The latest turn first.
    pub fn latest(&self) -> impl Iterator<Item = &Turn> {
        self.0
            .iter()
            .rev()
            .filter(|turn| turn.duration() >= SHORTEST)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Everybody named speaks from one moment to another, reported ten times a second.
    fn speak(turns: &mut Turns, start: Instant, names: &[&str], from_ms: u64, to_ms: u64) {
        let voices: Vec<_> = names
            .iter()
            .map(|name| Voice {
                name: name.to_string(),
                level: 0.5,
                speaking: true,
                muted: false,
            })
            .collect();
        for ms in (from_ms..=to_ms).step_by(100) {
            turns.observe(&voices, start + Duration::from_millis(ms), "12:00:00");
        }
    }

    fn summary(turns: &Turns) -> Vec<(&str, u128)> {
        turns
            .latest()
            .map(|turn| (turn.name.as_str(), turn.duration().as_millis()))
            .collect()
    }

    #[test]
    fn the_latest_turn_comes_first_and_short_pauses_do_not_split_it() {
        let (mut turns, start) = (Turns::default(), Instant::now());
        speak(&mut turns, start, &["Anna"], 0, 2000);
        speak(&mut turns, start, &["Anna"], 3000, 4000);
        speak(&mut turns, start, &["Ben"], 5000, 6000);
        speak(&mut turns, start, &["Anna"], 7000, 8000);
        assert_eq!(
            summary(&turns),
            [("Anna", 1000), ("Ben", 1000), ("Anna", 4000)]
        );
    }

    #[test]
    fn people_speaking_at_once_have_a_turn_each() {
        let (mut turns, start) = (Turns::default(), Instant::now());
        speak(&mut turns, start, &["Anna", "Ben"], 0, 1000);
        assert_eq!(summary(&turns), [("Ben", 1000), ("Anna", 1000)]);
    }

    #[test]
    fn silence_and_short_noises_are_left_out_and_the_list_stays_short() {
        let (mut turns, start) = (Turns::default(), Instant::now());
        let silent = Voice {
            name: "Anna".into(),
            level: 0.9,
            speaking: false,
            muted: true,
        };
        turns.observe(&[silent], start, "12:00:00");
        speak(&mut turns, start, &["Ben"], 0, 200);
        assert_eq!(summary(&turns), []);
        for turn in 1..=200 {
            speak(&mut turns, start, &["Ben"], turn * 5000, turn * 5000 + 500);
        }
        assert_eq!(turns.0.len(), KEPT_TURNS);
    }
}

use std::collections::HashMap;
use std::sync::{OnceLock, RwLock};

use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Language {
    English,
    German,
}

impl Language {
    pub const ALL: [Self; 2] = [Self::English, Self::German];

    pub fn code(self) -> &'static str {
        match self {
            Self::English => "en",
            Self::German => "de",
        }
    }

    /// In the language itself, so that everybody finds their own.
    pub fn name(self) -> &'static str {
        match self {
            Self::English => "English",
            Self::German => "Deutsch",
        }
    }

    fn parse(value: &str) -> Self {
        let value = value.trim().to_ascii_lowercase();
        if value == "de" || value.starts_with("de-") || value.starts_with("de_") {
            Self::German
        } else {
            Self::English
        }
    }

    /// The language from the settings. Without one, the environment decides.
    pub fn resolve(chosen: Option<&str>) -> Self {
        match chosen.map(str::trim).filter(|value| !value.is_empty()) {
            Some(value) => Self::parse(value),
            None => Self::parse(&std::env::var("AGENT_VOICE_BRIDGE_LANGUAGE").unwrap_or_default()),
        }
    }
}

static CURRENT: RwLock<Option<Language>> = RwLock::new(None);

pub fn set_language(language: Language) {
    if let Ok(mut current) = CURRENT.write() {
        *current = Some(language);
    }
}

/// The text of a key like `bridge.stopped`. A missing one is shown in English, else as its key.
pub fn translate(key: &'static str, language: Language) -> &'static str {
    let find = |language| messages(language).get(key).map(String::as_str);
    find(language)
        .or_else(|| find(Language::English))
        .unwrap_or(key)
}

fn messages(language: Language) -> &'static HashMap<String, String> {
    static ENGLISH: OnceLock<HashMap<String, String>> = OnceLock::new();
    static GERMAN: OnceLock<HashMap<String, String>> = OnceLock::new();
    match language {
        Language::English => {
            ENGLISH.get_or_init(|| parse_messages(include_str!("../../locales/en.json")))
        }
        Language::German => {
            GERMAN.get_or_init(|| parse_messages(include_str!("../../locales/de.json")))
        }
    }
}

fn parse_messages(json: &str) -> HashMap<String, String> {
    let groups = serde_json::from_str(json).expect("valid language file");
    let mut messages = HashMap::new();
    collect_messages(&groups, "", &mut messages);
    messages
}

fn collect_messages(entry: &Value, key: &str, messages: &mut HashMap<String, String>) {
    match entry {
        Value::Object(group) => {
            for (name, entry) in group {
                let separator = if key.is_empty() { "" } else { "." };
                collect_messages(entry, &format!("{key}{separator}{name}"), messages);
            }
        }
        Value::String(message) => {
            messages.insert(key.to_owned(), message.clone());
        }
        _ => unreachable!("a language file only holds groups and texts"),
    }
}

pub fn t(key: &'static str) -> &'static str {
    let current = CURRENT.read().ok().and_then(|current| *current);
    translate(key, current.unwrap_or_else(|| Language::resolve(None)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn english_is_the_default_and_german_is_explicit() {
        let ready = |language: &str| translate("state.ready", Language::parse(language));
        assert_eq!(ready(""), "Ready");
        assert_eq!(ready("fr"), "Ready");
        assert_eq!(ready("en"), "Ready");
        assert_eq!(ready(" de-DE "), "Bereit");
        assert_eq!(ready("de_DE.UTF-8"), "Bereit");
        assert_eq!(translate("missing.key", Language::German), "missing.key");
        assert_eq!(Language::resolve(Some("de")), Language::German);
    }
}

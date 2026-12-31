//! The commands that can be started from the window.

use crate::i18n::t;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    Claude,
    ChatGpt,
    Manual,
}

impl Mode {
    /// Following a call of an app relies on PipeWire, so other systems only have the manual bridge.
    pub const AVAILABLE: &'static [Mode] = if cfg!(target_os = "linux") {
        &[Mode::Claude, Mode::ChatGpt, Mode::Manual]
    } else {
        &[Mode::Manual]
    };

    pub fn name(self) -> &'static str {
        match self {
            Mode::Claude => "Claude",
            Mode::ChatGpt => "ChatGPT",
            Mode::Manual => t("Manual"),
        }
    }

    pub fn description(self) -> &'static str {
        match self {
            Mode::Claude => {
                t("Waits for a voice call in Claude Desktop and connects it to Discord.")
            }
            Mode::ChatGpt => {
                t("Waits for a voice call in the ChatGPT app and connects it to Discord.")
            }
            Mode::Manual => {
                #[cfg(target_os = "linux")]
                {
                    t(
                        "Routes the selected active app through the bridge to Discord, or uses the configured devices directly.",
                    )
                }
                #[cfg(not(target_os = "linux"))]
                {
                    t(
                        "Connects the chosen app or your own audio devices to Discord until you stop.",
                    )
                }
            }
        }
    }

    /// The name used on the command line.
    pub fn from_argument(name: &str) -> Option<Self> {
        match name {
            "claude" => Some(Mode::Claude),
            "chatgpt" => Some(Mode::ChatGpt),
            "manual" => Some(Mode::Manual),
            _ => None,
        }
        .filter(|mode| Self::AVAILABLE.contains(mode))
    }

    /// Path of the command inside the project.
    pub fn command(self) -> &'static str {
        match self {
            Mode::Claude => "src/commands/claude-mode.ts",
            Mode::ChatGpt => "src/commands/discord-mode.ts",
            Mode::Manual => "src/commands/bridge.ts",
        }
    }
}

/// The app whose audio the manual bridge forwards to Discord. Each assistant has its own bot and
/// settings file, so the choice selects `.env` (ChatGPT) or `.env.claude` (Claude).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Assistant {
    #[default]
    ChatGpt,
    Claude,
}

impl Assistant {
    pub const ALL: &'static [Assistant] = &[Assistant::ChatGpt, Assistant::Claude];

    /// Brand names stay the same in every language.
    pub fn name(self) -> &'static str {
        match self {
            Assistant::ChatGpt => "ChatGPT",
            Assistant::Claude => "Claude",
        }
    }

    /// ID of the desktop app, as in the settings.
    pub fn app_id(self) -> &'static str {
        match self {
            Assistant::ChatGpt => "chatgpt",
            Assistant::Claude => "claude-desktop",
        }
    }

    pub fn from_app_id(id: &str) -> Option<Self> {
        Self::ALL.iter().copied().find(|one| one.app_id() == id)
    }

    /// The value passed to the bridge command's `--assistant` option.
    pub fn argument(self) -> &'static str {
        match self {
            Assistant::ChatGpt => "chatgpt",
            Assistant::Claude => "claude",
        }
    }
}

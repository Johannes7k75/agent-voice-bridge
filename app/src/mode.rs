//! The commands that can be started from the window.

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
            Mode::Manual => "Manuell",
        }
    }

    pub fn description(self) -> &'static str {
        match self {
            Mode::Claude => {
                "Wartet auf einen Sprachanruf in Claude Desktop und verbindet ihn mit Discord."
            }
            Mode::ChatGpt => {
                "Wartet auf einen Sprachanruf in der ChatGPT-App und verbindet ihn mit Discord."
            }
            Mode::Manual => {
                "Verbindet die in .env eingestellten Audiogeräte sofort mit Discord, bis du stoppst."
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

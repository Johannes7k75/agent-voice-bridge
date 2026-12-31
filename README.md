<p align="center"><b>English</b> | <a href="README.de.md">Deutsch</a></p>

<p align="center"><img src="app/assets/icon/app.svg" alt="" width="96"></p>

<h1 align="center">Agent Voice Bridge</h1>

<p align="center">Bring your ChatGPT or Claude voice call into a private Discord voice channel.</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="docs/usage.md">Usage</a> ·
  <a href="docs/configuration.md">Configuration</a> ·
  <a href="docs/mcp.md">MCP</a> ·
  <a href="docs/platforms.md">Platforms</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

<p align="center"><img src="docs/window.png" alt="The window during a call" width="360"></p>

People talk with their normal Discord accounts, the assistant takes part through your own bot. The bridge runs on your computer and uses the voice call of the assistant's app, so it needs no model API key.

## Features

- **Claude and ChatGPT:** finds the voice call of the desktop app by itself, and puts all audio connections back afterwards.
- **Any other app:** routes the sound of any running Linux audio app into the channel.
- **Mute:** everybody, single people or the assistant, with one click.
- **Who is speaking:** tells the assistant the name of the speaker, if you want.
- **Direct messages:** Claude can read and answer messages to its bot through [MCP](docs/mcp.md).
- **Careful with audio:** starts only with everybody's consent, forwards only allowed people, shows which other programs hear the call and stops if foreign sound gets into it. Calls are not recorded.

## Requirements

- **Linux** with PipeWire and `pipewire-pulse`; [Windows](docs/windows.md) is experimental
- [Bun](https://bun.com) 1.5 or later
- [Rust](https://rustup.rs) and a few [system libraries](CONTRIBUTING.md) to build the window
- A Discord bot of your own, see [below](#discord-setup)
- Optional: `espeak-ng` and `ffmpeg` to announce names

The [platform overview](docs/platforms.md) shows what is implemented and what has been tested.

## Quick start

### With an AI agent

Copy this into an agent that can run commands on your computer, such as Claude Code. It does the rest and asks you when it needs something.

```text
Set up Agent Voice Bridge on this computer for me:
https://github.com/Johannes7k75/agent-voice-bridge

1. Clone the repository, unless we are already in it.
2. Read docs/ai-setup.md in it and follow it step by step, including its rules.
3. Do everything you can do yourself. Ask me before you install system packages
   or drivers, or change my audio devices.
4. Guide me through the parts only I can do: creating the Discord bot, entering
   its token in the app and confirming that everybody in the channel agreed.
   Never ask me for the token in this chat.
5. At the end, test the setup with me and tell me how to start and stop it.
```

### By hand

```bash
git clone https://github.com/Johannes7k75/agent-voice-bridge.git
cd agent-voice-bridge
bun install --frozen-lockfile
bun run app
```

1. Open **Settings** and enter the bot token, the voice channel and the allowed users.
2. Confirm the consent once everybody agreed.
3. Choose **Claude** or **ChatGPT** at the top and press **Start**.
4. Start a voice call in the assistant's desktop app within five minutes.

To open the window from your app menu or the Windows start menu later, run `bun run install-app` once.

Without the window, use the [commands](docs/usage.md#commands) in the terminal.

## Discord setup

1. Create an application in the [Discord Developer Portal](https://discord.com/developers/applications) and generate its **bot** token. Never use the token of a user account, and never paste a token into a chat.
2. Invite the bot with the scope `bot` and the permissions **View Channel**, **Connect** and **Speak**.
3. Use a private voice channel, not a Stage channel.
4. To copy IDs, enable **Developer Mode** in Discord's advanced settings.

Two optional permissions: **Change Nickname** lets the bot take the name of the assistant, and the **Server Members Intent** lists everybody on the server when you add allowed users.

## Documentation

| Guide                                  | Content                                                       |
| -------------------------------------- | ------------------------------------------------------------- |
| [Usage](docs/usage.md)                 | Commands, window, muting, browser routing and troubleshooting |
| [Configuration](docs/configuration.md) | All settings, the settings file and shell variables           |
| [MCP and direct messages](docs/mcp.md) | Use Discord from a Claude session                             |
| [Windows](docs/windows.md)             | Setup with Voicemeeter Banana                                 |
| [Platforms](docs/platforms.md)         | What works where, and which programs it needs                 |
| [Localization](docs/localization.md)   | Languages and translations                                    |
| [Contributing](CONTRIBUTING.md)        | Architecture, tests and builds                                |
| [Release checklist](docs/release.md)   | What is still to be tested                                    |

## Privacy

Sound goes to Discord and to the service of the assistant you chose; only the bridge itself runs locally. Never share `config.toml` or `.dm-state.json`.

This is an independent project, not an official integration of Discord, OpenAI or Anthropic.

## License

[MIT](LICENSE) © 2026 Johannes7k75

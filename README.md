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
- **Careful with audio:** starts only with everybody's consent, forwards only allowed people and stops if another program taps the call. Calls are not recorded.

## Requirements

- **Linux** with PipeWire and `pipewire-pulse`; [Windows](docs/windows.md) is experimental
- [Bun](https://bun.com) 1.5 or later
- [Rust](https://rustup.rs) and a few [system libraries](CONTRIBUTING.md) to build the window
- A Discord bot of your own, see [below](#discord-setup)
- Optional: `espeak-ng` and `ffmpeg` to announce names

The [platform overview](docs/platforms.md) shows what is implemented and what has been tested.

## Quick start

Or let your agent set up this app: [AI setup guide](docs/ai-setup.md).

```bash
bun install --frozen-lockfile
bun run app
```

1. Open **Settings** and enter the bot token, the voice channel and the allowed users.
2. Confirm the consent once everybody agreed.
3. Choose **Claude** or **ChatGPT** at the top and press **Start**.
4. Start a voice call in the assistant's desktop app within five minutes.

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

Sound goes to Discord and to the service of the assistant you chose; only the bridge itself runs locally. Never share `config.toml`, `.env*` or `.dm-state.json`.

This is an independent project, not an official integration of Discord, OpenAI or Anthropic.

## License

[MIT](LICENSE) © 2026 Johannes7k75

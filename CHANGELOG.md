# Changelog

All user-facing changes are recorded here. Unreleased changes have not been tagged or published.

## Unreleased

### Changed

- Former names in `config.toml` are renamed automatically when the window, a call or the MCP server starts: `[mappings.claude]`, `[mappings.chatgpt]`, `claude` and `chatgpt` in `mode_bar`, `dot_vad_rms`, and the former automatic Claude devices. Comments and everything else stay.
- Claude and ChatGPT are connected like every other app, without rules of their own. The bridge starts as soon as the app plays or records something. For every app, it ends when the app has not used its microphone for a minute.
- A program that only listens, such as Nativecast or a screen recorder, no longer stops the bridge or prevents its start. The window and the terminal name it instead. Foreign sound toward the assistant and redirected audio still stop the call.
- One command connects everything: `bun run bridge --app claude`, `--app chatgpt` or any other app, and `bun run bridge` for the configured devices. It replaces `claude-mode`, `discord-mode`, `app-mode` and `start`. `bridge --list` replaces `list-apps`, and `doctor -- --assistant claude` replaces `claude-probe`.
- `bun run wait-for-message` replaces `claude-dm wait`. Reading at once and sending a status go through the MCP server.
- All settings are only in `config.toml`. `.env` and `.env.claude` are no longer read or taken over. For use without the window there is `config.example.toml`.
- Claude and ChatGPT are ordinary entries under `[mappings.apps]` in `config.toml`, with a default. Older files are still read. In manual mode, their apps use the same name and picture. Pictures are found through the installed app instead of a fixed path.
- The automatic audio devices are named after the app, for example `chatgpt_bridge_out` and `firefox_bridge_in`. If you exclude them in an audio sharing app such as Nativecast, add the new names there.
- The explanations of the audio settings appear at a question mark, and stay open after a click.
- Shorter README with a language switch, also in German (`README.de.md`). The details moved to [usage](docs/usage.md), [MCP](docs/mcp.md), [Windows](docs/windows.md) and the [German guide](docs/de/guide.md).
- Messages use the words of the window instead of the names from `.env`. A new [configuration guide](docs/configuration.md) explains all settings.
- The shell variables are now called `AGENT_VOICE_BRIDGE_LANGUAGE`, `AGENT_VOICE_BRIDGE_DIR` and `AGENT_VOICE_BRIDGE_CONFIG`; the old names no longer count. `dot_vad_rms` in `config.toml` became `agent_vad_rms`; existing files with the old name still work.
- `PROMPT-WINDOWS.md` became [docs/ai-setup.md](docs/ai-setup.md), a setup guide for AI agents on Linux and Windows. The README has a prompt to copy into your agent.
- The app is now called **Agent Voice Bridge**. Folders, settings, commands and audio stream names keep their former names, so existing setups go on working.
- Choosing another mode during a call no longer switches at once. **Restart with …** applies the choice, and the card below already shows how it will look on Discord.
- Opening the audio settings of KDE Plasma no longer stops the bridge. Their level meters only get 25 peak values per second.
- The audio settings explain every value and show which devices each mode uses. **Automatic** brings back the usual ones.
- Servers, channels and pictures from Discord are kept in `~/.cache/dot-voice-bridge`, so the settings show them at once. Discord is asked again after an hour (pictures of people: a day) or with the reload button.
- The list of apps in manual mode shows their pictures and names as on Discord.
- Stopping no longer waits for a login, a join or a request to Discord that is still open.

### Added

- `bun run install-app` adds the window to the app menu on Linux and the start menu on Windows, with its icon and found by typing. `--remove` takes it out again. The Windows program now has an icon as well.
- Custom audio devices may contain `{name}`, which stands for the app, for example `{name}_voice`. With `{name}` in both names they also work for Claude and ChatGPT.
- The card of a chosen app has a button that leads to its name and picture in the settings, and adds the app there if needed.
- A green dot in the bar marks what is running. After choosing something else during a call, **Back to …** returns to it.
- The list **Add another app** shows the picture and name each app will have on Discord.
- The entries of the bar can be dragged to another place, besides the arrows. A line separates them from those that can be added. **Cancel** undoes all changes since opening the editor.
- A click on the heading **Agent** or **People** mutes or unmutes the whole group.
- English as the default interface language, and German, with one text file per language in `locales` and checks that compare them.
- English primary documentation, a German guide, Linux/Windows support matrix and release acceptance checklist.
- Linux/Windows CI, weekly dependency checks and reviewable source archive packaging with checksums.
- MIT license with copyright notice and license metadata in the npm and Cargo packages.
- Manual mode in the window bridges any running Linux audio app, chosen from a list.
- All settings are in one `config.toml`, with several bot profiles.
- Bot profiles choose server and voice channel by name, or by one pasted ID, and find people by name or ID, with their picture and a preview before they are added.
- `ignore_unlisted_users` keeps the bot in the channel when somebody who is not listed joins. They are never forwarded.
- App looks are edited by clicking the picture or the name, and new apps are added from a menu with a preview.
- The language can be chosen in the settings window.
- The pencil beside the bar at the top of the window chooses which modes and apps stand there and in which order. **Settings → App Mappings** gives each a name for the bar beside the one for Discord. Apps start directly from there, and many entries scroll.
- The agent has its own place above the people in the window. A click on it mutes it, so nobody in the channel hears it.
- Listed people can be switched off without removing them. They then count as not listed.
- The voices show the Discord pictures with a ring around whoever speaks. More than five people can be unfolded, and history and last speakers have their own tabs.
- A tray icon (Linux) shows whether a call is connected or muted. **Settings → General** chooses what a click and a double click do, whether X closes into the tray, and how the app starts at login.
- Starting the app again shows the running window instead of opening a second one.
- Audio devices and connections left behind by a killed session are found, undone before the next call, or restored with a button in the window.
- The window draws its own title bar. **Settings → General** switches back to the one of the desktop.

### Fixed

- One app with two names, such as `antigravity` and `antigravity-app`, counts as one app and is not offered twice.
- Windows no longer claims automatic audio-route verification.
- Windows: devices with another sample rate than 48 kHz, such as 44.1 kHz, work over WASAPI.
- Windows: `bun run doctor` only lists devices that work. DirectSound is refused, as it flooded the bridge with silence.
- Windows: the audio settings no longer start with device names from Linux, and wrong device numbers are reported before the bot joins the channel.
- Windows: starting the app again shows the running window there as well.
- Windows: `bun run install-app` works in folders with any characters, such as Japanese ones.
- Windows: `bun run doctor` and the bridge warn if Voicemeeter is installed or chosen but not running.
- Windows: umlauts in messages of the audio helper are readable, and a missing audio library is explained.
- Interrupted playback is reported in the chosen language.
- `bun run package-release` also works in Git Bash.
- A bridge stopped before startup cannot subsequently log in.
- Manual bridge commands reject unknown assistant names instead of silently choosing ChatGPT.
- Voice-message downloads enforce the size limit on actual bytes as well as metadata.
- MCP subprocess diagnostic history is bounded.
- Equal Discord IDs compare equally when sorting read state.
- Diagnostics select one assistant, distinguish optional tools and fail for missing required prerequisites.
- Tests wait for subprocess output to close and avoid assuming an operating-system pipe buffer size.
- The audio turn-taking test drives a virtual clock, so it no longer flakes on slow or busy machines.

### Dependencies

- opusscript 0.0.8 → 0.1.1.
- sounddevice 0.5.3 → 0.5.6.
- Rust lockfile: syn 3.0.13 → 3.0.14.
- Replaced the unmaintained direct chrono dependency with Jiff for local timestamps.

## 0.3.0

TypeScript/Bun rewrite of the former Node-based 0.2.0 bridge, with a Rust/GPUI desktop window, app-call routing, participant controls, direct messages and MCP tools. It was never published.

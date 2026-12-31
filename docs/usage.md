# Usage

Everything beyond the [quick start](../README.md#quick-start). See also [configuration](configuration.md), [MCP and direct messages](mcp.md) and [Windows](windows.md).

## Commands

| Command                                             | Purpose                                                            |
| --------------------------------------------------- | ------------------------------------------------------------------ |
| `bun run app`                                       | Build and open the desktop window                                  |
| `bun run install-app`                               | Add the window to the app menu or start menu; `--remove` undoes it |
| `bun run bridge --app claude-desktop`               | Route Claude Desktop through the bridge (Linux)                    |
| `bun run bridge --app chatgpt`                      | Route the ChatGPT desktop app through the bridge (Linux)           |
| `bun run bridge --app APP`                          | Route any other running audio app the same way (Linux)             |
| `bun run bridge --list`                             | List active Linux audio apps with their IDs                        |
| `bun run bridge`                                    | Manually bridge the configured devices                             |
| `bun run doctor -- [--profile PROFILE] [--app APP]` | Check configuration, programs, devices and optional app streams    |
| `bun run wait-for-message`                          | Wait for a [direct message](mcp.md#direct-messages)                |
| `bun run mcp-server`                                | Start the stdio MCP server; normally launched by the client        |
| `bun run verify`                                    | Check TypeScript, lint, formatting and tests                       |

Ctrl+C stops terminal commands. With `--app`, the bridge treats every app alike: it waits at most five minutes for the app to play or record something and runs for at most two hours. It ends when the app has not used its microphone for a minute, for example after hanging up, or on unexpected audio routing, and restores the original connections. An app that never uses a microphone stays connected. Without an app, the bridge runs until stopped. Use only one bridge per machine; Linux automatic modes check for other running bridges, but this is not a cross-platform process lock.

## The window

The bridge creates its own audio devices for the call and removes them afterwards. Closing the window ends the bridge, unless **Settings → General** keeps it in the tray. The tray icon is red while the call is muted; by default a click mutes and a double click opens or closes the window. The same page starts the app at login.

**Bar.** Every app listed under **Settings → App Mappings** can appear in the bar next to **Manual**. **Manual** bridges any running Linux audio app that you choose from the **App** list, for example a browser. With **None (manual audio routing)** you connect the devices [yourself](#manual-browser-routing-on-linux). The pencil beside the bar chooses which entries stand there and in which order.

**Switching.** Choosing another entry during a call changes nothing yet. **Restart with …** stops the call cleanly and starts the new one. The card below shows the app and how the bot will look on Discord.

**Settings.** **Bot Profiles** holds the bot token, the voice channel, the allowed users, the consent and the audio devices. **App Mappings** holds the name and picture for each app. Nothing counts before **Save**. With several bot profiles, you can choose one right above the summary card.

In the terminal, `bun run bridge --list` shows the app IDs and `bun run bridge --app <id> [--profile <id>]` bridges one. Without `--app`, the configured audio devices are used directly.

## Muting and interrupting

The [configuration guide](configuration.md) lists the values for pauses and interruptions. A running assistant turn is not cut off by the bridge. Brief noises and interjections are filtered; whether the assistant stops speaking when interrupted is decided by its app. Speaker names are announced only to the assistant, not to Discord.

In the window, click **Mute** to toggle, or hold it to mute temporarily. Red means the bridge confirmed the mute. Muted audio is discarded, not played later. Click a participant to mute that person across leave/rejoin; use unique names because individual mute is name-based. You continue to hear the assistant. To silence the assistant instead, click it under **Agent**: nobody in the channel hears it, and what it says meanwhile is not played later. It still hears everybody. A click on the heading **Agent** or **People** mutes or unmutes the whole group; people who join later are not muted by it. Every call starts unmuted.

For two assistants, use one bridge and bot per computer and allow the other bot's ID on both sides. Test each side alone first.

## Manual browser routing on Linux

1. Run `bash scripts/linux-audio.sh setup` once per login. It creates `Dot_Output` and `Dot_Microphone` without changing defaults.
2. Open the assistant in a dedicated browser instance. In `pavucontrol`, route its playback to `Dot_Output` and its recording input to the monitor of `Dot_Microphone`.
3. Keep the normal Discord client on your real microphone and headphones.
4. Under **Settings → Bot Profiles → Audio**, choose **Automatic** devices. Without an app, these are the two from step 1. Run `bun run doctor`, then `bun run bridge`.
5. Stop the bridge before running `bash scripts/linux-audio.sh cleanup` to remove those devices.

Separate browser windows can share an audio process. Verify actual streams; do not assume that a separate window isolates unrelated tabs.

## Troubleshooting

- Start with `bun run doctor` (optionally `-- --profile <id> --app <id>`). It checks local prerequisites without logging into Discord or showing setting values. Optional tools are labeled separately.
- No audio streams found: `bun run doctor -- --app <id>` shows the PipeWire streams of that app. Confirm the desktop app and microphone are active, then let the assistant speak briefly.
- Route changed: something moved the assistant's audio or played into the bridge's devices. In OpenXLR set only the assistant to **Not Managed** if necessary. Do not disable route guards.
- **Also listening: …**: another program, such as Nativecast or a screen recorder, hears the call. The call goes on. Tell everybody in it, or exclude Discord, the assistant, the bridge and its virtual devices in that program.
- No audio on Windows: check that Voicemeeter is running, then recheck the numeric indices and B1/B2 isolation. Never route a real microphone onto the bridge buses.
- An unknown participant or moved bot ends the call. A disconnected voice session does not automatically reconnect.
- GUI cannot find Bun or the project: install Bun on `PATH` or set `AGENT_VOICE_BRIDGE_DIR` to the project root.
- Audio is sent to Discord and the chosen assistant service; local bridging does not make their processing offline. DM command output and MCP transcripts can contain private text. Redact bug reports and never attach `config.toml`, `.dm-state.json` or audio recordings.

# Usage

Everything beyond the [quick start](../README.md#quick-start). See also [configuration](configuration.md), [MCP and direct messages](mcp.md) and [Windows](windows.md).

## Commands

| Command                                | Purpose                                                     |
| -------------------------------------- | ----------------------------------------------------------- |
| `bun run app`                          | Build and open the desktop window                           |
| `bun run claude-mode`                  | Follow one Claude Desktop call on Linux                     |
| `bun run discord-mode`                 | Follow one ChatGPT desktop call on Linux                    |
| `bun run app-mode -- --app APP`        | Route any active Linux audio app through the bridge         |
| `bun run list-apps -- --json`          | List active Linux audio apps recognized by PipeWire         |
| `bun run start`                        | Manually bridge the configured devices, ChatGPT profile     |
| `bun run start -- --assistant claude`  | Manually bridge the configured devices, Claude profile      |
| `bun run claude-probe`                 | Inspect Claude audio streams without connecting a call      |
| `bun run doctor -- --assistant claude` | Check Claude configuration, required programs and devices   |
| `bun run doctor`                       | Check ChatGPT configuration, required programs and devices  |
| `bun run claude-dm -- --help`          | Show direct-message usage                                   |
| `bun run mcp-server`                   | Start the stdio MCP server; normally launched by the client |
| `bun run verify`                       | Check TypeScript, lint, formatting and tests                |

Ctrl+C stops terminal commands. Automatic modes wait at most five minutes for an unambiguous call and run for at most two hours. They end on hangup or unexpected audio routing and restore original connections. Manual mode runs until stopped. Use only one bridge per machine; Linux automatic modes check for other running bridges, but this is not a cross-platform process lock.

## The window

The bridge creates its own audio devices for the call and removes them afterwards. Closing the window ends the bridge, unless **Settings → General** keeps it in the tray. The tray icon is red while the call is muted; by default a click mutes and a double click opens or closes the window. The same page starts the app at login.

In the window, **Manual** mode lets you pick any currently active Linux audio app from the **App** dropdown (for example a browser, Electron app, Claude or ChatGPT) so the bridge automatically routes its PipeWire output and input streams through your virtual devices and restores them on stop. Select **None (manual audio routing)** to keep using your own routing directly. Both the active app and the resolved Discord profile remain visible while running. Choosing another entry at the top (**Claude**, **ChatGPT**, **Manual**) while connected changes nothing yet; **Restart with …** stops cleanly and starts it. The pencil beside them chooses which entries stand there and in which order, including apps of your own, which then start without the dropdown.

Open **Settings** in the top right to edit **Bot Profiles** (bot token, server ID, channel ID, consent, multiple allowed users, audio devices) and **App Mappings** (nickname and avatar overrides for Claude, ChatGPT and custom active apps) with **Cancel** / **Save** at the bottom. When only one bot profile exists, the profile switcher on the main screen stays hidden.

From the terminal, use `bun run list-apps` to discover app IDs and `bun run app-mode -- --app <id> [--profile <id>]` to route one. The dedicated **Claude** and **ChatGPT** modes follow a desktop call automatically and already know their app.

## Muting and interrupting

The [configuration guide](configuration.md) lists the values for pauses and interruptions. A running assistant turn is not cut off by the bridge. Brief noises and interjections are filtered; whether the assistant stops speaking when interrupted is decided by its app. Speaker names are announced only to the assistant, not to Discord.

In the window, click **Mute** to toggle, or hold it to mute temporarily. Red means the bridge confirmed the mute. Muted audio is discarded, not played later. Click a participant to mute that person across leave/rejoin; use unique names because individual mute is name-based. You continue to hear the assistant. To silence the assistant instead, click it under **Agent**: nobody in the channel hears it, and what it says meanwhile is not played later. It still hears everybody. A click on the heading **Agent** or **People** mutes or unmutes the whole group; people who join later are not muted by it. Every call starts unmuted.

For two assistants, use one bridge and bot per computer and allow the other bot's ID on both sides. Test each side alone first.

## Manual browser routing on Linux

1. Run `bash scripts/linux-audio.sh setup` once per login. It creates `Dot_Output` and `Dot_Microphone` without changing defaults.
2. Open the assistant in a dedicated browser instance. In `pavucontrol`, route its playback to `Dot_Output` and its recording input to the monitor of `Dot_Microphone`.
3. Keep the normal Discord client on your real microphone and headphones.
4. Under **Settings → Bot Profiles → Audio**, choose **Automatic** devices. Without an app, these are the two from step 1. Run `bun run doctor`, then `bun run start`.
5. Stop the bridge before running `bash scripts/linux-audio.sh cleanup` to remove those devices.

Separate browser windows can share an audio process. Verify actual streams; do not assume that a separate window isolates unrelated tabs.

## Troubleshooting

- Start with `bun run doctor -- --assistant claude` or `bun run doctor`. It checks local prerequisites without logging into Discord or showing setting values. Optional tools are labeled separately.
- No call detected: use `bun run claude-probe`, confirm the desktop app and microphone are active, then let the assistant speak briefly.
- Route changed or tapped: remove unwanted audio sharing and restart. In OpenXLR set only the assistant to **Not Managed** if necessary. In Nativecast exclude Discord, the assistant, the bridge and its virtual devices. Do not disable route guards.
- No audio on Windows: recheck numeric indices, stereo/48 kHz support and B1/B2 isolation. Never route a real microphone onto the bridge buses.
- An unknown participant or moved bot ends the call. A disconnected voice session does not automatically reconnect.
- GUI cannot find Bun or the project: install Bun on `PATH` or set `AGENT_VOICE_BRIDGE_DIR` to the project root.
- Audio is sent to Discord and the chosen assistant service; local bridging does not make their processing offline. DM command output and MCP transcripts can contain private text. Redact bug reports and never attach `config.toml`, `.env*`, `.dm-state.json` or audio recordings.

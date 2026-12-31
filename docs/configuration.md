# Configuration

Everything important can be changed in the window under **Settings**. The settings are stored in `~/.config/dot-voice-bridge/config.toml`, outside this project and readable only by you. The commands in the terminal and the MCP server use the same file.

## Bot profile

Each bot has a profile, `[profiles.<id>]`. `default_profile` at the top of the file names the usual one.

| In the window                   | `config.toml`                       | Usual value    |
| ------------------------------- | ----------------------------------- | -------------- |
| Bot token                       | `bot_token`                         |                |
| Voice channel                   | `guild_id`, `channel_id`            |                |
| Allowed users                   | `users` (`id`, `name`, `disabled`)  |                |
| DM tasks (may give Claude work) | `may_assign_work` of a user         | `false`        |
| If others join                  | `ignore_unlisted_users`             | `false`: leave |
| Everyone on this list agreed    | `consent_confirmed`                 | `false`        |
| Sound system                    | `audio_backend`                     | `pipewire`     |
| Devices                         | `capture_device`, `playback_device` | automatic      |
| Interrupt from                  | `barge_in_rms`, 35 to 10000         | `35`           |
| Agent audible from              | `agent_vad_rms`, 10 to 5000         | `80`           |
| Tell the agent who is speaking  | `speaker_tags`                      | `false`        |

Automatic devices are named after the app, for example `firefox_bridge_out` and `firefox_bridge_in`. Custom names may contain `{name}` for the app, such as `{name}_voice` and `{name}_mic`. Claude needs `{name}` in both. The bridge creates missing devices for a call and removes them afterwards.

These are only in the file:

| `config.toml`       | Effect                                               | Usual value        |
| ------------------- | ---------------------------------------------------- | ------------------ |
| `floor_enabled`     | The agent waits for a pause before it starts to talk | `true`             |
| `floor_hold_ms`     | How long that pause must be, 100 to 2000             | `350`              |
| `floor_max_wait_ms` | It never waits longer than this, 0 to 5000           | `1200`             |
| `floor_turn_ms`     | Shorter pauses belong to the same turn, 200 to 3000  | `900`              |
| `barge_in_ms`       | Speech needed to interrupt the agent, 100 to 2000    | `400`              |
| `python`            | Python program on Windows                            | the one in `.venv` |

A bot that is allowed in the voice channel may not assign work: that is a separate switch for each person.

The name and picture of each app are under its ID. The window and the example file write entries for Claude (`claude-desktop`) and ChatGPT (`chatgpt`):

```toml
[mappings.apps.claude-desktop]
name = "Claude"
icon = "/path/to/picture.png"

[mappings.apps.chatgpt]
# The bot keeps the name and picture of its own account.
use_default = true
```

Without an entry, a name or a picture, those of the installed app are taken. On Windows they are not looked up, so enter a picture if you want one.

## Without the window

The window needs Rust. Without it, copy the example and fill it in:

```bash
mkdir -p ~/.config/dot-voice-bridge
cp -n config.example.toml ~/.config/dot-voice-bridge/config.toml
chmod 600 ~/.config/dot-voice-bridge/config.toml
```

Then check it with `bun run doctor`.

## Shell variables

They are only needed in special cases.

| Variable                      | Meaning                                                                        |
| ----------------------------- | ------------------------------------------------------------------------------ |
| `AGENT_VOICE_BRIDGE_LANGUAGE` | `en` or `de`, if no language is chosen in the window                           |
| `AGENT_VOICE_BRIDGE_CONFIG`   | Another path for `config.toml`                                                 |
| `AGENT_VOICE_BRIDGE_DIR`      | The project folder, if the window is started from elsewhere                    |
| `CLAUDE_CALL_CONSENT`         | `yes` confirms the consent for a single Claude call. The MCP server ignores it |

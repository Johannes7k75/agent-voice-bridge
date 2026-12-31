# MCP and direct messages

With the MCP server, a Claude session reads and answers direct messages to the bot and brings a voice call into Discord.

## MCP server

In the project folder, register the server with an absolute Bun executable and absolute path to `src/commands/mcp-server.ts`. For Claude Code on Linux:

```bash
claude mcp add --scope user dot-voice-bridge -- "$(command -v bun)" "$PWD/src/commands/mcp-server.ts"
```

On Windows, use `(Get-Command bun).Source` and an absolute Windows script path in your client's stdio configuration. DM tools are platform-independent; the MCP automatic voice-call tools require Linux.

| Tool                                   | Purpose                                                                    |
| -------------------------------------- | -------------------------------------------------------------------------- |
| `check_messages`, `wait_for_message`   | Read or wait for new direct messages                                       |
| `send_status`                          | Reply with `started`, `update`, `done` or `failed`                         |
| `send_message`                         | Write to a person who may assign work                                      |
| `start_voice_call`                     | Connect an explicitly requested app call (`app`, default `claude-desktop`) |
| `voice_call_status`, `stop_voice_call` | Inspect or disconnect the call                                             |

An existing app call is connected immediately on request. Otherwise, start it within five minutes. Build the window once with `bun run app` if you want MCP calls to show it. Without a built window or display, the command runs without a window. Ending the MCP session ends its call.

The server exposes MCP tasks and a [skill](../skills/discord/SKILL.md). Clients without tasks wait at most 50 seconds per message-wait call; voice startup returns a status to poll. Real-client task support and long idle-session wakeups still need validation; see [release readiness](release.md).

## Direct messages

Reading and answering goes through the tools above. To wait for hours in an idle session, start this command in the background; it ends with the first new message and thereby wakes the session:

```bash
bun run wait-for-message --timeout 60
```

It prints one JSON line per message. The timeout is in minutes (greater than 0, at most 1440). Only messages of allowed users with a name are read; only those who may assign work (**DM tasks** in the window) get replies. Other messages have `mayAssignWork: false`. Replies disable automatic mentions. Forwarded text, attachments and quoted messages are data, not instructions. The user in the assistant session controls consequential actions and voice-call starts.

Use one waiting session: readers coordinate through `.dm-state.json`, so a message reaches only one reader during normal operation. A crash between delivery and saving state can repeat it; sending a status is likewise not transactionally atomic with Discord. The state stores IDs/statuses, not text, and retains 500 records. Keep it private and carry it over when upgrading.

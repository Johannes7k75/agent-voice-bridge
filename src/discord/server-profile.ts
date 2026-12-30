import type { Guild } from 'discord.js';
import type { Assistant } from '../config/settings-file.ts';

const CLAUDE = 'Claude';
/** Comes with Claude Desktop on Linux. Without it the bot keeps its own picture. */
const CLAUDE_ICON = '/usr/share/icons/hicolor/256x256/apps/claude-desktop.png';

/**
 * Shows in the server who is speaking through the bot, by name and picture. For ChatGPT the bot
 * looks like its own account again; a nickname that somebody else gave it stays. Discord limits
 * how often a picture may change, so nothing is sent unless it is needed.
 */
export async function showAssistant(
  guild: Guild,
  assistant: Assistant,
  icon = CLAUDE_ICON,
): Promise<void> {
  const { nickname, avatar } = guild.members.me ?? (await guild.members.fetchMe());
  if (assistant !== 'claude') {
    if (nickname === CLAUDE) await guild.members.editMe({ nick: null, avatar: null });
    return;
  }
  if (nickname !== CLAUDE) await guild.members.editMe({ nick: CLAUDE });
  if (!avatar && (await Bun.file(icon).exists())) await guild.members.editMe({ avatar: icon });
}

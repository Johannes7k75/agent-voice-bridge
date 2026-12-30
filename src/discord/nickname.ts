import type { Guild } from 'discord.js';
import type { Assistant } from '../config/settings-file.ts';

const CLAUDE = 'Claude';

/**
 * Shows in the server who is speaking through the bot. For ChatGPT the bot goes by its own name
 * again; a nickname that somebody else gave it stays.
 */
export async function showAssistantName(guild: Guild, assistant: Assistant): Promise<void> {
  const member = guild.members.me ?? (await guild.members.fetchMe());
  if (assistant === 'claude' && member.nickname !== CLAUDE) await member.setNickname(CLAUDE);
  if (assistant !== 'claude' && member.nickname === CLAUDE) await member.setNickname(null);
}

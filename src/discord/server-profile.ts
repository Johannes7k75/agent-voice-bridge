import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Guild } from 'discord.js';
import type { Assistant } from '../config/settings-file.ts';
import { isValidAvatarFile } from './app-identity.ts';
import {
  type BotProfile,
  clampNickname,
  type ProfileConfig,
  readProfileConfig,
} from './profile-config.ts';

const CLAUDE = 'Claude';
/** Comes with Claude Desktop on Linux. Without it the bot keeps its own picture. */
const CLAUDE_ICON = '/usr/share/icons/hicolor/256x256/apps/claude-desktop.png';

interface ManagedProfile {
  nick: string;
  icon: string | null;
}

export interface ShowAssistantOptions {
  profile?: BotProfile;
  claudeIcon?: string;
  /** Path to persist bridge-managed profile per guild; `null` disables disk state. */
  stateFile?: string | null;
  /** Path to user-configured profile overrides; `null` skips reading disk config. */
  configFile?: string | null;
}

/**
 * Shows in the server who is speaking through the bot, by name and picture. Switching back to the
 * bot's default profile resets any nickname/avatar managed by this bridge while leaving nicknames
 * assigned by a person untouched. Discord limits avatar changes, so redundant writes are skipped.
 */
export async function showAssistant(
  guild: Guild,
  assistant: Assistant,
  optionsOrIcon?: string | ShowAssistantOptions,
): Promise<void> {
  const options: ShowAssistantOptions =
    typeof optionsOrIcon === 'string'
      ? { claudeIcon: optionsOrIcon, stateFile: null, configFile: null }
      : (optionsOrIcon ?? {});

  const stateFile = options.stateFile === undefined ? defaultStateFile(guild) : options.stateFile;
  const profileConfig: ProfileConfig =
    options.configFile === null ? {} : readProfileConfig(options.configFile);
  const target = resolveTarget(assistant, options, profileConfig);

  const { nickname, avatar } = guild.members.me ?? (await guild.members.fetchMe());
  const managed = guild.id && stateFile ? readManagedProfile(stateFile, guild.id) : null;

  if (target === null) {
    const shouldReset =
      nickname === CLAUDE ||
      (managed !== null && (nickname === managed.nick || (nickname === null && avatar !== null)));
    if (shouldReset) {
      await guild.members.editMe({ nick: null, avatar: null });
      if (guild.id && stateFile) deleteManagedProfile(stateFile, guild.id);
    }
    return;
  }

  const iconPath = target.icon && isValidAvatarFile(target.icon) ? target.icon : null;
  const nickChanged = nickname !== target.name;
  if (nickChanged) await guild.members.editMe({ nick: target.name });

  if (iconPath !== null) {
    const needsAvatar = !avatar || nickChanged || (managed !== null && managed.icon !== iconPath);
    if (needsAvatar) await guild.members.editMe({ avatar: iconPath });
  } else if (avatar && (nickChanged || (managed !== null && managed.icon !== null))) {
    await guild.members.editMe({ avatar: null });
  }

  if (guild.id && stateFile) {
    writeManagedProfile(stateFile, guild.id, { nick: target.name, icon: iconPath });
  }
}

function resolveTarget(
  assistant: Assistant,
  options: ShowAssistantOptions,
  profileConfig: ProfileConfig,
): { name: string; icon?: string } | null {
  if (options.profile) {
    if (options.profile.useDefault) return null;
    const name = options.profile.name ? clampNickname(options.profile.name) : '';
    if (!name) return null;
    if (assistant === 'chatgpt' && name.toLowerCase() === 'chatgpt' && !options.profile.icon) {
      return null;
    }
    return options.profile.icon ? { name, icon: options.profile.icon } : { name };
  }

  const override = assistant === 'claude' ? profileConfig.claude : profileConfig.chatgpt;
  if (override?.useDefault) return null;

  if (assistant === 'claude') {
    const name = clampNickname(override?.name?.trim() || CLAUDE);
    const icon = override?.icon?.trim() || options.claudeIcon || CLAUDE_ICON;
    return { name, icon };
  }

  const customName = override?.name ? clampNickname(override.name) : '';
  const customIcon = override?.icon?.trim();
  if (!customName && !customIcon) return null;
  return customIcon ? { name: customName || 'ChatGPT', icon: customIcon } : { name: customName };
}

function defaultStateFile(guild: Guild): string | null {
  if (!guild.id) return null;
  const base =
    process.env.XDG_STATE_HOME?.trim() || (homedir() ? join(homedir(), '.local/state') : '');
  return base
    ? join(base, 'dot-voice-bridge', 'profile.json')
    : join(tmpdir(), 'dot-voice-bridge-profile.json');
}

function readStateMap(stateFile: string): Record<string, ManagedProfile> {
  try {
    const parsed = JSON.parse(readFileSync(stateFile, 'utf8')) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const map: Record<string, ManagedProfile> = {};
    for (const [guildId, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== 'object') continue;
      const entry = value as Record<string, unknown>;
      if (typeof entry.nick !== 'string') continue;
      map[guildId] = {
        nick: entry.nick,
        icon: typeof entry.icon === 'string' ? entry.icon : null,
      };
    }
    return map;
  } catch {
    return {};
  }
}

function readManagedProfile(stateFile: string, guildId: string): ManagedProfile | null {
  return readStateMap(stateFile)[guildId] ?? null;
}

function writeManagedProfile(stateFile: string, guildId: string, profile: ManagedProfile): void {
  try {
    const map = readStateMap(stateFile);
    map[guildId] = profile;
    mkdirSync(dirname(stateFile), { recursive: true });
    writeFileSync(stateFile, JSON.stringify(map, null, 2), 'utf8');
  } catch {
    // Persisting cosmetic profile state must never fail a voice call.
  }
}

function deleteManagedProfile(stateFile: string, guildId: string): void {
  try {
    const map = readStateMap(stateFile);
    if (!(guildId in map)) return;
    delete map[guildId];
    mkdirSync(dirname(stateFile), { recursive: true });
    writeFileSync(stateFile, JSON.stringify(map, null, 2), 'utf8');
  } catch {
    // Persisting cosmetic profile state must never fail a voice call.
  }
}

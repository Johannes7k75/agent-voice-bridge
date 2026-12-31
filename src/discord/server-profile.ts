import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Guild } from 'discord.js';
import { z } from 'zod';
import { fittingEntries } from '../shared/schemas.ts';
import { withoutUndefined } from '../shared/values.ts';
import { isValidAvatarFile } from './app-identity.ts';
import { type BotProfile, clampNickname } from './profile-config.ts';

const managedProfileSchema = z.object({
  nick: z.string(),
  icon: z.string().trim().min(1).nullable().catch(null),
});
/** By the ID of the server. */
const stateSchema = fittingEntries(managedProfileSchema);

type ManagedProfile = z.infer<typeof managedProfileSchema>;

export interface ShowAssistantOptions {
  profile?: BotProfile;
  /** Path to persist bridge-managed profile per guild; `null` disables disk state. */
  stateFile?: string | null;
}

/**
 * Shows in the server who is speaking through the bot, by name and picture. Switching back to the
 * bot's default profile resets any nickname/avatar managed by this bridge while leaving nicknames
 * assigned by a person untouched. Discord limits avatar changes, so redundant writes are skipped.
 */
export async function showAssistant(
  guild: Guild,
  options: ShowAssistantOptions = {},
): Promise<void> {
  const stateFile = options.stateFile === undefined ? defaultStateFile(guild) : options.stateFile;
  const target = resolveTarget(options);

  const { nickname, avatar } = guild.members.me ?? (await guild.members.fetchMe());
  const managed = guild.id && stateFile ? readManagedProfile(stateFile, guild.id) : null;

  if (target === null) {
    const shouldReset =
      managed !== null && (nickname === managed.nick || (nickname === null && avatar !== null));
    if (shouldReset) {
      await guild.members.editMe({ nick: null, avatar: null });
      if (guild.id && stateFile) {
        deleteManagedProfile(stateFile, guild.id);
      }
    }
    return;
  }

  const iconPath = target.icon && isValidAvatarFile(target.icon) ? target.icon : null;
  const nickChanged = nickname !== target.name;
  if (nickChanged) {
    await guild.members.editMe({ nick: target.name });
  }

  if (iconPath !== null) {
    const needsAvatar = !avatar || nickChanged || (managed !== null && managed.icon !== iconPath);
    if (needsAvatar) {
      await guild.members.editMe({ avatar: iconPath });
    }
  } else if (avatar && (nickChanged || (managed !== null && managed.icon !== null))) {
    await guild.members.editMe({ avatar: null });
  }

  if (guild.id && stateFile) {
    writeManagedProfile(stateFile, guild.id, { nick: target.name, icon: iconPath });
  }
}

/** Returns nothing if the bot is to look like its own account. */
function resolveTarget({ profile }: ShowAssistantOptions): { name: string; icon?: string } | null {
  if (!profile || profile.useDefault || !profile.name?.trim()) {
    return null;
  }
  return withoutUndefined({ name: clampNickname(profile.name), icon: profile.icon });
}

function defaultStateFile(guild: Guild): string | null {
  if (!guild.id) {
    return null;
  }
  const base =
    process.env.XDG_STATE_HOME?.trim() || (homedir() ? join(homedir(), '.local/state') : '');
  return base
    ? join(base, 'dot-voice-bridge', 'profile.json')
    : join(tmpdir(), 'dot-voice-bridge-profile.json');
}

function readStateMap(stateFile: string): Record<string, ManagedProfile> {
  try {
    return stateSchema.parse(JSON.parse(readFileSync(stateFile, 'utf8')));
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
    if (!(guildId in map)) {
      return;
    }
    delete map[guildId];
    mkdirSync(dirname(stateFile), { recursive: true });
    writeFileSync(stateFile, JSON.stringify(map, null, 2), 'utf8');
  } catch {
    // Persisting cosmetic profile state must never fail a voice call.
  }
}

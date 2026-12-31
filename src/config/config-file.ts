import { readFileSync } from 'node:fs';
import type { ProfileConfig, ProfileOverride } from '../discord/profile-config.ts';
import { t } from '../i18n.ts';
import { defaultConfigFilePath } from './config-path.ts';
import type { Assistant, Settings } from './settings-file.ts';

export interface UserConfigEntry {
  id: string;
  name?: string;
  mayAssignWork?: boolean;
  /** Still in the file, but treated like somebody who is not listed. */
  disabled?: boolean;
}

export interface BotProfileEntry {
  label?: string;
  botToken?: string;
  guildId?: string;
  channelId?: string;
  consentConfirmed?: boolean;
  audioBackend?: string;
  captureDevice?: string;
  playbackDevice?: string;
  python?: string;
  speakerTags?: boolean;
  floorEnabled?: boolean;
  floorHoldMs?: number;
  floorMaxWaitMs?: number;
  floorTurnMs?: number;
  bargeInMs?: number;
  bargeInRms?: number;
  agentVadRms?: number;
  /** People who are not listed may be in the channel, but are not forwarded. */
  ignoreUnlistedUsers?: boolean;
  users?: UserConfigEntry[];
}

export interface TomlConfig {
  defaultProfile?: string;
  profiles: Record<string, BotProfileEntry>;
  mappings: ProfileConfig;
}

/** Reads and parses `config.toml`. Returns `null` when the file does not exist. */
export function readTomlConfig(
  filePath: string | null = defaultConfigFilePath(),
): TomlConfig | null {
  if (!filePath) return null;
  let content: string;
  try {
    content = readFileSync(filePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }

  let parsed: unknown;
  try {
    parsed = Bun.TOML.parse(content);
  } catch {
    throw new Error(t`config.toml could not be parsed.`);
  }
  if (!isRecord(parsed)) return { profiles: {}, mappings: {} };

  const defaultProfile = nonEmptyString(parsed.default_profile);
  const profiles: Record<string, BotProfileEntry> = {};
  if (isRecord(parsed.profiles)) {
    for (const [id, raw] of Object.entries(parsed.profiles)) {
      if (!id.trim() || !isRecord(raw)) continue;
      profiles[id.trim()] = parseBotProfile(raw);
    }
  }

  const mappings = isRecord(parsed.mappings) ? parseMappings(parsed.mappings) : {};
  return {
    ...(defaultProfile ? { defaultProfile } : {}),
    profiles,
    mappings,
  };
}

/** Converts a structured TOML bot profile into the flat settings map used by validation. */
export function profileToSettings(
  entry: BotProfileEntry,
  assistant: Assistant,
  isUnifiedDefault: boolean,
): Settings {
  const users = (entry.users ?? []).filter((user) => !user.disabled);
  const allowedIds = users.map((user) => user.id.trim()).filter(Boolean);
  const speakerLabels = users
    .filter((user) => user.id.trim() && user.name?.trim())
    .map((user) => `${user.id.trim()}:${user.name!.trim()}`);
  const dmTaskIds = users
    .filter((user) => user.id.trim() && user.mayAssignWork === true)
    .map((user) => user.id.trim());

  const defaultBackend = process.platform === 'win32' ? 'windows' : 'pipewire';
  const audioBackend = entry.audioBackend?.trim() || defaultBackend;
  let captureDevice = entry.captureDevice?.trim() || 'dot_bridge_out.monitor';
  let playbackDevice = entry.playbackDevice?.trim() || 'dot_bridge_in';

  if (
    assistant === 'claude' &&
    isUnifiedDefault &&
    audioBackend === 'pipewire' &&
    captureDevice === 'dot_bridge_out.monitor' &&
    playbackDevice === 'dot_bridge_in'
  ) {
    captureDevice = 'claude_bridge_out.monitor';
    playbackDevice = 'claude_bridge_in';
  }

  const settings: Record<string, string | undefined> = {
    DISCORD_BOT_TOKEN: entry.botToken,
    DISCORD_GUILD_ID: entry.guildId,
    DISCORD_CHANNEL_ID: entry.channelId,
    ALLOWED_USER_IDS: allowedIds.join(','),
    SPEAKER_LABELS: speakerLabels.join(','),
    DM_TASK_USER_IDS: dmTaskIds.join(','),
    CONSENT_CONFIRMED: entry.consentConfirmed ? 'yes' : 'no',
    IGNORE_UNLISTED_USERS: entry.ignoreUnlistedUsers ? 'yes' : 'no',
    AUDIO_BACKEND: audioBackend,
    CAPTURE_DEVICE: captureDevice,
    PLAYBACK_DEVICE: playbackDevice,
    PYTHON: entry.python,
    SPEAKER_TAGS: entry.speakerTags ? 'yes' : 'no',
  };
  if (entry.floorEnabled !== undefined) settings.FLOOR_ENABLED = entry.floorEnabled ? 'yes' : 'no';
  if (entry.floorHoldMs !== undefined) settings.FLOOR_HOLD_MS = String(entry.floorHoldMs);
  if (entry.floorMaxWaitMs !== undefined) settings.FLOOR_MAX_WAIT_MS = String(entry.floorMaxWaitMs);
  if (entry.floorTurnMs !== undefined) settings.FLOOR_TURN_MS = String(entry.floorTurnMs);
  if (entry.bargeInMs !== undefined) settings.BARGE_IN_MS = String(entry.bargeInMs);
  if (entry.bargeInRms !== undefined) settings.BARGE_IN_RMS = String(entry.bargeInRms);
  if (entry.agentVadRms !== undefined) settings.AGENT_VAD_RMS = String(entry.agentVadRms);
  return settings;
}

function parseBotProfile(raw: Record<string, unknown>): BotProfileEntry {
  const users: UserConfigEntry[] = [];
  if (Array.isArray(raw.users)) {
    for (const item of raw.users) {
      if (!isRecord(item)) continue;
      const id = nonEmptyString(item.id);
      if (!id) continue;
      const name = nonEmptyString(item.name);
      const mayAssignWork =
        typeof item.may_assign_work === 'boolean' ? item.may_assign_work : undefined;
      users.push({
        id,
        ...(name ? { name } : {}),
        ...(mayAssignWork !== undefined ? { mayAssignWork } : {}),
        // Anything unclear keeps the person out.
        ...((item.disabled ?? false) !== false ? { disabled: true } : {}),
      });
    }
  }

  const label = nonEmptyString(raw.label);
  const botToken = nonEmptyString(raw.bot_token);
  const guildId = nonEmptyString(raw.guild_id);
  const channelId = nonEmptyString(raw.channel_id);
  const audioBackend = nonEmptyString(raw.audio_backend);
  const captureDevice = nonEmptyString(raw.capture_device);
  const playbackDevice = nonEmptyString(raw.playback_device);
  const python = nonEmptyString(raw.python);
  const floorHoldMs = finiteNumber(raw.floor_hold_ms);
  const floorMaxWaitMs = finiteNumber(raw.floor_max_wait_ms);
  const floorTurnMs = finiteNumber(raw.floor_turn_ms);
  const bargeInMs = finiteNumber(raw.barge_in_ms);
  const bargeInRms = finiteNumber(raw.barge_in_rms);
  const agentVadRms = finiteNumber(raw.agent_vad_rms ?? raw.dot_vad_rms);

  return {
    ...(label ? { label } : {}),
    ...(botToken ? { botToken } : {}),
    ...(guildId ? { guildId } : {}),
    ...(channelId ? { channelId } : {}),
    ...(typeof raw.consent_confirmed === 'boolean'
      ? { consentConfirmed: raw.consent_confirmed }
      : {}),
    ...(typeof raw.ignore_unlisted_users === 'boolean'
      ? { ignoreUnlistedUsers: raw.ignore_unlisted_users }
      : {}),
    ...(audioBackend ? { audioBackend } : {}),
    ...(captureDevice ? { captureDevice } : {}),
    ...(playbackDevice ? { playbackDevice } : {}),
    ...(python ? { python } : {}),
    ...(typeof raw.speaker_tags === 'boolean' ? { speakerTags: raw.speaker_tags } : {}),
    ...(typeof raw.floor_enabled === 'boolean' ? { floorEnabled: raw.floor_enabled } : {}),
    ...(floorHoldMs !== undefined ? { floorHoldMs } : {}),
    ...(floorMaxWaitMs !== undefined ? { floorMaxWaitMs } : {}),
    ...(floorTurnMs !== undefined ? { floorTurnMs } : {}),
    ...(bargeInMs !== undefined ? { bargeInMs } : {}),
    ...(bargeInRms !== undefined ? { bargeInRms } : {}),
    ...(agentVadRms !== undefined ? { agentVadRms } : {}),
    ...(users.length ? { users } : {}),
  };
}

function parseMappings(raw: Record<string, unknown>): ProfileConfig {
  const claude = isRecord(raw.claude) ? parseMappingOverride(raw.claude) : undefined;
  const chatgpt = isRecord(raw.chatgpt) ? parseMappingOverride(raw.chatgpt) : undefined;
  const apps: Record<string, ProfileOverride> = {};
  if (isRecord(raw.apps)) {
    for (const [id, entry] of Object.entries(raw.apps)) {
      if (!id.trim() || !isRecord(entry)) continue;
      apps[id.trim()] = parseMappingOverride(entry);
    }
  }
  return {
    ...(claude ? { claude } : {}),
    ...(chatgpt ? { chatgpt } : {}),
    ...(Object.keys(apps).length ? { apps } : {}),
  };
}

function parseMappingOverride(raw: Record<string, unknown>): ProfileOverride {
  const name = nonEmptyString(raw.name);
  const icon = nonEmptyString(raw.icon);
  const useDefault =
    typeof raw.use_default === 'boolean'
      ? raw.use_default
      : typeof raw.useDefault === 'boolean'
        ? raw.useDefault
        : undefined;
  return {
    ...(name ? { name } : {}),
    ...(icon ? { icon } : {}),
    ...(useDefault !== undefined ? { useDefault } : {}),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

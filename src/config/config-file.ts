import { readFileSync } from 'node:fs';
import { t } from '../i18n.ts';
import { booleanOf, isRecord, numberOf, textOf, withoutUndefined } from '../shared/values.ts';
import { parseMappings, type ProfileConfig } from './app-mappings.ts';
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
  if (!filePath) {
    return null;
  }
  let content: string;
  try {
    content = readFileSync(filePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    throw error;
  }

  let parsed: unknown;
  try {
    parsed = Bun.TOML.parse(content);
  } catch {
    throw new Error(t('config.notReadable'));
  }
  if (!isRecord(parsed)) {
    return { profiles: {}, mappings: parseMappings({}) };
  }

  const defaultProfile = textOf(parsed.default_profile);
  const profiles: Record<string, BotProfileEntry> = {};
  if (isRecord(parsed.profiles)) {
    for (const [id, raw] of Object.entries(parsed.profiles)) {
      if (!id.trim() || !isRecord(raw)) {
        continue;
      }
      profiles[id.trim()] = parseBotProfile(raw);
    }
  }

  const mappings = parseMappings(parsed.mappings);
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
  // Windows has numbers instead of names, which only the user can choose.
  const [usualCapture, usualPlayback] =
    audioBackend === 'windows' ? ['', ''] : ['dot_bridge_out.monitor', 'dot_bridge_in'];
  let captureDevice = entry.captureDevice?.trim() || usualCapture;
  let playbackDevice = entry.playbackDevice?.trim() || usualPlayback;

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
  if (entry.floorEnabled !== undefined) {
    settings.FLOOR_ENABLED = entry.floorEnabled ? 'yes' : 'no';
  }
  if (entry.floorHoldMs !== undefined) {
    settings.FLOOR_HOLD_MS = String(entry.floorHoldMs);
  }
  if (entry.floorMaxWaitMs !== undefined) {
    settings.FLOOR_MAX_WAIT_MS = String(entry.floorMaxWaitMs);
  }
  if (entry.floorTurnMs !== undefined) {
    settings.FLOOR_TURN_MS = String(entry.floorTurnMs);
  }
  if (entry.bargeInMs !== undefined) {
    settings.BARGE_IN_MS = String(entry.bargeInMs);
  }
  if (entry.bargeInRms !== undefined) {
    settings.BARGE_IN_RMS = String(entry.bargeInRms);
  }
  if (entry.agentVadRms !== undefined) {
    settings.AGENT_VAD_RMS = String(entry.agentVadRms);
  }
  return settings;
}

function parseBotProfile(raw: Record<string, unknown>): BotProfileEntry {
  const users = Array.isArray(raw.users) ? raw.users.flatMap(parseUser) : [];
  return withoutUndefined({
    label: textOf(raw.label),
    botToken: textOf(raw.bot_token),
    guildId: textOf(raw.guild_id),
    channelId: textOf(raw.channel_id),
    consentConfirmed: booleanOf(raw.consent_confirmed),
    ignoreUnlistedUsers: booleanOf(raw.ignore_unlisted_users),
    audioBackend: textOf(raw.audio_backend),
    captureDevice: textOf(raw.capture_device),
    playbackDevice: textOf(raw.playback_device),
    python: textOf(raw.python),
    speakerTags: booleanOf(raw.speaker_tags),
    floorEnabled: booleanOf(raw.floor_enabled),
    floorHoldMs: numberOf(raw.floor_hold_ms),
    floorMaxWaitMs: numberOf(raw.floor_max_wait_ms),
    floorTurnMs: numberOf(raw.floor_turn_ms),
    bargeInMs: numberOf(raw.barge_in_ms),
    bargeInRms: numberOf(raw.barge_in_rms),
    agentVadRms: numberOf(raw.agent_vad_rms ?? raw.dot_vad_rms),
    users: users.length ? users : undefined,
  });
}

/** Returns nothing for an entry without an ID. */
function parseUser(raw: unknown): UserConfigEntry[] {
  if (!isRecord(raw)) {
    return [];
  }
  const id = textOf(raw.id);
  if (!id) {
    return [];
  }
  // Anything unclear keeps the person out.
  const isDisabled = (raw.disabled ?? false) !== false;
  return [
    withoutUndefined({
      id,
      name: textOf(raw.name),
      mayAssignWork: booleanOf(raw.may_assign_work),
      disabled: isDisabled || undefined,
    }),
  ];
}

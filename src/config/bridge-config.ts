import { t } from '../i18n.ts';
import { currentPlatform, validateAudioDevices } from '../platform/index.ts';
import type { Platform } from '../platform/types.ts';
import { projectFile } from '../shared/project-files.ts';
import { listSetting, readSettings, type Settings } from './settings-file.ts';
import { parseSpeakerNames, type SpeakerNames } from './speaker-names.ts';

export type AudioBackend = 'pulse' | 'pipewire' | 'windows';

export interface AudioConfig {
  backend: AudioBackend;
  /** Where the assistant's voice is recorded. */
  captureDevice: string;
  /** Where the assistant's microphone listens. */
  playbackDevice: string;
  /** Python interpreter for the Windows audio helper. */
  python: string;
}

export interface FloorConfig {
  enabled: boolean;
  /** Silence to wait for before the assistant starts to speak. */
  holdMs: number;
  /** Longest delay others can cause. A running turn is never cut. */
  maxWaitMs: number;
  /** Pauses up to this length still belong to the same turn. */
  turnMs: number;
}

export interface BridgeConfig {
  token: string;
  guildId: string;
  channelId: string;
  allowedUserIds: ReadonlySet<string>;
  /** Others may be in the channel, but are not forwarded. Otherwise the bot leaves. */
  ignoresStrangers: boolean;
  speakerNames: SpeakerNames;
  announceSpeakers: boolean;
  audio: AudioConfig;
  floor: FloorConfig;
  /** How long others must speak to interrupt the assistant. */
  bargeInMs: number;
  /** How loud they must be for that. */
  bargeInThreshold: number;
  /** Level from which the assistant's output counts as speech. */
  assistantThreshold: number;
}

const DISCORD_ID = /^\d{17,20}$/;
const MAX_PARTICIPANTS = 16;
const PLACEHOLDER_TOKEN = 'REPLACE_ME';

/** Reads and checks the settings of one profile. Throws a readable message without any values. */
export function loadBridgeConfig(
  directory?: string,
  profileId?: string,
  platform: Platform = currentPlatform(),
): BridgeConfig {
  return parseBridgeConfig(readSettings(directory, profileId, platform), platform);
}

export function parseBridgeConfig(
  settings: Settings,
  platform: Platform = currentPlatform(),
): BridgeConfig {
  if (settings.CONSENT_CONFIRMED !== 'yes') {
    throw new Error(t('config.consentMissing'));
  }
  const token = parseBotToken(settings);
  const allowedUserIds = parseAllowedUserIds(settings);
  return {
    token,
    guildId: discordId(settings.DISCORD_GUILD_ID, t('config.invalidServerId')),
    channelId: discordId(settings.DISCORD_CHANNEL_ID, t('config.invalidChannelId')),
    allowedUserIds,
    ignoresStrangers: settings.IGNORE_UNLISTED_USERS === 'yes',
    speakerNames: parseSpeakerNames(settings.SPEAKER_LABELS ?? '', allowedUserIds),
    announceSpeakers: settings.SPEAKER_TAGS === 'yes',
    audio: parseAudioConfig(settings, platform),
    floor: {
      enabled: settings.FLOOR_ENABLED !== 'no',
      holdMs: numberSetting(settings, 'FLOOR_HOLD_MS', { fallback: 350, min: 100, max: 2000 }),
      maxWaitMs: numberSetting(settings, 'FLOOR_MAX_WAIT_MS', {
        fallback: 1200,
        min: 0,
        max: 5000,
      }),
      turnMs: numberSetting(settings, 'FLOOR_TURN_MS', { fallback: 900, min: 200, max: 3000 }),
    },
    bargeInMs: numberSetting(settings, 'BARGE_IN_MS', { fallback: 400, min: 100, max: 2000 }),
    bargeInThreshold: numberSetting(settings, 'BARGE_IN_RMS', {
      fallback: 35,
      min: 35,
      max: 10_000,
    }),
    assistantThreshold: numberSetting(settings, 'AGENT_VAD_RMS', {
      fallback: 80,
      min: 10,
      max: 5000,
    }),
  };
}

export function parseBotToken(settings: Settings): string {
  const token = settings.DISCORD_BOT_TOKEN?.trim();
  if (!token || token === PLACEHOLDER_TOKEN) {
    throw new Error(t('config.tokenMissing'));
  }
  return token;
}

/** A relative path belongs to the project, a bare name such as `python3` is looked up in PATH. */
export function pythonProgram(settings: Settings, platform: Platform = currentPlatform()): string {
  const configured = settings.PYTHON?.trim();
  if (configured) {
    return /[\\/]/.test(configured) ? projectFile(configured) : configured;
  }
  return projectFile(platform.process.defaultVenvPython);
}

function parseAllowedUserIds(settings: Settings): ReadonlySet<string> {
  const ids = new Set(listSetting(settings, 'ALLOWED_USER_IDS'));
  const valid = [...ids].every((id) => DISCORD_ID.test(id));
  if (ids.size < 1 || ids.size > MAX_PARTICIPANTS || !valid) {
    throw new Error(t('config.invalidAllowedUsers'));
  }
  return ids;
}

function parseAudioConfig(settings: Settings, platform: Platform): AudioConfig {
  const backend = settings.AUDIO_BACKEND || platform.audio.defaultFallbackBackend;
  if (!isAudioBackend(backend)) {
    throw new Error(t('config.unknownSoundSystem'));
  }
  const captureDevice = settings.CAPTURE_DEVICE?.trim();
  const playbackDevice = settings.PLAYBACK_DEVICE?.trim();
  if (!captureDevice || !playbackDevice) {
    throw new Error(t('config.devicesMissing'));
  }
  validateAudioDevices(backend, captureDevice, playbackDevice);
  return { backend, captureDevice, playbackDevice, python: pythonProgram(settings, platform) };
}

function isAudioBackend(value: string): value is AudioBackend {
  return value === 'pulse' || value === 'pipewire' || value === 'windows';
}

function discordId(setting: string | undefined, problem: string): string {
  const value = setting?.trim() ?? '';
  if (!DISCORD_ID.test(value)) {
    throw new Error(problem);
  }
  return value;
}

function numberSetting(
  settings: Settings,
  key: string,
  { fallback, min, max }: { fallback: number; min: number; max: number },
): number {
  const value = Number(settings[key] || fallback);
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(t('config.outOfRange', { name: key.toLowerCase(), min, max }));
  }
  return value;
}

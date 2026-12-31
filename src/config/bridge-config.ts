import { t } from '../i18n.ts';
import { projectFile } from '../shared/project-files.ts';
import { type Assistant, listSetting, readSettings, type Settings } from './settings-file.ts';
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
  assistant: Assistant;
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

const CONSENT_MISSING: Record<Assistant, string> = {
  chatgpt: t`The consent is missing. Confirm it in the settings once everybody agreed to their voice being sent to ChatGPT.`,
  claude: t`The consent is missing. Confirm it in the settings once everybody agreed to their voice being sent to Claude.`,
};

/** Reads and checks the settings of one assistant. Throws a readable message without any values. */
export function loadBridgeConfig(
  assistant: Assistant,
  directory?: string,
  profileId?: string,
): BridgeConfig {
  const settings = readSettings(assistant, directory, profileId);
  // Lets one single Claude call start without storing the consent for later calls.
  const consentForThisCall = assistant === 'claude' && process.env.CLAUDE_CALL_CONSENT === 'yes';
  return parseBridgeConfig(
    consentForThisCall ? { ...settings, CONSENT_CONFIRMED: 'yes' } : settings,
    assistant,
  );
}

export function parseBridgeConfig(
  settings: Settings,
  assistant: Assistant = 'chatgpt',
): BridgeConfig {
  if (settings.CONSENT_CONFIRMED !== 'yes') {
    throw new Error(CONSENT_MISSING[assistant]);
  }
  const token = parseBotToken(settings);
  const allowedUserIds = parseAllowedUserIds(settings);
  return {
    assistant,
    token,
    guildId: discordId(settings.DISCORD_GUILD_ID, t`The server ID is missing or invalid.`),
    channelId: discordId(
      settings.DISCORD_CHANNEL_ID,
      t`The voice channel is missing or its ID is invalid.`,
    ),
    allowedUserIds,
    ignoresStrangers: settings.IGNORE_UNLISTED_USERS === 'yes',
    speakerNames: parseSpeakerNames(settings.SPEAKER_LABELS ?? '', allowedUserIds),
    announceSpeakers: settings.SPEAKER_TAGS === 'yes',
    audio: parseAudioConfig(settings),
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
    assistantThreshold: numberSetting(settings, agentThresholdKey(settings), {
      fallback: 80,
      min: 10,
      max: 5000,
    }),
  };
}

/** Files from before the app was renamed still have the old name. */
function agentThresholdKey({ AGENT_VAD_RMS, DOT_VAD_RMS }: Settings): string {
  return DOT_VAD_RMS && !AGENT_VAD_RMS ? 'DOT_VAD_RMS' : 'AGENT_VAD_RMS';
}

export function parseBotToken(settings: Settings): string {
  const token = settings.DISCORD_BOT_TOKEN?.trim();
  if (!token || token === PLACEHOLDER_TOKEN) {
    throw new Error(
      t`The bot token is missing. Enter it in the settings, never the token of a user account.`,
    );
  }
  return token;
}

/** A relative path belongs to the project, a bare name such as `python3` is looked up in PATH. */
export function pythonProgram(settings: Settings): string {
  const configured = settings.PYTHON?.trim();
  if (configured) {
    return /[\\/]/.test(configured) ? projectFile(configured) : configured;
  }
  return projectFile(
    process.platform === 'win32' ? '.venv\\Scripts\\python.exe' : '.venv/bin/python',
  );
}

function parseAllowedUserIds(settings: Settings): ReadonlySet<string> {
  const ids = new Set(listSetting(settings, 'ALLOWED_USER_IDS'));
  const valid = [...ids].every((id) => DISCORD_ID.test(id));
  if (ids.size < 1 || ids.size > MAX_PARTICIPANTS || !valid) {
    throw new Error(
      t`The list of allowed users must have 1 to 16 people or bots with valid Discord IDs.`,
    );
  }
  return ids;
}

function parseAudioConfig(settings: Settings): AudioConfig {
  const backend = settings.AUDIO_BACKEND || (process.platform === 'win32' ? 'windows' : 'pulse');
  if (!isAudioBackend(backend)) {
    throw new Error(t`Unknown sound system. Use pipewire, pulse or windows.`);
  }
  const captureDevice = settings.CAPTURE_DEVICE?.trim();
  const playbackDevice = settings.PLAYBACK_DEVICE?.trim();
  if (!captureDevice || !playbackDevice) {
    throw new Error(t`The audio devices are missing. Enter both in the settings.`);
  }
  return { backend, captureDevice, playbackDevice, python: pythonProgram(settings) };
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
    throw new Error(t`${key} must be between ${min} and ${max}.`);
  }
  return value;
}

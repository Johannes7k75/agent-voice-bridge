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
  chatgpt:
    'CONSENT_CONFIRMED=yes erst setzen, wenn alle Teilnehmer der Weiterleitung an die Dots zugestimmt haben.',
  claude:
    'Alle Teilnehmer müssen der Weiterleitung an Claude ausdrücklich zustimmen; danach CONSENT_CONFIRMED=yes setzen.',
};

/** Reads and checks the settings of one assistant. Throws a readable message without any values. */
export function loadBridgeConfig(assistant: Assistant, directory?: string): BridgeConfig {
  const settings = readSettings(assistant, directory);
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
  if (settings.CONSENT_CONFIRMED !== 'yes') throw new Error(CONSENT_MISSING[assistant]);
  const token = parseBotToken(settings);
  const allowedUserIds = parseAllowedUserIds(settings);
  return {
    assistant,
    token,
    guildId: discordId(settings, 'DISCORD_GUILD_ID'),
    channelId: discordId(settings, 'DISCORD_CHANNEL_ID'),
    allowedUserIds,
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
    assistantThreshold: numberSetting(settings, 'DOT_VAD_RMS', {
      fallback: 80,
      min: 10,
      max: 5000,
    }),
  };
}

export function parseBotToken(settings: Settings): string {
  const token = settings.DISCORD_BOT_TOKEN?.trim();
  if (!token || token === PLACEHOLDER_TOKEN) {
    throw new Error('DISCORD_BOT_TOKEN fehlt. Nur Bot-Token verwenden, niemals Nutzer-Token.');
  }
  return token;
}

/** A relative path belongs to the project, a bare name such as `python3` is looked up in PATH. */
export function pythonProgram(settings: Settings): string {
  const configured = settings.PYTHON?.trim();
  if (configured) return /[\\/]/.test(configured) ? projectFile(configured) : configured;
  return projectFile(
    process.platform === 'win32' ? '.venv\\Scripts\\python.exe' : '.venv/bin/python',
  );
}

function parseAllowedUserIds(settings: Settings): ReadonlySet<string> {
  const ids = new Set(listSetting(settings, 'ALLOWED_USER_IDS'));
  const valid = [...ids].every((id) => DISCORD_ID.test(id));
  if (ids.size < 1 || ids.size > MAX_PARTICIPANTS || !valid) {
    throw new Error(
      'ALLOWED_USER_IDS muss die explizit erlaubten Teilnehmer- und anderen Bot-IDs enthalten.',
    );
  }
  return ids;
}

function parseAudioConfig(settings: Settings): AudioConfig {
  const backend = settings.AUDIO_BACKEND || (process.platform === 'win32' ? 'windows' : 'pulse');
  if (!isAudioBackend(backend)) {
    throw new Error('AUDIO_BACKEND muss pulse, pipewire oder windows sein.');
  }
  const captureDevice = settings.CAPTURE_DEVICE?.trim();
  const playbackDevice = settings.PLAYBACK_DEVICE?.trim();
  if (!captureDevice || !playbackDevice) {
    throw new Error(
      'CAPTURE_DEVICE und PLAYBACK_DEVICE ausdrücklich setzen (keine Standard-Mikrofone).',
    );
  }
  return { backend, captureDevice, playbackDevice, python: pythonProgram(settings) };
}

function isAudioBackend(value: string): value is AudioBackend {
  return value === 'pulse' || value === 'pipewire' || value === 'windows';
}

function discordId(settings: Settings, key: string): string {
  const value = settings[key]?.trim() ?? '';
  if (!DISCORD_ID.test(value)) throw new Error(`${key} muss eine Discord-ID sein.`);
  return value;
}

function numberSetting(
  settings: Settings,
  key: string,
  { fallback, min, max }: { fallback: number; min: number; max: number },
): number {
  const value = Number(settings[key] || fallback);
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${key} muss zwischen ${min} und ${max} liegen.`);
  }
  return value;
}

import type { Readable, Writable } from 'node:stream';
import type { CommandContext } from '../commands/command.ts';
import type { AudioBackend, AudioConfig, BridgeConfig } from '../config/bridge-config.ts';
import type { Leftovers, RepairResult } from './shared/leftovers.ts';

export type PlatformId = 'linux' | 'windows' | 'unsupported';

export interface SpawnOptions {
  readonly detached: boolean;
  readonly windowsHide: boolean;
}

export interface ManualDevicePair {
  captureDevice: string;
  playbackDevice: string;
}

/** The assistant's voice and microphone as two raw PCM streams. */
export interface AudioDevices {
  capture: Readable;
  playback: Writable;
  /** Resolves once the real audio connections are verified. No audio may be forwarded before. */
  ready: Promise<void>;
  /** Whether the backend actively verifies live audio routes during the call. */
  readonly verifiesRoutes: boolean;
  close(): void;
}

/** Called once something is wrong with the devices. The bridge must stop then. */
export type FailureHandler = (reason: string) => void;

/** Told regularly which other programs hear the call. Only PipeWire can tell. */
export type ListenersHandler = (names: string[]) => void;

/** Told about a problem that does not end the call. */
export type WarningHandler = (text: string) => void;

export type OpenAudioDevices = (
  config: AudioConfig,
  onFailure: FailureHandler,
  onListeners?: ListenersHandler,
  onWarning?: WarningHandler,
) => AudioDevices;

export interface AudioPlatform {
  readonly defaultBackend: AudioBackend;
  readonly defaultFallbackBackend: AudioBackend;
  readonly supportedBackends: readonly AudioBackend[];
  defaultManualDevices(backend: AudioBackend): ManualDevicePair;
  validateDevices(backend: AudioBackend, captureDevice: string, playbackDevice: string): void;
  resolveManualDevices(
    audio: Pick<AudioConfig, 'captureDevice' | 'playbackDevice'>,
  ): ManualDevicePair;
  readonly openDevices: OpenAudioDevices;
}

export interface ActiveApp {
  id: string;
  name: string;
  hasOutput: boolean;
  hasInput: boolean;
  running: boolean;
}

export interface FollowAppOptions {
  appId: string;
  profileId?: string;
}

export interface AppRoutingPlatform {
  readonly supported: boolean;
  listActiveApps(): Promise<ActiveApp[]>;
  followApp(options: FollowAppOptions, context: CommandContext): Promise<void>;
  describeAppAudio(appId: string): Promise<string[]>;
}

export interface LeftoversPlatform {
  readonly supported: boolean;
  find(): Promise<Leftovers>;
  repair(): Promise<RepairResult>;
}

export interface InstalledAppEntry {
  stem: string;
  fileName: string;
  name?: string;
  execBase?: string;
  icon?: string;
  wmClass?: string;
  noDisplay: boolean;
}

export interface AppCatalog {
  findEntry(appId: string, fallbackName?: string): InstalledAppEntry | undefined;
  matchesSameInstalledApp(appId: string, otherId: string, fallbackName?: string): boolean;
  resolveIcon(candidate: string): string | undefined;
}

/** Makes the window show up in the app menu, with its icon and found by a text search. */
export interface MenuEntry {
  /** Where the entry is or would be. */
  path: string;
  create(program: string): Promise<void>;
  remove(): void;
}

export interface MenuEntryPlatform {
  create(folder?: string): MenuEntry;
}

export interface AudioDiagnosticsContext {
  config?: BridgeConfig;
  profileId?: string;
  readFallbackPython: () => string;
  printResult: (ok: boolean, text: string, required?: boolean) => void;
}

export interface DiagnosticsPlatform {
  requiredPrograms(backend: AudioBackend): readonly string[];
  diagnoseAudioDevices(context: AudioDiagnosticsContext): Promise<boolean>;
}

export interface ProcessPlatform {
  readonly spawnOptions: SpawnOptions;
  readonly defaultVenvPython: string;
  readonly windowExecutable: string;
  hasGraphicalSession(): boolean;
}

export interface Platform {
  readonly id: PlatformId;
  readonly audio: AudioPlatform;
  readonly appRouting: AppRoutingPlatform;
  readonly leftovers: LeftoversPlatform;
  readonly appCatalog: AppCatalog;
  readonly menuEntry: MenuEntryPlatform;
  readonly diagnostics: DiagnosticsPlatform;
  readonly process: ProcessPlatform;
}

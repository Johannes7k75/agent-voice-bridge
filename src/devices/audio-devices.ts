import type { Readable, Writable } from 'node:stream';
import type { AudioConfig } from '../config/bridge-config.ts';
import { openPipeWireDevices } from './pipewire-devices.ts';
import { openPulseDevices } from './pulse-devices.ts';
import { openWindowsDevices } from './windows-devices.ts';

/** The assistant's voice and microphone as two raw PCM streams. */
export interface AudioDevices {
  capture: Readable;
  playback: Writable;
  /** Resolves once the real audio connections are verified. No audio may be forwarded before. */
  ready: Promise<void>;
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

export const openAudioDevices: OpenAudioDevices = (config, onFailure, onListeners, onWarning) => {
  switch (config.backend) {
    case 'pulse':
      return openPulseDevices(config, onFailure);
    case 'pipewire':
      return openPipeWireDevices(config, onFailure, onListeners);
    case 'windows':
      return openWindowsDevices(config, onFailure, onWarning);
  }
};

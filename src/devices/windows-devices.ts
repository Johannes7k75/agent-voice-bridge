import type { AudioConfig } from '../config/bridge-config.ts';
import { projectFile } from '../shared/project-files.ts';
import type { AudioDevices, FailureHandler } from './audio-devices.ts';
import { AudioProcesses } from './audio-processes.ts';

/** Small PortAudio program, since Windows has no command line tools for raw PCM. */
export const WINDOWS_HELPER = projectFile('scripts/audio_windows.py');

export function openWindowsDevices(config: AudioConfig, onFailure: FailureHandler): AudioDevices {
  const processes = new AudioProcesses(onFailure);
  const capture = processes.startCapture(config.python, [
    WINDOWS_HELPER,
    'capture',
    config.captureDevice,
  ]);
  const playback = processes.startPlayback(config.python, [
    WINDOWS_HELPER,
    'playback',
    config.playbackDevice,
  ]);
  return {
    capture: capture.stdout,
    playback: playback.stdin,
    // The device numbers are chosen explicitly, and Windows does not move streams by itself.
    ready: Promise.resolve(),
    close: () => processes.close(),
  };
}

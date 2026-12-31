// Windows only: uses PortAudio, usually with Voicemeeter.
import type { AudioConfig } from '../config/bridge-config.ts';
import { runProgram } from '../shared/programs.ts';
import { projectFile } from '../shared/project-files.ts';
import type { AudioDevices, FailureHandler, WarningHandler } from './audio-devices.ts';
import { AudioProcesses } from './audio-processes.ts';

/** Small PortAudio program, since Windows has no command line tools for raw PCM. */
export const WINDOWS_HELPER = projectFile('scripts/audio_windows.py');

const CHECK_TIMEOUT_MS = 20_000;

/** What would keep the devices silent. Without numbers, all devices are checked. */
export async function deviceWarnings(python: string, devices: string[] = []): Promise<string[]> {
  try {
    const output = await runProgram(
      python,
      [WINDOWS_HELPER, 'check', ...devices],
      CHECK_TIMEOUT_MS,
    );
    return output.split(/\r?\n/).filter(Boolean);
  } catch {
    return []; // Opening the devices reports the same problem.
  }
}

export function openWindowsDevices(
  config: AudioConfig,
  onFailure: FailureHandler,
  onWarning?: WarningHandler,
): AudioDevices {
  void deviceWarnings(config.python, [config.captureDevice, config.playbackDevice]).then((texts) =>
    texts.forEach((text) => onWarning?.(text)),
  );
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

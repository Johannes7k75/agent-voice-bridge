// Windows only: uses PortAudio, usually with Voicemeeter.
import { t } from '../../../i18n.ts';
import { runProgram } from '../../../shared/programs.ts';
import { projectFile } from '../../../shared/project-files.ts';
import { AudioProcesses } from '../../shared/audio-processes.ts';
import type {
  AudioDevices,
  AudioPlatform,
  FailureHandler,
  OpenAudioDevices,
  WarningHandler,
} from '../../types.ts';
import { windowsProcess } from '../process.ts';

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

export const openWindowsDevices: OpenAudioDevices = (
  config,
  onFailure: FailureHandler,
  _onListeners,
  onWarning?: WarningHandler,
): AudioDevices => {
  void deviceWarnings(config.python, [config.captureDevice, config.playbackDevice]).then((texts) =>
    texts.forEach((text) => onWarning?.(text)),
  );
  const processes = new AudioProcesses(onFailure, windowsProcess.spawnOptions);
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
    verifiesRoutes: false,
    close: () => processes.close(),
  };
};

export const windowsAudioPlatform: AudioPlatform = {
  defaultBackend: 'windows',
  defaultFallbackBackend: 'windows',
  supportedBackends: ['windows'],
  defaultManualDevices: () => ({ captureDevice: '', playbackDevice: '' }),
  validateDevices(_backend, captureDevice, playbackDevice) {
    // Found out here, before the bot joins the channel.
    if (![captureDevice, playbackDevice].every((id) => /^\d+$/.test(id))) {
      throw new Error(t('windowsAudio.numericIdNeeded'));
    }
  },
  resolveManualDevices: ({ captureDevice, playbackDevice }) => ({ captureDevice, playbackDevice }),
  openDevices: openWindowsDevices,
};

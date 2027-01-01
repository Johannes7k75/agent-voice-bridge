// Windows only: lists PortAudio devices and checks Voicemeeter state via audio_windows.py.
import { spawnSync } from 'node:child_process';
import { t } from '../../i18n.ts';
import type { DiagnosticsPlatform } from '../types.ts';
import { deviceWarnings, WINDOWS_HELPER } from './audio/windows-devices.ts';

export const windowsDiagnostics: DiagnosticsPlatform = {
  requiredPrograms: () => [],
  async diagnoseAudioDevices({ config, readFallbackPython, printResult }) {
    const python = config?.audio.python ?? readFallbackPython();
    const ok = runVisibly(python, [WINDOWS_HELPER, 'list']);
    const chosen = config && [config.audio.captureDevice, config.audio.playbackDevice];
    for (const text of await deviceWarnings(python, chosen)) {
      printResult(false, text, chosen !== undefined);
    }
    console.log(t('doctor.checkRoutesManually'));
    return ok;
  },
};

function runVisibly(program: string, args: string[]): boolean {
  const { error, status } = spawnSync(program, args, { stdio: 'inherit', timeout: 5000 });
  if (error) {
    console.error(`${program}: ${error.message}`);
  }
  return !error && status === 0;
}

// Linux only: checks PipeWire/PulseAudio tools and lists audio sources/sinks.
import { spawnSync } from 'node:child_process';
import { t } from '../../i18n.ts';
import type { DiagnosticsPlatform } from '../types.ts';

export const linuxDiagnostics: DiagnosticsPlatform = {
  requiredPrograms(backend) {
    return backend === 'pipewire'
      ? ['pw-cat', 'pw-dump', 'pw-link', 'pactl']
      : ['parec', 'pacat', 'pactl'];
  },
  diagnoseAudioDevices() {
    let ok = true;
    for (const kind of ['sources', 'sinks'] as const) {
      console.log(`\n${kind === 'sources' ? t('doctor.capture') : t('doctor.playback')}:`);
      if (!runVisibly('pactl', ['list', 'short', kind])) {
        ok = false;
      }
    }
    return Promise.resolve(ok);
  },
};

function runVisibly(program: string, args: string[]): boolean {
  const { error, status } = spawnSync(program, args, { stdio: 'inherit', timeout: 5000 });
  if (error) {
    console.error(`${program}: ${error.message}`);
  }
  return !error && status === 0;
}

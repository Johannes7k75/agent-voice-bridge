// Linux only: needs PipeWire or PulseAudio.
import { t } from '../../../i18n.ts';
import type { AudioPlatform, OpenAudioDevices } from '../../types.ts';
import { devicesWithoutApp } from '../pipewire/bridge-sinks.ts';
import { openPipeWireDevices } from './pipewire-devices.ts';
import { openPulseDevices } from './pulse-devices.ts';

const openLinuxDevices: OpenAudioDevices = (config, onFailure, onListeners) => {
  switch (config.backend) {
    case 'pulse':
      return openPulseDevices(config, onFailure);
    case 'pipewire':
      return openPipeWireDevices(config, onFailure, onListeners);
    default:
      throw new Error(t('config.unknownSoundSystem'));
  }
};

export const linuxAudioPlatform: AudioPlatform = {
  defaultBackend: 'pipewire',
  defaultFallbackBackend: 'pulse',
  supportedBackends: ['pipewire', 'pulse'],
  defaultManualDevices: () => ({
    captureDevice: 'dot_bridge_out.monitor',
    playbackDevice: 'dot_bridge_in',
  }),
  validateDevices: () => {},
  resolveManualDevices: devicesWithoutApp,
  openDevices: openLinuxDevices,
};

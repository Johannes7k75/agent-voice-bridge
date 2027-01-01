// Single composition root for OS selection in TypeScript.
import type { AudioBackend } from '../config/bridge-config.ts';
import { linuxAudioPlatform } from './linux/audio/audio-devices.ts';
import { createLinuxPlatform } from './linux/index.ts';
import type { ManualDevicePair, Platform } from './types.ts';
import { createUnsupportedPlatform } from './unsupported.ts';
import { windowsAudioPlatform } from './windows/audio/windows-devices.ts';
import { createWindowsPlatform } from './windows/index.ts';

let cached: Platform | undefined;

export function createPlatform(os: NodeJS.Platform = process.platform): Platform {
  switch (os) {
    case 'linux':
      return createLinuxPlatform();
    case 'win32':
      return createWindowsPlatform();
    default:
      return createUnsupportedPlatform();
  }
}

export function currentPlatform(): Platform {
  cached ??= createPlatform(process.platform);
  return cached;
}

/** Backend-specific defaults, usable on any host OS (e.g. for config tests). */
export function defaultManualDevicesFor(backend: AudioBackend): ManualDevicePair {
  return backend === 'windows'
    ? windowsAudioPlatform.defaultManualDevices(backend)
    : linuxAudioPlatform.defaultManualDevices(backend);
}

/** Backend-specific device validation, usable on any host OS (e.g. for config tests). */
export function validateAudioDevices(
  backend: AudioBackend,
  captureDevice: string,
  playbackDevice: string,
): void {
  if (backend === 'windows') {
    windowsAudioPlatform.validateDevices(backend, captureDevice, playbackDevice);
  } else {
    linuxAudioPlatform.validateDevices(backend, captureDevice, playbackDevice);
  }
}

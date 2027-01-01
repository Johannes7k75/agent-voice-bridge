import { t } from '../i18n.ts';
import { projectFile } from '../shared/project-files.ts';
import { EMPTY_LEFTOVERS } from './shared/leftovers.ts';
import type { Platform } from './types.ts';

/** Fallback implementation for unsupported operating systems such as macOS. */
export function createUnsupportedPlatform(): Platform {
  return {
    id: 'unsupported',
    audio: {
      defaultBackend: 'pulse',
      defaultFallbackBackend: 'pulse',
      supportedBackends: [],
      defaultManualDevices: () => ({
        captureDevice: 'dot_bridge_out.monitor',
        playbackDevice: 'dot_bridge_in',
      }),
      validateDevices: () => {},
      resolveManualDevices: ({ captureDevice, playbackDevice }) => ({
        captureDevice,
        playbackDevice,
      }),
      openDevices: () => {
        throw new Error(t('mode.app.linuxNeeded'));
      },
    },
    appRouting: {
      supported: false,
      listActiveApps: () => Promise.resolve([]),
      followApp: () => Promise.reject(new Error(t('mode.app.linuxNeeded'))),
      describeAppAudio: () => Promise.resolve([]),
    },
    leftovers: {
      supported: false,
      find: () => Promise.resolve({ ...EMPTY_LEFTOVERS }),
      repair: () => Promise.resolve({ ...EMPTY_LEFTOVERS, repaired: false }),
    },
    appCatalog: {
      findEntry: () => undefined,
      matchesSameInstalledApp: () => false,
      resolveIcon: () => undefined,
    },
    menuEntry: {
      create: () => {
        throw new Error(t('menuEntry.notSupported'));
      },
    },
    diagnostics: {
      requiredPrograms: () => [],
      diagnoseAudioDevices: () => Promise.resolve(true),
    },
    process: {
      spawnOptions: { detached: true, windowsHide: true },
      defaultVenvPython: '.venv/bin/python',
      windowExecutable: projectFile('app/target/release/dot-voice-bridge-app'),
      hasGraphicalSession: () => true,
    },
  };
}

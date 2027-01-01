// Windows only: composes the Windows platform implementation.
import { t } from '../../i18n.ts';
import { EMPTY_LEFTOVERS } from '../shared/leftovers.ts';
import type { Platform } from '../types.ts';
import { createWindowsAppCatalog } from './app-catalog.ts';
import { windowsAudioPlatform } from './audio/windows-devices.ts';
import { windowsDiagnostics } from './diagnostics.ts';
import { createWindowsMenuEntry } from './menu-entry.ts';
import { windowsProcess } from './process.ts';

export function createWindowsPlatform(): Platform {
  return {
    id: 'windows',
    audio: windowsAudioPlatform,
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
    appCatalog: createWindowsAppCatalog(),
    menuEntry: { create: createWindowsMenuEntry },
    diagnostics: windowsDiagnostics,
    process: windowsProcess,
  };
}

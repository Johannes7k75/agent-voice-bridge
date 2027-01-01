// Linux only: composes the Linux platform implementation.
import type { Platform } from '../types.ts';
import { createLinuxAppCatalog } from './app-catalog.ts';
import { linuxAudioPlatform } from './audio/audio-devices.ts';
import { linuxDiagnostics } from './diagnostics.ts';
import { createLinuxMenuEntry } from './menu-entry.ts';
import { describeAppAudio } from './modes/app-mode.ts';
import { findLeftovers, repairLeftovers } from './modes/audio-leftovers.ts';
import { followApp } from './modes/follow-app.ts';
import { listActiveApps } from './pipewire/app-route.ts';
import { readAudioGraph } from './pipewire/audio-graph.ts';
import { linuxProcess } from './process.ts';

export function createLinuxPlatform(): Platform {
  return {
    id: 'linux',
    audio: linuxAudioPlatform,
    appRouting: {
      supported: true,
      listActiveApps: async () => listActiveApps(await readAudioGraph(2000)),
      followApp,
      describeAppAudio: async (appId) => describeAppAudio(await readAudioGraph(), appId),
    },
    leftovers: {
      supported: true,
      find: () => findLeftovers(),
      repair: () => repairLeftovers(),
    },
    appCatalog: createLinuxAppCatalog(),
    menuEntry: { create: createLinuxMenuEntry },
    diagnostics: linuxDiagnostics,
    process: linuxProcess,
  };
}

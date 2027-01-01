import { projectFile } from '../../shared/project-files.ts';
import type { ProcessPlatform } from '../types.ts';

export const linuxProcess: ProcessPlatform = {
  spawnOptions: { detached: true, windowsHide: true },
  defaultVenvPython: '.venv/bin/python',
  windowExecutable: projectFile('app/target/release/dot-voice-bridge-app'),
  hasGraphicalSession: () => Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY),
};

import { projectFile } from '../../shared/project-files.ts';
import type { ProcessPlatform } from '../types.ts';

export const windowsProcess: ProcessPlatform = {
  spawnOptions: { detached: false, windowsHide: true },
  defaultVenvPython: '.venv\\Scripts\\python.exe',
  windowExecutable: projectFile('app/target/release/dot-voice-bridge-app.exe'),
  hasGraphicalSession: () => true,
};

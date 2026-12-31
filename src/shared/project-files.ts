import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PROJECT_ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** Every command works from any folder, so project files are never looked up in the current one. */
export function projectFile(path: string): string {
  return isAbsolute(path) ? path : join(PROJECT_ROOT, path);
}

/** The built window. */
export const WINDOW_PROGRAM = projectFile(
  `app/target/release/dot-voice-bridge-app${process.platform === 'win32' ? '.exe' : ''}`,
);

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { PROJECT_ROOT } from '../shared/project-files.ts';

export type Assistant = 'chatgpt' | 'claude';
export type Settings = Readonly<Record<string, string | undefined>>;

/** Each assistant has its own Discord bot and therefore its own file. They are never mixed. */
export const SETTINGS_FILES: Record<Assistant, string> = {
  chatgpt: '.env',
  claude: '.env.claude',
};

export function readSettings(assistant: Assistant, directory = PROJECT_ROOT): Settings {
  const file = SETTINGS_FILES[assistant];
  try {
    return parseEnv(readFileSync(join(directory, file), 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    throw new Error(`${file} fehlt. Vorlage kopieren und ausfüllen: cp ${file}.example ${file}`, {
      cause: error,
    });
  }
}

/** Splits a comma-separated setting such as `ALLOWED_USER_IDS`. */
export function listSetting(settings: Settings, key: string): string[] {
  return (settings[key] ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

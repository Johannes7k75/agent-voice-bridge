import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { t } from '../i18n.ts';
import { PROJECT_ROOT } from '../shared/project-files.ts';
import { profileToSettings, readTomlConfig } from './config-file.ts';
import { defaultConfigFilePath } from './config-path.ts';

export type Assistant = 'chatgpt' | 'claude';
export type Settings = Readonly<Record<string, string | undefined>>;

/** Each assistant has its own legacy settings file when no unified config.toml is present. */
const SETTINGS_FILES: Record<Assistant, string> = {
  chatgpt: '.env',
  claude: '.env.claude',
};

export function readSettings(
  assistant: Assistant,
  directory?: string,
  profileId?: string,
): Settings {
  const configPath =
    directory !== undefined ? join(directory, 'config.toml') : defaultConfigFilePath();
  const toml = readTomlConfig(configPath);
  if (toml) {
    const requested = profileId?.trim();
    if (requested) {
      const selected = toml.profiles[requested];
      if (!selected) {
        throw new Error(t`Unknown profile: ${requested}.`);
      }
      const isUnified = Object.keys(toml.profiles).length === 1 || requested !== assistant;
      return profileToSettings(selected, assistant, isUnified);
    }
    const dedicated = toml.profiles[assistant];
    if (dedicated) {
      return profileToSettings(dedicated, assistant, false);
    }
    const defaultKey = toml.defaultProfile ?? 'default';
    const selected = toml.profiles[defaultKey] ?? Object.values(toml.profiles)[0];
    if (!selected) {
      throw new Error(t`No bot profile configured in config.toml.`);
    }
    return profileToSettings(selected, assistant, true);
  }

  const requested = profileId?.trim();
  if (requested && requested !== 'default' && requested !== 'chatgpt' && requested !== 'claude') {
    throw new Error(t`Unknown profile: ${requested}.`);
  }

  const file = SETTINGS_FILES[assistant];
  try {
    return parseEnv(readFileSync(join(directory ?? PROJECT_ROOT, file), 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error;
    }
    throw new Error(t`There are no settings yet. Enter them in the window: bun run app`, {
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

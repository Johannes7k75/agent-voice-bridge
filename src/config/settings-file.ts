import { join } from 'node:path';
import { t } from '../i18n.ts';
import { profileToSettings, readTomlConfig } from './config-file.ts';
import { defaultConfigFilePath } from './config-path.ts';

export type Assistant = 'chatgpt' | 'claude';
export type Settings = Readonly<Record<string, string | undefined>>;

/** Reads the profile of an assistant from `config.toml`. */
export function readSettings(
  assistant: Assistant,
  directory?: string,
  profileId?: string,
): Settings {
  const configPath =
    directory !== undefined ? join(directory, 'config.toml') : defaultConfigFilePath();
  const toml = readTomlConfig(configPath);
  if (!toml) {
    throw new Error(t('config.noSettings'));
  }

  const requested = profileId?.trim();
  if (requested) {
    const selected = toml.profiles[requested];
    if (!selected) {
      throw new Error(t('config.unknownProfile', { name: requested }));
    }
    const isUnified = Object.keys(toml.profiles).length === 1 || requested !== assistant;
    return profileToSettings(selected, assistant, isUnified);
  }

  const dedicated = toml.profiles[assistant];
  if (dedicated) {
    return profileToSettings(dedicated, assistant, false);
  }

  const usual = toml.profiles[toml.defaultProfile ?? 'default'] ?? Object.values(toml.profiles)[0];
  if (!usual) {
    throw new Error(t('config.noProfile'));
  }
  return profileToSettings(usual, assistant, true);
}

/** Splits a comma-separated setting such as `ALLOWED_USER_IDS`. */
export function listSetting(settings: Settings, key: string): string[] {
  return (settings[key] ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

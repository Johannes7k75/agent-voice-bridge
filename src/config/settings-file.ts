import { join } from 'node:path';
import { t } from '../i18n.ts';
import { currentPlatform } from '../platform/index.ts';
import type { Platform } from '../platform/types.ts';
import { profileToSettings, readTomlConfig } from './config-file.ts';
import { defaultConfigFilePath } from './config-path.ts';

export type Settings = Readonly<Record<string, string | undefined>>;

/** Reads a bot profile from `config.toml`. */
export function readSettings(
  directory?: string,
  profileId?: string,
  platform: Platform = currentPlatform(),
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
    return profileToSettings(selected, platform);
  }

  const usual = toml.profiles[toml.defaultProfile ?? 'default'] ?? Object.values(toml.profiles)[0];
  if (!usual) {
    throw new Error(t('config.noProfile'));
  }
  return profileToSettings(usual, platform);
}

/** Splits a comma-separated setting such as `ALLOWED_USER_IDS`. */
export function listSetting(settings: Settings, key: string): string[] {
  return (settings[key] ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

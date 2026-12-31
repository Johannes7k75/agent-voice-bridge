import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseMappings, type ProfileConfig, type ProfileOverride } from '../config/app-mappings.ts';
import { readTomlConfig } from '../config/config-file.ts';
import { defaultConfigFilePath } from '../config/config-path.ts';

export interface BotProfile {
  name?: string;
  icon?: string;
  useDefault?: boolean;
}

/** Clamps a Discord server nickname to Discord's 32-character limit. */
export function clampNickname(name: string): string {
  return name.trim().slice(0, 32).trim();
}

/**
 * Reads the names and pictures of the apps from `config.toml`, or from the older `profiles.json`.
 * A damaged file must not prevent a call, so the usual ones are taken then.
 */
export function readProfileConfig(
  configFile: string | null = defaultConfigFilePath(),
): ProfileConfig {
  try {
    if (configFile?.toLowerCase().endsWith('.json')) {
      return readJson(configFile);
    }
    const config = readTomlConfig(configFile);
    if (config) {
      return config.mappings;
    }
  } catch {
    // Reported by whoever reads the other settings.
  }
  return configFile === defaultConfigFilePath() ? readJson(oldProfilesPath()) : parseMappings({});
}

/** Where the window kept them before there was a `config.toml`. */
function oldProfilesPath(): string | null {
  const base =
    process.env.XDG_CONFIG_HOME?.trim() || (homedir() ? join(homedir(), '.config') : undefined);
  return base ? join(base, 'dot-voice-bridge', 'profiles.json') : null;
}

function readJson(path: string | null): ProfileConfig {
  try {
    return parseMappings(path ? JSON.parse(readFileSync(path, 'utf8')) : {});
  } catch {
    return parseMappings({});
  }
}

/** Looks up a custom app override by exact id, falling back to case-insensitive matching. */
export function findAppOverride(config: ProfileConfig, appId: string): ProfileOverride | undefined {
  const { apps } = config;
  if (Object.hasOwn(apps, appId)) {
    return apps[appId];
  }
  const needle = appId.toLowerCase();
  for (const [key, value] of Object.entries(apps)) {
    if (key.toLowerCase() === needle) {
      return value;
    }
  }
  return undefined;
}

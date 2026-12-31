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

/** Location of user-editable profile overrides, outside the project repository. */
function defaultProfileConfigPath(): string | null {
  const base =
    process.env.XDG_CONFIG_HOME?.trim() || (homedir() ? join(homedir(), '.config') : undefined);
  return base ? join(base, 'dot-voice-bridge', 'profiles.json') : null;
}

/** Reads app mapping overrides from config.toml (preferred) or legacy profiles.json. */
export function readProfileConfig(configFile?: string | null): ProfileConfig {
  if (configFile === null) return {};
  if (configFile === undefined) {
    try {
      const toml = readTomlConfig(defaultConfigFilePath());
      if (toml) return toml.mappings;
    } catch {
      // Fall back to legacy profiles.json when config.toml cannot be read.
    }
    return readJsonProfileConfig(defaultProfileConfigPath());
  }
  if (configFile.toLowerCase().endsWith('.toml')) {
    try {
      return readTomlConfig(configFile)?.mappings ?? {};
    } catch {
      return {};
    }
  }
  return readJsonProfileConfig(configFile);
}

function readJsonProfileConfig(configFile: string | null): ProfileConfig {
  if (!configFile) return {};
  try {
    return parseMappings(JSON.parse(readFileSync(configFile, 'utf8')));
  } catch {
    return {};
  }
}

/** Looks up a custom app override by exact id, falling back to case-insensitive matching. */
export function findAppOverride(config: ProfileConfig, appId: string): ProfileOverride | undefined {
  const apps = config.apps;
  if (!apps) return undefined;
  if (Object.hasOwn(apps, appId)) return apps[appId];
  const needle = appId.toLowerCase();
  for (const [key, value] of Object.entries(apps)) {
    if (key.toLowerCase() === needle) return value;
  }
  return undefined;
}

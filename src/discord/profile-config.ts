import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readTomlConfig } from '../config/config-file.ts';
import { defaultConfigFilePath } from '../config/config-path.ts';

export interface BotProfile {
  name?: string;
  icon?: string;
  useDefault?: boolean;
}

export interface ProfileOverride {
  name?: string | null;
  icon?: string | null;
  useDefault?: boolean;
}

export interface ProfileConfig {
  claude?: ProfileOverride;
  chatgpt?: ProfileOverride;
  apps?: Record<string, ProfileOverride>;
}

/** Clamps a Discord server nickname to Discord's 32-character limit. */
export function clampNickname(name: string): string {
  return name.trim().slice(0, 32).trim();
}

/** Location of user-editable profile overrides, outside the project repository. */
export function defaultProfileConfigPath(): string | null {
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
    const raw = JSON.parse(readFileSync(configFile, 'utf8')) as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const record = raw as Record<string, unknown>;
    const apps: Record<string, ProfileOverride> = {};
    if (record.apps && typeof record.apps === 'object' && !Array.isArray(record.apps)) {
      for (const [id, value] of Object.entries(record.apps as Record<string, unknown>)) {
        const parsed = parseOverride(value);
        if (parsed && id.trim()) apps[id.trim()] = parsed;
      }
    }
    const claude = parseOverride(record.claude);
    const chatgpt = parseOverride(record.chatgpt);
    return {
      ...(claude ? { claude } : {}),
      ...(chatgpt ? { chatgpt } : {}),
      ...(Object.keys(apps).length ? { apps } : {}),
    };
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

function parseOverride(value: unknown): ProfileOverride | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const name = typeof record.name === 'string' && record.name.trim() ? record.name.trim() : null;
  const icon = typeof record.icon === 'string' && record.icon.trim() ? record.icon.trim() : null;
  const useDefault = typeof record.useDefault === 'boolean' ? record.useDefault : undefined;
  const result: ProfileOverride = {};
  if (name !== null) result.name = name;
  if (icon !== null) result.icon = icon;
  if (useDefault !== undefined) result.useDefault = useDefault;
  return result;
}

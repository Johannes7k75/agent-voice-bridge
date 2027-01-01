import { statSync } from 'node:fs';
import { extname } from 'node:path';
import type { ProfileConfig } from '../config/app-mappings.ts';
import { currentPlatform } from '../platform/index.ts';
import type { AppCatalog } from '../platform/types.ts';
import {
  type BotProfile,
  clampNickname,
  findAppOverride,
  readProfileConfig,
} from './profile-config.ts';

export const RASTER_EXTENSIONS = ['.png', '.webp', '.jpg', '.jpeg', '.gif'] as const;
const MAX_AVATAR_BYTES = 8 * 1024 * 1024;

/** Resolves an app's Discord nickname and raster icon path from overrides and the app catalog. */
export function resolveAppIdentity(
  appId: string,
  fallbackName?: string,
  catalog: AppCatalog = currentPlatform().appCatalog,
  profileConfig: ProfileConfig = readProfileConfig(),
): BotProfile {
  const matched = catalog.findEntry(appId, fallbackName);

  // A running app may call itself `antigravity-app` although it is installed as `antigravity`.
  const sameApp = Object.entries(profileConfig.apps ?? {}).find(([id]) =>
    catalog.matchesSameInstalledApp(appId, id, fallbackName),
  );
  const override = findAppOverride(profileConfig, appId) ?? sameApp?.[1];
  if (override?.useDefault) {
    return { useDefault: true, name: clampNickname(fallbackName || appId) };
  }

  const rawName = override?.name?.trim() || matched?.name || fallbackName || appId;
  const name = clampNickname(rawName);

  if (override?.icon?.trim()) {
    const customIcon = catalog.resolveIcon(override.icon.trim());
    if (customIcon) {
      return { name, icon: customIcon };
    }
  }

  const candidates = uniqueNonEmpty([
    matched?.icon,
    appId,
    matched?.icon?.toLowerCase(),
    appId.toLowerCase(),
  ]);
  for (const candidate of candidates) {
    const icon = catalog.resolveIcon(candidate);
    if (icon) {
      return { name, icon };
    }
  }
  return { name };
}

/** True when `filePath` is a readable raster image supported by Discord avatars (<= 8 MB). */
export function isValidAvatarFile(filePath: string): boolean {
  if (!filePath || !hasAllowedExtension(filePath)) {
    return false;
  }
  try {
    const stat = statSync(filePath);
    return stat.isFile() && stat.size > 0 && stat.size <= MAX_AVATAR_BYTES;
  } catch {
    return false;
  }
}

function hasAllowedExtension(filePath: string): boolean {
  const ext = extname(filePath).toLowerCase();
  return RASTER_EXTENSIONS.includes(ext as (typeof RASTER_EXTENSIONS)[number]);
}

function uniqueNonEmpty(values: readonly (string | undefined)[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const trimmed = value?.trim();
    if (!trimmed || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

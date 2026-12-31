import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, extname, isAbsolute, join } from 'node:path';
import type { ProfileConfig } from '../config/app-mappings.ts';
import {
  type BotProfile,
  clampNickname,
  findAppOverride,
  readProfileConfig,
} from './profile-config.ts';

export interface AppIdentitySearchPaths {
  applicationDirs?: readonly string[];
  iconDirs?: readonly string[];
}

interface DesktopEntry {
  stem: string;
  fileName: string;
  name?: string;
  execBase?: string;
  icon?: string;
  wmClass?: string;
  noDisplay: boolean;
}

const RASTER_EXTENSIONS = ['.png', '.webp', '.jpg', '.jpeg', '.gif'] as const;
const MAX_AVATAR_BYTES = 8 * 1024 * 1024;
const HICOLOR_SIZES = ['512x512/apps', '256x256/apps', '128x128/apps', '64x64/apps'] as const;

/** Resolves an app's Discord nickname and raster icon path from overrides and desktop entries. */
export function resolveAppIdentity(
  appId: string,
  fallbackName?: string,
  searchPaths: AppIdentitySearchPaths = {},
  profileConfig: ProfileConfig = readProfileConfig(),
): BotProfile {
  const appDirs = searchPaths.applicationDirs ?? defaultApplicationDirs();
  const iconDirs = searchPaths.iconDirs ?? defaultIconDirs();
  const entries = loadDesktopEntries(appDirs);
  const matched = findBestDesktopEntry(entries, appId, fallbackName);

  // A running app may call itself `antigravity-app` although it is installed as `antigravity`.
  const sameApp = Object.entries(profileConfig.apps ?? {}).find(
    ([id]) => matched && findBestDesktopEntry(entries, id) === matched,
  );
  const override = findAppOverride(profileConfig, appId) ?? sameApp?.[1];
  if (override?.useDefault) {
    return { useDefault: true, name: clampNickname(fallbackName || appId) };
  }

  const rawName = override?.name?.trim() || matched?.name || fallbackName || appId;
  const name = clampNickname(rawName);

  if (override?.icon?.trim()) {
    const customIcon = resolveIconCandidate(override.icon.trim(), iconDirs);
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
  const icon = findRasterIcon(candidates, iconDirs);
  return icon ? { name, icon } : { name };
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

/** Linux only: none on other systems. */
function defaultApplicationDirs(): string[] {
  if (process.platform !== 'linux') {
    return [];
  }
  const home = homedir();
  const xdgDataHome = process.env.XDG_DATA_HOME?.trim() || (home ? join(home, '.local/share') : '');
  return uniqueNonEmpty([
    xdgDataHome ? join(xdgDataHome, 'applications') : '',
    '/usr/local/share/applications',
    '/usr/share/applications',
    '/var/lib/flatpak/exports/share/applications',
    home ? join(home, '.local/share/flatpak/exports/share/applications') : '',
  ]);
}

/** Linux only: none on other systems. */
function defaultIconDirs(): string[] {
  if (process.platform !== 'linux') {
    return [];
  }
  const home = homedir();
  const xdgDataHome = process.env.XDG_DATA_HOME?.trim() || (home ? join(home, '.local/share') : '');
  const bases = uniqueNonEmpty([
    xdgDataHome ? join(xdgDataHome, 'icons/hicolor') : '',
    '/usr/local/share/icons/hicolor',
    '/usr/share/icons/hicolor',
    '/var/lib/flatpak/exports/share/icons/hicolor',
    home ? join(home, '.local/share/flatpak/exports/share/icons/hicolor') : '',
  ]);
  const dirs: string[] = [];
  for (const base of bases) {
    for (const size of HICOLOR_SIZES) {
      dirs.push(join(base, size));
    }
  }
  dirs.push('/usr/share/pixmaps');
  return dirs;
}

/** Linux only: other systems have no `.desktop` files. */
function loadDesktopEntries(dirs: readonly string[]): DesktopEntry[] {
  const entries: DesktopEntry[] = [];
  for (const dir of dirs) {
    if (!existsSync(dir)) {
      continue;
    }
    let files: string[];
    try {
      files = readdirSync(dir);
    } catch {
      continue;
    }
    for (const fileName of files) {
      if (!fileName.endsWith('.desktop')) {
        continue;
      }
      const entry = parseDesktopFile(join(dir, fileName), fileName);
      if (entry) {
        entries.push(entry);
      }
    }
  }
  return entries;
}

/** Linux only. */
function parseDesktopFile(filePath: string, fileName: string): DesktopEntry | null {
  let content: string;
  try {
    content = readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
  let inDesktopEntry = false;
  const entry: DesktopEntry = {
    stem: fileName.slice(0, -'.desktop'.length),
    fileName,
    noDisplay: false,
  };
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    if (line.startsWith('[') && line.endsWith(']')) {
      if (inDesktopEntry) {
        break;
      }
      inDesktopEntry = line === '[Desktop Entry]';
      continue;
    }
    if (!inDesktopEntry) {
      continue;
    }
    const eq = line.indexOf('=');
    if (eq === -1) {
      continue;
    }
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    if (!value) {
      continue;
    }
    if (key === 'Name') {
      entry.name = value;
    } else if (key === 'Exec') {
      const execBase = extractExecBase(value);
      if (execBase) {
        entry.execBase = execBase;
      }
    } else if (key === 'Icon') {
      entry.icon = value;
    } else if (key === 'StartupWMClass') {
      entry.wmClass = value;
    } else if (key === 'NoDisplay') {
      entry.noDisplay = value.toLowerCase() === 'true';
    }
  }
  return entry;
}

/** Linux only: the program behind the `Exec` line of a `.desktop` file. */
function extractExecBase(execValue: string): string | undefined {
  const tokens = tokenizeCommand(execValue);
  let index = 0;
  if (tokens[index] === 'env') {
    index++;
  }
  while (index < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[index] ?? '')) {
    index++;
  }
  const command = tokens[index];
  if (!command) {
    return undefined;
  }
  const base = basename(command);
  if (base === 'flatpak' && tokens[index + 1] === 'run') {
    for (let next = index + 2; next < tokens.length; next++) {
      const arg = tokens[next];
      if (arg && !arg.startsWith('-')) {
        return arg;
      }
    }
  }
  return base;
}

function tokenizeCommand(value: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i] ?? '';
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current) {
    tokens.push(current);
  }
  return tokens;
}

/** Linux only. */
function findBestDesktopEntry(
  entries: readonly DesktopEntry[],
  appId: string,
  fallbackName?: string,
): DesktopEntry | undefined {
  const idLower = appId.toLowerCase();
  const withoutSuffix = idLower.replace(/-(app|bin)$/, '');
  const fallbackLower = fallbackName?.trim().toLowerCase();
  let best: { entry: DesktopEntry; score: number } | undefined;

  for (const entry of entries) {
    let score = 0;
    const stemLower = entry.stem.toLowerCase();
    if (entry.execBase?.toLowerCase() === idLower) {
      score = 300;
    } else if (stemLower === idLower || stemLower.endsWith(`.${idLower}`)) {
      score = 200;
    } else if (
      entry.wmClass?.toLowerCase() === idLower ||
      entry.name?.toLowerCase() === idLower ||
      (fallbackLower &&
        (entry.wmClass?.toLowerCase() === fallbackLower ||
          entry.name?.toLowerCase() === fallbackLower))
    ) {
      score = 100;
    } else if (entry.execBase?.toLowerCase() === withoutSuffix || stemLower === withoutSuffix) {
      score = 50;
    }
    if (!score) {
      continue;
    }
    if (!entry.noDisplay) {
      score += 20;
    }
    if (!entry.fileName.toLowerCase().endsWith('-url-handler.desktop')) {
      score += 10;
    }
    if (!best || score > best.score) {
      best = { entry, score };
    }
  }
  return best?.entry;
}

function findRasterIcon(
  candidates: readonly string[],
  iconDirs: readonly string[],
): string | undefined {
  for (const candidate of candidates) {
    const found = resolveIconCandidate(candidate, iconDirs);
    if (found) {
      return found;
    }
  }
  return undefined;
}

function resolveIconCandidate(candidate: string, iconDirs: readonly string[]): string | undefined {
  if (!candidate) {
    return undefined;
  }
  if (isAbsolute(candidate)) {
    return isValidAvatarFile(candidate) ? candidate : undefined;
  }
  for (const dir of iconDirs) {
    if (hasAllowedExtension(candidate)) {
      const exact = join(dir, candidate);
      if (isValidAvatarFile(exact)) {
        return exact;
      }
    }
    for (const ext of RASTER_EXTENSIONS) {
      const path = join(dir, `${candidate}${ext}`);
      if (isValidAvatarFile(path)) {
        return path;
      }
    }
  }
  return undefined;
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

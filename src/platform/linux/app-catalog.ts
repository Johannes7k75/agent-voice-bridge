// Linux only: reads XDG .desktop files and hicolor icon directories.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, extname, isAbsolute, join } from 'node:path';
import { isValidAvatarFile, RASTER_EXTENSIONS } from '../../discord/app-identity.ts';
import type { AppCatalog, InstalledAppEntry } from '../types.ts';

export interface AppIdentitySearchPaths {
  applicationDirs?: readonly string[];
  iconDirs?: readonly string[];
}

const HICOLOR_SIZES = ['512x512/apps', '256x256/apps', '128x128/apps', '64x64/apps'] as const;

export function createLinuxAppCatalog(searchPaths: AppIdentitySearchPaths = {}): AppCatalog {
  const appDirs = searchPaths.applicationDirs ?? defaultApplicationDirs();
  const iconDirs = searchPaths.iconDirs ?? defaultIconDirs();
  const loadEntries = () => loadDesktopEntries(appDirs);

  return {
    findEntry(appId, fallbackName) {
      return findBestDesktopEntry(loadEntries(), appId, fallbackName);
    },
    matchesSameInstalledApp(appId, otherId, fallbackName) {
      const entries = loadEntries();
      const matched = findBestDesktopEntry(entries, appId, fallbackName);
      return Boolean(matched && findBestDesktopEntry(entries, otherId) === matched);
    },
    resolveIcon(candidate) {
      return resolveIconCandidate(candidate, iconDirs);
    },
  };
}

function defaultApplicationDirs(): string[] {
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

function defaultIconDirs(): string[] {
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

function loadDesktopEntries(dirs: readonly string[]): InstalledAppEntry[] {
  const entries: InstalledAppEntry[] = [];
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

function parseDesktopFile(filePath: string, fileName: string): InstalledAppEntry | null {
  let content: string;
  try {
    content = readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
  let inDesktopEntry = false;
  const entry: InstalledAppEntry = {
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

/** The program behind the `Exec` line of a `.desktop` file. */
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

function findBestDesktopEntry(
  entries: readonly InstalledAppEntry[],
  appId: string,
  fallbackName?: string,
): InstalledAppEntry | undefined {
  const idLower = appId.toLowerCase();
  const withoutSuffix = idLower.replace(/-(app|bin)$/, '');
  const fallbackLower = fallbackName?.trim().toLowerCase();
  let best: { entry: InstalledAppEntry; score: number } | undefined;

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

function resolveIconCandidate(candidate: string, iconDirs: readonly string[]): string | undefined {
  if (!candidate) {
    return undefined;
  }
  if (isAbsolute(candidate)) {
    return isValidAvatarFile(candidate) ? candidate : undefined;
  }
  const hasExt = RASTER_EXTENSIONS.includes(
    extname(candidate).toLowerCase() as (typeof RASTER_EXTENSIONS)[number],
  );
  for (const dir of iconDirs) {
    if (hasExt) {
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

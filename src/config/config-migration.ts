import {
  chmodSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { isRecord, textOf } from '../shared/values.ts';
import { defaultConfigFilePath } from './config-path.ts';

/** Under `[mappings]`, older files keep these two apps beside the others, by these names. */
const FORMER_APPS = { claude: 'claude-desktop', chatgpt: 'chatgpt' } as const;
const FORMER_DEVICES = {
  capture: /^claude_bridge_out(?:\.monitor)?$/,
  playback: 'claude_bridge_in',
};
const AUTOMATIC_DEVICES = {
  capture_device: 'dot_bridge_out.monitor',
  playback_device: 'dot_bridge_in',
};

type Table = Record<string, unknown>;

/** Brings settings with former names into today's form. The given ones stay as they are. */
export function migrateConfig(config: Table): Table {
  const { mappings, mode_bar: modeBar, profiles } = config;
  return {
    ...config,
    ...(isRecord(mappings) ? { mappings: migrateMappings(mappings) } : {}),
    ...(Array.isArray(modeBar) ? { mode_bar: modeBar.map(migrateBarItem) } : {}),
    ...(isRecord(profiles)
      ? {
          profiles: Object.fromEntries(
            Object.entries(profiles).map(([id, profile]) => [
              id,
              isRecord(profile) ? migrateProfile(profile) : profile,
            ]),
          ),
        }
      : {}),
  };
}

function migrateMappings(mappings: Table): Table {
  const { claude, chatgpt, ...rest } = mappings;
  const apps = isRecord(rest.apps) ? { ...rest.apps } : {};
  for (const [name, entry] of Object.entries({ claude, chatgpt })) {
    const id = FORMER_APPS[name as keyof typeof FORMER_APPS];
    if (isRecord(entry) && !hasApp(rest.apps, id)) {
      apps[id] = looksLikeBot(name, entry) ? { ...entry, use_default: true } : entry;
    }
  }
  return claude === undefined && chatgpt === undefined ? mappings : { ...rest, apps };
}

/** There, ChatGPT without a name and picture meant the look of the bot account. */
function looksLikeBot(name: string, entry: Table): boolean {
  return name === 'chatgpt' && !textOf(entry.name) && !textOf(entry.icon);
}

function migrateBarItem(item: unknown): unknown {
  return item === 'claude' || item === 'chatgpt' ? `app:${FORMER_APPS[item]}` : item;
}

function migrateProfile(profile: Table): Table {
  const { dot_vad_rms: formerThreshold, ...rest } = profile;
  if (formerThreshold !== undefined) {
    rest.agent_vad_rms ??= formerThreshold;
  }
  // These two were the automatic devices. Now they would be fixed ones, for every app.
  const wasAutomatic =
    FORMER_DEVICES.capture.test(String(rest.capture_device)) &&
    rest.playback_device === FORMER_DEVICES.playback;
  return wasAutomatic ? { ...rest, ...AUTOMATIC_DEVICES } : rest;
}

/**
 * Renames the former names in the text of a file, so that comments and the order stay. Returns
 * nothing if there is nothing to rename, or if the result would not say exactly the same.
 */
export function migrateConfigText(text: string): string | null {
  const before = parseToml(text);
  if (!before) {
    return null;
  }
  const wanted = migrateConfig(before);
  if (Bun.deepEquals(before, wanted)) {
    return null;
  }
  const migrated = renameInText(text, before);
  return Bun.deepEquals(parseToml(migrated), wanted) ? migrated : null;
}

function renameInText(text: string, before: Table): string {
  const formerMappings = isRecord(before.mappings) ? before.mappings : {};
  const lines: string[] = [];
  let isDropped = false;
  let setsDefault = false;
  for (const line of text.split('\n')) {
    const header = /^\s*\[/.test(line);
    const former = /^(\s*\[\s*mappings\s*\.\s*)(claude|chatgpt)(\s*\].*)$/s.exec(line);
    if (former) {
      const [, start = '', name = '', end = ''] = former;
      const id = FORMER_APPS[name as keyof typeof FORMER_APPS];
      const entry = formerMappings[name];
      // An entry of today's form counts instead.
      isDropped = hasApp(formerMappings.apps, id);
      setsDefault = isRecord(entry) && looksLikeBot(name, entry);
      if (!isDropped) {
        lines.push(`${start}apps.${id}${end}`);
        if (setsDefault) {
          lines.push('use_default = true');
        }
      }
      continue;
    }
    if (header) {
      isDropped = false;
      setsDefault = false;
    }
    if (isDropped || (setsDefault && /^\s*(?:use_default|useDefault)\s*=/.test(line))) {
      continue;
    }
    lines.push(line);
  }
  return lines
    .join('\n')
    .replace(/^(\s*)dot_vad_rms(\s*=)/gm, '$1agent_vad_rms$2')
    .replace(
      /^(\s*capture_device\s*=\s*)(["'])claude_bridge_out(?:\.monitor)?\2/gm,
      `$1$2${AUTOMATIC_DEVICES.capture_device}$2`,
    )
    .replace(
      /^(\s*playback_device\s*=\s*)(["'])claude_bridge_in\2/gm,
      `$1$2${AUTOMATIC_DEVICES.playback_device}$2`,
    )
    .replace(/^\s*mode_bar\s*=\s*\[[^\]]*\]/m, (bar) =>
      bar.replace(
        /(["'])(claude|chatgpt)\1/g,
        (_, quote: string, name: keyof typeof FORMER_APPS) =>
          `${quote}app:${FORMER_APPS[name]}${quote}`,
      ),
    );
}

function hasApp(apps: unknown, id: string): boolean {
  return isRecord(apps) && Object.keys(apps).some((key) => key.toLowerCase() === id);
}

function parseToml(text: string): Table | null {
  try {
    const parsed: unknown = Bun.TOML.parse(text);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Renames former names in the settings file itself. Tells whether it was changed. Without write
 * access nothing is lost: whoever reads the file understands the former names as well.
 */
export function migrateConfigFile(path: string | null = defaultConfigFilePath()): boolean {
  if (!path) {
    return false;
  }
  let draft: string | undefined;
  try {
    // A link to the file, for example into a folder with all settings, stays a link.
    const file = realpathSync(path);
    const text = readFileSync(file, 'utf8');
    const migrated = migrateConfigText(text);
    if (migrated === null) {
      return false;
    }
    // It contains the bot token, so nobody else may read it, not even for a moment.
    const newFile = `${file}.${process.pid}.new`;
    writeFileSync(newFile, migrated, { mode: 0o600, flag: 'wx' });
    draft = newFile;
    chmodSync(draft, statSync(file).mode);
    // Somebody may have saved other settings in the meantime.
    if (readFileSync(file, 'utf8') !== text) {
      return false;
    }
    renameSync(draft, file);
    return true;
  } catch {
    return false;
  } finally {
    if (draft) {
      rmSync(draft, { force: true });
    }
  }
}

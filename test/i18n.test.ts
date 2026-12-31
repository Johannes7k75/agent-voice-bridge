import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import german from '../locales/de.json';
import english from '../locales/en.json';
import { flattenMessages, resolveLanguage, translate } from '../src/i18n.ts';
import { PROJECT_ROOT, projectFile } from '../src/shared/project-files.ts';
import { isolatedEnvironment } from './support/run-command.ts';

const ENGLISH = flattenMessages(english);
const GERMAN = flattenMessages(german);

/** These explain device names like “{name}_in” and show the placeholder itself. */
const SHOWS_NAME_PATTERN = new Set([
  'audio.nameNeededForClaude',
  'audio.devicesHint',
  'devices.invalidName',
  'mode.claude.ownDevicesNeeded',
]);

test('English is the default; German accepts regional locale names', () => {
  for (const value of [undefined, '', 'en', 'fr', 'debug']) {
    expect(resolveLanguage(value)).toBe('en');
  }
  for (const value of ['de', 'DE', 'de-DE', 'de_DE.UTF-8', ' de ']) {
    expect(resolveLanguage(value)).toBe('de');
  }
  expect(translate('state.ready', {}, 'en')).toBe('Ready');
  expect(translate('state.ready', {}, 'de')).toBe('Bereit');
});

test('translation preserves values literally without interpreting them again', () => {
  expect(translate('voices.isSpeaking', { name: '$& {name}' }, 'de')).toBe('$& {name} spricht');
});

test('both languages have the same messages with the same placeholders', () => {
  expect([...GERMAN.keys()]).toEqual([...ENGLISH.keys()]);
  for (const [key, message] of ENGLISH) {
    const translated = GERMAN.get(key) ?? '';
    expect(message.trim(), key).not.toBe('');
    expect(translated.trim(), key).not.toBe('');
    expect(placeholdersOf(translated), key).toEqual(placeholdersOf(message));
  }
});

test('every message is used, and every use names an existing message and its values', () => {
  const used = new Set<string>();
  for (const { path, key, values } of findUses()) {
    const message = ENGLISH.get(key);
    expect(message, `${path}: ${key}`).toBeDefined();
    used.add(key);
    if (!SHOWS_NAME_PATTERN.has(key)) {
      expect(values, `${path}: ${key}`).toEqual(placeholdersOf(message ?? ''));
    }
  }
  expect([...ENGLISH.keys()].filter((key) => !used.has(key))).toEqual([]);
});

test.each(['en', 'de'])('CLI help follows the selected language: %s', (language) => {
  const result = Bun.spawnSync(
    [process.execPath, projectFile('src/commands/bridge.ts'), '--help'],
    {
      env: isolatedEnvironment({ AGENT_VOICE_BRIDGE_LANGUAGE: language }),
    },
  );
  expect(result.exitCode).toBe(0);
  expect(result.stdout.toString()).toContain(language === 'de' ? 'Aufruf:' : 'Usage:');
});

test('the language chosen in the settings wins over the environment', () => {
  const folder = mkdtempSync(join(tmpdir(), 'dot-voice-bridge-language-'));
  const config = join(folder, 'config.toml');
  writeFileSync(config, 'language = "de"\n');
  const result = Bun.spawnSync(
    [process.execPath, projectFile('src/commands/bridge.ts'), '--help'],
    { env: { ...process.env, AGENT_VOICE_BRIDGE_CONFIG: config } },
  );
  rmSync(folder, { recursive: true });
  expect(result.stdout.toString()).toContain('Aufruf:');
});

function placeholdersOf(message: string): string[] {
  return [...new Set([...message.matchAll(/\{(\w+)\}/g)].map(([, name]) => name!))].sort();
}

interface MessageUse {
  path: string;
  key: string;
  /** Names of the values passed along. */
  values: string[];
}

function findUses(): MessageUse[] {
  // Bun finds nothing with several folders in one pattern.
  const paths = ['src/**/*.ts', 'app/src/**/*.rs', 'scripts/*.py'].flatMap((pattern) => {
    const found = [...new Bun.Glob(pattern).scanSync({ cwd: PROJECT_ROOT })];
    expect(found.length, pattern).toBeGreaterThan(0);
    return found;
  });
  return paths.flatMap((path) => {
    const source = readFileSync(projectFile(path), 'utf8');
    const uses = source.matchAll(/\bt(?:ranslate)?\(\s*(['"])([\w.]+)\1,?\s*(\{)?/g);
    return [...uses]
      .filter(([, , key]) => key !== 'missing.key')
      .map((use) => {
        const end = use.index + use[0].length;
        return {
          path,
          key: use[2]!,
          values: use[3] ? namesOfObject(source, end) : namesOfReplacement(source.slice(end)),
        };
      });
  });
}

/** The window fills in a value with `t("…").replace("{name}", …)`. */
function namesOfReplacement(rest: string): string[] {
  const name = /^\)\s*\.replace\("\{(\w+)\}"/.exec(rest)?.[1];
  return name ? [name] : [];
}

/** Names of the properties of an object literal whose content starts at the given position. */
function namesOfObject(source: string, start: number): string[] {
  const properties = [''];
  let depth = 0;
  for (const character of source.slice(start)) {
    if (character === '}' && depth === 0) {
      break;
    }
    if ('([{'.includes(character)) {
      depth += 1;
    } else if (')]}'.includes(character)) {
      depth -= 1;
    }
    if (character === ',' && depth === 0) {
      properties.push('');
    } else {
      properties[properties.length - 1] += character;
    }
  }
  return properties
    .map((property) => property.trim().split(':')[0]!)
    .filter(Boolean)
    .sort();
}

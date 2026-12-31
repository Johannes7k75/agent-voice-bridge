import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import german from '../locales/de.json';
import { resolveLanguage, translate } from '../src/i18n.ts';
import { PROJECT_ROOT, projectFile } from '../src/shared/project-files.ts';

test('English is the default; German accepts regional locale names', () => {
  for (const value of [undefined, '', 'en', 'fr', 'debug']) {
    expect(resolveLanguage(value)).toBe('en');
  }
  for (const value of ['de', 'DE', 'de-DE', 'de_DE.UTF-8', ' de ']) {
    expect(resolveLanguage(value)).toBe('de');
  }
  expect(translate('Unknown key', [], 'de')).toBe('Unknown key');
  expect(translate('Ready', [], 'en')).toBe('Ready');
  expect(translate('Ready', [], 'de')).toBe('Bereit');
});

test('translation preserves values literally without interpreting them again', () => {
  expect(translate('{0} is speaking', ['$& {1}'], 'de')).toBe('$& {1} spricht');
});

test('all translations preserve their interpolation placeholders', () => {
  const placeholders = (message: string) =>
    [...message.matchAll(/\{\d+\}/g)].map(([key]) => key).sort();
  for (const [english, translated] of Object.entries(german)) {
    expect(translated.trim().length).toBeGreaterThan(0);
    expect(placeholders(translated)).toEqual(placeholders(english));
  }
});

test('TypeScript and Rust messages have German translations', () => {
  const catalog: Record<string, string> = german;
  // Bun finds nothing with both folders in one pattern.
  const [typescript, rust] = ['src/**/*.ts', 'app/src/**/*.rs'].map((pattern) => [
    ...new Bun.Glob(pattern).scanSync({ cwd: PROJECT_ROOT }),
  ]);
  expect(typescript?.length).toBeGreaterThan(0);
  expect(rust?.length).toBeGreaterThan(0);
  for (const path of [...(typescript ?? []), ...(rust ?? [])]) {
    const source = readFileSync(projectFile(path), 'utf8');
    const pattern = path.endsWith('.rs') ? /\bt\(\s*"([^"\n]+)",?\s*\)/g : /\bt`([^`]+)`/g;
    for (const match of source.matchAll(pattern)) {
      let index = 0;
      const key = match[1]!.replace(/\$\{[^}]+\}/g, () => `{${index++}}`);
      expect(catalog[key], `${path}: ${key}`).toBeDefined();
    }
  }
});

test.each(['en', 'de'])('CLI help follows the selected language: %s', (language) => {
  const result = Bun.spawnSync(
    [process.execPath, projectFile('src/commands/claude-dm.ts'), '--help'],
    {
      env: { ...process.env, AGENT_VOICE_BRIDGE_LANGUAGE: language },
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
    [process.execPath, projectFile('src/commands/claude-dm.ts'), '--help'],
    { env: { ...process.env, AGENT_VOICE_BRIDGE_CONFIG: config } },
  );
  rmSync(folder, { recursive: true });
  expect(result.stdout.toString()).toContain('Aufruf:');
});

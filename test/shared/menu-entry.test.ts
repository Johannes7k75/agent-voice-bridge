import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { desktopEntry, menuEntry, quotedForPowerShell } from '../../src/shared/menu-entry.ts';
import { projectFile } from '../../src/shared/project-files.ts';

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'dot-voice-bridge menu '));
});
afterEach(() => rmSync(folder, { recursive: true }));

test('the Linux entry is written, replaced and removed', async () => {
  const entry = menuEntry('linux', join(folder, 'applications'));
  await entry.create('/old/app');
  await entry.create('/new/app');
  const text = readFileSync(entry.path, 'utf8');
  expect(text).toContain('Exec="/new/app"\n');
  expect(text).toContain('Name=Agent Voice Bridge\n');
  expect(text).toMatch(/^Keywords=.*Discord;/m);
  entry.remove();
  entry.remove();
  expect(existsSync(entry.path)).toBe(false);
});

test('special characters in the path of the program are escaped', () => {
  expect(desktopEntry('/a b/100%/$x/app')).toContain('Exec="/a b/100%%/\\\\$x/app"\n');
  expect(quotedForPowerShell("C:\\O'Neil\\Anna’s")).toBe("'C:\\O''Neil\\Anna’’s'");
});

test('the pictures exist, and other systems are refused', () => {
  for (const picture of ['app.svg', 'app.ico']) {
    expect(existsSync(projectFile(`app/assets/icon/${picture}`))).toBe(true);
  }
  expect(() => menuEntry('darwin', folder)).toThrow('Linux and Windows');
});

test.skipIf(process.platform !== 'win32')(
  'Windows creates a shortcut that leads to the program',
  async () => {
    const entry = menuEntry('win32', folder);
    await entry.create(process.execPath);
    const script = `(New-Object -ComObject WScript.Shell).CreateShortcut(${quotedForPowerShell(entry.path)}).TargetPath`;
    const { stdout } = Bun.spawnSync(['powershell.exe', '-NoProfile', '-Command', script]);
    expect(stdout.toString().trim().toLowerCase()).toBe(process.execPath.toLowerCase());
    entry.remove();
    expect(existsSync(entry.path)).toBe(false);
  },
  60_000,
);

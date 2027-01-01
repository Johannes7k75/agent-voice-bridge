import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { createPlatform } from '../../src/platform/index.ts';
import { desktopEntry } from '../../src/platform/linux/menu-entry.ts';
import { quotedForPowerShell } from '../../src/platform/windows/menu-entry.ts';
import { projectFile } from '../../src/shared/project-files.ts';

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'dot-voice-bridge menu '));
});
afterEach(() => rmSync(folder, { recursive: true }));

test('the Linux entry is written, replaced and removed', async () => {
  const entry = createPlatform('linux').menuEntry.create(join(folder, 'applications'));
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
  expect(() => createPlatform('darwin').menuEntry.create(folder)).toThrow('Linux and Windows');
});

test.skipIf(process.platform !== 'win32')(
  'Windows creates a shortcut that leads to the program, whatever its folder is called',
  async () => {
    const unusual = join(folder, "日本 O'Neil Jörg");
    mkdirSync(unusual);
    const program = join(unusual, 'app.exe');
    writeFileSync(program, '');
    const entry = createPlatform('win32').menuEntry.create(unusual);
    await entry.create('C:\\old.exe');
    await entry.create(program);
    const script = [
      '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
      `$folder = (New-Object -ComObject Shell.Application).NameSpace(${quotedForPowerShell(unusual)})`,
      `$folder.ParseName(${quotedForPowerShell(basename(entry.path))}).GetLink.Path`,
    ].join('; ');
    const { stdout } = Bun.spawnSync(['powershell.exe', '-NoProfile', '-Command', script]);
    // The temporary folder may be given in its short form, such as `RUNNER~1`.
    expect(stdout.toString().trim()).toEndWith("日本 O'Neil Jörg\\app.exe");
    entry.remove();
    expect(existsSync(entry.path)).toBe(false);
  },
  60_000,
);

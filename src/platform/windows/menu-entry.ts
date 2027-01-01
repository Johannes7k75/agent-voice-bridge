// Windows only: creates or removes the `.lnk` shortcut in the Start Menu.
import { mkdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { t } from '../../i18n.ts';
import { runProgram } from '../../shared/programs.ts';
import { PROJECT_ROOT, projectFile } from '../../shared/project-files.ts';
import type { MenuEntry } from '../types.ts';

const NAME = 'Agent Voice Bridge';
const POWERSHELL_TIMEOUT_MS = 30_000;

export function createWindowsMenuEntry(folder: string = windowsMenuFolder()): MenuEntry {
  const path = join(folder, `${NAME}.lnk`);
  return {
    path,
    create: async (program) => {
      mkdirSync(folder, { recursive: true });
      await runPowerShell(shortcutScript(path, program));
    },
    remove: () => rmSync(path, { force: true }),
  };
}

function windowsMenuFolder(): string {
  const roaming = process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming');
  return join(roaming, 'Microsoft', 'Windows', 'Start Menu', 'Programs');
}

/**
 * `Shell.Application` also takes characters outside the code page of Windows, unlike
 * `WScript.Shell`.
 */
function shortcutScript(path: string, program: string): string {
  const icon = projectFile('app/assets/icon/app.ico');
  return [
    "$ErrorActionPreference = 'Stop'",
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
    // It only changes existing shortcuts, and an empty file counts as one.
    `[IO.File]::WriteAllBytes(${quotedForPowerShell(path)}, @())`,
    `$folder = (New-Object -ComObject Shell.Application).NameSpace(${quotedForPowerShell(dirname(path))})`,
    `$link = $folder.ParseName(${quotedForPowerShell(basename(path))}).GetLink`,
    `$link.Path = ${quotedForPowerShell(program)}`,
    `$link.WorkingDirectory = ${quotedForPowerShell(PROJECT_ROOT)}`,
    `$link.SetIconLocation(${quotedForPowerShell(icon)}, 0)`,
    `$link.Description = ${quotedForPowerShell(t('menuEntry.description'))}`,
    '$link.Save()',
  ].join('; ');
}

/** PowerShell also ends a text at curly quotes. */
export function quotedForPowerShell(text: string): string {
  return `'${text.replace(/['‘’‚‛]/g, '$&$&')}'`;
}

async function runPowerShell(script: string): Promise<void> {
  await runProgram(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    POWERSHELL_TIMEOUT_MS,
  );
}

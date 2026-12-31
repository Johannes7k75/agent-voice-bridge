import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { t, translate } from '../i18n.ts';
import { runProgram } from './programs.ts';
import { PROJECT_ROOT, projectFile } from './project-files.ts';

const NAME = 'Agent Voice Bridge';
const KEYWORDS = 'Discord;Claude;ChatGPT;Bridge;Voice;Call;Bot;Sprachanruf;';
const POWERSHELL_TIMEOUT_MS = 30_000;

/** Makes the window show up in the app menu, with its icon and found by a text search. */
export interface MenuEntry {
  /** Where the entry is or would be. */
  path: string;
  create(program: string): Promise<void>;
  remove(): void;
}

export function menuEntry(
  platform: NodeJS.Platform = process.platform,
  folder: string = menuFolder(platform),
): MenuEntry {
  if (platform !== 'linux' && platform !== 'win32') {
    throw new Error(t('menuEntry.notSupported'));
  }
  // The window has the same name as its ID, so the desktop shows the icon for it as well.
  const path = join(folder, platform === 'win32' ? `${NAME}.lnk` : 'dot-voice-bridge.desktop');
  return {
    path,
    create: async (program) => {
      mkdirSync(folder, { recursive: true });
      if (platform === 'win32') {
        await runPowerShell(shortcutScript(path, program));
      } else {
        writeFileSync(path, desktopEntry(program));
      }
    },
    remove: () => rmSync(path, { force: true }),
  };
}

function menuFolder(platform: NodeJS.Platform): string {
  if (platform === 'win32') {
    const roaming = process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming');
    return join(roaming, 'Microsoft', 'Windows', 'Start Menu', 'Programs');
  }
  const configured = process.env.XDG_DATA_HOME;
  const data =
    configured && isAbsolute(configured) ? configured : join(homedir(), '.local', 'share');
  return join(data, 'applications');
}

/** Linux only. */
export function desktopEntry(program: string): string {
  const icon = projectFile('app/assets/icon/app.svg').replaceAll('\\', '\\\\');
  return [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${NAME}`,
    `Comment=${translate('menuEntry.description', {}, 'en')}`,
    `Comment[de]=${translate('menuEntry.description', {}, 'de')}`,
    `Exec=${quotedForDesktop(program)}`,
    `Icon=${icon}`,
    'Terminal=false',
    'Categories=AudioVideo;Audio;',
    `Keywords=${KEYWORDS}`,
    'StartupWMClass=dot-voice-bridge',
    '',
  ].join('\n');
}

/** Linux only. As the rules for desktop entries ask for. Backslashes are read twice. */
function quotedForDesktop(program: string): string {
  const escaped = program
    .replace(/["`$\\]/g, (letter) => (letter === '\\' ? '\\\\\\\\' : `\\\\${letter}`))
    .replaceAll('%', '%%');
  return `"${escaped}"`;
}

/**
 * Windows only. `Shell.Application` also takes characters outside the code page of Windows, unlike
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

/** Windows only. PowerShell also ends a text at curly quotes. */
export function quotedForPowerShell(text: string): string {
  return `'${text.replace(/['‘’‚‛]/g, '$&$&')}'`;
}

/** Windows only. */
async function runPowerShell(script: string): Promise<void> {
  await runProgram(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    POWERSHELL_TIMEOUT_MS,
  );
}

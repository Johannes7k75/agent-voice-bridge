// Linux only: creates or removes the `.desktop` entry in the app menu.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { translate } from '../../i18n.ts';
import { projectFile } from '../../shared/project-files.ts';
import type { MenuEntry } from '../types.ts';

const NAME = 'Agent Voice Bridge';
const KEYWORDS = 'Discord;Claude;ChatGPT;Bridge;Voice;Call;Bot;Sprachanruf;';

export function createLinuxMenuEntry(folder: string = linuxMenuFolder()): MenuEntry {
  // The window has the same name as its ID, so the desktop shows the icon for it as well.
  const path = join(folder, 'dot-voice-bridge.desktop');
  return {
    path,
    create: (program) => {
      mkdirSync(folder, { recursive: true });
      writeFileSync(path, desktopEntry(program));
      return Promise.resolve();
    },
    remove: () => rmSync(path, { force: true }),
  };
}

function linuxMenuFolder(): string {
  const configured = process.env.XDG_DATA_HOME;
  const data =
    configured && isAbsolute(configured) ? configured : join(homedir(), '.local', 'share');
  return join(data, 'applications');
}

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

/** As the rules for desktop entries ask for. Backslashes are read twice. */
function quotedForDesktop(program: string): string {
  const escaped = program
    .replace(/["`$\\]/g, (letter) => (letter === '\\' ? '\\\\\\\\' : `\\\\${letter}`))
    .replaceAll('%', '%%');
  return `"${escaped}"`;
}

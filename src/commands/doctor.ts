// Shows whether everything is there that the bridge needs. Changes nothing and never shows values
// from the settings files.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { generateDependencyReport } from '@discordjs/voice';
import { loadBridgeConfig, pythonProgram } from '../config/bridge-config.ts';
import {
  type Assistant,
  readSettings,
  SETTINGS_FILES,
  type Settings,
} from '../config/settings-file.ts';
import { WINDOWS_HELPER } from '../devices/windows-devices.ts';
import { errorMessage } from '../shared/errors.ts';
import { projectFile } from '../shared/project-files.ts';

const LINUX_PROGRAMS: Record<string, string> = {
  'pw-cat': 'Ton aufnehmen und abspielen (AUDIO_BACKEND=pipewire)',
  'pw-dump': 'Audiowege prüfen',
  'pw-link': 'Audiowege setzen',
  pactl: 'Audiogeräte anlegen und auflisten',
  parec: 'Ton aufnehmen (AUDIO_BACKEND=pulse)',
  pacat: 'Ton abspielen (AUDIO_BACKEND=pulse)',
  'espeak-ng': 'Namensansagen',
  ffmpeg: 'Namensansagen und Sprachnachrichten',
  handy: 'Sprachnachrichten in Text umwandeln',
};

const isWindows = process.platform === 'win32';

printHeading('Einstellungen');
for (const assistant of ['chatgpt', 'claude'] as const) checkSettings(assistant);

if (!isWindows) {
  printHeading('Programme');
  for (const [program, purpose] of Object.entries(LINUX_PROGRAMS)) {
    printResult(Bun.which(program) !== null, `${program.padEnd(10)} ${purpose}`);
  }
}

printHeading('Sprachbibliotheken');
console.log(generateDependencyReport());

printHeading('Audiogeräte');
if (!(isWindows ? listWindowsDevices() : listLinuxDevices())) process.exitCode = 1;

function checkSettings(assistant: Assistant): void {
  const file = SETTINGS_FILES[assistant];
  if (!existsSync(projectFile(file))) return printResult(false, `${file} fehlt`);
  try {
    loadBridgeConfig(assistant);
    printResult(true, `${file} vollständig`);
  } catch (error) {
    printResult(false, `${file}: ${errorMessage(error)}`);
  }
}

function listLinuxDevices(): boolean {
  return ['sources', 'sinks'].every((kind) => {
    console.log(`\n${kind === 'sources' ? 'Aufnahme (sources)' : 'Wiedergabe (sinks)'}:`);
    return runVisibly('pactl', ['list', 'short', kind]);
  });
}

function listWindowsDevices(): boolean {
  let settings: Settings = {};
  if (existsSync(projectFile(SETTINGS_FILES.chatgpt))) settings = readSettings('chatgpt');
  return runVisibly(pythonProgram(settings), [WINDOWS_HELPER, 'list']);
}

function runVisibly(program: string, args: string[]): boolean {
  const { error, status } = spawnSync(program, args, { stdio: 'inherit' });
  if (error) console.error(`${program}: ${error.message}`);
  return !error && status === 0;
}

function printHeading(text: string): void {
  console.log(`\n${text}\n${'─'.repeat(text.length)}`);
}

function printResult(ok: boolean, text: string): void {
  console.log(`  ${ok ? '✓' : '✗'} ${text}`);
}

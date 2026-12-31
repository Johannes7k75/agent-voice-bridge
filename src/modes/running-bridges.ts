// Linux only: needs `pgrep` and `systemctl`.
import { t } from '../i18n.ts';
import { runProgram } from '../shared/programs.ts';

/** Commands of this version and the one before it, started with Bun. */
const COMMAND =
  /^\S*?bun(?: run)?(?: -\S+)* \S*src\/commands\/(?:bridge|discord-mode|claude-mode|app-mode)\.ts(?: |$)/;
/** Commands of the former Node version, which may still be installed next to this one. */
const FORMER_COMMAND =
  /^\S*?node(?: -\S+)* \S*src\/(?:bridge|discord-mode|claude-mode)\.mjs(?: |$)/;

/** These calls of the command connect nothing. The window lists the apps every few seconds. */
const ONLY_INFORMS = / --(?:list|help)(?: |$)/;

const SERVICE = 'dot-voice-bridge.service';

export function isBridgeCommand(commandLine: string): boolean {
  const isCommand = COMMAND.test(commandLine) || FORMER_COMMAND.test(commandLine);
  return isCommand && !ONLY_INFORMS.test(commandLine);
}

/** Two bridges at once would mix up their audio, so a mode never starts next to another one. */
export async function assertNoOtherBridge(): Promise<void> {
  if (await isServiceActive()) {
    throw new Error(t('bridge.stopRunningFirst'));
  }
  // pgrep fails if it finds nothing.
  const processes = await runProgram('pgrep', ['-af', '(bun|node) ']).catch(() => '');
  const isRunning = processes
    .split('\n')
    .map((line) => /^(\d+) (.*)$/.exec(line))
    .some((match) => Number(match?.[1]) !== process.pid && isBridgeCommand(match?.[2] ?? ''));
  if (isRunning) {
    throw new Error(t('bridge.alreadyRunning'));
  }
}

async function isServiceActive(): Promise<boolean> {
  return runProgram('systemctl', ['--user', 'is-active', '--quiet', SERVICE]).then(
    () => true,
    () => false,
  );
}

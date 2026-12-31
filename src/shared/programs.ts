import { t } from '../i18n.ts';

const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;

/**
 * Ctrl+C in a terminal goes to every program of the foreground group. Helper programs get a group
 * of their own, so that an impatient second Ctrl+C can never interrupt the cleanup halfway.
 */
export const IN_OWN_GROUP = { detached: process.platform !== 'win32', windowsHide: true };

/** Runs a program to its end and returns its text output. Rejects if it fails or takes too long. */
export async function runProgram(
  program: string,
  args: readonly string[],
  timeoutMs = 3000,
): Promise<string> {
  const child = Bun.spawn([program, ...args], {
    ...IN_OWN_GROUP,
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: timeoutMs,
    maxBuffer: MAX_OUTPUT_BYTES,
  });
  const [output, problem, exitCode] = await Promise.all([
    child.stdout.text(),
    child.stderr.text(),
    child.exited,
  ]);
  if (exitCode === 0) {
    return output;
  }
  const reason = child.signalCode
    ? t('program.terminated')
    : problem.trim() || t('program.exitCode', { code: exitCode });
  throw new Error(`${program}: ${reason}`);
}

/** True if the error means that the program is not installed. */
export function isMissingProgram(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT';
}

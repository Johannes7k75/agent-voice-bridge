import { t } from '../i18n.ts';
import { currentPlatform } from '../platform/index.ts';

const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;

/** Runs a program to its end and returns its text output. Rejects if it fails or takes too long. */
export async function runProgram(
  program: string,
  args: readonly string[],
  timeoutMs = 3000,
): Promise<string> {
  const child = Bun.spawn([program, ...args], {
    ...currentPlatform().process.spawnOptions,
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

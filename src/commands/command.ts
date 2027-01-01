import type { Readable } from 'node:stream';
import { migrateConfigFile } from '../config/config-migration.ts';
import type { BridgeEvent, Report } from '../reporting/events.ts';
import { createJsonReporter } from '../reporting/json-reporter.ts';
import { TerminalReporter } from '../reporting/terminal-reporter.ts';
import { errorMessage } from '../shared/errors.ts';
import { type MuteRequest, readMuteRequests } from '../shared/mute-request.ts';

/** Enough for the last output and for the bot to leave. The modes kill a bridge after 2 seconds. */
const LINGER_MS = 1000;

export interface CommandContext {
  report: Report;
  /** Aborted when the user presses Ctrl+C, closes the terminal or stops the window. */
  signal: AbortSignal;
  /** Sets who is told when the window mutes the participants. */
  onMute: (listener: (request: MuteRequest) => void) => void;
}

export interface CommandOptions {
  title: string;
  /** JSON lines instead of readable text, and stop as soon as the input ends. For the window. */
  events: boolean;
}

/**
 * Common frame of all commands that keep running. Whoever started the command may disappear at
 * any time, so a broken output must never prevent the cleanup.
 */
export async function runCommand(
  { title, events }: CommandOptions,
  work: (context: CommandContext) => Promise<number>,
): Promise<void> {
  const stop = new AbortController();
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(signal, () => stop.abort());
  }
  process.stdout.on('error', () => {});
  process.stderr.on('error', () => {});
  let mute: (request: MuteRequest) => void = () => {};
  if (events) {
    readMuteRequests(process.stdin, (request) => mute(request));
    stopWhenInputEnds(stop);
  }

  migrateConfigFile();
  const report = createReport(title, events);
  try {
    process.exitCode = await work({
      report,
      signal: stop.signal,
      onMute: (listener) => {
        mute = listener;
      },
    });
  } catch (error) {
    report({ type: 'message', level: 'error', text: errorMessage(error) });
    process.exitCode = 1;
  }
  // The cleanup is complete. A forgotten timer or request must not keep the window waiting.
  setTimeout(() => process.exit(), LINGER_MS).unref();
}

function createReport(title: string, events: boolean): Report {
  // Started by one of the modes, which shows the events itself.
  if (process.send) {
    return (event: BridgeEvent) => void process.send?.(event);
  }
  if (events) {
    return createJsonReporter();
  }
  const terminal = new TerminalReporter(title);
  terminal.printTitle();
  return terminal.report;
}

/** Works on every system and also when the window has crashed. */
function stopWhenInputEnds(stop: AbortController): void {
  // Unlike a pipe, a file as input has no `unref`.
  const input: Readable & { unref?: () => void } = process.stdin;
  for (const event of ['end', 'close', 'error']) {
    input.on(event, () => stop.abort());
  }
  input.resume();
  // The window keeps the input open, but that alone must not keep a finished command running.
  input.unref?.();
}

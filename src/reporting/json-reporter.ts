import type { Report } from './events.ts';

/** One JSON line per event, for the window. */
export function createJsonReporter(output: NodeJS.WritableStream = process.stdout): Report {
  return (event) => void output.write(`${JSON.stringify(event)}\n`);
}

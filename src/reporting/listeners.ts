import type { Report } from './events.ts';

/** Reports the listeners whenever they change. */
export function listenerReporter(report: Report): (names: string[]) => void {
  let reported = '';
  return (names) => {
    const current = names.join('\n');
    if (current !== reported) {
      reported = current;
      report({ type: 'listeners', names });
    }
  };
}

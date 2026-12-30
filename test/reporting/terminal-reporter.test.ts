import { expect, test } from 'bun:test';
import type { Voice } from '../../src/reporting/events.ts';
import { createJsonReporter } from '../../src/reporting/json-reporter.ts';
import { formatDuration, TerminalReporter } from '../../src/reporting/terminal-reporter.ts';

function setup(terminal: { isTTY?: boolean; columns?: number } = {}) {
  let text = '';
  const output = { ...terminal, write: (part: string) => void (text += part) };
  const reporter = new TerminalReporter('Test', output);
  return { report: reporter.report, text: () => text };
}

const voice = (name: string, level = 0.5, speaking = true): Voice => ({ name, level, speaking });
const voices = (...names: string[]) =>
  ({
    type: 'voices',
    assistant: voice('Assistent'),
    participants: names.map((n) => voice(n)),
  }) as const;
const connected = { type: 'phase', phase: 'connected', text: 'Verbunden' } as const;

test('a log file gets plain lines with statistics, but no colours and no live line', () => {
  const { report, text } = setup();
  report(connected);
  report(voices('Anna'));
  report({
    type: 'statistics',
    framesToDiscord: 5,
    framesToAssistant: 7,
    droppedCapture: 1,
    skippedPlayback: 2,
    droppedWaiting: 4,
    participants: [{ name: 'Anna', decoded: 9, forwarded: 7, errors: 0 }],
  });
  expect(text()).toBe(
    '  ✓ Verbunden\n' +
      '  · 10 s: Assistent→Discord 5, Discord→Assistent 7, verworfen 3, beim Warten 4\n' +
      '    Anna: empfangen 9, Sprache 7, Fehler 0\n',
  );
});

test('a terminal shows a live line that is replaced by the next message', () => {
  const { report, text } = setup({ isTTY: true, columns: 100 });
  report(voices('Anna'));
  expect(text()).toBe('');
  report(connected);
  report(voices('Anna'));
  const live = Bun.stripANSI(text());
  expect(live).toContain('00:00:00');
  expect(live).toContain('Anna ▮▮▮▮▯▯▯▯');
  report({ type: 'message', level: 'warning', text: 'Achtung' });
  expect(text()).toEndWith('Achtung\n');
  expect(text().split('\r\x1b[2K')).toHaveLength(3);
});

test('the live line never wraps in a narrow terminal', () => {
  const { report, text } = setup({ isTTY: true, columns: 60 });
  report(connected);
  report(voices('Anna', 'Ben', 'Clara', 'David'));
  const line = Bun.stripANSI(text()).split('\r').at(-1) ?? '';
  expect(line.length).toBeLessThan(60);
  expect(line).toContain('Anna');
  expect(line).not.toContain('David');
});

test('the window gets one JSON line per event', () => {
  const lines: string[] = [];
  const output = { write: (line: string) => lines.push(line) };
  createJsonReporter(output as unknown as NodeJS.WritableStream)(connected);
  expect(lines).toEqual([`${JSON.stringify(connected)}\n`]);
});

test('durations are readable', () => {
  expect(formatDuration(3_723_999)).toBe('01:02:03');
});

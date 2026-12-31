import { styleText } from 'node:util';
import { t } from '../i18n.ts';
import type { BridgeEvent, MessageLevel, Phase, Report, Statistics, Voice } from './events.ts';

type Style = Parameters<typeof styleText>[0];

const PHASES: Record<Phase, { symbol: string; style: Style }> = {
  starting: { symbol: '·', style: 'dim' },
  waiting: { symbol: '…', style: 'yellow' },
  connecting: { symbol: '…', style: 'yellow' },
  connected: { symbol: '✓', style: 'green' },
  stopping: { symbol: '·', style: 'dim' },
  stopped: { symbol: '■', style: 'bold' },
};
const MESSAGES: Record<MessageLevel, { symbol: string; style: Style }> = {
  info: { symbol: '·', style: 'dim' },
  warning: { symbol: '!', style: 'yellow' },
  error: { symbol: '✗', style: 'red' },
};

const METER_WIDTH = 8;
const CLEAR_LINE = '\r\x1b[2K';

export interface TerminalOutput {
  write(text: string): unknown;
  isTTY?: boolean;
  columns?: number;
}

/**
 * Readable output for people. A real terminal also gets one live line with the voices at the
 * bottom. In a log file or pipe there are only plain lines, with statistics instead.
 */
export class TerminalReporter {
  readonly #title: string;
  readonly #output: TerminalOutput;
  readonly #live: boolean;
  readonly #colors: boolean;
  #connectedAt: number | null = null;
  #liveLineShown = false;

  constructor(title: string, output: TerminalOutput = process.stdout) {
    this.#title = title;
    this.#output = output;
    this.#live = output.isTTY === true;
    this.#colors = this.#live && !process.env.NO_COLOR;
  }

  printTitle(): void {
    this.#printLine(`\n  ${this.#paint('bold', 'Agent Voice Bridge')} · ${this.#title}\n`);
  }

  readonly report: Report = (event) => this.#show(event);

  #show(event: BridgeEvent): void {
    switch (event.type) {
      case 'phase':
        this.#connectedAt = event.phase === 'connected' ? Date.now() : null;
        return this.#printEntry(PHASES[event.phase], event.text);
      case 'check':
        return this.#printEntry({ symbol: '✓', style: 'green' }, event.text);
      case 'message':
        return this.#printEntry(MESSAGES[event.level], event.text);
      case 'speaker':
        return this.#printEntry(
          { symbol: '♪', style: 'cyan' },
          t('voices.isSpeaking', { name: event.name }),
        );
      case 'muted':
        return this.#printEntry(
          { symbol: event.muted ? '■' : '♪', style: 'cyan' },
          event.muted ? t('voices.assistantMuted') : t('voices.assistantUnmuted'),
        );
      case 'listeners':
        return this.#printEntry(
          event.names.length ? MESSAGES.warning : MESSAGES.info,
          event.names.length
            ? t('voices.othersListen', { names: event.names.join(', ') })
            : t('voices.nobodyElseListens'),
        );
      case 'voices':
        return this.#updateLiveLine([event.assistant, ...event.participants]);
      case 'statistics':
        if (!this.#live) {
          this.#printStatistics(event);
        }
    }
  }

  #printEntry({ symbol, style }: { symbol: string; style: Style }, text: string): void {
    this.#printLine(`  ${this.#paint(style, symbol)} ${text}`);
  }

  #printStatistics(statistics: Statistics): void {
    const { framesToDiscord, framesToAssistant, droppedCapture, skippedPlayback } = statistics;
    this.#printLine(
      t('statistics.total', {
        toDiscord: framesToDiscord,
        toAssistant: framesToAssistant,
        dropped: droppedCapture + skippedPlayback,
        droppedWaiting: statistics.droppedWaiting,
      }),
    );
    for (const { name, decoded, forwarded, errors } of statistics.participants) {
      this.#printLine(
        t('statistics.participant', { name, received: decoded, speech: forwarded, errors }),
      );
    }
  }

  #updateLiveLine(voices: Voice[]): void {
    if (!this.#live || this.#connectedAt === null) {
      return;
    }
    const clock = `  ● ${formatDuration(Date.now() - this.#connectedAt)}`;
    let width = clock.length;
    let line = this.#paint('green', clock);
    for (const voice of voices) {
      width += 3 + voice.name.length + 1 + METER_WIDTH;
      // A wrapped line could not be cleared again, so voices that do not fit are left out.
      if (width >= (this.#output.columns ?? 80)) {
        break;
      }
      line += `   ${this.#paint(voice.speaking ? 'bold' : 'dim', voice.name)} ${this.#meter(voice)}`;
    }
    this.#output.write(CLEAR_LINE + line);
    this.#liveLineShown = true;
  }

  #meter({ level, speaking }: Voice): string {
    const filled = Math.round(level * METER_WIDTH);
    const bar = this.#paint(speaking ? 'green' : 'yellow', '▮'.repeat(filled));
    return bar + this.#paint('dim', '▯'.repeat(METER_WIDTH - filled));
  }

  #printLine(line: string): void {
    this.#output.write(`${this.#liveLineShown ? CLEAR_LINE : ''}${line}\n`);
    this.#liveLineShown = false;
  }

  #paint(style: Style, text: string): string {
    return this.#colors ? styleText(style, text, { validateStream: false }) : text;
  }
}

export function formatDuration(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return [seconds / 3600, (seconds / 60) % 60, seconds % 60]
    .map((part) => String(Math.floor(part)).padStart(2, '0'))
    .join(':');
}

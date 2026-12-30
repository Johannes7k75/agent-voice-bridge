import type { BridgeEvent, Report } from '../../src/reporting/events.ts';

/** Collects everything that is reported. */
export class EventLog {
  readonly events: BridgeEvent[] = [];
  readonly report: Report = (event) => void this.events.push(event);

  /** All texts of the given kind. */
  texts(type: 'phase' | 'check' | 'message'): string[] {
    return this.events.flatMap((event) =>
      event.type === type && 'text' in event ? [event.text] : [],
    );
  }

  phases(): string[] {
    return this.events.flatMap((event) => (event.type === 'phase' ? [event.phase] : []));
  }
}

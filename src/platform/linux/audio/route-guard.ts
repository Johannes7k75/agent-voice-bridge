// Linux only: the Windows helper cannot see where the audio goes.
import { sleep } from '../../../shared/sleep.ts';
import type { AudioProcesses } from '../../shared/audio-processes.ts';

const INTERVAL_MS = 250;
const ATTEMPTS = 30;
/** The connections must be right several times in a row, since they settle only after the start. */
const CONFIRMATIONS = 3;

export interface RouteGuardOptions {
  /** True if audio goes exactly where it should. */
  isCorrect(): Promise<boolean>;
  /** Tries to correct a wrong connection. Only used before the start. */
  repair?(): Promise<void>;
  messages: { unconfirmed: string; changed: string; uncheckable: string };
  intervalMs?: number;
}

/** Verifies the real audio connections before the start and watches them until the end. */
export async function guardRoute(
  processes: AudioProcesses,
  options: RouteGuardOptions,
): Promise<void> {
  await confirmRoute(processes, options);
  watchRoute(processes, options);
}

async function confirmRoute(processes: AudioProcesses, options: RouteGuardOptions): Promise<void> {
  let confirmations = 0;
  for (let attempt = 0; attempt < ATTEMPTS && !processes.isClosed; attempt++) {
    if (await options.isCorrect()) {
      if (++confirmations >= CONFIRMATIONS) {
        return;
      }
    } else {
      confirmations = 0;
      await options.repair?.();
    }
    await sleep(options.intervalMs ?? INTERVAL_MS);
  }
  throw new Error(options.messages.unconfirmed);
}

function watchRoute(processes: AudioProcesses, options: RouteGuardOptions): void {
  let busy = false;
  const check = async () => {
    busy = true;
    try {
      if (!(await options.isCorrect())) {
        processes.fail(options.messages.changed);
      }
    } catch {
      processes.fail(options.messages.uncheckable);
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(() => {
    if (processes.isClosed) {
      clearInterval(timer);
    } else if (!busy) {
      void check();
    }
  }, options.intervalMs ?? INTERVAL_MS);
}

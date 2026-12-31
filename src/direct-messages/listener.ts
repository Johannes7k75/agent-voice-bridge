import { Client, Events, GatewayIntentBits, type Message, Partials } from 'discord.js';

const MINUTE_MS = 60_000;

export interface ListenerHandlers {
  /** A direct message may have arrived. */
  onSignal: () => void;
  /** The listener is gone for good. */
  onLost: () => void;
}

/** Starts listening and returns how to stop. */
export type StartListener = (handlers: ListenerHandlers) => () => Promise<void>;

/**
 * Tells when a direct message may have arrived. Reading is left to DirectMessages.check(), so
 * messages from before the start are found too and none is delivered twice.
 */
export function listenForMessages(
  token: string,
  { onSignal, onLost }: ListenerHandlers,
  client = new Client({
    intents: [GatewayIntentBits.DirectMessages],
    partials: [Partials.Channel],
  }),
): () => Promise<void> {
  let closed = false;
  const lose = () => {
    if (!closed) {
      onLost();
    }
  };
  client.on(Events.MessageCreate, (message: Message) => {
    if (!message.inGuild() && !message.author.bot) {
      onSignal();
    }
  });
  // Something may have been missed while the connection was down.
  client.on(Events.ShardReady, () => onSignal());
  client.on(Events.ShardResume, () => onSignal());
  client.on(Events.Error, () => {}); // discord.js reconnects by itself.
  client.on(Events.Invalidated, lose);
  client.login(token).catch(lose);
  return async () => {
    closed = true;
    await client.destroy();
  };
}

export interface WaitOptions {
  /** Delivers new messages and tells whether there were any. */
  check: () => Promise<boolean>;
  startListener: StartListener;
  timeoutMs: number;
  /** Ends the wait early, as if the time was up. */
  signal?: AbortSignal;
  /** Looks this often even without a signal. */
  safetyIntervalMs?: number;
  /** Looks this often without a listener or after an outage. */
  retryIntervalMs?: number;
}

/** Resolves with true as soon as messages were delivered, and with false after the timeout. */
export async function waitForMessages({
  check,
  startListener,
  timeoutMs,
  signal,
  safetyIntervalMs = 5 * MINUTE_MS,
  retryIntervalMs = 20_000,
}: WaitOptions): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  const alarm = new Alarm();
  const wakeUp = () => alarm.ring();
  signal?.addEventListener('abort', wakeUp);
  let isListening = true;
  const stopListening = startListener({
    onSignal: wakeUp,
    onLost: () => {
      isListening = false;
      alarm.ring();
    },
  });

  try {
    while (!signal?.aborted) {
      alarm.reset();
      const outage = await attempt(check);
      if (outage === 'delivered') {
        return true;
      }

      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) {
        if (outage) {
          throw outage;
        }
        return false;
      }
      // A signal during the check wakes up at once, but an outage always waits a little.
      if (outage) {
        alarm.reset();
      }
      const interval = isListening && !outage ? safetyIntervalMs : retryIntervalMs;
      await alarm.wait(Math.min(remainingMs, interval));
    }
    return false;
  } finally {
    signal?.removeEventListener('abort', wakeUp);
    await stopListening();
  }
}

/** Returns the error of a short outage, since that must not end the wait. */
async function attempt(check: () => Promise<boolean>): Promise<'delivered' | Error | null> {
  try {
    return (await check()) ? 'delivered' : null;
  } catch (error) {
    if (error instanceof Error && 'temporary' in error && error.temporary) {
      return error;
    }
    throw error;
  }
}

/** Waits for a signal. One that came shortly before the wait still counts. */
class Alarm {
  #rang = false;
  #wakeUp = () => {};

  ring(): void {
    this.#rang = true;
    this.#wakeUp();
  }

  reset(): void {
    this.#rang = false;
  }

  async wait(maxMs: number): Promise<void> {
    if (this.#rang) {
      return;
    }
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, maxMs);
      this.#wakeUp = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }
}

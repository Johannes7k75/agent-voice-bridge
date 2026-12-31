import { expect, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import type { Client } from 'discord.js';
import { DiscordError } from '../../src/direct-messages/discord-api.ts';
import {
  type ListenerHandlers,
  listenForMessages,
  waitForMessages,
  type WaitOptions,
} from '../../src/direct-messages/listener.ts';
import { sleep } from '../../src/shared/sleep.ts';

const soon = () => sleep(20);
const outage = () => new DiscordError('weg', true);

/** The checks answer with the given results in turn, afterwards always with "nothing new". */
function setup(results: (boolean | Error)[], options: Partial<WaitOptions> = {}) {
  let checks = 0;
  let closed = 0;
  let handlers: ListenerHandlers = { onSignal() {}, onLost() {} };
  const done = waitForMessages({
    check: async () => {
      checks++;
      const result = results.shift() ?? false;
      if (result instanceof Error) {
        throw result;
      }
      return result;
    },
    startListener: (given) => {
      handlers = given;
      return async () => void closed++;
    },
    timeoutMs: 5000,
    ...options,
  });
  return {
    done,
    signal: () => handlers.onSignal(),
    lose: () => handlers.onLost(),
    checks: () => checks,
    closed: () => closed,
  };
}

test('messages from before the start end the wait at once', async () => {
  const wait = setup([true]);
  expect(await wait.done).toBe(true);
  expect([wait.checks(), wait.closed()]).toEqual([1, 1]);
});

test('the listener wakes the wait without polling', async () => {
  const wait = setup([false, true]);
  await soon();
  expect(wait.checks()).toBe(1);
  wait.signal();
  expect(await wait.done).toBe(true);
  expect(wait.checks()).toBe(2);
});

test('a signal during a check is not lost', async () => {
  let handlers: ListenerHandlers | undefined;
  let checks = 0;
  const delivered = await waitForMessages({
    check: async () => {
      if (++checks > 1) {
        return true;
      }
      handlers?.onSignal();
      return false;
    },
    startListener: (given) => {
      handlers = given;
      return async () => {};
    },
    timeoutMs: 5000,
  });
  expect(delivered).toBe(true);
  expect(checks).toBe(2);
});

test('a message that another session took does not end the wait', async () => {
  const wait = setup([false, false, true]);
  await soon();
  wait.signal();
  await soon();
  expect(wait.closed()).toBe(0);
  wait.signal();
  expect(await wait.done).toBe(true);
});

test('without a listener it looks regularly', async () => {
  const wait = setup([false, false, true], { retryIntervalMs: 10 });
  await soon();
  expect(wait.checks()).toBe(1);
  wait.lose();
  expect(await wait.done).toBe(true);
});

test('it also looks from time to time next to a working listener', async () => {
  expect(await setup([false, true], { safetyIntervalMs: 10 }).done).toBe(true);
});

test('the wait ends after the timeout', async () => {
  const wait = setup([], { timeoutMs: 30 });
  expect(await wait.done).toBe(false);
  expect(wait.closed()).toBe(1);
});

test('short outages are survived, lasting ones are reported at the end', async () => {
  expect(await setup([outage(), true], { retryIntervalMs: 10 }).done).toBe(true);
  const results = Array.from({ length: 50 }, outage);
  const lasting = setup(results, { retryIntervalMs: 10, timeoutMs: 35 });
  await expect(lasting.done).rejects.toThrow('weg');
});

test('a permanent error ends the wait at once', async () => {
  const wait = setup([new Error('401')]);
  await expect(wait.done).rejects.toThrow('401');
  expect(wait.closed()).toBe(1);
});

class FakeClient extends EventEmitter {
  destroyed = 0;
  readonly #canLogIn: boolean;

  constructor(canLogIn = true) {
    super();
    this.#canLogIn = canLogIn;
  }

  async login(): Promise<void> {
    if (!this.#canLogIn) {
      throw new Error('x');
    }
  }

  async destroy(): Promise<void> {
    this.destroyed++;
  }
}

function listen(client: FakeClient) {
  const counts = { signals: 0, losses: 0 };
  const stop = listenForMessages(
    'token',
    { onSignal: () => counts.signals++, onLost: () => counts.losses++ },
    client as unknown as Client,
  );
  return { counts, stop };
}

test('only direct messages from people and reconnects are signals', async () => {
  const client = new FakeClient();
  const { counts, stop } = listen(client);
  const receive = (inGuild: boolean, bot: boolean) =>
    client.emit('messageCreate', { inGuild: () => inGuild, author: { bot } });
  receive(true, false);
  receive(false, true);
  expect(counts.signals).toBe(0);
  receive(false, false);
  client.emit('shardReady');
  client.emit('shardResume');
  expect(counts.signals).toBe(3);

  client.emit('error', new Error('x'));
  expect(counts.losses).toBe(0);
  client.emit('invalidated');
  expect(counts.losses).toBe(1);
  await stop();
  client.emit('invalidated');
  expect(counts.losses).toBe(1);
  expect(client.destroyed).toBe(1);
});

test('a failed login counts as a lost listener', async () => {
  const { counts } = listen(new FakeClient(false));
  await soon();
  expect(counts.losses).toBe(1);
});

test('a cancelled wait ends at once and stops listening', async () => {
  const cancel = new AbortController();
  const wait = setup([false], { signal: cancel.signal });
  await soon();
  cancel.abort();
  expect(await wait.done).toBe(false);
  expect([wait.checks(), wait.closed()]).toEqual([1, 1]);
});

import { expect, test } from 'bun:test';
import { createDiscordCall, DiscordError } from '../../src/direct-messages/discord-api.ts';

const answer = (status: number, data: unknown) => Response.json(data, { status });

/** Answers in turn and then always with the last one. */
function setup(...answers: (Response | Error)[]) {
  const waits: number[] = [];
  let requests = 0;
  const call = createDiscordCall('secret-token', {
    pause: async (ms) => void waits.push(ms),
    fetch: async () => {
      const next = answers[Math.min(requests++, answers.length - 1)];
      if (next instanceof Response) {
        return next;
      }
      throw next ?? new Error('no answer prepared');
    },
  });
  return { call, waits, requests: () => requests };
}

test('a rate limit is waited for, even when sending', async () => {
  const api = setup(answer(429, { retry_after: 2 }), answer(200, { id: '1' }));
  expect(await api.call<unknown>('POST', '/x', {})).toEqual({ id: '1' });
  expect(api.waits).toEqual([2500]);
});

test('reading is repeated after an outage', async () => {
  const api = setup(new Error('weg'), answer(502, {}), answer(200, []));
  expect(await api.call<unknown>('GET', '/x')).toEqual([]);
});

test('sending is never repeated, and the error does not contain the token', async () => {
  const api = setup(new Error('secret-token'));
  const error = await api.call('POST', '/x', {}).catch((reason: unknown) => reason);
  expect(error).toBeInstanceOf(DiscordError);
  expect(error).toMatchObject({ temporary: true });
  expect(Bun.inspect(error)).not.toContain('secret-token');
  expect(api.requests()).toBe(1);
});

test('a refusal is final', async () => {
  const api = setup(answer(401, { message: 'Unauthorized' }));
  const error = await api.call('GET', '/x').catch((reason: unknown) => reason);
  expect(error).toMatchObject({ temporary: false });
  expect(String(error)).toContain('401');
  expect(api.requests()).toBe(1);
});

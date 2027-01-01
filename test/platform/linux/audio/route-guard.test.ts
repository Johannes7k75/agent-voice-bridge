import { expect, test } from 'bun:test';
import { guardRoute } from '../../../../src/platform/linux/audio/route-guard.ts';
import { AudioProcesses } from '../../../../src/platform/shared/audio-processes.ts';
import { sleep } from '../../../../src/shared/sleep.ts';

const messages = { unconfirmed: 'unbestätigt', changed: 'verändert', uncheckable: 'unprüfbar' };

/** Answers with the given results in turn and then always with the last one. */
function setup(results: (boolean | Error)[]) {
  const failures: string[] = [];
  const processes = new AudioProcesses((reason) => failures.push(reason), {
    detached: true,
    windowsHide: true,
  });
  let checks = 0;
  let repairs = 0;
  const ready = guardRoute(processes, {
    isCorrect: async () => {
      const result = results[Math.min(checks++, results.length - 1)];
      if (result instanceof Error) {
        throw result;
      }
      return result ?? false;
    },
    repair: async () => void repairs++,
    messages,
    intervalMs: 1,
  });
  return { failures, processes, ready, checks: () => checks, repairs: () => repairs };
}

test('the route must be right three times in a row', async () => {
  const guard = setup([true, true, false, true]);
  await guard.ready;
  expect(guard.checks()).toBe(6);
  expect(guard.repairs()).toBe(1);
  guard.processes.close();
});

test('a route that never gets right prevents the start', async () => {
  await expect(setup([false]).ready).rejects.toThrow('unbestätigt');
});

test('a route that can not be checked prevents the start', async () => {
  await expect(setup([new Error('kaputt')]).ready).rejects.toThrow('kaputt');
});

test.each([
  [false, 'verändert'],
  [new Error('kaputt'), 'unprüfbar'],
])('a later problem is reported (%p)', async (result, reason) => {
  const guard = setup([true, true, true, result]);
  await guard.ready;
  await sleep(20);
  expect(guard.failures[0]).toBe(reason);
  guard.processes.close();
});

test('nothing is reported any more once the devices are closed', async () => {
  const guard = setup([true, true, true, false]);
  await guard.ready;
  guard.processes.close();
  await sleep(10);
  expect(guard.failures).toEqual([]);
});

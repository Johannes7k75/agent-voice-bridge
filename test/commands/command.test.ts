import { afterEach, beforeEach, expect, test } from 'bun:test';
import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { projectFile } from '../../src/shared/project-files.ts';
import { sleep } from '../../src/shared/sleep.ts';

let directory = '';
let child: ChildProcess | undefined;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'command-test-'));
});
afterEach(() => {
  child?.kill('SIGKILL');
  rmSync(directory, { recursive: true, force: true });
});

/** Starts a command that needs a moment to clean up, like the modes. */
async function start(...flags: string[]) {
  const command = launch(...flags);
  while (!existsSync(command.protocolFile)) {
    await sleep(5);
  }
  return command;
}

function launch(...flags: string[]) {
  const protocolFile = join(directory, 'protocol');
  const script = projectFile('test/support/cleanup-command.ts');
  const started = spawn(process.execPath, [script, protocolFile, ...flags]);
  child = started;
  return {
    process: started,
    exited: once(started, 'close') as Promise<[code: number | null, signal: string | null]>,
    protocolFile,
    protocol: () => readFileSync(protocolFile, 'utf8'),
  };
}

const COMPLETE = 'running\ncleaned up\n';

test.skipIf(process.platform === 'win32').each(['SIGINT', 'SIGTERM', 'SIGHUP'] as const)(
  '%s cleans up completely',
  async (signal) => {
    const command = await start();
    command.process.kill(signal);
    await sleep(50);
    command.process.kill(signal); // Impatient users press Ctrl+C twice.
    expect(await command.exited).toEqual([0, null]);
    expect(command.protocol()).toBe(COMPLETE);
  },
);

test('the window stops the command by closing its input', async () => {
  const command = await start('--events');
  let output = '';
  command.process.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
  command.process.stdin.end();
  expect(await command.exited).toEqual([0, null]);
  expect(command.protocol()).toBe(COMPLETE);
  const events = output
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as unknown);
  expect(events).toContainEqual({ type: 'message', level: 'info', text: 'Räume auf' });
});

test('a finished command ends although the window still holds its input', async () => {
  expect(await launch('--events', '--fail').exited).toEqual([1, null]);
  const finished = await start('--events', '--finish');
  expect(await finished.exited).toEqual([0, null]);
  expect(finished.protocol()).toBe(COMPLETE);
});

test('something forgotten does not keep a finished command running', async () => {
  const before = performance.now();
  expect(await launch('--events', '--fail', '--linger').exited).toEqual([1, null]);
  const finished = await start('--events', '--finish', '--linger');
  expect(await finished.exited).toEqual([0, null]);
  expect(finished.protocol()).toBe(COMPLETE);
  expect(performance.now() - before).toBeLessThan(4500);
});

test('a crashed window or closed terminal does not prevent the cleanup', async () => {
  const command = await start('--events');
  command.process.stdout.destroy();
  command.process.stderr.destroy();
  await sleep(50);
  command.process.stdin.destroy();
  expect(await command.exited).toEqual([0, null]);
  expect(command.protocol()).toBe(COMPLETE);
});

test.skipIf(process.platform === 'win32')(
  'without --events a closed input means nothing, as in a service',
  async () => {
    const command = await start();
    command.process.stdin.end();
    await sleep(150);
    expect(command.protocol()).toBe('running\n');
    command.process.kill('SIGTERM');
    await command.exited;
  },
);

import { afterEach, expect, test } from 'bun:test';
import { type ChildProcess, spawn } from 'node:child_process';
import { PlaybackWriter } from '../../src/audio/playback-writer.ts';
import { sleep } from '../../src/shared/sleep.ts';
import { tone } from '../support/pcm.ts';

let child: ChildProcess | undefined;
afterEach(() => child?.kill());

const FRAMES = 300;

/** Writes much faster than in real time into a real child process. */
async function writeTo(program: string, args: string[]): Promise<PlaybackWriter> {
  const process = spawn(program, args, { stdio: ['pipe', 'ignore', 'ignore'] });
  child = process;
  process.stdin.on('error', () => {});
  const writer = new PlaybackWriter(process.stdin);
  for (let index = 0; index < FRAMES; index++) {
    writer.write(tone());
    await sleep(1);
  }
  return writer;
}

test('a program that stopped reading gets no growing backlog', async () => {
  const writer = await writeTo('sleep', ['30']);
  // About one second fits into the pipe itself, everything after that must be skipped.
  expect(writer.skipped).toBeGreaterThan(FRAMES / 2);
});

test('a program that keeps up gets every frame', async () => {
  const writer = await writeTo('cat', []);
  expect(writer.skipped).toBe(0);
});

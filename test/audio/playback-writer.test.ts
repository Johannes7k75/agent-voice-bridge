import { expect, test } from 'bun:test';
import { Writable } from 'node:stream';
import { PlaybackWriter } from '../../src/audio/playback-writer.ts';
import { tone } from '../support/pcm.ts';

test('a stalled playback discards new frames and resumes when writes finish', async () => {
  const pending: (() => void)[] = [];
  const output = new Writable({
    write(_chunk, _encoding, done) {
      pending.push(done);
    },
  });
  const writer = new PlaybackWriter(output);
  for (let frame = 0; frame < 300; frame++) {
    writer.write(tone());
  }
  expect(writer.skipped).toBe(297);
  while (pending.length) {
    pending.shift()!();
  }
  await Bun.sleep(0);
  writer.write(tone());
  expect(writer.skipped).toBe(297);
  expect(pending).toHaveLength(1);
  pending.shift()!();
  output.end();
});

test('playback that keeps up receives every frame in order', async () => {
  const heard: Buffer[] = [];
  const output = new Writable({
    write(chunk: Buffer, _encoding, done) {
      heard.push(chunk);
      done();
    },
  });
  const writer = new PlaybackWriter(output);
  const frames = Array.from({ length: 10 }, (_, index) => tone(100 + index));
  for (const frame of frames) {
    writer.write(frame);
    await Bun.sleep(0);
  }
  expect(writer.skipped).toBe(0);
  expect(heard).toEqual(frames);
  output.end();
});

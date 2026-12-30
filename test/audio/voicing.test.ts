import { expect, test } from 'bun:test';
import { FRAME_BYTES, SAMPLE_RATE, SILENCE, wholeFrames } from '../../src/audio/pcm.ts';
import { isVoiced } from '../../src/audio/voicing.ts';

/** One second of stereo sound. */
function sound(sampleAt: (seconds: number) => number): Buffer[] {
  const pcm = Buffer.alloc(FRAME_BYTES * 50);
  for (let index = 0; index < SAMPLE_RATE; index++) {
    const sample = Math.round(sampleAt(index / SAMPLE_RATE));
    pcm.writeInt16LE(sample, index * 4);
    pcm.writeInt16LE(sample, index * 4 + 2);
  }
  return [...wholeFrames(pcm)];
}

const voicedFrames = (frames: Buffer[]) =>
  frames.filter((frame, index) => isVoiced(frames[index - 1] ?? SILENCE, frame)).length;

/** Repeatable noise. The higher the smoothing, the duller it is. */
function noise(smoothing: number): Buffer[] {
  let seed = 1;
  let value = 0;
  return sound(() => {
    seed = (seed * 48_271) % 2_147_483_647;
    value = smoothing * value + (1 - smoothing) * (seed / 2_147_483_647 - 0.5);
    return value * 20_000;
  });
}

test.each([90, 120, 220, 400])('a voice with a pitch of %d Hz is recognised', (pitch) => {
  const frames = sound((time) =>
    [1, 2, 3, 4].reduce(
      (sum, overtone) =>
        sum + (3000 / overtone) * Math.sin(2 * Math.PI * pitch * overtone * time + overtone),
      0,
    ),
  );
  expect(voicedFrames(frames)).toBeGreaterThan(45);
});

test.each([0, 0.8, 0.95])('noise is no voice, however loud (smoothing %d)', (smoothing) => {
  expect(voicedFrames(noise(smoothing))).toBeLessThan(3);
});

test('silence is no voice', () => {
  expect(isVoiced(SILENCE, SILENCE)).toBe(false);
});

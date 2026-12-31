import { expect, test } from 'bun:test';
import { FrameClock } from '../../src/audio/frame-clock.ts';

test('late timers lose no frames, and a long stall causes no burst', () => {
  const clock = new FrameClock(0);
  let frames = 0;
  for (let now = 20.7; now <= 10_000; now += 20.7) {
    frames += clock.framesDue(now);
  }
  expect(frames).toBeWithin(498, 501);
  expect(clock.framesDue(60_000)).toBe(5);
  expect(clock.framesDue(60_010)).toBe(0);
});

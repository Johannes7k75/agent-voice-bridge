import { expect, test } from 'bun:test';
import { FrameQueue } from '../../src/audio/frame-queue.ts';
import { constantFrame, firstSample } from '../support/pcm.ts';

test('chunks of any size become ordered 20 ms frames', () => {
  const queue = new FrameQueue(4);
  const first = constantFrame(200);
  const second = constantFrame(-600);
  const both = Buffer.concat([first, second]);
  for (let offset = 0; offset < both.length; offset += 113) {
    queue.push(both.subarray(offset, offset + 113));
  }
  expect(queue.shift()).toEqual(first);
  expect(queue.shift()).toEqual(second);
  expect(queue.shift()).toBeUndefined();
});

test('a full queue drops old frames instead of building up a delay', () => {
  const queue = new FrameQueue(2);
  queue.push(Buffer.concat([constantFrame(1), constantFrame(2), constantFrame(3)]));
  expect(queue.dropped).toBe(1);
  expect(firstSample(queue.shift())).toBe(2);
  expect(firstSample(queue.shift())).toBe(3);
});

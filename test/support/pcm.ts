import { BYTES_PER_SAMPLE, FRAME_BYTES, FRAME_MS } from '../../src/audio/pcm.ts';

/** A frame in which every sample has the same value, so that frames can be told apart. */
export function constantFrame(value: number): Buffer {
  const frame = Buffer.alloc(FRAME_BYTES);
  for (let offset = 0; offset < FRAME_BYTES; offset += BYTES_PER_SAMPLE) {
    frame.writeInt16LE(value, offset);
  }
  return frame;
}

/** An audible frame. Synthetic, not a recording. */
export function tone(amplitude = 1500): Buffer {
  const frame = Buffer.alloc(FRAME_BYTES);
  for (let offset = 0; offset < FRAME_BYTES; offset += BYTES_PER_SAMPLE) {
    frame.writeInt16LE(offset % 4 ? amplitude : -amplitude, offset);
  }
  return frame;
}

export function firstSample(frame: Buffer | undefined): number | undefined {
  return frame?.readInt16LE(0);
}

/** Calls the action for every 20 ms frame with its number and time. */
export function everyFrame(count: number, action: (index: number, now: number) => void): void {
  for (let index = 0; index < count; index++) {
    action(index, index * FRAME_MS);
  }
}

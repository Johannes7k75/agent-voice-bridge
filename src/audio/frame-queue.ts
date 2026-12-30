import { FRAME_BYTES, wholeFrames } from './pcm.ts';

/**
 * Turns chunks of any size into 20 ms frames. The queue is short on purpose: if it is full, the
 * oldest frame is dropped, because late speech is worse than a tiny gap.
 */
export class FrameQueue {
  /** Frames lost because the queue was full. */
  dropped = 0;
  readonly #limit: number;
  #frames: Buffer[] = [];
  #rest: Buffer = Buffer.alloc(0);

  constructor(limit: number) {
    this.#limit = limit;
  }

  get length(): number {
    return this.#frames.length;
  }

  push(chunk: Buffer): void {
    const data = Buffer.concat([this.#rest, chunk]);
    for (const frame of wholeFrames(data)) {
      this.#frames.push(frame);
      if (this.#frames.length > this.#limit) {
        this.#frames.shift();
        this.dropped++;
      }
    }
    this.#rest = Buffer.from(data.subarray(data.length - (data.length % FRAME_BYTES)));
  }

  shift(): Buffer | undefined {
    return this.#frames.shift();
  }

  clear(): void {
    this.#frames = [];
    this.#rest = Buffer.alloc(0);
  }
}

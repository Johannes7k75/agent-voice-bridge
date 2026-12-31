import { FRAME_MS } from './pcm.ts';

const MAX_CATCH_UP_FRAMES = 5;

/**
 * Tells how many 20 ms frames are due. A plain `setInterval(20)` always fires a little late and
 * would slowly lose frames.
 */
export class FrameClock {
  #nextDueAt: number;

  constructor(now = performance.now()) {
    this.#nextDueAt = now + FRAME_MS;
  }

  framesDue(now = performance.now()): number {
    let frames = 0;
    while (now >= this.#nextDueAt && frames < MAX_CATCH_UP_FRAMES) {
      frames++;
      this.#nextDueAt += FRAME_MS;
    }
    // After a long stall, skip the missed time instead of sending a burst.
    if (now >= this.#nextDueAt) {
      this.#nextDueAt = now + FRAME_MS;
    }
    return frames;
  }
}

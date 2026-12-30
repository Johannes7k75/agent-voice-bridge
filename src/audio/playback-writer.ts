import type { Writable } from 'node:stream';

const MAX_PENDING_FRAMES = 3;

/**
 * Writes frames to the playback program without ever building up a delay: if the program cannot
 * keep up, new frames are skipped.
 *
 * Open writes are counted here because Bun, unlike Node, always reports an empty buffer for a
 * child process (`writableLength` stays 0 and `writableNeedDrain` stays false).
 */
export class PlaybackWriter {
  /** Frames skipped because the program did not keep up. */
  skipped = 0;
  readonly #output: Writable;
  #pending = 0;

  constructor(output: Writable) {
    this.#output = output;
  }

  write(frame: Buffer): void {
    if (this.#pending >= MAX_PENDING_FRAMES) {
      this.skipped++;
      return;
    }
    this.#pending++;
    this.#output.write(frame, () => {
      this.#pending--;
    });
  }
}

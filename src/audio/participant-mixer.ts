import { FrameQueue } from './frame-queue.ts';
import { mixFrames } from './pcm.ts';

/** Room for speech that was held back until it was confirmed. */
const QUEUE_FRAMES = 60;

/** Collects what the assistant hears. Only allowed participants get in, never the own bot. */
export interface ParticipantMixer {
  accepts(userId: string): boolean;
  /** Returns false if the participant is not allowed. */
  push(userId: string, pcm: Buffer): boolean;
  remove(userId: string): void;
  clear(): void;
  /** The next 20 ms for the assistant's microphone. */
  next(): Buffer;
}

/** One queue per allowed participant. */
export class ParticipantQueues {
  readonly #allowedIds: ReadonlySet<string>;
  readonly #ownId: string;
  readonly #limit: number;
  readonly #queues = new Map<string, FrameQueue>();

  constructor(allowedIds: ReadonlySet<string>, ownId: string, limit: number) {
    this.#allowedIds = allowedIds;
    this.#ownId = ownId;
    this.#limit = limit;
  }

  accepts(userId: string): boolean {
    return userId !== this.#ownId && this.#allowedIds.has(userId);
  }

  push(userId: string, pcm: Buffer): boolean {
    if (!this.accepts(userId)) {
      return false;
    }
    let queue = this.#queues.get(userId);
    if (!queue) {
      queue = new FrameQueue(this.#limit);
      this.#queues.set(userId, queue);
    }
    queue.push(pcm);
    return true;
  }

  shift(userId: string): Buffer | undefined {
    return this.#queues.get(userId)?.shift();
  }

  has(userId: string): boolean {
    return (this.#queues.get(userId)?.length ?? 0) > 0;
  }

  /** The first participant with queued speech, apart from the given one. */
  firstWaiting(exceptId: string | null): string | undefined {
    for (const [userId, queue] of this.#queues) {
      if (queue.length > 0 && userId !== exceptId) {
        return userId;
      }
    }
    return undefined;
  }

  userIds(): string[] {
    return [...this.#queues.keys()];
  }

  remove(userId: string): void {
    this.#queues.delete(userId);
  }

  clear(): void {
    this.#queues.clear();
  }
}

/** Mixes everybody who speaks at the same time. */
export class PlainMixer implements ParticipantMixer {
  readonly #queues: ParticipantQueues;

  constructor(allowedIds: ReadonlySet<string>, ownId: string, limit = QUEUE_FRAMES) {
    this.#queues = new ParticipantQueues(allowedIds, ownId, limit);
  }

  accepts(userId: string): boolean {
    return this.#queues.accepts(userId);
  }

  push(userId: string, pcm: Buffer): boolean {
    return this.#queues.push(userId, pcm);
  }

  remove(userId: string): void {
    this.#queues.remove(userId);
  }

  clear(): void {
    this.#queues.clear();
  }

  next(): Buffer {
    const frames = this.#queues.userIds().map((userId) => this.#queues.shift(userId));
    return mixFrames(frames.filter((frame) => frame !== undefined));
  }
}

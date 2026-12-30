import { type ParticipantMixer, ParticipantQueues } from './participant-mixer.ts';
import { SILENCE } from './pcm.ts';

/** A finite buffer buys time for the announcement; older speech is dropped, not delayed forever. */
const QUEUE_FRAMES = 100;
/** Pause after which a speaker's turn is over (100 ms). */
const END_OF_TURN_FRAMES = 5;
/** Longest turn while somebody else is waiting (5 s). */
const MAX_TURN_FRAMES = 250;

export type Announcements = ReadonlyMap<string, readonly Buffer[]>;

/**
 * Passes on one speaker at a time and says their name first, so the assistant knows who is
 * speaking and an announcement is never mixed into another person's voice.
 */
export class AnnouncingMixer implements ParticipantMixer {
  readonly #queues: ParticipantQueues;
  readonly #announcements: Announcements;
  readonly #onSpeakerChange: (userId: string) => void;

  #speaker: string | null = null;
  #lastAnnounced: string | null = null;
  #pendingAnnouncement: Buffer[] = [];
  #silentFrames = 0;
  #turnFrames = 0;

  constructor(
    allowedIds: ReadonlySet<string>,
    ownId: string,
    announcements: Announcements,
    onSpeakerChange: (userId: string) => void = () => {},
  ) {
    this.#queues = new ParticipantQueues(allowedIds, ownId, QUEUE_FRAMES);
    this.#announcements = announcements;
    this.#onSpeakerChange = onSpeakerChange;
  }

  accepts(userId: string): boolean {
    return this.#queues.accepts(userId);
  }

  push(userId: string, pcm: Buffer): boolean {
    return this.#queues.push(userId, pcm);
  }

  remove(userId: string): void {
    this.#queues.remove(userId);
    if (this.#speaker !== userId) return;
    this.#speaker = null;
    this.#pendingAnnouncement = [];
  }

  clear(): void {
    this.#queues.clear();
    this.#speaker = null;
    this.#lastAnnounced = null;
    this.#pendingAnnouncement = [];
  }

  next(): Buffer {
    return (
      this.#pendingAnnouncement.shift() ??
      this.#continueTurn() ??
      this.#startTurn(this.#queues.firstWaiting(null)) ??
      SILENCE
    );
  }

  /** Returns nothing as soon as the current speaker's turn is over. */
  #continueTurn(): Buffer | undefined {
    if (this.#speaker === null) return undefined;
    const frame = this.#queues.shift(this.#speaker);
    if (!frame) {
      if (++this.#silentFrames < END_OF_TURN_FRAMES) return SILENCE;
      this.#speaker = null;
      return undefined;
    }
    this.#silentFrames = 0;
    this.#turnFrames++;
    const next = this.#queues.firstWaiting(this.#speaker);
    if (next === undefined || this.#turnFrames < MAX_TURN_FRAMES) return frame;
    // Others get their turn too. This one frame is lost at the change of speakers.
    return this.#startTurn(next);
  }

  #startTurn(userId: string | undefined): Buffer | undefined {
    if (userId === undefined) return undefined;
    this.#speaker = userId;
    this.#silentFrames = 0;
    this.#turnFrames = 0;
    if (this.#lastAnnounced !== userId) {
      this.#lastAnnounced = userId;
      this.#pendingAnnouncement = [...(this.#announcements.get(userId) ?? [])];
      this.#onSpeakerChange(userId);
      const announcement = this.#pendingAnnouncement.shift();
      if (announcement) return announcement;
    }
    return this.#queues.shift(userId);
  }
}

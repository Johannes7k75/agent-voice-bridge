import { type ParticipantMixer, ParticipantQueues } from './participant-mixer.ts';
import { SILENCE, frameLevel } from './pcm.ts';
import { isVoiced } from './voicing.ts';

/** A finite buffer buys time for the announcement; older speech is dropped, not delayed forever. */
const QUEUE_FRAMES = 100;
/** Pause after which a speaker's turn is over (100 ms). */
const END_OF_TURN_FRAMES = 5;
/** Longest turn while somebody else is waiting (5 s). */
const MAX_TURN_FRAMES = 250;
/** A name is only announced for so many frames (60 ms) with a voice of at least this level. */
const SPEECH_FRAMES = 3;
const SPEECH_LEVEL = 300;
/** Sound that has not turned out to be speech is kept, and remembered, this long (500 ms). */
const UNPROVEN_FRAMES = 25;

/** Sound of somebody who would have to be announced, but may only be breathing. */
interface UnprovenSound {
  frames: { frame: Buffer; isSpeech: boolean }[];
  lastPushAt: number;
}

/** Tells speech from other sounds, given the frame before. */
export type SpeechDetector = (previous: Buffer, frame: Buffer) => boolean;

const detectVoice: SpeechDetector = (previous, frame) =>
  frameLevel(frame) >= SPEECH_LEVEL && isVoiced(previous, frame);

export type Announcements = ReadonlyMap<string, readonly Buffer[]>;

/**
 * Passes on one speaker at a time and says their name first, so the assistant knows who is
 * speaking and an announcement is never mixed into another person's voice. Mere noise is left
 * out, so that no name is announced with nothing behind it.
 */
export class AnnouncingMixer implements ParticipantMixer {
  readonly #queues: ParticipantQueues;
  readonly #announcements: Announcements;
  readonly #onSpeakerChange: (userId: string) => void;
  readonly #isSpeech: SpeechDetector;

  readonly #unproven = new Map<string, UnprovenSound>();
  #framesPlayed = 0;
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
    isSpeech: SpeechDetector = detectVoice,
  ) {
    this.#queues = new ParticipantQueues(allowedIds, ownId, QUEUE_FRAMES);
    this.#announcements = announcements;
    this.#onSpeakerChange = onSpeakerChange;
    this.#isSpeech = isSpeech;
  }

  accepts(userId: string): boolean {
    return this.#queues.accepts(userId);
  }

  push(userId: string, pcm: Buffer): boolean {
    if (!this.accepts(userId)) {
      return false;
    }
    const needsNoProof = userId === this.#lastAnnounced || this.#queues.has(userId);
    const frames = needsNoProof ? [pcm] : this.#proveSpeech(userId, pcm);
    for (const frame of frames) {
      this.#queues.push(userId, frame);
    }
    return true;
  }

  remove(userId: string): void {
    this.#queues.remove(userId);
    this.#unproven.delete(userId);
    if (this.#speaker !== userId) {
      return;
    }
    this.#speaker = null;
    this.#pendingAnnouncement = [];
  }

  clear(): void {
    this.#queues.clear();
    this.#unproven.clear();
    this.#speaker = null;
    this.#lastAnnounced = null;
    this.#pendingAnnouncement = [];
  }

  next(): Buffer {
    this.#framesPlayed++;
    return (
      this.#pendingAnnouncement.shift() ??
      this.#continueTurn() ??
      this.#startTurn(this.#queues.firstWaiting(null)) ??
      SILENCE
    );
  }

  /** Collects the sound and returns all of it as soon as there is enough speech in it. */
  #proveSpeech(userId: string, frame: Buffer): Buffer[] {
    const before = this.#unproven.get(userId);
    const recent =
      before && this.#framesPlayed - before.lastPushAt < UNPROVEN_FRAMES ? before.frames : [];
    const isSpeech = this.#isSpeech(recent.at(-1)?.frame ?? SILENCE, frame);
    const frames = [...recent, { frame, isSpeech }].slice(-UNPROVEN_FRAMES);
    if (frames.filter((sound) => sound.isSpeech).length >= SPEECH_FRAMES) {
      this.#unproven.delete(userId);
      return frames.map((sound) => sound.frame);
    }
    this.#unproven.set(userId, { frames, lastPushAt: this.#framesPlayed });
    return [];
  }

  /** Returns nothing as soon as the current speaker's turn is over. */
  #continueTurn(): Buffer | undefined {
    if (this.#speaker === null) {
      return undefined;
    }
    const frame = this.#queues.shift(this.#speaker);
    if (!frame) {
      if (++this.#silentFrames < END_OF_TURN_FRAMES) {
        return SILENCE;
      }
      this.#speaker = null;
      return undefined;
    }
    this.#silentFrames = 0;
    this.#turnFrames++;
    const next = this.#queues.firstWaiting(this.#speaker);
    if (next === undefined || this.#turnFrames < MAX_TURN_FRAMES) {
      return frame;
    }
    // Others get their turn too. This one frame is lost at the change of speakers.
    return this.#startTurn(next);
  }

  #startTurn(userId: string | undefined): Buffer | undefined {
    if (userId === undefined) {
      return undefined;
    }
    this.#speaker = userId;
    this.#silentFrames = 0;
    this.#turnFrames = 0;
    if (this.#lastAnnounced !== userId) {
      const previous = this.#lastAnnounced;
      this.#lastAnnounced = userId;
      if (previous !== null) {
        this.#checkRestAgain(previous);
      }
      this.#pendingAnnouncement = [...(this.#announcements.get(userId) ?? [])];
      this.#onSpeakerChange(userId);
      const announcement = this.#pendingAnnouncement.shift();
      if (announcement) {
        return announcement;
      }
    }
    return this.#queues.shift(userId);
  }

  /** What is left of the previous speaker would need an announcement of its own by now. */
  #checkRestAgain(userId: string): void {
    const rest: Buffer[] = [];
    for (let frame = this.#queues.shift(userId); frame; frame = this.#queues.shift(userId)) {
      rest.push(frame);
    }
    for (const frame of rest) {
      this.push(userId, frame);
    }
  }
}

import { FRAME_MS, frameLevel } from './pcm.ts';

export interface ParticipantGateOptions {
  /** Level from which a frame counts as speech. */
  threshold?: number;
  /** Speech needed before anything is passed on. */
  confirmMs?: number;
  /** Speech needed instead while the assistant is talking. */
  bargeInMs?: number;
  /** Level this speech must have while the assistant is talking. */
  bargeInThreshold?: number;
}

/** So many loud frames are needed within the window. */
interface OpeningRule {
  threshold: number;
  loudFrames: number;
  windowMs: number;
}

interface HeldFrame {
  frame: Buffer;
  level: number;
  at: number;
}

const RELEASE_FRAMES = 7;
const PRE_ROLL_FRAMES = 2;
/** Discord sends nothing during silence, so a gap between packets also ends the speech. */
const PACKET_GAP_MS = 200;
/** After a pause up to this length somebody need not prove again that they are speaking. */
const SAME_TALK_MS = 1500;
/** Held speech must fit into the mixer queues. */
const HOLD_MS = 1200;
const HOLD_FRAMES = 60;
/** Loud frames closer together than this belong to the same utterance. */
const SAME_UTTERANCE_MS = 500;

/**
 * Decides for one participant what the assistant hears. Breathing, clicks and coughs must not
 * get through, because they would make the assistant app pause. While the assistant is talking,
 * a longer and louder, deliberate interruption is needed. Once it is confirmed, its quieter
 * words get through as well.
 *
 * Loud frames are counted within a time window, since natural speech has gaps between words.
 * Frames are held until the speech is confirmed and then released, so the beginning is kept.
 */
export class ParticipantGate {
  readonly #threshold: number;
  readonly #confirmRule: OpeningRule;
  readonly #bargeInRule: OpeningRule;

  #open = false;
  #quietInARow = 0;
  #held: HeldFrame[] = [];
  #lastFrameAt = -Infinity;
  #lastSpeechAt = -Infinity;
  #interruptsAssistant = false;

  constructor(options: ParticipantGateOptions = {}) {
    const confirmMs = options.confirmMs ?? 100;
    const bargeInMs = options.bargeInMs ?? 400;
    this.#threshold = options.threshold ?? 35;
    this.#confirmRule = {
      threshold: this.#threshold,
      loudFrames: Math.ceil(confirmMs / FRAME_MS),
      windowMs: confirmMs * 2.5,
    };
    this.#bargeInRule = {
      threshold: Math.max(this.#threshold, options.bargeInThreshold ?? 0),
      loudFrames: Math.ceil(bargeInMs / FRAME_MS),
      windowMs: Math.min(HOLD_MS, bargeInMs * 3),
    };
  }

  /** Takes one frame and returns the frames to pass on, in order. */
  next(frame: Buffer, assistantTalking = false, now = Date.now()): Buffer[] {
    if (now - this.#lastFrameAt > PACKET_GAP_MS) {
      this.#open = false;
    }
    this.#lastFrameAt = now;
    const level = frameLevel(frame);
    const loud = level >= this.#threshold;
    if (this.#open) {
      return this.#whileOpen(frame, loud, assistantTalking, now);
    }

    this.#hold({ frame, level, at: now });
    return loud && this.#isConfirmed(assistantTalking, now)
      ? this.#release(assistantTalking, now)
      : [];
  }

  #whileOpen(frame: Buffer, loud: boolean, assistantTalking: boolean, now: number): Buffer[] {
    this.#quietInARow = loud ? 0 : this.#quietInARow + 1;
    if (this.#quietInARow >= RELEASE_FRAMES) {
      this.#open = false;
      return [];
    }
    if (loud) {
      this.#lastSpeechAt = now;
      if (assistantTalking) {
        this.#interruptsAssistant = true;
      }
    }
    return [frame];
  }

  #hold(entry: HeldFrame): void {
    this.#held.push(entry);
    this.#held = this.#held.filter(({ at }) => entry.at - at < HOLD_MS).slice(-HOLD_FRAMES);
  }

  #isConfirmed(assistantTalking: boolean, now: number): boolean {
    // Once the assistant answers, only those who really interrupt it may simply go on.
    const goesOn =
      now - this.#lastSpeechAt < SAME_TALK_MS && (!assistantTalking || this.#interruptsAssistant);
    if (goesOn) {
      return true;
    }
    const rule = assistantTalking ? this.#bargeInRule : this.#confirmRule;
    const loudFrames = this.#held.filter(
      ({ level, at }) => level >= rule.threshold && now - at < rule.windowMs,
    );
    return loudFrames.length >= rule.loudFrames;
  }

  #release(assistantTalking: boolean, now: number): Buffer[] {
    const first = this.#startOfUtterance();
    const preRollFrom = (this.#held[first]?.at ?? now) - (PRE_ROLL_FRAMES + 1) * FRAME_MS;
    const frames = this.#held
      .filter(
        ({ at }, index) =>
          index >= first || (index >= first - PRE_ROLL_FRAMES && at >= preRollFrom),
      )
      .map(({ frame }) => frame);

    this.#held = [];
    this.#open = true;
    this.#quietInARow = 0;
    this.#lastSpeechAt = now;
    this.#interruptsAssistant = assistantTalking;
    return frames;
  }

  /** Index of the first loud frame of this utterance, leaving out unrelated earlier noises. */
  #startOfUtterance(): number {
    let first = this.#held.length - 1;
    let firstAt = this.#held[first]?.at ?? 0;
    for (let index = first - 1; index >= 0; index--) {
      const entry = this.#held[index];
      if (!entry || firstAt - entry.at > SAME_UTTERANCE_MS) {
        break;
      }
      if (entry.level >= this.#threshold) {
        first = index;
        firstAt = entry.at;
      }
    }
    return first;
  }
}

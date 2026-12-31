import type { FloorConfig } from '../config/bridge-config.ts';
import { SILENCE } from './pcm.ts';

export type FloorDecision =
  /** Nothing to send, or politely waiting for a pause. */
  | { action: 'wait' }
  /** A new turn begins with these frames. */
  | { action: 'start'; frames: Buffer[] }
  | { action: 'send'; frame: Buffer }
  | { action: 'stop' };

/** The assistant app counts as talking until it has been quiet for this long. */
const TALKING_MS = 250;
const START_FRAMES = 4;
/** Safety bound only: the limited waiting time keeps the queue far shorter. */
const MAX_QUEUED_FRAMES = 300;

const DEFAULTS: FloorConfig = { enabled: true, holdMs: 350, maxWaitMs: 1200, turnMs: 900 };

/**
 * Cooperative turn-taking. Others can briefly delay the START of an assistant turn, but a running
 * turn is never cut: pausing and resuming within a word is what sounded like stuttering. On a
 * real interruption the assistant app stops by itself.
 */
export class SpeechFloor {
  /** Frames lost because the queue was full. */
  dropped = 0;
  readonly #config: FloorConfig;

  #queue: Buffer[] = [];
  #transmitting = false;
  #waitingSince: number | null = null;
  #lastParticipantSpeechAt = -Infinity;
  #lastAssistantSpeechAt = -Infinity;
  #lastSentAt = -Infinity;

  constructor(config: Partial<FloorConfig> = {}) {
    this.#config = { ...DEFAULTS, ...config };
  }

  /** True while a turn is being sent to Discord. */
  get isTransmitting(): boolean {
    return this.#transmitting;
  }

  participantSpoke(now = Date.now()): void {
    if (this.#config.enabled) {
      this.#lastParticipantSpeechAt = now;
    }
  }

  assistantSpoke(frames: readonly Buffer[], now = Date.now()): void {
    if (!frames.length) {
      return;
    }
    this.#lastAssistantSpeechAt = now;
    this.#queue.push(...frames);
    const excess = this.#queue.length - MAX_QUEUED_FRAMES;
    if (excess > 0) {
      this.#queue.splice(0, excess);
      this.dropped += excess;
    }
  }

  /** True while the assistant app itself makes sound, including tiny pauses. */
  isAssistantTalking(now = Date.now()): boolean {
    return now - this.#lastAssistantSpeechAt < TALKING_MS;
  }

  /** Called every 20 ms. */
  next(now = Date.now()): FloorDecision {
    return this.#transmitting ? this.#continueTurn(now) : this.#maybeStartTurn(now);
  }

  #continueTurn(now: number): FloorDecision {
    const frame = this.#queue.shift();
    if (frame) {
      this.#lastSentAt = now;
      return { action: 'send', frame };
    }
    // Silence bridges the pauses between sentences, so the turn stays one Discord stream.
    if (now - this.#lastSentAt < this.#config.turnMs) {
      return { action: 'send', frame: SILENCE };
    }
    this.#transmitting = false;
    return { action: 'stop' };
  }

  #maybeStartTurn(now: number): FloorDecision {
    if (!this.#queue.length) {
      return { action: 'wait' };
    }
    this.#waitingSince ??= now;
    const someoneSpeaks =
      this.#config.enabled && now - this.#lastParticipantSpeechAt < this.#config.holdMs;
    if (someoneSpeaks && now - this.#waitingSince < this.#config.maxWaitMs) {
      return { action: 'wait' };
    }
    this.#waitingSince = null;
    this.#transmitting = true;
    this.#lastSentAt = now;
    return { action: 'start', frames: this.#queue.splice(0, START_FRAMES) };
  }

  /** Discord's player ended unexpectedly: the next frame opens a new stream. */
  streamLost(): void {
    this.#transmitting = false;
    this.#waitingSince = null;
  }

  clear(): void {
    this.#queue = [];
    this.#transmitting = false;
    this.#waitingSince = null;
    this.#lastParticipantSpeechAt = -Infinity;
    this.#lastAssistantSpeechAt = -Infinity;
    this.#lastSentAt = -Infinity;
  }
}

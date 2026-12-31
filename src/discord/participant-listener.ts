import type { Readable } from 'node:stream';
import { EndBehaviorType, type VoiceReceiver } from '@discordjs/voice';
import prism from 'prism-media';
import { ParticipantGate, type ParticipantGateOptions } from '../audio/participant-gate.ts';
import type { ParticipantMixer } from '../audio/participant-mixer.ts';
import { CHANNELS, SAMPLE_RATE, SAMPLES_PER_FRAME, wholeFrames } from '../audio/pcm.ts';
import type { SpeechFloor } from '../audio/speech-floor.ts';

const REFRESH_MS = 1000;

export interface ReceiveCounters {
  decoded: number;
  forwarded: number;
  errors: number;
}

export type FrameObserver = (userId: string, frame: Buffer, passedOn: boolean) => void;

/** What is needed from Discord's voice receiver. */
export type SpeechSource = Pick<VoiceReceiver, 'subscribe' | 'speaking'>;

type BargeInOptions = Pick<ParticipantGateOptions, 'bargeInMs' | 'bargeInThreshold'>;

/** Receives everybody in the channel separately and passes on confirmed speech to the mixer. */
export class ParticipantListener {
  readonly counters = new Map<string, ReceiveCounters>();
  readonly #source: SpeechSource;
  readonly #mixer: ParticipantMixer;
  readonly #floor: SpeechFloor;
  readonly #bargeIn: BargeInOptions;
  readonly #presentIds: () => Iterable<string>;
  readonly #isMuted: (userId: string) => boolean;
  readonly #onFrame: FrameObserver;
  readonly #subscriptions = new Map<string, () => void>();
  #refreshTimer: ReturnType<typeof setInterval> | undefined;

  constructor(options: {
    source: SpeechSource;
    mixer: ParticipantMixer;
    floor: SpeechFloor;
    bargeIn: BargeInOptions;
    /** Users who are in the channel right now. */
    presentIds: () => Iterable<string>;
    /** What somebody says while muted never gets any further, not even later. */
    isMuted: (userId: string) => boolean;
    /** Called with every received frame, for the level display. */
    onFrame: FrameObserver;
  }) {
    this.#source = options.source;
    this.#mixer = options.mixer;
    this.#floor = options.floor;
    this.#bargeIn = options.bargeIn;
    this.#presentIds = options.presentIds;
    this.#isMuted = options.isMuted;
    this.#onFrame = options.onFrame;
  }

  /**
   * Also subscribes to people who were already speaking when the bot joined. Other bridges may
   * send without a new speaking event, so the list is refreshed regularly.
   */
  start(): void {
    this.#source.speaking.on('start', this.#subscribeIfPresent);
    this.#refresh();
    this.#refreshTimer = setInterval(() => this.#refresh(), REFRESH_MS);
  }

  /** Stops listening to somebody who has left. */
  remove(userId: string): void {
    this.#subscriptions.get(userId)?.();
  }

  close(): void {
    clearInterval(this.#refreshTimer);
    this.#source.speaking.off('start', this.#subscribeIfPresent);
    for (const unsubscribe of this.#subscriptions.values()) {
      unsubscribe();
    }
  }

  #refresh(): void {
    for (const userId of this.#presentIds()) {
      this.#subscribe(userId);
    }
  }

  readonly #subscribeIfPresent = (userId: string): void => {
    if ([...this.#presentIds()].includes(userId)) {
      this.#subscribe(userId);
    }
  };

  #subscribe(userId: string): void {
    if (!this.#mixer.accepts(userId) || this.#subscriptions.has(userId)) {
      return;
    }
    const counters = this.#countersOf(userId);
    try {
      this.#receive(userId, counters);
    } catch {
      counters.errors++; // The next refresh tries again.
    }
  }

  #receive(userId: string, counters: ReceiveCounters): void {
    const packets: Readable = this.#source.subscribe(userId, {
      end: { behavior: EndBehaviorType.Manual },
    });
    const decoder = new prism.opus.Decoder({
      rate: SAMPLE_RATE,
      channels: CHANNELS,
      frameSize: SAMPLES_PER_FRAME,
    });
    const gate = new ParticipantGate(this.#bargeIn);

    const unsubscribe = () => {
      if (this.#subscriptions.get(userId) !== unsubscribe) {
        return;
      }
      this.#subscriptions.delete(userId);
      packets.unpipe(decoder);
      packets.destroy();
      decoder.destroy();
    };
    const unsubscribeAfterError = () => {
      if (this.#subscriptions.get(userId) === unsubscribe) {
        counters.errors++;
      }
      unsubscribe();
    };
    this.#subscriptions.set(userId, unsubscribe);

    packets.on('error', unsubscribeAfterError);
    packets.on('close', unsubscribe);
    decoder.on('error', unsubscribeAfterError);
    decoder.on('end', unsubscribe);
    decoder.on('data', (pcm: Buffer) => {
      if (this.#subscriptions.get(userId) !== unsubscribe) {
        return;
      }
      for (const frame of wholeFrames(pcm)) {
        this.#handleFrame(userId, frame, gate, counters);
      }
    });
    packets.pipe(decoder);
  }

  #handleFrame(
    userId: string,
    frame: Buffer,
    gate: ParticipantGate,
    counters: ReceiveCounters,
  ): void {
    counters.decoded++;
    if (this.#isMuted(userId)) {
      return this.#onFrame(userId, frame, false);
    }
    const confirmed = gate.next(frame, this.#floor.isAssistantTalking());
    this.#onFrame(userId, frame, confirmed.length > 0);
    if (confirmed.length) {
      this.#floor.participantSpoke();
    }
    for (const speech of confirmed) {
      if (this.#mixer.push(userId, speech)) {
        counters.forwarded++;
      }
    }
  }

  #countersOf(userId: string): ReceiveCounters {
    let counters = this.counters.get(userId);
    if (!counters) {
      counters = { decoded: 0, forwarded: 0, errors: 0 };
      this.counters.set(userId, counters);
    }
    return counters;
  }
}

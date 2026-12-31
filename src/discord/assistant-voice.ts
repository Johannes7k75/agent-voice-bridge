import { Readable } from 'node:stream';
import {
  type AudioPlayer,
  AudioPlayerStatus,
  createAudioPlayer,
  createAudioResource,
  NoSubscriberBehavior,
  StreamType,
} from '@discordjs/voice';
import { AssistantGate } from '../audio/assistant-gate.ts';
import { FRAME_BYTES } from '../audio/pcm.ts';
import type { SpeechFloor } from '../audio/speech-floor.ts';

const MAX_BUFFERED_BYTES = FRAME_BYTES * 8;

/**
 * Sends the assistant's voice to Discord. A stream exists only during a turn, so the bot does not
 * appear to be speaking all the time.
 */
export class AssistantVoice {
  readonly player: AudioPlayer;
  readonly #floor: SpeechFloor;
  readonly #threshold: number;
  #gate: AssistantGate;
  readonly #onFrameSent: () => void;
  #stream: Readable | null = null;
  #muted = false;

  constructor(options: {
    floor: SpeechFloor;
    threshold: number;
    onFrameSent: () => void;
    onFailure: () => void;
  }) {
    this.#floor = options.floor;
    this.#threshold = options.threshold;
    this.#gate = this.#newGate();
    this.#onFrameSent = options.onFrameSent;
    this.player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Pause } });
    this.player.on('error', options.onFailure);
    this.player.on('stateChange', (_, state) => {
      // Never keep feeding a stream that the player has already given up on.
      if (state.status !== AudioPlayerStatus.Idle || !this.#stream) {
        return;
      }
      this.#stream = null;
      this.#floor.streamLost();
    });
  }

  get isMuted(): boolean {
    return this.#muted;
  }

  /** Muted, it falls silent at once. What it says meanwhile is thrown away, not sent later. */
  mute(muted: boolean): void {
    if (muted === this.#muted) {
      return;
    }
    this.#muted = muted;
    this.#gate = this.#newGate();
    if (!muted) {
      return;
    }
    this.#floor.clear();
    const stream = this.#stream;
    this.#stream = null;
    // The player skips what is left and adds its usual silence.
    this.player.stop();
    stream?.push(null);
  }

  /** Called every 20 ms with the next recorded frame. */
  tick(recorded: Buffer): void {
    if (this.#muted) {
      return;
    }
    this.#floor.assistantSpoke(this.#gate.next(recorded).frames);
    const decision = this.#floor.next();
    switch (decision.action) {
      case 'start':
        return this.#startStream(decision.frames);
      case 'send':
        if (this.#stream && this.#stream.readableLength < MAX_BUFFERED_BYTES) {
          this.#send(this.#stream, decision.frame);
        }
        return;
      case 'stop':
        // At the end of the stream the player adds its usual silence and goes idle.
        this.#stream?.push(null);
        this.#stream = null;
        return;
      case 'wait':
        return;
    }
  }

  close(): void {
    const stream = this.#stream;
    this.#stream = null;
    this.player.stop(true);
    stream?.destroy();
  }

  #newGate(): AssistantGate {
    return new AssistantGate({ threshold: this.#threshold });
  }

  #startStream(frames: Buffer[]): void {
    this.#stream?.destroy();
    const stream = new Readable({ read() {}, highWaterMark: MAX_BUFFERED_BYTES });
    this.#stream = stream;
    for (const frame of frames) {
      this.#send(stream, frame);
    }
    this.player.play(createAudioResource(stream, { inputType: StreamType.Raw }));
  }

  #send(stream: Readable, frame: Buffer): void {
    stream.push(frame);
    this.#onFrameSent();
  }
}

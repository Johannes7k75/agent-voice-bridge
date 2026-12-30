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
  readonly #gate: AssistantGate;
  readonly #onFrameSent: () => void;
  #stream: Readable | null = null;

  constructor(options: {
    floor: SpeechFloor;
    threshold: number;
    onFrameSent: () => void;
    onFailure: () => void;
  }) {
    this.#floor = options.floor;
    this.#gate = new AssistantGate({ threshold: options.threshold });
    this.#onFrameSent = options.onFrameSent;
    this.player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Pause } });
    this.player.on('error', options.onFailure);
    this.player.on('stateChange', (_, state) => {
      // Never keep feeding a stream that the player has already given up on.
      if (state.status !== AudioPlayerStatus.Idle || !this.#stream) return;
      this.#stream = null;
      this.#floor.streamLost();
    });
  }

  /** Called every 20 ms with the next recorded frame. */
  tick(recorded: Buffer): void {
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

  #startStream(frames: Buffer[]): void {
    this.#stream?.destroy();
    const stream = new Readable({ read() {}, highWaterMark: MAX_BUFFERED_BYTES });
    this.#stream = stream;
    for (const frame of frames) this.#send(stream, frame);
    this.player.play(createAudioResource(stream, { inputType: StreamType.Raw }));
  }

  #send(stream: Readable, frame: Buffer): void {
    stream.push(frame);
    this.#onFrameSent();
  }
}

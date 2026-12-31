import { frameLevel } from './pcm.ts';

export interface GateResult {
  started: boolean;
  stopped: boolean;
  /** Frames to pass on, in order. */
  frames: Buffer[];
}

export interface AssistantGateOptions {
  /** Level from which a frame counts as speech. */
  threshold?: number;
  /** Loud frames in a row that open the gate. */
  attackFrames?: number;
  /** Quiet frames in a row that close it, so tiny pauses stay intact. */
  releaseFrames?: number;
  /** Frames kept from before the opening, so the first consonant is not cut off. */
  preRollFrames?: number;
}

/** Detects by its level when the assistant speaks. Its output is clean, so that is enough. */
export class AssistantGate {
  readonly #threshold: number;
  readonly #attackFrames: number;
  readonly #releaseFrames: number;
  readonly #preRollFrames: number;

  #open = false;
  #loudInARow = 0;
  #quietInARow = 0;
  #preRoll: Buffer[] = [];

  constructor(options: AssistantGateOptions = {}) {
    this.#threshold = options.threshold ?? 80;
    this.#attackFrames = options.attackFrames ?? 2;
    this.#releaseFrames = options.releaseFrames ?? 10;
    this.#preRollFrames = options.preRollFrames ?? 4;
  }

  get isOpen(): boolean {
    return this.#open;
  }

  next(frame: Buffer): GateResult {
    const loud = frameLevel(frame) >= this.#threshold;
    return this.#open ? this.#whileOpen(frame, loud) : this.#whileClosed(frame, loud);
  }

  #whileClosed(frame: Buffer, loud: boolean): GateResult {
    this.#preRoll.push(frame);
    if (this.#preRoll.length > this.#preRollFrames) {
      this.#preRoll.shift();
    }
    this.#loudInARow = loud ? this.#loudInARow + 1 : 0;
    if (this.#loudInARow < this.#attackFrames) {
      return { started: false, stopped: false, frames: [] };
    }

    const frames = this.#preRoll;
    this.#open = true;
    this.#quietInARow = 0;
    this.#preRoll = [];
    return { started: true, stopped: false, frames };
  }

  #whileOpen(frame: Buffer, loud: boolean): GateResult {
    this.#quietInARow = loud ? 0 : this.#quietInARow + 1;
    if (this.#quietInARow < this.#releaseFrames) {
      return { started: false, stopped: false, frames: [frame] };
    }
    this.#open = false;
    this.#loudInARow = 0;
    return { started: false, stopped: true, frames: [] };
  }
}

import { frameLevel } from './pcm.ts';

const FULL_SCALE = 32_768;
const QUIETEST_DB = -60;

export interface VoiceReading {
  /** From 0 (silent) to 1 (full scale). */
  level: number;
  /** True if anything of it was passed on. */
  speaking: boolean;
}

/** Remembers the loudest moment per voice between two readings, for the level display only. */
export class LevelMeter {
  readonly #peaks = new Map<string, number>();
  readonly #speaking = new Set<string>();

  record(voice: string, frame: Buffer, passedOn: boolean): void {
    this.#peaks.set(voice, Math.max(this.#peaks.get(voice) ?? 0, frameLevel(frame)));
    if (passedOn) {
      this.#speaking.add(voice);
    }
  }

  read(voice: string): VoiceReading {
    return {
      level: displayLevel(this.#peaks.get(voice) ?? 0),
      speaking: this.#speaking.has(voice),
    };
  }

  reset(): void {
    this.#peaks.clear();
    this.#speaking.clear();
  }
}

/** Loudness is perceived logarithmically, so the bar follows decibels. */
export function displayLevel(level: number): number {
  if (level <= 0) {
    return 0;
  }
  const decibels = 20 * Math.log10(level / FULL_SCALE);
  return Math.round(Math.max(0, Math.min(1, 1 - decibels / QUIETEST_DB)) * 100) / 100;
}

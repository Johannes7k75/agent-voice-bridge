/**
 * Everything the bridge tells its surroundings: the terminal, the window (as JSON lines) or the
 * mode that started it. Events never contain tokens or anything that was said.
 */
export type BridgeEvent =
  | { type: 'phase'; phase: Phase; text: string }
  | { type: 'check'; check: 'consent' | 'routes'; text: string }
  | { type: 'message'; level: MessageLevel; text: string }
  | { type: 'speaker'; name: string }
  /** The assistant hears nobody any more, or hears them again. */
  | { type: 'muted'; muted: boolean }
  /** The other programs that hear the call right now, for example a screen recorder. */
  | { type: 'listeners'; names: string[] }
  | ({ type: 'voices' } & Voices)
  | ({ type: 'statistics' } & Statistics);

export type Phase = 'starting' | 'waiting' | 'connecting' | 'connected' | 'stopping' | 'stopped';
export type MessageLevel = 'info' | 'warning' | 'error';

export interface Voice {
  name: string;
  /** From 0 (silent) to 1 (full scale). */
  level: number;
  /** True while the voice is really passed on. */
  speaking: boolean;
  /** The assistant does not hear this person, or nobody hears the assistant. */
  muted?: boolean;
}

export interface Voices {
  assistant: Voice;
  participants: Voice[];
}

/** Counted since the previous statistics event. */
export interface Statistics {
  framesToDiscord: number;
  framesToAssistant: number;
  droppedCapture: number;
  /** Frames skipped because the playback program did not keep up. */
  skippedPlayback: number;
  /** Assistant frames dropped while waiting, counted since the start. */
  droppedWaiting: number;
  participants: { name: string; decoded: number; forwarded: number; errors: number }[];
}

export type Report = (event: BridgeEvent) => void;

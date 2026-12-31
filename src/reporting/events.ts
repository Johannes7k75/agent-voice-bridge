import { z } from 'zod';

const phaseSchema = z.enum([
  'starting',
  'waiting',
  'connecting',
  'connected',
  'stopping',
  'stopped',
]);
const messageLevelSchema = z.enum(['info', 'warning', 'error']);

const voiceSchema = z.object({
  name: z.string(),
  /** From 0 (silent) to 1 (full scale). */
  level: z.number(),
  /** True while the voice is really passed on. */
  speaking: z.boolean(),
  /** The assistant does not hear this person, or nobody hears the assistant. */
  muted: z.boolean().optional(),
});

const voicesSchema = z.object({
  assistant: voiceSchema,
  participants: z.array(voiceSchema),
});

/** Counted since the previous statistics event. */
const statisticsSchema = z.object({
  framesToDiscord: z.number(),
  framesToAssistant: z.number(),
  droppedCapture: z.number(),
  /** Frames skipped because the playback program did not keep up. */
  skippedPlayback: z.number(),
  /** Assistant frames dropped while waiting, counted since the start. */
  droppedWaiting: z.number(),
  participants: z.array(
    z.object({
      name: z.string(),
      decoded: z.number(),
      forwarded: z.number(),
      errors: z.number(),
    }),
  ),
});

/**
 * Everything the bridge tells its surroundings: the terminal, the window (as JSON lines) or the
 * mode that started it. Events never contain tokens or anything that was said.
 */
export const bridgeEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('phase'), phase: phaseSchema, text: z.string() }),
  z.object({ type: z.literal('check'), check: z.enum(['consent', 'routes']), text: z.string() }),
  z.object({ type: z.literal('message'), level: messageLevelSchema, text: z.string() }),
  z.object({ type: z.literal('speaker'), name: z.string() }),
  /** The assistant hears nobody any more, or hears them again. */
  z.object({ type: z.literal('muted'), muted: z.boolean() }),
  /** The other programs that hear the call right now, for example a screen recorder. */
  z.object({ type: z.literal('listeners'), names: z.array(z.string()) }),
  voicesSchema.extend({ type: z.literal('voices') }),
  statisticsSchema.extend({ type: z.literal('statistics') }),
]);

export type BridgeEvent = z.infer<typeof bridgeEventSchema>;
export type Phase = z.infer<typeof phaseSchema>;
export type MessageLevel = z.infer<typeof messageLevelSchema>;
export type Voice = z.infer<typeof voiceSchema>;
export type Voices = z.infer<typeof voicesSchema>;
export type Statistics = z.infer<typeof statisticsSchema>;

export type Report = (event: BridgeEvent) => void;

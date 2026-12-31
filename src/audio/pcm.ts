/** The one audio format used everywhere: 48 kHz, stereo, signed 16 bit little endian, 20 ms frames. */
export const SAMPLE_RATE = 48_000;
export const CHANNELS = 2;
export const FRAME_MS = 20;
export const SAMPLES_PER_FRAME = (SAMPLE_RATE * FRAME_MS) / 1000;
export const BYTES_PER_SAMPLE = 2;
export const FRAME_BYTES = SAMPLES_PER_FRAME * CHANNELS * BYTES_PER_SAMPLE;
export const SILENCE: Buffer = Buffer.alloc(FRAME_BYTES);

const MAX_SAMPLE = 32_767;
const MIN_SAMPLE = -32_768;

/** Loudness of one frame as root mean square, 0 for silence. */
export function frameLevel(frame: Buffer): number {
  if (frame.length !== FRAME_BYTES) {
    throw new Error('Invalid PCM frame');
  }
  let energy = 0;
  for (let offset = 0; offset < FRAME_BYTES; offset += BYTES_PER_SAMPLE) {
    const sample = frame.readInt16LE(offset);
    energy += sample * sample;
  }
  return Math.sqrt(energy / (FRAME_BYTES / BYTES_PER_SAMPLE));
}

/** Mixes simultaneous frames into one. Loud passages are clipped and never wrap around. */
export function mixFrames(frames: readonly Buffer[]): Buffer {
  const [first] = frames;
  if (!first) {
    return SILENCE;
  }
  if (frames.length === 1) {
    return first;
  }
  const mixed = Buffer.allocUnsafe(FRAME_BYTES);
  const gain = 1 / Math.sqrt(frames.length);
  for (let offset = 0; offset < FRAME_BYTES; offset += BYTES_PER_SAMPLE) {
    let sum = 0;
    for (const frame of frames) {
      sum += frame.readInt16LE(offset);
    }
    const sample = Math.round(sum * gain);
    mixed.writeInt16LE(Math.max(MIN_SAMPLE, Math.min(MAX_SAMPLE, sample)), offset);
  }
  return mixed;
}

/** Cuts decoded audio into whole frames. An incomplete rest is left out. */
export function* wholeFrames(pcm: Buffer): Generator<Buffer> {
  for (let offset = 0; offset + FRAME_BYTES <= pcm.length; offset += FRAME_BYTES) {
    yield Buffer.from(pcm.subarray(offset, offset + FRAME_BYTES));
  }
}

import { BYTES_PER_SAMPLE, CHANNELS, SAMPLE_RATE, SAMPLES_PER_FRAME } from './pcm.ts';

/** Pitch needs no high frequencies, so 8 kHz are enough and cheap. */
const DECIMATION = 6;
const PITCH_RATE = SAMPLE_RATE / DECIMATION;
/** Human voices lie between these pitches, from a deep voice to a loud call. */
const SHORTEST_PERIOD = Math.floor(PITCH_RATE / 450);
const LONGEST_PERIOD = Math.ceil(PITCH_RATE / 75);
/** Similarity between one period and the next, from 0 (noise) to 1 (a pure tone). */
const VOICED_SIMILARITY = 0.5;

/**
 * True if the sound has a pitch, as vowels do. Breathing and hissing have none, however loud they
 * are. Looks at two frames in a row, because a deep voice has only two periods in one.
 */
export function isVoiced(previous: Buffer, frame: Buffer): boolean {
  const samples = [...decimate(previous), ...decimate(frame)];
  const mean = samples.reduce((sum, sample) => sum + sample, 0) / samples.length;
  const signal = Float64Array.from(samples, (sample) => sample - mean);

  // Every slow signal resembles itself after a tiny shift, so the first decline is left out.
  let shift = 1;
  while (shift < LONGEST_PERIOD && similarity(signal, shift) > VOICED_SIMILARITY / 2) {
    shift++;
  }
  for (shift = Math.max(shift, SHORTEST_PERIOD); shift <= LONGEST_PERIOD; shift++) {
    if (similarity(signal, shift) >= VOICED_SIMILARITY) {
      return true;
    }
  }
  return false;
}

/** The left channel at the lower rate. */
function decimate(frame: Buffer): number[] {
  return Array.from({ length: SAMPLES_PER_FRAME / DECIMATION }, (_, index) => {
    let sum = 0;
    for (let part = 0; part < DECIMATION; part++) {
      sum += frame.readInt16LE((index * DECIMATION + part) * CHANNELS * BYTES_PER_SAMPLE);
    }
    return sum / DECIMATION;
  });
}

function similarity(signal: Float64Array, shift: number): number {
  let product = 0;
  let energy = 0;
  let shiftedEnergy = 0;
  for (let index = shift; index < signal.length; index++) {
    const now = signal[index] ?? 0;
    const before = signal[index - shift] ?? 0;
    product += now * before;
    energy += now * now;
    shiftedEnergy += before * before;
  }
  const scale = Math.sqrt(energy * shiftedEnergy);
  return scale > 0 ? product / scale : 0;
}

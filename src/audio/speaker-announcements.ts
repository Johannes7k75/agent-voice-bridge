import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { type SpeakerNames, speakerName } from '../config/speaker-names.ts';
import { language, t } from '../i18n.ts';
import type { Announcements } from './announcing-mixer.ts';
import { CHANNELS, FRAME_BYTES, SAMPLE_RATE } from './pcm.ts';

const TIMEOUT_MS = 5000;
const MAX_ANNOUNCEMENT_FRAMES = 100;

const SPEECH_ARGS = ['-s', '245', '--stdout'];
const CONVERT_ARGS = [
  '-hide_banner',
  '-loglevel',
  'error',
  '-i',
  'pipe:0',
  '-f',
  's16le',
  '-ar',
  String(SAMPLE_RATE),
  '-ac',
  String(CHANNELS),
  'pipe:1',
];

/** Creates “Anna spricht.” for every allowed participant, offline and in memory only. */
export async function createAnnouncements(
  userIds: ReadonlySet<string>,
  names: SpeakerNames,
): Promise<Announcements> {
  const announcements = new Map<string, Buffer[]>();
  for (const userId of userIds) {
    announcements.set(userId, await speak(t`${speakerName(userId, names)} is speaking.`));
  }
  return announcements;
}

async function speak(phrase: string): Promise<Buffer[]> {
  const wav = await pipeThrough('espeak-ng', ['-v', language(), ...SPEECH_ARGS, phrase]).catch(
    () => {
      throw new Error(t`Local speaker announcements require espeak-ng.`);
    },
  );
  const pcm = await pipeThrough('ffmpeg', CONVERT_ARGS, wav).catch(() => {
    throw new Error(t`The speaker announcement could not be converted to PCM.`);
  });
  const frames = padToFrames(pcm);
  if (!frames.length || frames.length > MAX_ANNOUNCEMENT_FRAMES) {
    throw new Error(t`The speaker announcement is too long.`);
  }
  return frames;
}

function padToFrames(pcm: Buffer): Buffer[] {
  const frames: Buffer[] = [];
  for (let offset = 0; offset < pcm.length; offset += FRAME_BYTES) {
    const frame = Buffer.alloc(FRAME_BYTES);
    pcm.copy(frame, 0, offset);
    frames.push(frame);
  }
  return frames;
}

/** Runs a program with binary input and returns its binary output. */
async function pipeThrough(program: string, args: string[], input?: Buffer): Promise<Buffer> {
  const child = spawn(program, args, {
    stdio: ['pipe', 'pipe', 'ignore'],
    timeout: TIMEOUT_MS,
    windowsHide: true,
  });
  child.stdin.on('error', () => {}); // The exit code tells what went wrong.
  child.stdin.end(input);
  const chunks: Buffer[] = [];
  child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
  const [exitCode] = (await once(child, 'close')) as [number | null];
  if (exitCode !== 0) {
    throw new Error(`${program}: ${exitCode}`);
  }
  return Buffer.concat(chunks);
}

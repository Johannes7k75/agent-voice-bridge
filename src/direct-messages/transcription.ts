import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { t } from '../i18n.ts';
import { isMissingProgram, runProgram } from '../shared/programs.ts';
import type { DiscordAttachment } from './discord-api.ts';

const DISCORD_HOSTS = ['cdn.discordapp.com', 'media.discordapp.net'];
const MAX_BYTES = 25e6;
const DOWNLOAD_TIMEOUT_MS = 60_000;
const CONVERT_TIMEOUT_MS = 60_000;
const TRANSCRIBE_TIMEOUT_MS = 180_000;

type RunProgram = typeof runProgram;
type Download = (
  url: URL,
  init: RequestInit,
) => Promise<{
  ok: boolean;
  body: ReadableStream<Uint8Array> | null;
}>;

/** Turns a voice message into text on this computer. The audio is deleted afterwards. */
export async function transcribe(
  file: Pick<DiscordAttachment, 'url' | 'size'>,
  { download = fetch, run = runQuietly }: { download?: Download; run?: RunProgram } = {},
): Promise<string> {
  const url = new URL(file.url);
  if (url.protocol !== 'https:' || !DISCORD_HOSTS.includes(url.hostname)) {
    throw new Error(t`The audio file is not hosted by Discord.`);
  }
  if (!Number.isFinite(file.size) || file.size < 0 || file.size > MAX_BYTES) {
    throw new Error(t`The audio file exceeds 25 MB or has an invalid size.`);
  }

  const directory = await mkdtemp(join(tmpdir(), 'dot-voice-bridge-dm-'));
  try {
    const original = join(directory, 'input');
    const wav = join(directory, 'input.wav');
    await writeFile(original, await downloadAudio(url, download));
    await run('ffmpeg', convertArgs(original, wav), CONVERT_TIMEOUT_MS).catch(() => {
      throw new Error(t`ffmpeg could not convert the audio file.`);
    });
    const result = await run(
      'handy',
      ['--transcribe-file', wav, '--json'],
      TRANSCRIBE_TIMEOUT_MS,
    ).catch(() => {
      throw new Error(t`handy could not transcribe the audio file.`);
    });
    return parseTranscript(result);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function downloadAudio(url: URL, download: Download): Promise<Uint8Array> {
  const response = await download(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  }).catch(() => null);
  if (!response?.ok || !response.body) {
    throw new Error(t`The audio file could not be downloaded.`);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        return Buffer.concat(chunks, bytes);
      }
      bytes += value.byteLength;
      if (bytes > MAX_BYTES) {
        throw new Error(t`The audio file exceeds 25 MB.`);
      }
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/** ffmpeg may read only this one file and never open a network address named inside it. */
function convertArgs(input: string, output: string): string[] {
  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-nostdin',
    '-protocol_whitelist',
    'file',
    '-i',
    input,
    '-vn',
    '-ar',
    '16000',
    '-ac',
    '1',
    output,
  ];
}

function parseTranscript(output: string): string {
  let text: unknown;
  try {
    ({ text } = JSON.parse(output) as { text?: unknown });
  } catch {
    // Reported below.
  }
  if (typeof text !== 'string') {
    throw new Error(t`handy did not return text.`);
  }
  return text.trim();
}

/** `quiet-run` keeps the work away from a running game; without it the program runs normally. */
async function runQuietly(
  program: string,
  args: readonly string[],
  timeoutMs?: number,
): Promise<string> {
  try {
    return await runProgram('quiet-run', [program, ...args], timeoutMs);
  } catch (error) {
    if (!isMissingProgram(error)) {
      throw error;
    }
    return runProgram(program, args, timeoutMs);
  }
}

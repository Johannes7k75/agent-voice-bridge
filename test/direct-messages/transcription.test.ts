import { expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { transcribe } from '../../src/direct-messages/transcription.ts';

const file = { url: 'https://cdn.discordapp.com/v.ogg', size: 4 };
const download = async () => new Response(new ArrayBuffer(4));

test('speech becomes text, and the audio is deleted afterwards', async () => {
  const programs: string[] = [];
  let directory = '';
  const run = async (program: string, args: readonly string[]) => {
    programs.push(program);
    if (program === 'handy') directory = dirname(args[1] ?? '');
    return JSON.stringify({ text: ' Hallo Claude ' });
  };
  expect(await transcribe(file, { download, run })).toBe('Hallo Claude');
  expect(programs).toEqual(['ffmpeg', 'handy']);
  expect(directory).not.toBe('');
  expect(existsSync(directory)).toBe(false);
});

test('only small files from Discord are loaded', async () => {
  const refuse = async () => {
    throw new Error('must not be called');
  };
  const options = { download: refuse, run: refuse };
  await expect(transcribe({ ...file, url: 'https://example.com/v.ogg' }, options)).rejects.toThrow(
    'Discord',
  );
  await expect(transcribe({ ...file, size: 26e6 }, options)).rejects.toThrow('25 MB');
});

test('a failing program is named', async () => {
  const run = async () => {
    throw new Error('x');
  };
  await expect(transcribe(file, { download, run })).rejects.toThrow('ffmpeg');
});

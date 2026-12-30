import { expect, test } from 'bun:test';
import { AnnouncingMixer } from '../../src/audio/announcing-mixer.ts';
import { FRAME_BYTES } from '../../src/audio/pcm.ts';
import { createAnnouncements } from '../../src/audio/speaker-announcements.ts';
import { constantFrame, firstSample } from '../support/pcm.ts';

test('each speaker is announced first, and overlapping speech comes one after the other', () => {
  const changes: string[] = [];
  const announcements = new Map([
    ['anna', [constantFrame(1)]],
    ['ben', [constantFrame(2)]],
  ]);
  const mixer = new AnnouncingMixer(
    new Set(['anna', 'ben', 'self']),
    'self',
    announcements,
    (userId) => changes.push(userId),
  );
  mixer.push('anna', constantFrame(101));
  mixer.push('ben', constantFrame(202));
  expect(mixer.push('self', constantFrame(500))).toBe(false);
  expect(mixer.push('outsider', constantFrame(600))).toBe(false);

  const heard = Array.from({ length: 8 }, () => firstSample(mixer.next()));
  expect(heard).toEqual([1, 101, 0, 0, 0, 0, 2, 202]);
  expect(changes).toEqual(['anna', 'ben']);
});

test('somebody who keeps talking gives way after five seconds', () => {
  const mixer = new AnnouncingMixer(new Set(['anna', 'ben']), 'self', new Map());
  mixer.push('ben', constantFrame(2));
  const heard: (number | undefined)[] = [];
  for (let frame = 0; frame < 600; frame++) {
    mixer.push('anna', constantFrame(1));
    if (frame === 10) mixer.push('ben', constantFrame(2));
    heard.push(firstSample(mixer.next()));
  }
  expect(heard.filter((sample) => sample === 2)).toHaveLength(2);
});

const canSpeak = Bun.which('espeak-ng') !== null && Bun.which('ffmpeg') !== null;

test.skipIf(!canSpeak)('announcements are real audio, created offline', async () => {
  const announcements = await createAnnouncements(new Set(['123']), new Map([['123', 'Anna']]));
  const frames = announcements.get('123') ?? [];
  expect(frames.length).toBeGreaterThan(1);
  expect(frames.length).toBeLessThanOrEqual(100);
  expect(frames.every((frame) => frame.length === FRAME_BYTES)).toBe(true);
  expect(frames.some((frame) => frame.some((byte) => byte !== 0))).toBe(true);
});

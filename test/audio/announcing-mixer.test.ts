import { expect, test } from 'bun:test';
import { AnnouncingMixer, type SpeechDetector } from '../../src/audio/announcing-mixer.ts';
import { FRAME_BYTES } from '../../src/audio/pcm.ts';
import { createAnnouncements } from '../../src/audio/speaker-announcements.ts';
import { constantFrame, firstSample } from '../support/pcm.ts';

const isLoud: SpeechDetector = (_, frame) => (firstSample(frame) ?? 0) >= 300;

/** The shortest sound that counts as speech. */
function say(mixer: AnnouncingMixer, userId: string, level: number, frames = 3): void {
  for (let frame = 0; frame < frames; frame++) {
    mixer.push(userId, constantFrame(level));
  }
}

function hear(mixer: AnnouncingMixer, frames: number): (number | undefined)[] {
  return Array.from({ length: frames }, () => firstSample(mixer.next()));
}

function mixerWithNames(): AnnouncingMixer {
  const names = new Map([
    ['anna', [constantFrame(1)]],
    ['ben', [constantFrame(2)]],
  ]);
  return new AnnouncingMixer(new Set(['anna', 'ben']), 'self', names, undefined, isLoud);
}

test('nobody is announced for mere noise', () => {
  const mixer = mixerWithNames();
  for (let frame = 0; frame < 200; frame++) {
    mixer.push('anna', constantFrame(100));
    expect(firstSample(mixer.next())).toBe(0);
  }
  for (let click = 0; click < 10; click++) {
    say(mixer, 'ben', 2002, 2);
    expect(hear(mixer, 30).every((sample) => sample === 0)).toBe(true);
  }
});

test('speech keeps its quiet beginning and is announced once', () => {
  const mixer = mixerWithNames();
  say(mixer, 'anna', 100, 3);
  say(mixer, 'anna', 1001);
  expect(hear(mixer, 7)).toEqual([1, 100, 100, 100, ...Array<number>(3).fill(1001)]);
});

test('breathing after somebody else has spoken does not announce the name again', () => {
  const mixer = mixerWithNames();
  say(mixer, 'anna', 1001);
  hear(mixer, 6);
  say(mixer, 'ben', 2002);
  hear(mixer, 20);
  say(mixer, 'anna', 100, 20);
  expect(hear(mixer, 30).every((sample) => sample === 0)).toBe(true);
});

test('lasting noise gives way and does not come back with an announcement', () => {
  const mixer = mixerWithNames();
  say(mixer, 'anna', 1001);
  const heard: (number | undefined)[] = [];
  for (let frame = 0; frame < 600; frame++) {
    mixer.push('anna', constantFrame(100));
    if (frame === 10) {
      say(mixer, 'ben', 2002);
    }
    heard.push(firstSample(mixer.next()));
  }
  expect(heard.filter((sample) => sample === 1)).toHaveLength(1);
  expect(heard.filter((sample) => sample === 2002)).toHaveLength(3);
});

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
    isLoud,
  );
  say(mixer, 'anna', 1001);
  say(mixer, 'ben', 2002);
  expect(mixer.push('self', constantFrame(500))).toBe(false);
  expect(mixer.push('outsider', constantFrame(600))).toBe(false);

  const heard = Array.from({ length: 12 }, () => firstSample(mixer.next()));
  expect(heard).toEqual([
    1,
    ...Array<number>(3).fill(1001),
    0,
    0,
    0,
    0,
    2,
    ...Array<number>(3).fill(2002),
  ]);
  expect(changes).toEqual(['anna', 'ben']);
});

test('somebody who keeps talking gives way after five seconds', () => {
  const mixer = new AnnouncingMixer(new Set(['anna', 'ben']), 'self', new Map(), undefined, isLoud);
  say(mixer, 'ben', 2002);
  const heard: (number | undefined)[] = [];
  for (let frame = 0; frame < 600; frame++) {
    mixer.push('anna', constantFrame(1001));
    if (frame === 10) {
      say(mixer, 'ben', 2002);
    }
    heard.push(firstSample(mixer.next()));
  }
  expect(heard.filter((sample) => sample === 2002)).toHaveLength(6);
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

import { expect, test } from 'bun:test';
import { PlainMixer } from '../../src/audio/participant-mixer.ts';
import { mixFrames, SILENCE } from '../../src/audio/pcm.ts';
import { constantFrame, firstSample } from '../support/pcm.ts';

test('the mix has both people and the other bot, but not the own bot or outsiders', () => {
  const mixer = new PlainMixer(new Set(['user1', 'user2', 'bot2', 'bot1']), 'bot1');
  expect(mixer.push('bot1', constantFrame(20_000))).toBe(false);
  expect(mixer.push('outsider', constantFrame(20_000))).toBe(false);
  for (const id of ['user1', 'user2', 'bot2']) {
    expect(mixer.push(id, constantFrame(1000))).toBe(true);
  }
  expect(firstSample(mixer.next())).toBe(1732);
  expect(mixer.next()).toEqual(SILENCE);
});

test('nothing is heard any more from somebody who was removed', () => {
  const mixer = new PlainMixer(new Set(['bot2']), 'bot1');
  mixer.push('bot2', constantFrame(3000));
  mixer.remove('bot2');
  expect(mixer.next()).toEqual(SILENCE);
});

test('loud voices are clipped and never wrap around', () => {
  expect(firstSample(mixFrames([constantFrame(32_767), constantFrame(32_767)]))).toBe(32_767);
  expect(firstSample(mixFrames([constantFrame(-32_768), constantFrame(-32_768)]))).toBe(-32_768);
});

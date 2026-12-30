import { expect, test } from 'bun:test';
import { displayLevel, LevelMeter } from '../../src/audio/level-meter.ts';
import { SILENCE } from '../../src/audio/pcm.ts';
import { tone } from '../support/pcm.ts';

test('the loudest moment since the last reading is shown', () => {
  const meter = new LevelMeter();
  meter.record('anna', tone(1500), true);
  meter.record('anna', SILENCE, false);
  expect(meter.read('anna')).toEqual({ level: 0.55, speaking: true });
  expect(meter.read('ben')).toEqual({ level: 0, speaking: false });
  meter.reset();
  expect(meter.read('anna')).toEqual({ level: 0, speaking: false });
});

test('the level follows how loud it sounds and stays between 0 and 1', () => {
  expect(displayLevel(0)).toBe(0);
  expect(displayLevel(1)).toBe(0);
  expect(displayLevel(32_768)).toBe(1);
  expect(displayLevel(100_000)).toBe(1);
});

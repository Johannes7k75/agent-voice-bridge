import { expect, test } from 'bun:test';
import { AssistantGate } from '../../src/audio/assistant-gate.ts';
import { frameLevel, SILENCE } from '../../src/audio/pcm.ts';
import { tone } from '../support/pcm.ts';

test('silence and barely audible noise never open the gate', () => {
  const gate = new AssistantGate();
  for (let index = 0; index < 100; index++) {
    const result = gate.next(index % 2 ? tone(20) : SILENCE);
    expect(result).toEqual({ started: false, stopped: false, frames: [] });
  }
  expect(gate.isOpen).toBe(false);
  expect(frameLevel(SILENCE)).toBe(0);
});

test('speech starts after two frames with its beginning, and short gaps do not end it', () => {
  const gate = new AssistantGate();
  gate.next(SILENCE);
  gate.next(SILENCE);
  expect(gate.next(tone()).started).toBe(false);
  const opened = gate.next(tone());
  expect(opened.started).toBe(true);
  expect(opened.frames).toHaveLength(4);

  for (let gap = 0; gap < 5; gap++) {
    expect(gate.next(SILENCE).stopped).toBe(false);
  }
  expect(gate.next(tone()).stopped).toBe(false);
  for (let gap = 0; gap < 9; gap++) {
    expect(gate.next(SILENCE).stopped).toBe(false);
  }
  expect(gate.next(SILENCE).stopped).toBe(true);

  expect(gate.next(SILENCE).frames).toHaveLength(0);
  expect(gate.next(tone()).started).toBe(false);
  expect(gate.next(tone()).started).toBe(true);
});

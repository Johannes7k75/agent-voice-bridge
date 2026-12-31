import { expect, test } from 'bun:test';
import { ParticipantGate } from '../../src/audio/participant-gate.ts';
import { SILENCE } from '../../src/audio/pcm.ts';
import { everyFrame, tone } from '../support/pcm.ts';

interface Speech {
  from?: number;
  loud?: boolean;
  assistantTalking?: boolean;
}

/** Feeds so many frames into the gate and returns what gets through. */
function speak(gate: ParticipantGate, count: number, speech: Speech = {}): Buffer[] {
  const { from = 0, loud = true, assistantTalking = false } = speech;
  const passed: Buffer[] = [];
  everyFrame(count, (_, time) => {
    passed.push(...gate.next(loud ? tone() : SILENCE, assistantTalking, from + time));
  });
  return passed;
}

test('short noises do not get through, not even repeated ones', () => {
  const gate = new ParticipantGate();
  for (let second = 0; second < 20; second++) {
    expect(speak(gate, 3, { from: second * 1000 })).toHaveLength(0);
  }
});

test('confirmed speech keeps its first syllable', () => {
  expect(speak(new ParticipantGate(), 10)).toHaveLength(10);
});

test('while the assistant talks, only deliberate speech gets through, and completely', () => {
  expect(speak(new ParticipantGate(), 15, { assistantTalking: true })).toHaveLength(0);
  expect(speak(new ParticipantGate(), 30, { assistantTalking: true })).toHaveLength(30);
});

test('an ongoing interruption goes on at once after a short pause', () => {
  const gate = new ParticipantGate();
  speak(gate, 30, { assistantTalking: true });
  expect(speak(gate, 2, { from: 1000, assistantTalking: true })).toHaveLength(2);
  expect(speak(gate, 2, { from: 9000, assistantTalking: true })).toHaveLength(0);
});

test('a breath right after a question cannot pause the answer', () => {
  const gate = new ParticipantGate();
  expect(speak(gate, 30)).toHaveLength(30);
  expect(speak(gate, 3, { from: 1200, assistantTalking: true })).toHaveLength(0);
});

test.each([true, false])(
  'an interruption with a gap between words arrives from the start (packets in the gap: %p)',
  (packetsInGap) => {
    const gate = new ParticipantGate();
    const first = tone(2000);
    const assistantTalking = true;
    const passed = gate.next(first, assistantTalking, 0);
    passed.push(...speak(gate, 14, { from: 20, assistantTalking }));
    if (packetsInGap) {
      passed.push(...speak(gate, 6, { from: 300, loud: false, assistantTalking }));
    }
    passed.push(...speak(gate, 15, { from: packetsInGap ? 420 : 550, assistantTalking }));

    expect(passed[0]).toBe(first);
    expect(passed.filter((frame) => frame !== SILENCE)).toHaveLength(30);
  },
);

test('regular clicks stay out while the assistant talks', () => {
  const gate = new ParticipantGate();
  for (let second = 0; second < 20; second++) {
    expect(speak(gate, 3, { from: second * 1000, assistantTalking: true })).toHaveLength(0);
  }
});

test('an old click is not played in front of real speech', () => {
  const gate = new ParticipantGate();
  speak(gate, 2);
  expect(speak(gate, 10, { from: 900 })).toHaveLength(10);
});

test('quiet remarks do not interrupt the assistant, but are heard while it is silent', () => {
  const remark = (assistantTalking: boolean) => {
    const gate = new ParticipantGate({ bargeInThreshold: 1000 });
    const passed: Buffer[] = [];
    everyFrame(60, (_, time) => passed.push(...gate.next(tone(500), assistantTalking, time)));
    return passed;
  };
  expect(remark(true)).toHaveLength(0);
  expect(remark(false)).toHaveLength(60);
});

test('a loud interruption keeps its quiet beginning and its quiet end', () => {
  const gate = new ParticipantGate({ bargeInThreshold: 1000 });
  const passed: Buffer[] = [];
  everyFrame(60, (index, time) => {
    const loud = index >= 10 && index < 35;
    passed.push(...gate.next(tone(loud ? 4000 : 500), true, time));
  });
  expect(passed).toHaveLength(60);
});

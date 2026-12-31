import { expect, test } from 'bun:test';
import { SILENCE } from '../../src/audio/pcm.ts';
import { SpeechFloor } from '../../src/audio/speech-floor.ts';
import { constantFrame, everyFrame } from '../support/pcm.ts';

/** The assistant speaks for 1 s, pauses for 300 ms and speaks for another second. */
function holdConversation(floor: SpeechFloor, othersSpeakAt: (now: number) => boolean) {
  const spoken: Buffer[] = [];
  const sent: Buffer[] = [];
  const startedAt: number[] = [];
  let stops = 0;
  everyFrame(400, (index, now) => {
    if (othersSpeakAt(now)) {
      floor.participantSpoke(now);
    }
    if (index < 50 || (index >= 65 && index < 115)) {
      const frame = constantFrame(index + 1);
      spoken.push(frame);
      floor.assistantSpoke([frame], now);
    }
    const decision = floor.next(now);
    if (decision.action === 'start') {
      startedAt.push(now);
      sent.push(...decision.frames);
    } else if (decision.action === 'send' && decision.frame !== SILENCE) {
      sent.push(decision.frame);
    } else if (decision.action === 'stop') {
      stops++;
    }
  });
  return { spoken, sent, startedAt, stops };
}

test('noise from others never interrupts a running turn', () => {
  const result = holdConversation(new SpeechFloor(), (now) => now > 0 && now % 500 === 0);
  expect(result.sent).toEqual(result.spoken);
  expect(result.startedAt).toHaveLength(1);
  expect(result.stops).toBe(1);
});

test('others who never stop talking only delay the start, and nothing is lost', () => {
  const result = holdConversation(new SpeechFloor({ maxWaitMs: 1200 }), () => true);
  expect(result.startedAt).toEqual([1200]);
  expect(result.sent).toEqual(result.spoken);
  expect(result.stops).toBe(1);
});

test('a new turn politely waits for a short pause', () => {
  const floor = new SpeechFloor({ holdMs: 350 });
  const frames = [constantFrame(1), constantFrame(2)];
  floor.participantSpoke(100);
  floor.assistantSpoke(frames, 100);
  expect(floor.next(300)).toEqual({ action: 'wait' });
  expect(floor.next(450)).toEqual({ action: 'start', frames });
});

test('without the floor rules the assistant starts at once', () => {
  const floor = new SpeechFloor({ enabled: false });
  floor.participantSpoke(100);
  floor.assistantSpoke([constantFrame(1)], 101);
  expect(floor.next(101).action).toBe('start');
});

test('a stream lost by the player is opened again with the next frame', () => {
  const floor = new SpeechFloor();
  const next = constantFrame(2);
  floor.assistantSpoke([constantFrame(1)], 0);
  floor.next(0);
  floor.streamLost();
  floor.assistantSpoke([next], 20);
  expect(floor.next(20)).toEqual({ action: 'start', frames: [next] });
});

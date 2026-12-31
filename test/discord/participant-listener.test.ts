import { expect, test } from 'bun:test';
import { PlainMixer } from '../../src/audio/participant-mixer.ts';
import { SILENCE } from '../../src/audio/pcm.ts';
import { SpeechFloor } from '../../src/audio/speech-floor.ts';
import { ParticipantListener } from '../../src/discord/participant-listener.ts';
import { sleep } from '../../src/shared/sleep.ts';
import { FakeReceiver, toOpus } from '../support/discord.ts';
import { tone } from '../support/pcm.ts';

function setup(present: string[]) {
  const receiver = new FakeReceiver();
  const mixer = new PlainMixer(new Set(['anna', 'ben']), 'bot');
  const heard: [userId: string, passedOn: boolean][] = [];
  const listener = new ParticipantListener({
    source: receiver.asSource(),
    mixer,
    floor: new SpeechFloor(),
    bargeIn: { bargeInMs: 400 },
    presentIds: () => present,
    isMuted: () => false,
    onFrame: (userId, _, passedOn) => heard.push([userId, passedOn]),
  });
  listener.start();
  return { receiver, mixer, listener, heard };
}

test('only allowed people in the channel are received, each of them once', () => {
  const { receiver, listener } = setup(['bot', 'anna', 'eve']);
  expect([...receiver.streams.keys()]).toEqual(['anna']);
  // Ben is allowed but not there, Eve is there but not allowed.
  for (const userId of ['anna', 'ben', 'eve']) {
    receiver.speaking.emit('start', userId);
  }
  expect(receiver.subscriptions).toBe(1);
  listener.close();
});

test('confirmed speech reaches the mixer and is counted', async () => {
  const { receiver, mixer, listener, heard } = setup(['anna']);
  const packet = await toOpus(tone(5000));
  for (let index = 0; index < 10; index++) {
    receiver.streams.get('anna')?.push(packet);
  }
  await sleep(50);
  expect(listener.counters.get('anna')).toEqual({ decoded: 10, forwarded: 10, errors: 0 });
  expect(mixer.next()).not.toEqual(SILENCE);
  expect(heard.at(0)).toEqual(['anna', false]);
  expect(heard.at(-1)).toEqual(['anna', true]);
  listener.close();
});

test('a broken stream is counted and opened again', async () => {
  const { receiver, listener } = setup(['anna']);
  receiver.streams.get('anna')?.destroy(new Error('kaputt'));
  await sleep(20);
  expect(listener.counters.get('anna')?.errors).toBe(1);
  receiver.speaking.emit('start', 'anna');
  expect(receiver.subscriptions).toBe(2);
  listener.close();
});

test('nothing is received any more after leaving or closing', async () => {
  const { receiver, listener } = setup(['anna', 'ben']);
  const [anna, ben] = [receiver.streams.get('anna'), receiver.streams.get('ben')];
  listener.remove('anna');
  expect([anna?.destroyed, ben?.destroyed]).toEqual([true, false]);
  listener.close();
  expect(ben?.destroyed).toBe(true);
  receiver.speaking.emit('start', 'ben');
  expect(receiver.subscriptions).toBe(2);
});

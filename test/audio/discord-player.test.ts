import { afterEach, expect, test } from 'bun:test';
import { once } from 'node:events';
import { Readable } from 'node:stream';
import {
  type AudioPlayer,
  AudioPlayerStatus,
  createAudioPlayer,
  createAudioResource,
  entersState,
  generateDependencyReport,
  NoSubscriberBehavior,
  StreamType,
} from '@discordjs/voice';
import prism from 'prism-media';
import { FrameClock } from '../../src/audio/frame-clock.ts';
import { FRAME_BYTES } from '../../src/audio/pcm.ts';
import { SpeechFloor } from '../../src/audio/speech-floor.ts';
import { tone } from '../support/pcm.ts';

let player: AudioPlayer | undefined;
afterEach(() => player?.stop(true));

function createPlayer(): AudioPlayer {
  player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Play } });
  return player;
}

test('the installed libraries include DAVE and Opus, and Opus works', async () => {
  const report = generateDependencyReport();
  expect(report).toMatch(/@snazzah\/davey: \d/);
  expect(report).toMatch(/opusscript: \d/);

  const format = { rate: 48_000, channels: 2, frameSize: 960 };
  const encoder = new prism.opus.Encoder(format);
  const decoder = new prism.opus.Decoder(format);
  const chunks: Buffer[] = [];
  decoder.on('data', (chunk: Buffer) => chunks.push(chunk));
  encoder.pipe(decoder);
  encoder.end(tone());
  await once(decoder, 'end');
  expect(Buffer.concat(chunks)).toHaveLength(FRAME_BYTES);
});

test('the player goes idle once the speech has ended', async () => {
  const player = createPlayer();
  const source = new Readable({ read() {} });
  for (let index = 0; index < 6; index++) source.push(tone());
  player.play(createAudioResource(source, { inputType: StreamType.Raw }));
  await entersState(player, AudioPlayerStatus.Playing, 3000);
  source.push(null);
  await entersState(player, AudioPlayerStatus.Idle, 3000);
  expect(player.state.status).toBe(AudioPlayerStatus.Idle);
});

test('a pause between sentences and interjections stay within one stream', async () => {
  const player = createPlayer();
  const floor = new SpeechFloor({ turnMs: 400 });
  const clock = new FrameClock();
  let source: Readable | null = null;
  let starts = 0;
  let idles = 0;
  let lostStreams = 0;
  player.on('stateChange', (_, state) => {
    if (state.status !== AudioPlayerStatus.Idle) return;
    idles++;
    if (source) lostStreams++;
  });

  const tick = (index: number) => {
    if (index % 10 === 0) floor.participantSpoke();
    if (index < 30 || (index >= 45 && index < 75)) floor.assistantSpoke([tone()]);
    const decision = floor.next();
    if (decision.action === 'start') {
      starts++;
      source = new Readable({ read() {} });
      for (const frame of decision.frames) source.push(frame);
      player.play(createAudioResource(source, { inputType: StreamType.Raw }));
    } else if (decision.action === 'send') {
      source?.push(decision.frame);
    } else if (decision.action === 'stop') {
      source?.push(null);
      source = null;
    }
  };
  for (let index = 1; index <= 140;) {
    for (let due = clock.framesDue(); due > 0; due--) tick(index++);
    await Bun.sleep(10);
  }
  expect({ starts, idles, lostStreams }).toEqual({ starts: 1, idles: 1, lostStreams: 0 });
});

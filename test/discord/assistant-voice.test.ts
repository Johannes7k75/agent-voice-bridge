import { afterEach, expect, test } from 'bun:test';
import { type AudioPlayer, AudioPlayerStatus, entersState } from '@discordjs/voice';
import { SpeechFloor } from '../../src/audio/speech-floor.ts';
import { AssistantVoice } from '../../src/discord/assistant-voice.ts';
import { sleep } from '../../src/shared/sleep.ts';
import { tone } from '../support/pcm.ts';

const OPUS_SILENCE_BYTES = 3;

/** Stand-in for a joined voice channel that notes what arrives there. */
function listenTo(player: AudioPlayer) {
  const channel = {
    state: { status: 'ready' },
    packets: [] as Buffer[],
    isSpeaking: false,
    prepareAudioPacket: (packet: Buffer) => void channel.packets.push(packet),
    dispatchAudio: () => channel.setSpeaking(true),
    setSpeaking: (speaking: boolean) => {
      channel.isSpeaking = speaking;
      return true;
    },
  };
  (player as unknown as { subscribe(connection: unknown): void }).subscribe(channel);
  return channel;
}

let voice: AssistantVoice | undefined;
afterEach(() => voice?.close());

test('muted in the middle of a sentence, the assistant falls silent and can speak again', async () => {
  const floor = new SpeechFloor();
  let sent = 0;
  let failures = 0;
  const assistant = new AssistantVoice({
    floor,
    threshold: 80,
    onFrameSent: () => sent++,
    onFailure: () => failures++,
  });
  voice = assistant;
  const channel = listenTo(assistant.player);
  const speak = () => {
    for (let index = 0; index < 10; index++) {
      assistant.tick(tone());
    }
  };

  speak();
  expect(sent).toBeGreaterThan(0);
  expect(floor.isTransmitting).toBe(true);
  await entersState(assistant.player, AudioPlayerStatus.Playing, 1000);
  await sleep(60);
  expect(channel.isSpeaking).toBe(true);

  assistant.mute(true);
  channel.packets.length = 0;
  sent = 0;
  speak();
  expect({ sent, isMuted: assistant.isMuted }).toEqual({ sent: 0, isMuted: true });
  expect(floor.isTransmitting).toBe(false);
  await entersState(assistant.player, AudioPlayerStatus.Idle, 1000);
  expect(channel.isSpeaking).toBe(false);
  const audible = channel.packets.filter((packet) => packet.length > OPUS_SILENCE_BYTES);
  expect(audible.length).toBeLessThanOrEqual(1); // Only what was already on its way.

  assistant.mute(false);
  assistant.tick(tone());
  expect(sent).toBe(0); // Nothing of what was said meanwhile comes afterwards.
  speak();
  expect(sent).toBeGreaterThan(0);
  expect(assistant.player.state.status).not.toBe(AudioPlayerStatus.Idle);
  expect(failures).toBe(0);
});

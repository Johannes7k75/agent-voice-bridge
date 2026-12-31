import { afterEach, expect, test } from 'bun:test';
import { AudioPlayerStatus } from '@discordjs/voice';
import { ChannelType } from 'discord.js';
import { parseBridgeConfig } from '../../src/config/bridge-config.ts';
import type { Assistant } from '../../src/config/settings-file.ts';
import { VoiceBridge } from '../../src/discord/voice-bridge.ts';
import { projectFile } from '../../src/shared/project-files.ts';
import { sleep } from '../../src/shared/sleep.ts';
import { FakeClient, FakeDevices, FakeVoiceLink, toOpus } from '../support/discord.ts';
import { EventLog } from '../support/events.ts';
import { constantFrame, tone } from '../support/pcm.ts';

const TOKEN = 'very-secret-token';
const ID = '123456789012345678';
const config = {
  ...parseBridgeConfig({
    DISCORD_BOT_TOKEN: TOKEN,
    DISCORD_GUILD_ID: ID,
    DISCORD_CHANNEL_ID: ID,
    ALLOWED_USER_IDS: ID,
    CONSENT_CONFIRMED: 'yes',
    AUDIO_BACKEND: 'pulse',
    CAPTURE_DEVICE: 'a',
    PLAYBACK_DEVICE: 'b',
  }),
  guildId: 'guild',
  channelId: 'channel',
  allowedUserIds: new Set(['anna', 'ben']),
  speakerNames: new Map([['anna', 'Anna']]),
};

let bridge: VoiceBridge | null = null;
afterEach(() => bridge?.stop('Testende'));

function setup(
  present: string[] = ['anna'],
  assistant: Assistant = 'chatgpt',
  windows = false,
  ignoresStrangers = false,
) {
  const client = new FakeClient();
  for (const userId of present) {
    client.channel.members.set(userId, {});
  }
  const link = new FakeVoiceLink();
  const devices = new FakeDevices();
  const log = new EventLog();
  bridge = new VoiceBridge({
    config: {
      ...config,
      assistant,
      ignoresStrangers,
      audio: { ...config.audio, backend: windows ? 'windows' : 'pulse' },
    },
    report: log.report,
    client: client.asClient(),
    voiceLink: link,
    openDevices: devices.open,
  });
  return { bridge, client, link, devices, log };
}

/** Lets everything run up to the moment when the bridge forwards audio. */
async function connect(parts: ReturnType<typeof setup>): Promise<void> {
  await parts.bridge.start();
  parts.link.ready.resolve();
  parts.devices.verified.resolve();
  await sleep(5);
  expect(parts.log.phases()).toEqual(['connecting', 'connected']);
}

const voicesOf = ({ events }: EventLog) =>
  events.flatMap((event) => (event.type === 'voices' ? [event] : []));

test('Windows never claims that its audio routes were verified', async () => {
  const parts = setup(['anna'], 'chatgpt', true);
  await connect(parts);
  expect(parts.log.events.some((event) => event.type === 'check' && event.check === 'routes')).toBe(
    false,
  );
});

test('a stopped bridge cannot log in afterwards', async () => {
  const parts = setup();
  parts.bridge.stop('cancelled');
  await parts.bridge.start();
  expect(parts.log.phases()).toEqual(['stopped']);
  expect(parts.link.joins).toBe(0);
});

function expectStopped({ client, link, devices, log }: ReturnType<typeof setup>): void {
  expect(client.isDestroyed).toBe(true);
  if (link.joins) {
    expect(link.connection.state.status).toBe('destroyed');
  }
  if (devices.isOpen) {
    expect(devices.isClosed).toBe(true);
  }
  expect(log.phases().at(-1)).toBe('stopped');
}

test('with a stranger in the channel the bot does not even join', async () => {
  const parts = setup(['anna', 'eve']);
  await parts.bridge.start();
  expect(await parts.bridge.stopped).toBe(1);
  expect(parts.link.joins).toBe(0);
  expect(parts.devices.isOpen).toBe(false);
  expect(parts.log.texts('message')).toEqual(['Unapproved participants in the voice channel.']);
  expectStopped(parts);
});

test('a stranger who comes while the bot joins stops it before any audio device opens', async () => {
  const parts = setup();
  await parts.bridge.start();
  await sleep(5);
  parts.client.move('eve', 'channel');
  parts.link.ready.resolve();
  expect(await parts.bridge.stopped).toBe(1);
  expect(parts.devices.isOpen).toBe(false);
  expectStopped(parts);
});

test('a stranger whose arrival was not announced is still noticed after joining', async () => {
  const parts = setup();
  await parts.bridge.start();
  await sleep(5);
  parts.client.channel.members.set('eve', {});
  parts.link.ready.resolve();
  expect(await parts.bridge.stopped).toBe(1);
  expect(parts.devices.isOpen).toBe(false);
});

test('a stranger during the call stops everything at once', async () => {
  const parts = setup();
  await connect(parts);
  parts.client.move('eve', 'channel');
  expectStopped(parts);
  expect(await parts.bridge.stopped).toBe(1);
  expect(parts.log.texts('message').at(-1)).toContain('Unapproved participant');
});

test('ignored strangers do not end the call, and nothing they say is received', async () => {
  const parts = setup(['anna', 'eve'], 'chatgpt', false, true);
  await connect(parts);
  parts.client.move('mallory', 'channel');
  await sleep(5);
  expect(parts.client.isDestroyed).toBe(false);
  expect([...parts.link.connection.receiver.streams.keys()]).toEqual(['anna']);
});

test('people on the list may come and go', async () => {
  const parts = setup();
  await connect(parts);
  parts.client.move('ben', 'channel');
  parts.client.move('anna', null);
  parts.client.move('eve', 'another-channel');
  expect(parts.client.isDestroyed).toBe(false);
});

test('a bot that was moved to another channel stops', async () => {
  const parts = setup();
  await connect(parts);
  parts.client.move('bot', 'another-channel');
  expect(await parts.bridge.stopped).toBe(1);
  expectStopped(parts);
});

test('after a lost voice connection it does not come back by itself', async () => {
  const parts = setup();
  await connect(parts);
  parts.link.connection.emit('disconnected');
  expect(await parts.bridge.stopped).toBe(1);
  expect(parts.link.joins).toBe(1);
  expectStopped(parts);
});

test('a problem with the audio routes stops the bridge', async () => {
  const parts = setup();
  await connect(parts);
  parts.devices.fail('PipeWire-Routing umgeleitet');
  expect(await parts.bridge.stopped).toBe(1);
  expect(parts.log.texts('message')).toEqual(['PipeWire-Routing umgeleitet']);
  expectStopped(parts);
});

test('no audio is forwarded in any direction before the routes are verified', async () => {
  const parts = setup();
  await parts.bridge.start();
  parts.link.ready.resolve();
  await sleep(5);
  expect(parts.devices.isOpen).toBe(true);
  for (let index = 0; index < 20; index++) {
    parts.devices.capture.write(tone(5000));
  }
  await sleep(60);
  expect(parts.log.phases()).toEqual(['connecting']);
  expect(parts.link.connection.player).toBeNull();
  expect(parts.link.connection.receiver.subscriptions).toBe(0);
  expect(parts.devices.played).toHaveLength(0);

  // What was said before the check is not made up for afterwards either.
  parts.devices.verified.resolve();
  await sleep(150);
  expect(parts.log.phases()).toEqual(['connecting', 'connected']);
  expect(voicesOf(parts.log).some(({ assistant }) => assistant.speaking)).toBe(false);
});

test('routes that can not be verified prevent the start', async () => {
  const parts = setup();
  await parts.bridge.start();
  parts.link.ready.resolve();
  await sleep(5);
  parts.devices.verified.reject(new Error('nicht sicher bestätigt'));
  expect(await parts.bridge.stopped).toBe(1);
  expect(parts.log.texts('message')).toEqual(['nicht sicher bestätigt']);
  expectStopped(parts);
});

test('the voice of a participant reaches the assistant and is shown with the name', async () => {
  const parts = setup(['anna', 'ben']);
  await connect(parts);
  const packet = await toOpus(tone(8000));
  const anna = parts.link.connection.receiver.streams.get('anna');
  for (let index = 0; index < 15; index++) {
    anna?.push(packet);
    await sleep(20);
  }
  expect(parts.devices.hasPlayedSound()).toBe(true);
  const voices = voicesOf(parts.log);
  expect(voices[0]?.participants.map(({ name }) => name)).toEqual(['Anna', 'Participant ben']);
  expect(voices.some(({ participants }) => participants[0]?.speaking)).toBe(true);
  expect(voices.some(({ participants }) => participants[1]?.speaking)).toBe(false);
  expect(voices.some(({ assistant }) => assistant.speaking)).toBe(false);
});

test('the voice of the assistant reaches Discord', async () => {
  const parts = setup();
  await connect(parts);
  for (let index = 0; index < 15; index++) {
    parts.devices.capture.write(tone(5000));
    await sleep(20);
  }
  expect(parts.link.connection.player).not.toBeNull();
  expect(voicesOf(parts.log).some(({ assistant }) => assistant.speaking)).toBe(true);
  expect(parts.devices.hasPlayedSound()).toBe(false);
});

test('nothing is played any more after the stop', async () => {
  const parts = setup();
  await connect(parts);
  await sleep(50);
  parts.bridge.stop('on request');
  expect(await parts.bridge.stopped).toBe(0);
  const played = parts.devices.played.length;
  parts.devices.capture.write(constantFrame(9000));
  await sleep(50);
  expect(parts.devices.played).toHaveLength(played);
  expect(parts.log.texts('phase').at(-1)).toBe('Bridge stopped: on request');
});

test('only the configured normal voice channel is accepted', async () => {
  const stage = setup();
  stage.client.channel.type = ChannelType.GuildStageVoice;
  await stage.bridge.start();
  expect(await stage.bridge.stopped).toBe(1);
  const elsewhere = setup();
  elsewhere.client.channel.guildId = 'another-guild';
  await elsewhere.bridge.start();
  expect(await elsewhere.bridge.stopped).toBe(1);
  expect(elsewhere.link.joins).toBe(0);
});

test('stopping ends the wait for Discord at once', async () => {
  const login = setup();
  login.client.loginNeverEnds = true;
  const started = login.bridge.start();
  login.bridge.stop('on request');
  await started;
  expect(await login.bridge.stopped).toBe(0);

  const joining = setup();
  await joining.bridge.start();
  await sleep(5);
  expect(joining.link.joining?.aborted).toBe(false);
  joining.bridge.stop('on request');
  expect(joining.link.joining?.aborted).toBe(true);
  expect(await joining.bridge.stopped).toBe(0);
  expect(joining.log.texts('message')).toEqual([]);
});

test('errors never contain the token', async () => {
  const login = setup();
  login.client.loginError = new Error(`bad ${TOKEN}`);
  await login.bridge.start();
  expect(await login.bridge.stopped).toBe(1);

  const joining = setup();
  await joining.bridge.start();
  joining.link.ready.reject(new Error(`bad ${TOKEN}`));
  expect(await joining.bridge.stopped).toBe(1);
  expect(joining.log.texts('message')).toEqual(['bad [redacted]']);
  expect(JSON.stringify([login.log.events, joining.log.events])).not.toContain(TOKEN);
});

test.each([
  ['claude', null, 'Claude'],
  ['chatgpt', 'Claude', null],
  ['chatgpt', 'Eigener Name', 'Eigener Name'],
] as const)('with %s the nickname %p becomes %p', async (assistant, before, after) => {
  const parts = setup(['anna'], assistant);
  parts.client.member.nickname = before;
  const usualConfig = process.env.AGENT_VOICE_BRIDGE_CONFIG;
  process.env.AGENT_VOICE_BRIDGE_CONFIG = projectFile('config.example.toml');
  try {
    await connect(parts);
  } finally {
    if (usualConfig === undefined) {
      delete process.env.AGENT_VOICE_BRIDGE_CONFIG;
    } else {
      process.env.AGENT_VOICE_BRIDGE_CONFIG = usualConfig;
    }
  }
  expect(parts.client.member.nickname).toBe(after);
  expect(parts.log.texts('message')).toEqual([]);
});

test('a bot that must not rename itself still makes the call', async () => {
  const parts = setup(['anna'], 'claude');
  parts.client.mayEditItself = false;
  await connect(parts);
  expect(parts.log.texts('message').join()).toContain('Change Nickname');
  expect(parts.client.isDestroyed).toBe(false);
});

test('muted, the assistant hears nobody, and nothing of it afterwards', async () => {
  const parts = setup();
  await connect(parts);
  const packet = await toOpus(tone(8000));
  const speak = async () => {
    for (let index = 0; index < 15; index++) {
      parts.link.connection.receiver.streams.get('anna')?.push(packet);
      await sleep(20);
    }
  };
  parts.bridge.mute({ type: 'mute', muted: true });
  await speak();
  parts.bridge.mute({ type: 'mute', muted: false });
  await sleep(100);
  expect(parts.devices.hasPlayedSound()).toBe(false);
  await speak();
  expect(parts.devices.hasPlayedSound()).toBe(true);
  expect(parts.log.events.filter(({ type }) => type === 'muted')).toEqual([
    { type: 'muted', muted: true },
    { type: 'muted', muted: false },
  ]);
});

test('one person can be muted while the others are still heard', async () => {
  const parts = setup(['anna', 'ben']);
  await connect(parts);
  const packet = await toOpus(tone(8000));
  const speak = async (userId: string) => {
    for (let index = 0; index < 15; index++) {
      parts.link.connection.receiver.streams.get(userId)?.push(packet);
      await sleep(20);
    }
  };
  parts.bridge.mute({ type: 'mute', muted: true, name: 'Anna' });
  await speak('anna');
  expect(parts.devices.hasPlayedSound()).toBe(false);
  const last = voicesOf(parts.log).at(-1);
  expect(last?.participants.map(({ muted }) => muted)).toEqual([true, false]);
  await speak('ben');
  expect(parts.devices.hasPlayedSound()).toBe(true);
});

test('the assistant can be muted while it still hears everybody', async () => {
  const parts = setup();
  await connect(parts);
  parts.bridge.mute({ type: 'mute', muted: true, target: 'assistant' });
  const packet = await toOpus(tone(8000));
  for (let index = 0; index < 15; index++) {
    parts.devices.capture.write(tone(8000));
    parts.link.connection.receiver.streams.get('anna')?.push(packet);
    await sleep(20);
  }
  const last = voicesOf(parts.log).at(-1);
  expect(last?.assistant).toMatchObject({ muted: true, speaking: false });
  expect(last?.participants.map(({ muted }) => muted)).toEqual([false]);
  expect(parts.devices.hasPlayedSound()).toBe(true);
  expect(parts.log.events.some(({ type }) => type === 'muted')).toBe(false);
  expect(parts.link.connection.player?.state.status).toBe(AudioPlayerStatus.Idle);
});

import { expect, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import type { VoiceConnection } from '@discordjs/voice';
import { discordVoiceLink } from '../../src/discord/voice-link.ts';

function connection() {
  const emitter = Object.assign(new EventEmitter(), { state: { status: 'signalling' } });
  return emitter as unknown as VoiceConnection & EventEmitter;
}

test('waits until Discord is ready', async () => {
  const link = connection();
  const ready = discordVoiceLink.waitUntilReady(link, new AbortController().signal);
  link.emit('ready');
  await ready;
});

test('stops waiting when the bridge is stopped', async () => {
  const stop = new AbortController();
  const ready = discordVoiceLink.waitUntilReady(connection(), stop.signal);
  stop.abort();
  await expect(ready).rejects.toThrow();
  await expect(discordVoiceLink.waitUntilReady(connection(), stop.signal)).rejects.toThrow();
});

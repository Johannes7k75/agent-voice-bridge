import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadBridgeConfig, parseBridgeConfig } from '../../src/config/bridge-config.ts';
import { parseSpeakerNames } from '../../src/config/speaker-names.ts';

const VALID = {
  DISCORD_BOT_TOKEN: 'test-only',
  DISCORD_GUILD_ID: '123456789012345678',
  DISCORD_CHANNEL_ID: '223456789012345678',
  ALLOWED_USER_IDS: '323456789012345678,423456789012345678',
  CONSENT_CONFIRMED: 'yes',
  AUDIO_BACKEND: 'pulse',
  CAPTURE_DEVICE: 'dot_bridge_out.monitor',
  PLAYBACK_DEVICE: 'dot_bridge_in',
};

test('complete settings are accepted, with the documented defaults', () => {
  const config = parseBridgeConfig(VALID);
  expect(config.allowedUserIds.size).toBe(2);
  expect(config.floor).toEqual({ enabled: true, holdMs: 350, maxWaitMs: 1200, turnMs: 900 });
  expect(config.bargeInMs).toBe(400);
  expect(config.bargeInThreshold).toBe(35);
  expect(config.assistantThreshold).toBe(80);
  expect(config.announceSpeakers).toBe(false);
});

test.each([
  ['CONSENT_CONFIRMED', 'consent'],
  ['ALLOWED_USER_IDS', 'allowed users'],
  ['CAPTURE_DEVICE', 'audio devices'],
  ['PLAYBACK_DEVICE', 'audio devices'],
  ['DISCORD_BOT_TOKEN', 'bot token'],
  ['DISCORD_CHANNEL_ID', 'voice channel'],
  ['DISCORD_GUILD_ID', 'server ID'],
])('nothing starts without %s', (key, problem) => {
  expect(() => parseBridgeConfig({ ...VALID, [key]: '' })).toThrow(problem);
});

test.each([
  ['FLOOR_HOLD_MS', '50'],
  ['FLOOR_MAX_WAIT_MS', '9000'],
  ['FLOOR_TURN_MS', 'lang'],
  ['BARGE_IN_MS', '5'],
  ['BARGE_IN_RMS', '5'],
  ['AGENT_VAD_RMS', '0.5'],
])('%s=%s is refused', (key, value) => {
  expect(() => parseBridgeConfig({ ...VALID, [key]: value })).toThrow(key.toLowerCase());
});

test('speaker names belong to allowed people and are no arbitrary text', () => {
  const ids = new Set(['123']);
  expect(parseSpeakerNames('123:Anna', ids).get('123')).toBe('Anna');
  expect(() => parseSpeakerNames('999:Jo', ids)).toThrow();
  expect(() => parseSpeakerNames('123:hello/ignored', ids)).toThrow();
  expect(() => parseSpeakerNames('123:', ids)).toThrow();
});

let directory = '';
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'bridge-config-test-'));
});
afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

interface Profile {
  token?: string;
  serverId?: string;
  hasConsent?: boolean;
  more?: string;
}

function writeProfiles(profiles: Record<string, Profile>): void {
  const sections = Object.entries(profiles).map(
    ([id, { token = 'test-only', serverId = VALID.DISCORD_GUILD_ID, hasConsent = true, more }]) =>
      `[profiles.${id}]
bot_token = "${token}"
guild_id = "${serverId}"
channel_id = "${VALID.DISCORD_CHANNEL_ID}"
consent_confirmed = ${hasConsent}
audio_backend = "pipewire"
users = [{ id = "323456789012345678" }]
${more ?? ''}`,
  );
  writeFileSync(join(directory, 'config.toml'), sections.join('\n'));
}

test('settings, token and consent of one profile never reach another one', () => {
  const first = { more: 'barge_in_ms = 700' };
  writeProfiles({ first, second: { token: 'second-token', hasConsent: false } });
  expect(() => loadBridgeConfig(directory, 'second')).toThrow('consent');

  writeProfiles({ first, second: { token: 'second-token' } });
  const second = loadBridgeConfig(directory, 'second');
  expect(second.token).toBe('second-token');
  expect(second.bargeInMs).toBe(400);
  expect(loadBridgeConfig(directory, 'first').bargeInMs).toBe(700);
});

test('Windows only accepts device numbers, before the bot joins the channel', () => {
  const parse = (capture: string, playback: string) =>
    parseBridgeConfig({
      ...VALID,
      AUDIO_BACKEND: 'windows',
      CAPTURE_DEVICE: capture,
      PLAYBACK_DEVICE: playback,
    });
  expect(parse('78', '69').audio).toMatchObject({ captureDevice: '78', playbackDevice: '69' });
  expect(() => parse('dot_bridge_out.monitor', 'dot_bridge_in')).toThrow('numeric');
  expect(() => parse('78', 'Voicemeeter AUX Input')).toThrow('numeric');
});

test('settings are never taken from the environment', () => {
  writeProfiles({ default: { hasConsent: false } });
  process.env.CONSENT_CONFIRMED = 'yes';
  try {
    expect(() => loadBridgeConfig(directory)).toThrow('consent');
  } finally {
    delete process.env.CONSENT_CONFIRMED;
  }
});

test('a missing file is explained, and errors never contain the token', () => {
  expect(() => loadBridgeConfig(directory)).toThrow('no settings yet');
  writeProfiles({ default: { token: 'secret-token', serverId: 'x' } });
  let message = '';
  try {
    loadBridgeConfig(directory);
  } catch (error) {
    message = String(error);
  }
  expect(message).toContain('server ID');
  expect(message).not.toContain('secret-token');
});

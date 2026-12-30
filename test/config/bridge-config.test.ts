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
  'CONSENT_CONFIRMED',
  'ALLOWED_USER_IDS',
  'CAPTURE_DEVICE',
  'PLAYBACK_DEVICE',
  'DISCORD_BOT_TOKEN',
  'DISCORD_CHANNEL_ID',
  'DISCORD_GUILD_ID',
])('nothing starts without %s', (key) => {
  expect(() => parseBridgeConfig({ ...VALID, [key]: '' })).toThrow(key);
});

test.each([
  ['FLOOR_HOLD_MS', '50'],
  ['FLOOR_MAX_WAIT_MS', '9000'],
  ['FLOOR_TURN_MS', 'lang'],
  ['BARGE_IN_MS', '5'],
  ['BARGE_IN_RMS', '5'],
  ['DOT_VAD_RMS', '0.5'],
])('%s=%s is refused', (key, value) => {
  expect(() => parseBridgeConfig({ ...VALID, [key]: value })).toThrow(key);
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
  delete process.env.CLAUDE_CALL_CONSENT;
});

function writeSettings(file: string, settings: Record<string, string>): void {
  const lines = Object.entries(settings).map(([key, value]) => `${key}=${value}`);
  writeFileSync(join(directory, file), lines.join('\n'));
}

test('settings, token and consent of one assistant never reach the other one', () => {
  const {
    CONSENT_CONFIRMED: _,
    BARGE_IN_MS: __,
    ...withoutConsent
  } = {
    ...VALID,
    BARGE_IN_MS: '700',
    DISCORD_BOT_TOKEN: 'claude-token',
  };
  writeSettings('.env', { ...VALID, BARGE_IN_MS: '700' });
  writeSettings('.env.claude', withoutConsent);
  expect(() => loadBridgeConfig('claude', directory)).toThrow('Weiterleitung an Claude');

  writeSettings('.env.claude', { ...withoutConsent, CONSENT_CONFIRMED: 'yes' });
  const claude = loadBridgeConfig('claude', directory);
  expect(claude.token).toBe('claude-token');
  expect(claude.bargeInMs).toBe(400);
  expect(loadBridgeConfig('chatgpt', directory).bargeInMs).toBe(700);
});

test('settings are never taken from the environment', () => {
  writeSettings('.env', { ...VALID, CONSENT_CONFIRMED: 'no' });
  process.env.CONSENT_CONFIRMED = 'yes';
  try {
    expect(() => loadBridgeConfig('chatgpt', directory)).toThrow('CONSENT_CONFIRMED');
  } finally {
    delete process.env.CONSENT_CONFIRMED;
  }
});

test('consent for a single call counts for Claude only', () => {
  writeSettings('.env', { ...VALID, CONSENT_CONFIRMED: 'no' });
  writeSettings('.env.claude', { ...VALID, CONSENT_CONFIRMED: 'no' });
  process.env.CLAUDE_CALL_CONSENT = 'yes';
  expect(loadBridgeConfig('claude', directory).assistant).toBe('claude');
  expect(() => loadBridgeConfig('chatgpt', directory)).toThrow('CONSENT_CONFIRMED');
});

test('a missing file is explained, and errors never contain the token', () => {
  expect(() => loadBridgeConfig('claude', directory)).toThrow('.env.claude fehlt');
  writeSettings('.env', { ...VALID, DISCORD_GUILD_ID: 'x' });
  let message = '';
  try {
    loadBridgeConfig('chatgpt', directory);
  } catch (error) {
    message = String(error);
  }
  expect(message).toContain('DISCORD_GUILD_ID');
  expect(message).not.toContain(VALID.DISCORD_BOT_TOKEN);
});

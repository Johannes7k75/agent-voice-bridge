import { expect, test } from 'bun:test';
import { parseBridgeConfig } from '../../src/config/bridge-config.ts';
import { assertChatGptModePossible } from '../../src/modes/chatgpt-mode.ts';
import { assertClaudeModePossible, describeClaudeAudio } from '../../src/modes/claude-mode.ts';
import { graphOf } from '../support/pipewire.ts';

const SETTINGS = {
  DISCORD_BOT_TOKEN: 'test-only',
  DISCORD_GUILD_ID: '123456789012345678',
  DISCORD_CHANNEL_ID: '223456789012345678',
  ALLOWED_USER_IDS: '323456789012345678',
  CONSENT_CONFIRMED: 'yes',
  AUDIO_BACKEND: 'pipewire',
  CAPTURE_DEVICE: 'claude_bridge_out.monitor',
  PLAYBACK_DEVICE: 'claude_bridge_in',
};
const configWith = (changes: Partial<typeof SETTINGS>) =>
  parseBridgeConfig({ ...SETTINGS, ...changes }, 'claude');

test('Claude only ever uses its own audio devices', () => {
  const own = { output: 'claude_bridge_out', microphone: 'claude_bridge_in' };
  expect(assertClaudeModePossible(configWith({}))).toEqual(own);
  const template = { CAPTURE_DEVICE: '{name}_voice', PLAYBACK_DEVICE: '{name}_mic' };
  expect(assertClaudeModePossible(configWith(template))).toEqual({
    output: 'claude_voice',
    microphone: 'claude_mic',
  });
  for (const changes of [
    { AUDIO_BACKEND: 'pulse' },
    { CAPTURE_DEVICE: 'dot_bridge_out.monitor' },
    { PLAYBACK_DEVICE: 'dot_bridge_in' },
    { CAPTURE_DEVICE: '{name}_voice' },
    { CAPTURE_DEVICE: 'headset.monitor', PLAYBACK_DEVICE: 'cable' },
  ]) {
    expect(() => assertClaudeModePossible(configWith(changes))).toThrow('separate Claude devices');
  }
});

test('the automatic ChatGPT mode needs PipeWire', () => {
  const config = configWith({ AUDIO_BACKEND: 'pulse' });
  expect(() => assertChatGptModePossible(config)).toThrow('PipeWire');
});

test.skipIf(process.platform !== 'linux')(
  'ChatGPT takes devices named after it, never the fixed ones of another app',
  () => {
    const fixed = configWith({ CAPTURE_DEVICE: 'headset', PLAYBACK_DEVICE: 'cable' });
    expect(assertChatGptModePossible(fixed).output).toBe('chatgpt_bridge_out');
    const template = { CAPTURE_DEVICE: '{name}_voice', PLAYBACK_DEVICE: '{name}_mic' };
    expect(assertChatGptModePossible(configWith(template)).output).toBe('chatgpt_voice');
  },
);

test('without any streams the probe says that there is no call', () => {
  const lines = describeClaudeAudio(graphOf([]));
  expect(lines[0]).toBe('Claude Desktop audio streams: 0');
  expect(lines.at(-1)).toContain('No unambiguous voice route');
});

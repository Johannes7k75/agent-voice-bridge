import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadBridgeConfig } from '../../src/config/bridge-config.ts';
import { profileToSettings, readTomlConfig } from '../../src/config/config-file.ts';
import { readProfileConfig } from '../../src/discord/profile-config.ts';
import { projectFile } from '../../src/shared/project-files.ts';

let directory = '';
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'dot-voice-bridge-toml-'));
});
afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

test('loads a single unified config.toml profile for ChatGPT and Claude with auto-mapped sinks', () => {
  const tomlPath = join(directory, 'config.toml');
  writeFileSync(
    tomlPath,
    `default_profile = "default"

[profiles.default]
label = "Main Bot"
bot_token = "toml-secret"
guild_id = "111111111111111111"
channel_id = "222222222222222222"
consent_confirmed = true
ignore_unlisted_users = true
audio_backend = "pipewire"
capture_device = "dot_bridge_out.monitor"
playback_device = "dot_bridge_in"
speaker_tags = true
barge_in_rms = 900
agent_vad_rms = 120

[[profiles.default.users]]
id = "333333333333333333"
name = "Anna"
may_assign_work = true

[[profiles.default.users]]
id = "444444444444444444"
name = "Ben"
may_assign_work = false

[mappings.claude]
name = "Claude Live"

[mappings.apps.antigravity]
name = "AGY Bot"
icon = "/tmp/agy.png"
use_default = false
`,
  );

  const chatgpt = loadBridgeConfig('chatgpt', directory);
  expect(chatgpt.token).toBe('toml-secret');
  expect(chatgpt.ignoresStrangers).toBe(true);
  expect(chatgpt.allowedUserIds).toEqual(new Set(['333333333333333333', '444444444444444444']));
  expect(chatgpt.speakerNames.get('333333333333333333')).toBe('Anna');
  expect(chatgpt.speakerNames.get('444444444444444444')).toBe('Ben');
  expect(chatgpt.audio.captureDevice).toBe('dot_bridge_out.monitor');
  expect(chatgpt.audio.playbackDevice).toBe('dot_bridge_in');
  expect(chatgpt.bargeInThreshold).toBe(900);
  expect(chatgpt.assistantThreshold).toBe(120);
  expect(chatgpt.announceSpeakers).toBe(true);

  const claude = loadBridgeConfig('claude', directory);
  expect(claude.audio.captureDevice).toBe('claude_bridge_out.monitor');
  expect(claude.audio.playbackDevice).toBe('claude_bridge_in');

  const mappings = readProfileConfig(tomlPath);
  expect(mappings.apps['claude-desktop']?.name).toBe('Claude Live');
  expect(mappings.apps.antigravity).toEqual({
    name: 'AGY Bot',
    icon: '/tmp/agy.png',
    useDefault: false,
  });
});

test('supports multiple named profiles and rejects unknown profile IDs', () => {
  const tomlPath = join(directory, 'config.toml');
  writeFileSync(
    tomlPath,
    `default_profile = "primary"

[profiles.primary]
label = "Primary"
bot_token = "tok-1"
guild_id = "111111111111111111"
channel_id = "222222222222222222"
consent_confirmed = true
audio_backend = "pipewire"
users = [{ id = "333333333333333333" }]

[profiles.secondary]
label = "Secondary"
bot_token = "tok-2"
guild_id = "555555555555555555"
channel_id = "666666666666666666"
consent_confirmed = true
audio_backend = "pipewire"
users = [{ id = "777777777777777777" }]
`,
  );

  expect(readTomlConfig(tomlPath)?.defaultProfile).toBe('primary');
  expect(loadBridgeConfig('chatgpt', directory, 'secondary').token).toBe('tok-2');
  expect(loadBridgeConfig('chatgpt', directory, 'primary').token).toBe('tok-1');
  expect(() => loadBridgeConfig('chatgpt', directory, 'missing')).toThrow('Unknown profile');
});

test('an old .env file is no longer read', () => {
  writeFileSync(join(directory, '.env'), 'DISCORD_BOT_TOKEN=old\nCONSENT_CONFIRMED=yes\n');
  expect(() => loadBridgeConfig('chatgpt', directory)).toThrow('no settings yet');
});

test('the example file only needs its placeholders replaced', () => {
  const example = readFileSync(projectFile('config.example.toml'), 'utf8');
  const path = join(directory, 'config.toml');
  writeFileSync(path, example);
  expect(() => loadBridgeConfig('chatgpt', directory)).toThrow('consent');
  writeFileSync(path, example.replace('consent_confirmed = false', 'consent_confirmed = true'));
  expect(() => loadBridgeConfig('chatgpt', directory)).toThrow('bot token');

  const filled = example
    .replace('REPLACE_ME', 'token')
    .replace('SERVER ID', '111111111111111111')
    .replace('VOICE CHANNEL ID', '222222222222222222')
    .replace('USER ID', '333333333333333333')
    .replace('consent_confirmed = false', 'consent_confirmed = true')
    .replaceAll(/^# (?=(?:capture|playback)_device)/gm, '');
  writeFileSync(path, filled);
  const config = loadBridgeConfig('chatgpt', directory);
  expect(config.speakerNames.get('333333333333333333')).toBe('Anna');
  expect(readProfileConfig(path).apps).toEqual({
    'claude-desktop': { useDefault: false },
    chatgpt: { useDefault: true },
  });
});

test('somebody who is switched off is treated like somebody who is not listed', () => {
  const user = (id: string, extra: string) =>
    `[[profiles.default.users]]\nid = "${id}"\nname = "N${id[0]}"\nmay_assign_work = true\n${extra}\n`;
  writeFileSync(
    join(directory, 'config.toml'),
    `[profiles.default]
bot_token = "secret"
guild_id = "111111111111111111"
channel_id = "222222222222222222"
consent_confirmed = true
audio_backend = "pipewire"

${user('333333333333333333', 'disabled = false')}
${user('444444444444444444', 'disabled = true')}
${user('555555555555555555', 'disabled = "unclear"')}`,
  );
  const config = loadBridgeConfig('claude', directory);
  expect([...config.allowedUserIds]).toEqual(['333333333333333333']);
  expect([...config.speakerNames.keys()]).toEqual(['333333333333333333']);
  const profile = readTomlConfig(join(directory, 'config.toml'))?.profiles.default;
  expect(profile?.users).toHaveLength(3);
  expect(profileToSettings(profile!, 'claude', true).DM_TASK_USER_IDS).toBe('333333333333333333');
});

test('Windows has no usual devices, as only the user can choose the numbers', () => {
  const settings = profileToSettings({ audioBackend: 'windows' }, 'chatgpt', true);
  expect(settings).toMatchObject({ CAPTURE_DEVICE: '', PLAYBACK_DEVICE: '' });
});

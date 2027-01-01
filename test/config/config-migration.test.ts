import { expect, test } from 'bun:test';
import {
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readTomlConfig } from '../../src/config/config-file.ts';
import { migrateConfigFile, migrateConfigText } from '../../src/config/config-migration.ts';
import { projectFile } from '../../src/shared/project-files.ts';
import { runCommandFile } from '../support/run-command.ts';

const FORMER = `# My settings
mode_bar = ["claude", "manual", "chatgpt", "app:firefox"]

[profiles.default]
bot_token = "test-only"   # never share
capture_device = "claude_bridge_out.monitor"
playback_device = "claude_bridge_in"
dot_vad_rms = 200

[mappings.claude]
name = "Clawd" # my name

[mappings.chatgpt]
use_default = false

[mappings.apps.firefox]
name = "Browser"
`;
const TODAY = `# My settings
mode_bar = ["app:claude-desktop", "manual", "app:chatgpt", "app:firefox"]

[profiles.default]
bot_token = "test-only"   # never share
capture_device = "dot_bridge_out.monitor"
playback_device = "dot_bridge_in"
agent_vad_rms = 200

[mappings.apps.claude-desktop]
name = "Clawd" # my name

[mappings.apps.chatgpt]
use_default = true

[mappings.apps.firefox]
name = "Browser"
`;

async function withFolder(run: (folder: string) => void | Promise<void>): Promise<void> {
  const folder = mkdtempSync(join(tmpdir(), 'dot-voice-bridge-migration-'));
  try {
    await run(folder);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

test('former names are renamed, and comments and everything else stay', () => {
  expect(migrateConfigText(FORMER)).toBe(TODAY);
  expect(migrateConfigText(FORMER.replaceAll('\n', '\r\n'))).not.toBeNull();
});

test('a file of today is left alone', () => {
  const example = readFileSync(projectFile('config.example.toml'), 'utf8');
  for (const text of [TODAY, example, '', 'not = [toml']) {
    expect(migrateConfigText(text)).toBeNull();
  }
});

test('an entry of today wins over the former one, in any spelling', () => {
  const both = '[mappings.chatgpt]\nname = "Old"\n\n[mappings.apps.ChatGPT]\nname = "New"\n';
  expect(migrateConfigText(both)).toBe('[mappings.apps.ChatGPT]\nname = "New"\n');
});

test('only a pair of the former automatic devices is replaced', () => {
  const mixed = '[profiles.a]\ncapture_device = "claude_bridge_out"\nplayback_device = "cable"\n';
  expect(migrateConfigText(mixed)).toBeNull();
});

test('a spelling that can not be renamed safely is still understood', () =>
  withFolder((folder) => {
    const path = join(folder, 'config.toml');
    const inline = '[mappings]\nclaude = { name = "Clawd" }\n';
    writeFileSync(path, inline);
    expect(migrateConfigFile(path)).toBe(false);
    expect(readFileSync(path, 'utf8')).toBe(inline);
    expect(readTomlConfig(path)?.mappings.apps).toEqual({ 'claude-desktop': { name: 'Clawd' } });
  }));

test('the command changes the file once and leaves nothing else behind', () =>
  withFolder((folder) => {
    const path = join(folder, 'config.toml');
    writeFileSync(path, FORMER, { mode: 0o600 });
    const before = readTomlConfig(path);
    const { exitCode } = runCommandFile('migrate-config', [], { AGENT_VOICE_BRIDGE_CONFIG: path });
    expect(exitCode).toBe(0);
    expect(readFileSync(path, 'utf8')).toBe(TODAY);
    expect(readTomlConfig(path)).toEqual(before);
    expect(readdirSync(folder)).toEqual(['config.toml']);
    expect(migrateConfigFile(path)).toBe(false);
    expect(migrateConfigFile(join(folder, 'missing.toml'))).toBe(false);
  }));

test.skipIf(process.platform === 'win32')('the file stays private, and a link stays a link', () =>
  withFolder((folder) => {
    const file = join(folder, 'real.toml');
    const path = join(folder, 'config.toml');
    writeFileSync(file, FORMER, { mode: 0o600 });
    symlinkSync(file, path);
    expect(migrateConfigFile(path)).toBe(true);
    expect(lstatSync(path).isSymbolicLink()).toBe(true);
    expect(readFileSync(file, 'utf8')).toBe(TODAY);
    expect(statSync(file).mode & 0o777).toBe(0o600);
  }),
);

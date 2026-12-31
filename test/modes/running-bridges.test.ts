import { expect, test } from 'bun:test';
import { isBridgeCommand } from '../../src/modes/running-bridges.ts';

test.each([
  'bun /home/x/dot-voice-bridge-bun/src/commands/bridge.ts',
  '/home/x/.bun/bin/bun /home/x/src/commands/bridge.ts --assistant claude',
  'bun src/commands/bridge.ts --events --app claude-desktop',
  'bun src/commands/claude-mode.ts --events',
  'bun src/commands/app-mode.ts --events --assistant chatgpt --app antigravity',
  'bun run src/commands/discord-mode.ts',
  'bun --smol src/commands/bridge.ts',
  'node src/bridge.mjs',
  '/usr/bin/node /home/x/dot-voice-bridge/src/claude-mode.mjs',
  'node --max-old-space-size=100 src/discord-mode.mjs',
])('recognizes %s', (command) => {
  expect(isBridgeCommand(command)).toBe(true);
});

test.each([
  'bun src/commands/bridge.ts --list --json',
  'bun src/commands/wait-for-message.ts',
  'bun src/commands/claude-dm.ts wait',
  'bun src/commands/doctor.ts',
  'node /home/x/dot-voice-bridge/src/claude-dm.mjs wait',
  'node watch-dm.mjs',
  'zsh -c bun src/commands/bridge.ts',
  'vim src/commands/bridge.ts',
  'grep bun src/commands/bridge.ts',
  'bun test test/modes/bridge.test.ts',
])('ignores %s', (command) => {
  expect(isBridgeCommand(command)).toBe(false);
});

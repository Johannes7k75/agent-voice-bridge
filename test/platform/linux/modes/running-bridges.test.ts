import { expect, test } from 'bun:test';
import { isBridgeCommand } from '../../../../src/platform/linux/modes/running-bridges.ts';

test.each([
  'bun /home/x/dot-voice-bridge-bun/src/commands/bridge.ts',
  '/home/x/.bun/bin/bun /home/x/src/commands/bridge.ts --app claude-desktop',
  'bun src/commands/bridge.ts --events --app antigravity',
  'bun run src/commands/bridge.ts',
  'bun --smol src/commands/bridge.ts',
  'node src/bridge.mjs',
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

import { expect, test } from 'bun:test';
import { runCommandFile } from '../support/run-command.ts';

test.each([
  [['--app', 'claude-desktop'], 'no settings yet'],
  [['--app', 'firefox'], 'no settings yet'],
  [[], 'no settings yet'],
  [['--app', ' '], 'Select an app'],
])('nothing starts with %j', (args, problem) => {
  const { stdout, stderr, exitCode } = runCommandFile('bridge', args);
  expect(stdout + stderr).toContain(problem);
  expect(exitCode).toBe(1);
});

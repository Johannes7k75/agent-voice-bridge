import { expect, test } from 'bun:test';
import { runCommandFile } from '../support/run-command.ts';

/** Other systems can not connect apps at all. */
const WITHOUT_SETTINGS = process.platform === 'linux' ? 'no settings yet' : 'requires Linux';

test.each([
  [['--app', 'claude-desktop'], WITHOUT_SETTINGS],
  [['--app', 'firefox'], WITHOUT_SETTINGS],
  [[], 'no settings yet'],
  [['--app', ' '], 'Select an app'],
])('nothing starts with %j', (args, problem) => {
  const { stdout, stderr, exitCode } = runCommandFile('bridge', args);
  expect(stdout + stderr).toContain(problem);
  expect(exitCode).toBe(1);
});

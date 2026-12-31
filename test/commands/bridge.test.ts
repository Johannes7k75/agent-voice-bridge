import { expect, test } from 'bun:test';
import { assistantOfApp, modeTitle } from '../../src/modes/follow-app.ts';
import { runCommandFile } from '../support/run-command.ts';

test.each([
  ['claude', 'claude'],
  ['claude-desktop', 'claude'],
  ['chatgpt', 'chatgpt'],
  ['firefox', undefined],
  ['claude-other', undefined],
] as const)('the app %s belongs to the assistant %s', (appId, assistant) => {
  expect(assistantOfApp(appId)).toBe(assistant);
});

test('the title tells which rules count', () => {
  expect(modeTitle('claude-desktop')).toBe('Claude mode');
  expect(modeTitle('chatgpt')).toBe('ChatGPT mode');
  expect(modeTitle('firefox')).toBe('App mode');
});

test.each([
  [['--app', 'claude'], 'no settings yet'],
  [['--app', 'firefox'], 'no settings yet'],
  [[], 'no settings yet'],
  [['--app', ' '], 'Select an app'],
  [['--assistant', 'other'], 'Unknown assistant'],
])('nothing starts with %j', (args, problem) => {
  const { stdout, stderr, exitCode } = runCommandFile('bridge', args);
  expect(stdout + stderr).toContain(problem);
  expect(exitCode).toBe(1);
});

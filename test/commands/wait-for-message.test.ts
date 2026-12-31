import { expect, test } from 'bun:test';
import { runCommandFile } from '../support/run-command.ts';

test('a wrong call is refused and prints nothing to standard output', () => {
  for (const args of [['check'], ['--unknown']]) {
    const { stdout, exitCode } = runCommandFile('wait-for-message', args);
    expect({ stdout, exitCode }).toEqual({ stdout: '', exitCode: 1 });
  }
});

test('an unreasonable timeout is refused', () => {
  for (const minutes of ['0', '1441', 'lang']) {
    const { stderr, exitCode } = runCommandFile('wait-for-message', ['--timeout', minutes]);
    expect(exitCode).toBe(1);
    expect(stderr).toContain('--timeout');
  }
});

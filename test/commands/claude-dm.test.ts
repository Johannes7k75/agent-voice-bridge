import { expect, test } from 'bun:test';
import { tmpdir } from 'node:os';
import { projectFile } from '../../src/shared/project-files.ts';

function run(...args: string[]) {
  const command = [process.execPath, projectFile('src/commands/claude-dm.ts'), ...args];
  const { stdout, stderr, exitCode } = Bun.spawnSync(command, { cwd: tmpdir() });
  return { stdout: stdout.toString(), stderr: stderr.toString(), exitCode };
}

test('a wrong call explains the usage and prints nothing to standard output', () => {
  for (const args of [[], ['unknown'], ['status', '1'], ['check', 'extra']]) {
    const { stdout, stderr, exitCode } = run(...args);
    expect({ stdout, exitCode }).toEqual({ stdout: '', exitCode: 2 });
    expect(stderr).toContain('Usage:');
  }
});

test('an unreasonable timeout is refused', () => {
  for (const minutes of ['0', '1441', 'lang']) {
    const { stderr, exitCode } = run('wait', '--timeout', minutes);
    expect(exitCode).toBe(1);
    expect(stderr).toContain('--timeout');
  }
});

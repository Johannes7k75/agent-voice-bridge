import { tmpdir } from 'node:os';
import { projectFile } from '../../src/shared/project-files.ts';

/**
 * Started programs do not see changes to `process.env`, so without this they would read the real
 * settings, log in to Discord and move the sound of a running call.
 */
export function isolatedEnvironment(more: Record<string, string> = {}) {
  return {
    ...process.env,
    AGENT_VOICE_BRIDGE_CONFIG: '/does/not/exist/config.toml',
    AGENT_VOICE_BRIDGE_LANGUAGE: 'en',
    ...more,
  };
}

/** Runs a command of this project to its end, without the settings of whoever runs the tests. */
export function runCommandFile(name: string, args: string[], more?: Record<string, string>) {
  const { stdout, stderr, exitCode } = Bun.spawnSync(
    [process.execPath, projectFile(`src/commands/${name}.ts`), ...args],
    { cwd: tmpdir(), env: isolatedEnvironment(more), timeout: 20_000 },
  );
  return { stdout: stdout.toString(), stderr: stderr.toString(), exitCode };
}
